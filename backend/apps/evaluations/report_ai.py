"""
Rédaction stratégique des rapports PDF par Claude.

Chaque rapport calcule ses chiffres (scores, répartitions, évolutions), puis
demande ici une synthèse exécutive rédigée « comme un associé de cabinet » :
un titre-constat, des paragraphes par thématique, et des recommandations
stratégiques d'ensemble. Claude ne reçoit que les faits calculés par le
rapport — jamais les avis individuels des questionnaires anonymes — et ne
doit rien affirmer qui n'en découle pas.

Deux fournisseurs possibles : Claude (`ANTHROPIC_API_KEY`) et DeepSeek
(`DEEPSEEK_API_KEY`). `REPORTS_AI_PROVIDER=anthropic|deepseek` choisit celui
qu'on essaie d'abord (Claude par défaut) ; l'autre, si sa clé est posée, sert
de secours. Sans clé valable, ou si les deux échouent, la synthèse est écrite
par le moteur de règles (`report_rules`). Un rapport ne doit jamais échouer à
cause de la rédaction.

Une synthèse rédigée est gardée 30 jours, indexée par les faits envoyés :
regénérer un rapport dont les chiffres n'ont pas bougé ne rappelle pas l'API.
"""
import hashlib
import json
import logging
import os
import stat
import threading
import time
from contextlib import contextmanager
from dataclasses import dataclass, field

logger = logging.getLogger(__name__)

MODEL = "claude-opus-5-5"
DEEPSEEK_URL = "https://api.deepseek.com/chat/completions"
DEEPSEEK_DEFAULT_MODEL = "deepseek-chat"
TIMEOUT_SECONDS = 240
CACHE_SECONDS = 30 * 24 * 3600

SYSTEM = """Tu es associé dans un cabinet de conseil en management et en capital humain (niveau Big Four), \
spécialiste de la méthode ID-PMC (People Management Canvas). Tu rédiges la synthèse exécutive d'un rapport \
remis à un dirigeant d'entreprise africaine francophone.

Exigences :
- Français soutenu, clair et direct ; vouvoiement implicite (on s'adresse à la Direction Générale).
- Analyse, pas description : relie les chiffres entre eux, explique ce qu'ils signifient pour la performance, \
  les risques et les leviers de l'organisation, hiérarchise ce qui compte. Chaque affirmation s'appuie sur les \
  faits fournis ; cite les chiffres clés (avec la virgule décimale française) ; n'invente aucune donnée, aucun \
  nom, aucun contexte de marché.
- La synthèse tient sur environ une page : un titre-constat, puis 4 à 5 thématiques, chacune avec un titre court \
  et un ou deux paragraphes denses (60 à 120 mots par paragraphe). Pas de listes à puces dans les paragraphes.
- Termine par 4 à 6 recommandations stratégiques d'ensemble (pas des actions anecdotiques) : un intitulé \
  d'action, sa justification au regard des constats, un porteur (fonction, jamais un nom), un horizon, une \
  priorité et un indicateur de suivi mesurable.
- Respecte les grilles de lecture du cabinet fournies dans les faits (elles priment sur toute autre convention).
- Si les faits sont limités (petit effectif, une seule campagne), dis-le et nuance la portée des conclusions.
- N'utilise ni emoji ni caractères décoratifs (flèches, puces, symboles)."""

SCHEMA = {
    "type": "object",
    "properties": {
        "headline": {"type": "string", "description": "Titre-constat de la synthèse, une phrase de 20 mots au plus."},
        "sections": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "theme": {"type": "string", "description": "Titre court de la thématique."},
                    "paragraphs": {"type": "array", "items": {"type": "string"}},
                },
                "required": ["theme", "paragraphs"],
                "additionalProperties": False,
            },
        },
        "recommendations": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "title": {"type": "string"},
                    "rationale": {"type": "string"},
                    "owner": {"type": "string"},
                    "horizon": {"type": "string"},
                    "priority": {"type": "string", "enum": ["Haute", "Moyenne", "Basse"]},
                    "kpi": {"type": "string"},
                },
                "required": ["title", "rationale", "owner", "horizon", "priority", "kpi"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["headline", "sections", "recommendations"],
    "additionalProperties": False,
}


@dataclass
class Recommendation:
    title: str
    rationale: str
    owner: str
    horizon: str
    priority: str
    kpi: str


@dataclass
class Strategic:
    headline: str
    sections: list = field(default_factory=list)  # [(thème, [paragraphes])]
    recommendations: list = field(default_factory=list)  # [Recommendation]


_state = threading.local()


def providers():
    """Fournisseurs utilisables, dans l'ordre où on les essaie."""
    if os.environ.get("REPORTS_AI", "on") == "off" or getattr(_state, "disabled", False):
        return []
    available = [name for name, key in (("anthropic", "ANTHROPIC_API_KEY"), ("deepseek", "DEEPSEEK_API_KEY")) if os.environ.get(key, "").strip()]
    first = os.environ.get("REPORTS_AI_PROVIDER", "anthropic").strip().lower()
    return sorted(available, key=lambda name: name != first)


def enabled():
    return bool(providers())


@contextmanager
def disabled():
    """Production immédiate (dans une requête web) : pas de rédaction, trop longue pour le délai d'une requête."""
    previous = getattr(_state, "disabled", False)
    _state.disabled = True
    try:
        yield
    finally:
        _state.disabled = previous


def reset_usage():
    _state.used = None


def was_used():
    """Vrai si la dernière production de ce fil a reçu une synthèse rédigée par une IA."""
    return bool(getattr(_state, "used", None))


def used_by():
    """Fournisseur qui a rédigé la dernière synthèse de ce fil (« anthropic », « deepseek ») ou None."""
    return getattr(_state, "used", None)


def strategic_summary(report_title, scope_label, campaign_name, facts):
    """Synthèse stratégique : rédigée par Claude quand il est disponible, sinon par
    le moteur de règles (`report_rules`). `None` seulement si les deux échouent."""
    written = _ai_summary(report_title, scope_label, campaign_name, facts)
    if written is not None:
        return written
    try:
        from .report_rules import write

        return write(report_title, scope_label, campaign_name, facts)
    except Exception:  # noqa: BLE001 — en dernier recours, la rédaction automatique d'origine
        logger.exception("Rédaction par règles indisponible pour « %s »", report_title)
        return None


def _prompt(report_title, scope_label, campaign_name, facts):
    return (
        f"Rapport : {report_title}\nPérimètre : {scope_label}\nCampagne : {campaign_name}\n\n"
        "Faits calculés par la plateforme (JSON) :\n"
        + json.dumps(facts, ensure_ascii=False, indent=1, default=str)
        + "\n\nRédige la synthèse exécutive et les recommandations stratégiques au format demandé."
    )


def _cache_dir():
    # Dossier privé au processus (0700), partagé par les workers gunicorn du conteneur.
    folder = os.environ.get("REPORTS_AI_CACHE_DIR", "").strip() or os.path.join(os.path.dirname(os.path.abspath(__file__)), ".report_ai_cache")
    os.makedirs(folder, mode=0o700, exist_ok=True)
    st = os.lstat(folder)
    if not stat.S_ISDIR(st.st_mode) or st.st_uid != os.getuid() or st.st_mode & 0o077:
        raise PermissionError(f"Dossier de cache non sûr : {folder}")
    return folder


def _cache_get(key):
    """Synthèse gardée (fichier JSON, jamais pickle) ou None si absente ou périmée."""
    path = os.path.join(_cache_dir(), key + ".json")
    try:
        if time.time() - os.path.getmtime(path) > CACHE_SECONDS:
            return None
        with open(path, encoding="utf-8") as f:
            entry = json.load(f)
        return entry["provider"], entry["data"]
    except (OSError, ValueError, KeyError, TypeError):
        return None


def _cache_set(key, provider, data):
    folder = _cache_dir()
    tmp = os.path.join(folder, f".{key}.{os.getpid()}.tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump({"provider": provider, "data": data}, f, ensure_ascii=False)
    os.replace(tmp, os.path.join(folder, key + ".json"))


def _ai_summary(report_title, scope_label, campaign_name, facts):
    names = providers()
    if not names:
        return None
    prompt = _prompt(report_title, scope_label, campaign_name, facts)
    key = hashlib.sha256((SYSTEM + prompt).encode()).hexdigest()
    try:
        cached = _cache_get(key)
    except Exception:  # noqa: BLE001 — un cache illisible ne bloque rien
        cached = None
    if cached:
        provider, data = cached
        _state.used = provider
        return _to_strategic(data)
    for provider in names:
        try:
            data = (_ask_claude if provider == "anthropic" else _ask_deepseek)(prompt)
            result = _to_strategic(data) if data else None
        except Exception:  # noqa: BLE001 — la rédaction ne doit jamais faire échouer le rapport
            logger.exception("Rédaction stratégique indisponible chez %s", provider)
            result = None
        if result is None:
            continue
        _state.used = provider
        try:
            _cache_set(key, provider, data)
        except Exception:  # noqa: BLE001
            logger.warning("Synthèse non mise en cache", exc_info=True)
        return result
    return None


def _to_strategic(data):
    sections = [(s["theme"].strip(), [p.strip() for p in s["paragraphs"] if str(p).strip()]) for s in data["sections"] if s.get("paragraphs")]
    recs = [Recommendation(**{k: str(r[k]).strip() for k in ("title", "rationale", "owner", "horizon", "priority", "kpi")})
            for r in data["recommendations"]]
    if not str(data.get("headline", "")).strip() or not sections or not recs:
        return None
    return Strategic(data["headline"].strip(), sections, recs)


def _ask_claude(prompt):
    import anthropic

    # Une clé d'organisation non rattachée à un espace de travail exige l'en-tête de l'espace à utiliser.
    workspace = os.environ.get("ANTHROPIC_WORKSPACE_ID", "").strip()
    headers = {"anthropic-workspace-id": workspace} if workspace else None
    client = anthropic.Anthropic(timeout=TIMEOUT_SECONDS, max_retries=1, default_headers=headers)
    with client.beta.messages.stream(
        model=os.environ.get("ANTHROPIC_MODEL", "").strip() or MODEL,
        max_tokens=16000,
        system=SYSTEM,
        messages=[{"role": "user", "content": prompt}],
        thinking={"type": "adaptive"},
        output_config={"effort": os.environ.get("REPORTS_AI_EFFORT", "high"), "format": {"type": "json_schema", "schema": SCHEMA}},
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
    ) as stream:
        message = stream.get_final_message()
    if message.stop_reason in ("refusal", "max_tokens"):
        logger.warning("Rédaction du rapport interrompue (%s)", message.stop_reason)
        return None
    return json.loads(next(b.text for b in message.content if b.type == "text"))


def _ask_deepseek(prompt):
    """API DeepSeek (compatible OpenAI) en mode JSON : le schéma est donné dans la consigne,
    puis la réponse est contrôlée par `_to_strategic`."""
    import urllib.request

    body = {
        "model": os.environ.get("DEEPSEEK_MODEL", "").strip() or DEEPSEEK_DEFAULT_MODEL,
        "max_tokens": 8000,
        "temperature": 0.4,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": SYSTEM + "\n\nRéponds uniquement par un objet JSON conforme à ce schéma :\n"
             + json.dumps(SCHEMA, ensure_ascii=False)},
            {"role": "user", "content": prompt},
        ],
    }
    request = urllib.request.Request(
        os.environ.get("DEEPSEEK_URL", "").strip() or DEEPSEEK_URL,
        data=json.dumps(body).encode(),
        headers={"Authorization": f"Bearer {os.environ['DEEPSEEK_API_KEY'].strip()}", "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:  # lève HTTPError sur 4xx/5xx
        payload = json.loads(response.read())
    choice = payload["choices"][0]
    if choice.get("finish_reason") == "length":
        logger.warning("Rédaction DeepSeek tronquée")
        return None
    return json.loads(choice["message"]["content"])


def render_executive(b, strategic, para, escape):
    """Paragraphes par thématique, sous les chiffres clés de la synthèse."""
    for theme, paragraphs in strategic.sections:
        b.h2(theme, room=30 * 2.83465)
        for paragraph in paragraphs:
            b.add(para(escape(paragraph), b.s["body"]))


def render_recommendations(b, strategic, escape, mm, CONTENT_W):
    rows = [[str(i), f"<b>{escape(r.title)}</b><br/>{escape(r.rationale)}", escape(r.owner), escape(r.horizon), r.priority, escape(r.kpi)]
            for i, r in enumerate(strategic.recommendations, 1)]
    b.table("Recommandations stratégiques", ["#", "Action et justification", "Porteur", "Horizon", "Priorité", "Indicateur de suivi"], rows,
            [7 * mm, 66 * mm, 25 * mm, 18 * mm, 15 * mm, 39 * mm], align=["center", "left", "left", "center", "center", "left"])
