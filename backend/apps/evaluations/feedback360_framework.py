"""
Référentiels du 360° Feedback : le référentiel général v2, et la « maison
SUNU », qui est ce même référentiel complété par la rubrique CAP.

Chaque comportement est formulé comme une conduite que l'observateur a pu
voir : on note ce que la personne fait, pas ce qu'elle est. L'échelle va de
1 à 5, avec « non observé » (0) pour ne pas forcer une note quand
l'observateur n'a pas eu l'occasion de voir la personne dans cette situation.

Ce module est l'unique source : le serializer valide avec, l'API le sert au
formulaire, le rapport PDF le lit.
"""

NOT_OBSERVED = 0
PICKS = 3  # atouts et axes d'amélioration à désigner

# Rubrique CAP de la maison SUNU : les trois principes (Collaboration,
# Autonomie, Performance), repris mot pour mot du support « SUNU Attitude ».
CAP_GROUPS = [
    {
        "key": "collaboration",
        "label": "CAP · Collaboration",
        "short": "Collaboration",
        "rubric": "cap",
        "letter": "C",
        "principle": True,
        "description": "Nous avançons plus loin ensemble.",
        "proverb": ("Une main seule ne peut attacher un paquet.", "proverbe camerounais"),
        "items": [
            ("common_interest", "Intérêt commun", "Privilégie l'intérêt commun à celui de son équipe ou au sien, et le montre dans ses arbitrages."),
            ("info_sharing", "Partage de l'information", "Partage l'information utile et de qualité avec ceux qui en ont besoin."),
            ("mutual_support", "Soutien collectif", "Soutient ses collègues et répond présent quand l'exigence monte."),
            ("mutual_learning", "Apprentissages mutuels", "Partage ce qu'il ou elle a appris et capitalise sur l'expérience des autres."),
        ],
    },
    {
        "key": "autonomy",
        "label": "CAP · Autonomie",
        "short": "Autonomie",
        "rubric": "cap",
        "letter": "A",
        "principle": True,
        "description": "Nous ouvrons des voies et avançons avec discernement.",
        "proverb": ("Celui qui traverse la rivière doit accepter d'être mouillé.", "proverbe ivoirien"),
        "items": [
            ("accountability", "Responsabilité", "Prend ses responsabilités et assume les résultats de ses actions."),
            ("daring", "Oser et apprendre", "Ose, et progresse à partir de ses réussites comme de ses erreurs."),
            ("skills_growth", "Développement des compétences", "Développe et renforce régulièrement ses compétences."),
            ("fact_based", "Décisions fondées sur les faits", "Prend ses décisions sur la base de faits et ajuste ses actions."),
        ],
    },
    {
        "key": "performance",
        "label": "CAP · Performance",
        "short": "Performance",
        "rubric": "cap",
        "letter": "P",
        "principle": True,
        "description": "Chaque pas doit compter pour ceux que nous servons.",
        "proverb": ("C'est le fruit qui montre la valeur de l'arbre.", "proverbe ghanéen"),
        "items": [
            ("stakeholders", "Écoute des parties prenantes", "Écoute clients, partenaires et collègues pour garantir leur satisfaction."),
            ("strategic_alignment", "Alignement stratégique", "S'assure que chacune de ses actions contribue aux priorités stratégiques."),
            ("impact", "Mesure de l'impact", "Mesure l'impact de ses actions et en tire les conséquences."),
        ],
    },
]

# Les cinq valeurs du Groupe ne sont pas redemandées : chacune se lit dans des
# comportements du référentiel général (ceux d'un module absent sont ignorés).
SUNU_VALUES = [
    ("client_centric", "Client au centre", ("customer",)),
    ("respect", "Respect et valorisation", ("inclusion", "fair", "recognises")),
    ("agility", "Agilité et innovation", ("adapts", "new_tools")),
    ("results", "Performance et résultat", ("priorities_v2", "quality_v2", "business_link")),
    ("ethics", "Éthique et intégrité", ("ethics_v2", "keeps_word")),
]


def to_pct(score):
    """Note moyenne sur 5 → note en % de la grille NP 707 (3 = 100 %, bornée à 80-120)."""
    if score is None:
        return None
    return int(round(min(120, max(80, 100 + (score - 3) * 10))))


# ---------------------------------------------------------------------------
# Référentiel général v2 (2026-12) : pratiques actuelles du people management.
#
# - On note des comportements que l'observateur a vus lui-même, sur une échelle
#   de FRÉQUENCE (Rarement → Toujours), pas un jugement de qualité : c'est le
#   meilleur rempart contre l'effet évaluateur.
# - Un tronc commun de 24 comportements en 6 rubriques, plus des modules
#   ajoutés selon le rôle de la personne évaluée : « Manager » (elle a une
#   équipe) et « Dirigeant » (direction générale).
# - La note de performance générale est remplacée par quatre questions
#   « instantané » sur ce que l'observateur ferait ; leur moyenne tient lieu
#   d'indice global (`overall`) dans les agrégats.
# - Pour chaque rubrique, l'observateur dit s'il faut en faire plus,
#   continuer ainsi ou en faire moins (feedforward).
# - L'observateur précise depuis combien de temps et à quelle fréquence il
#   travaille avec la personne (sauf en auto-évaluation).
# ---------------------------------------------------------------------------

FREQUENCY_SCALE = [
    (0, "Non observé", "Je n'ai pas eu l'occasion d'observer ce comportement."),
    (1, "Rarement", "Je ne le constate presque jamais."),
    (2, "Parfois", "Je le constate de temps en temps."),
    (3, "Souvent", "Je le constate régulièrement."),
    (4, "Presque toujours", "C'est sa façon habituelle de faire."),
    (5, "Toujours", "C'est systématique, une référence pour les autres."),
]

SNAPSHOT = [
    ("trust", "Confiance", "Je lui confierais mes dossiers les plus importants."),
    ("work_with", "Envie de travailler ensemble", "Je souhaiterais toujours travailler avec elle ou lui."),
    ("ready", "Prêt pour plus", "Elle ou il est prêt à prendre plus de responsabilités dès maintenant."),
    ("energy", "Énergie", "Elle ou il a un effet positif sur l'énergie de l'équipe."),
]
SNAPSHOT_SCALE = [
    (1, "Pas du tout d'accord"), (2, "Plutôt pas d'accord"), (3, "Ni l'un ni l'autre"),
    (4, "Plutôt d'accord"), (5, "Tout à fait d'accord"),
]

DIRECTIONS = [
    ("more", "En faire plus"),
    ("keep", "Continuer ainsi"),
    ("less", "En faire moins"),
]

CONTEXT = {
    "duration": ("Depuis combien de temps travaillez-vous avec elle ou lui ?", [
        ("lt6m", "Moins de 6 mois"), ("6_12m", "6 à 12 mois"), ("1_3y", "1 à 3 ans"), ("gt3y", "Plus de 3 ans"),
    ]),
    "frequency": ("À quelle fréquence travaillez-vous ensemble ?", [
        ("daily", "Tous les jours"), ("weekly", "Chaque semaine"), ("monthly", "Chaque mois"), ("rarely", "Plus rarement"),
    ]),
}

V2_QUESTIONS = {
    "text_a": ("Une chose à continuer", "Ce qu'elle ou il fait et qui marche : à garder absolument."),
    "text_b": ("Une chose à commencer", "Ce qu'elle ou il gagnerait à faire, concrètement."),
    "text_c": ("Une chose à arrêter", "Ce qui freine, à abandonner ou à faire autrement."),
    "horizon": ("Dans deux ans", "Quel comportement fera la plus grande différence pour sa réussite ?"),
    "example": ("Un exemple récent", "Une situation récente où elle ou il a fait la différence (ou aurait pu)."),
}
TEXT_MAX = 2000
# La dispersion des notes demande au moins deux observateurs ; le contexte est
# toujours publié (choix du client, pas de seuil supplémentaire).
DERIVED_MIN = 2

V2_GROUPS = [
    {
        "key": "results",
        "label": "Résultats et impact",
        "description": "Livrer ce qui compte, avec qualité, au service du client et de l'entreprise.",
        "items": [
            ("priorities_v2", "Priorités et délais", "Avec moi, tient ses priorités et ses délais, et prévient tôt quand ce n'est pas possible."),
            ("quality_v2", "Travail abouti", "Livre un travail fiable, sans qu'on ait besoin de repasser derrière."),
            ("business_link", "Lien avec les résultats", "Relie ce qu'elle ou il fait aux résultats de l'entreprise et le montre dans ses choix."),
            ("customer", "Satisfaction client", "Rend ses clients, internes ou externes, plus satisfaits par ce qu'elle ou il fait."),
        ],
    },
    {
        "key": "thinking",
        "label": "Penser et décider",
        "description": "Juger avec les faits, décider au bon moment, voir loin.",
        "items": [
            ("decide", "Décider au bon moment", "Décide sans attendre la certitude, avec les faits disponibles, et explique ses choix."),
            ("data", "S'appuyer sur les données", "Fonde ses avis sur des faits et des chiffres plutôt que sur la seule intuition."),
            ("risks_v2", "Anticiper les risques", "Repère tôt ce qui peut mal tourner et prépare une parade."),
            ("enterprise_view", "Vision d'ensemble", "Prend en compte l'impact de ses décisions au-delà de son périmètre."),
        ],
    },
    {
        "key": "adapt",
        "label": "Apprendre et s'adapter",
        "description": "Progresser, changer de façon de faire, rester efficace sous pression.",
        "items": [
            ("seeks_feedback", "Demande des retours", "Demande des retours sur son travail et en tient compte de façon visible."),
            ("adapts", "Ajuste sa façon de faire", "Change sa manière de travailler quand le contexte ou les besoins changent."),
            ("new_tools", "Nouveaux outils", "Adopte les nouveaux outils et usages, y compris le numérique, les données et l'IA."),
            ("composure", "Calme sous pression", "Reste calme et efficace dans les situations tendues."),
        ],
    },
    {
        "key": "collaborate",
        "label": "Collaborer",
        "description": "Travailler avec les autres, au-delà de son équipe, en faisant une place à chacun.",
        "items": [
            ("cross_team_v2", "Coopération transverse", "Coopère avec les autres équipes sans esprit de territoire."),
            ("conflict", "Désaccords constructifs", "Aborde les désaccords directement, avec la personne concernée, et cherche une issue."),
            ("inclusion", "Inclusion", "Fait une place aux personnes et aux idées différentes, et veille à ce que chacun puisse contribuer."),
            ("reliable_remote", "Fiable à distance", "Reste joignable, réactif et fiable, y compris en travail à distance ou hybride."),
        ],
    },
    {
        "key": "communicate",
        "label": "Communiquer",
        "description": "Être clair, écouter vraiment, oser dire et donner des retours utiles.",
        "items": [
            ("clear", "Clair et concis", "Va à l'essentiel et se fait comprendre du premier coup."),
            ("listens", "Écoute vraiment", "Écoute jusqu'au bout avant de répondre et tient compte de ce qui a été dit."),
            ("speaks_up", "Ose dire", "Dit les choses difficiles, y compris à sa hiérarchie, avec respect."),
            ("gives_feedback", "Donne des retours utiles", "Donne des retours précis et constructifs, au bon moment."),
        ],
    },
    {
        "key": "integrity_v2",
        "label": "Intégrité et responsabilité",
        "description": "Tenir parole, assumer, être juste et éthique.",
        "items": [
            ("keeps_word", "Tient parole", "Fait ce qu'elle ou il a dit qu'elle ou il ferait."),
            ("owns_mistakes", "Assume ses erreurs", "Reconnaît ses erreurs sans chercher d'excuses et en tire les leçons."),
            ("fair", "Équité", "Traite chacun de façon juste, sur des critères objectifs."),
            ("ethics_v2", "Éthique", "Agit avec honnêteté et respecte les règles, y compris sous pression."),
        ],
    },
    {
        "key": "manager",
        "label": "Manager une équipe",
        "module": "manager",
        "description": "Module ajouté quand la personne évaluée encadre une équipe.",
        "items": [
            ("direction", "Donne un cap", "Donne un cap clair à l'équipe et explique le pourquoi des décisions."),
            ("delegates", "Délègue et fait confiance", "Délègue de vraies responsabilités et laisse la latitude pour les exercer."),
            ("develops", "Développe chacun", "Aide chacun à progresser : coaching, retours, opportunités."),
            ("recognises", "Reconnaît les contributions", "Reconnaît les réussites et les efforts, publiquement et de façon précise."),
            ("psych_safety", "Sécurité psychologique", "Crée un climat où l'on ose poser des questions, contredire et se tromper."),
            ("underperformance", "Traite les difficultés", "Traite les sous-performances et les problèmes d'équipe sans les laisser durer."),
            ("talent", "Fait grandir l'équipe", "Recrute, garde et fait évoluer les talents."),
        ],
    },
    {
        "key": "leader",
        "label": "Diriger",
        "module": "leader",
        "description": "Module ajouté pour la direction générale.",
        "items": [
            ("vision", "Porte une vision", "Porte une vision de l'avenir qui donne envie et guide les choix."),
            ("change_lead", "Conduit le changement", "Conduit les transformations jusqu'au bout en embarquant les équipes."),
            ("enterprise_first", "Arbitre pour l'entreprise", "Arbitre dans l'intérêt de l'entreprise plutôt que de son périmètre."),
            ("culture", "Incarne la culture", "Incarne par son exemple les valeurs et la culture voulues."),
        ],
    },
]


class Framework:
    """Un référentiel de 360° Feedback : familles, comportements, et les
    règles qui en découlent (validation, agrégation, forme servie à l'API).

    Les rubriques marquées `module` dépendent du rôle (voir `for_subject`),
    celles marquées `rubric` sont propres à une entreprise (CAP pour SUNU)."""

    def __init__(self, key, label, groups, intro):
        self.key = key
        self.label = label
        self.all_groups = groups
        self.groups = groups
        self.intro = intro
        self.scale = FREQUENCY_SCALE
        self.questions = V2_QUESTIONS
        self.picks = PICKS
        self.overall = {"key": "overall", "label": "Indice instantané", "question": "Moyenne des quatre questions instantané."}
        self.cap = [g for g in groups if g.get("rubric") == "cap"]
        self._index()

    def _index(self):
        self.items = {k: (g["key"], label, q) for g in self.groups for k, label, q in g["items"]}
        self.item_keys = list(self.items)
        self.group_by_key = {g["key"]: g for g in self.all_groups}

    def for_subject(self, subject):
        """Le référentiel tel qu'il s'applique à une personne : le tronc commun,
        plus les modules de son rôle. Sans modules, le référentiel lui-même."""
        modules = subject_modules(subject)
        if not any(g.get("module") for g in self.all_groups):
            return self
        view = Framework.__new__(Framework)
        view.__dict__.update(self.__dict__)
        view.groups = [g for g in self.all_groups if not g.get("module") or g["module"] in modules]
        view._index()
        return view

    def label_of(self, item_key):
        if item_key in self.items:
            return self.items[item_key][1]
        for g in self.all_groups:
            for k, label, _q in g["items"]:
                if k == item_key:
                    return label
        return item_key

    def as_json(self):
        """Le référentiel tel que l'API le sert au formulaire."""
        data = {
            "key": self.key,
            "label": self.label,
            "intro": self.intro,
            "count": len(self.item_keys),
            "scale": [{"value": v, "label": l, "hint": h} for v, l, h in self.scale],
            "picks": self.picks,
            "overall": self.overall,
            "groups": [
                {
                    "key": g["key"],
                    "label": g["label"],
                    "description": g["description"],
                    "module": g.get("module"),
                    "rubric": g.get("rubric"),
                    "items": [{"key": k, "label": l, "question": q} for k, l, q in g["items"]],
                }
                for g in self.groups
            ],
            "values": [{"key": k, "label": l} for k, l, _keys in SUNU_VALUES] if self.cap else [],
            "questions": [{"key": k, "label": l, "hint": h} for k, (l, h) in self.questions.items()],
        }
        data["snapshot"] = [{"key": k, "label": l, "question": q} for k, l, q in SNAPSHOT]
        data["snapshot_scale"] = [{"value": v, "label": l} for v, l in SNAPSHOT_SCALE]
        data["directions"] = [{"value": v, "label": l} for v, l in DIRECTIONS]
        data["context"] = [{"key": k, "question": q, "options": [{"value": v, "label": l} for v, l in opts]}
                           for k, (q, opts) in CONTEXT.items()]
        return data

    def validate_answers(self, answers, is_self=False):
        """Rend (réponses nettoyées, erreur ou None). Format attendu :
        {"ratings": {item: 0..5}, "strengths": [items], "improvements": [items],
        "snapshot": {question: 1..5}, "directions": {rubrique: more|keep|less},
        "context": {duration, frequency} (sauf auto-évaluation), "texts": {horizon, example}}.
        "overall", enregistré, est la moyenne de l'instantané."""
        if not isinstance(answers, dict):
            return None, "Les réponses n'ont pas pu être lues : rechargez la page puis réessayez."
        ratings = answers.get("ratings")
        if not isinstance(ratings, dict):
            return None, "Notez chaque comportement (ou indiquez « non observé »)."

        def ok(v, low=0):
            return isinstance(v, int) and not isinstance(v, bool) and low <= v <= 5

        if set(ratings) - set(self.item_keys):
            return None, "Le questionnaire a changé : rechargez la page puis réessayez."
        missing = [k for k in self.item_keys if k not in ratings]
        if missing:
            return None, f"Il reste {len(missing)} comportement(s) sans réponse : notez-les ou choisissez « non observé »."
        if not all(ok(v) for v in ratings.values()):
            return None, "Chaque note doit être un entier de 1 à 5, ou « non observé »."
        if all(v == NOT_OBSERVED for v in ratings.values()):
            return None, "Tous les comportements sont « non observés » : notez au moins ceux que vous avez pu constater."
        extra = {}
        snapshot = answers.get("snapshot")
        if not isinstance(snapshot, dict) or set(snapshot) != {k for k, _l, _q in SNAPSHOT}:
            return None, "Répondez aux quatre questions de l'étape « Instantané »."
        if not all(ok(v, 1) for v in snapshot.values()):
            return None, "Chaque question de l'étape « Instantané » se note de 1 (pas du tout d'accord) à 5 (tout à fait d'accord)."
        overall = round(sum(snapshot.values()) / len(snapshot))
        directions = answers.get("directions")
        keys = [g["key"] for g in self.groups]
        allowed = {v for v, _l in DIRECTIONS}
        if not isinstance(directions, dict) or set(directions) - set(keys) or any(v not in allowed for v in directions.values()):
            return None, "Les choix « en faire plus / continuer / en faire moins » n'ont pas pu être lus : rechargez la page puis réessayez."
        left = [g["label"] for g in self.groups if g["key"] not in directions]
        if left:
            return None, f"Indiquez s'il faut en faire plus, continuer ou en faire moins pour : {', '.join(left)}."
        extra["snapshot"] = {k: snapshot[k] for k, _l, _q in SNAPSHOT}
        extra["directions"] = {k: directions[k] for k in keys}
        if not is_self:
            context = answers.get("context")
            if not isinstance(context, dict):
                return None, "Indiquez depuis combien de temps et à quelle fréquence vous travaillez avec cette personne."
            for key, (question, opts) in CONTEXT.items():
                if context.get(key) not in {v for v, _l in opts}:
                    return None, f"Répondez à la question : « {question} »"
            extra["context"] = {k: context[k] for k in CONTEXT}
        texts = answers.get("texts") or {}
        if not isinstance(texts, dict) or any(not isinstance(v, str) for v in texts.values()) or set(texts) - {"horizon", "example"}:
            return None, "Les commentaires n'ont pas pu être lus : rechargez la page puis réessayez."
        if any(len(v) > TEXT_MAX for v in texts.values()):
            return None, f"Chaque commentaire est limité à {TEXT_MAX} caractères."
        texts = {k: v.strip() for k, v in texts.items() if v.strip()}
        if texts:
            extra["texts"] = texts
        picked = {}
        for field, name in (("strengths", "atouts"), ("improvements", "axes d'amélioration")):
            values = answers.get(field)
            if not isinstance(values, list) or any(v not in self.items for v in values) or len(set(values)) != len(values):
                return None, f"La liste des {name} n'a pas pu être lue : choisissez-les à nouveau."
            if len(values) != self.picks:
                return None, f"Choisissez exactement {self.picks} {name} ({len(values)} pour l'instant)."
            picked[field] = values
        if set(picked["strengths"]) & set(picked["improvements"]):
            return None, "Un même comportement ne peut pas être à la fois un atout et un axe d'amélioration."
        cleaned = {"ratings": {k: ratings[k] for k in self.item_keys}, "overall": overall, **picked, **extra}
        cleaned["framework"] = self.key
        return cleaned, None

    def aggregate(self, rows, min_group=1):
        """Agrège des avis (même relation) : moyenne par comportement (sans les
        « non observé » ; None si personne ne l'a observé), par rubrique, indice
        global, instantané, répartition des notes, atouts et axes cités,
        directions, dispersion des observateurs et leur contexte ; pour SUNU,
        la maison SUNU.

        Une rubrique soumise à moins de `min_group` observateurs n'est pas
        publiée : c'est le cas si le référentiel ou le rôle a changé en cours
        de campagne, et un avis isolé y serait reconnaissable."""
        hidden = {
            g["key"] for g in self.groups
            if sum(1 for r in rows if any(k in r.answers["ratings"] for k, _l, _q in g["items"])) < min_group
        }
        shown = {k for g in self.groups if g["key"] not in hidden for k, _l, _q in g["items"]}
        items = {k: _mean([r.answers["ratings"].get(k) for r in rows]) if k in shown else None for k in self.item_keys}
        groups = {g["key"]: _mean([items[k] for k, _l, _q in g["items"] if items[k] is not None]) for g in self.groups}
        distribution = [0] * 6
        for r in rows:
            for k, v in r.answers["ratings"].items():
                if k in shown:
                    distribution[v] += 1

        def count(field):
            out = {}
            for r in rows:
                for k in r.answers.get(field, []):
                    if k not in shown:
                        continue
                    out[k] = out.get(k, 0) + 1
            return out

        out = {
            "items": items,
            "groups": groups,
            # Indice global : les rubriques générales seules, pour rester comparable d'une entreprise à l'autre.
            "index": _mean([groups[g["key"]] for g in self.groups if not g.get("rubric")]),
            "overall": _mean([r.answers.get("overall") for r in rows]),
            "distribution": distribution,
            "strengths": count("strengths"),
            "improvements": count("improvements"),
        }
        out["snapshot"] = {k: _mean([(r.answers.get("snapshot") or {}).get(k) for r in rows]) for k, _l, _q in SNAPSHOT}
        out["directions"] = {
            g["key"]: {v: sum(1 for r in rows if g["key"] not in hidden and (r.answers.get("directions") or {}).get(g["key"]) == v)
                       for v, _l in DIRECTIONS}
            for g in self.groups
        }
        spread = {}
        for g in self.groups:
            per_rater = [_mean([r.answers["ratings"].get(k) for k, _l, _q in g["items"]]) for r in rows]
            per_rater = [v for v in per_rater if v is not None and g["key"] not in hidden]
            if len(per_rater) >= DERIVED_MIN:
                m = sum(per_rater) / len(per_rater)
                spread[g["key"]] = round((sum((v - m) ** 2 for v in per_rater) / len(per_rater)) ** 0.5, 2)
            else:
                spread[g["key"]] = None
        out["spread"] = spread
        out["context"] = {
            key: {v: sum(1 for r in rows if (r.answers.get("context") or {}).get(key) == v) for v, _l in opts}
            for key, (_q, opts) in CONTEXT.items()
        }
        if self.cap:
            out["sunu"] = self._sunu(items, groups)
        return out

    def _sunu(self, items, groups):
        """La maison SUNU : principes CAP, valeurs lues dans les comportements
        généraux, et note SUNU Attitude (moyenne des trois principes et de
        l'étage des valeurs). Sans réponse à la rubrique CAP, pas de note."""
        principles = {g["key"]: groups[g["key"]] for g in self.cap}
        values = {key: _mean([items.get(k) for k in keys]) for key, _l, keys in SUNU_VALUES}
        floor = _mean(list(values.values()))
        rated = [v for v in principles.values() if v is not None]
        attitude = _mean([*rated, floor]) if rated else None
        return {
            "principles": principles, "values": values, "values_mean": floor, "attitude": attitude,
            "pct": {"attitude": to_pct(attitude), "values_mean": to_pct(floor),
                    **{k: to_pct(v) for k, v in principles.items()}, **{k: to_pct(v) for k, v in values.items()}},
        }

    def comments(self, feedback):
        """Les commentaires d'un avis, par clé de question."""
        texts = {"text_a": feedback.text_a, "text_b": feedback.text_b, "text_c": feedback.text_c}
        texts.update((feedback.answers or {}).get("texts") or {})
        return {k: texts.get(k, "") for k in self.questions}

    def owns(self, feedback):
        """Le référentiel général est commun à tous : un avis v2 reste lisible
        dans une entreprise SUNU (sans la rubrique CAP), et inversement."""
        return is_current(feedback) and feedback.answers.get("framework") in FRAMEWORKS


def subject_modules(subject):
    """Modules du référentiel v2 qui s'appliquent à une personne : « manager »
    si elle encadre (rôle de manager ou de dirigeant, ou collaborateurs
    rattachés), « leader » si elle est à la direction générale."""
    if subject is None:
        return set()
    role = getattr(subject, "role", "")
    modules = set()
    if role in ("MANAGER", "COMPANY_ADMIN") or (getattr(subject, "pk", None) and subject.direct_reports.filter(is_active=True).exists()):
        modules.add("manager")
    if role == "COMPANY_ADMIN":
        modules.add("leader")
    return modules


def _mean(values):
    vals = [v for v in values if v and v != NOT_OBSERVED]
    return round(sum(vals) / len(vals), 2) if vals else None


def is_current(feedback):
    """Avis saisi avec un référentiel actuel."""
    return isinstance(feedback.answers, dict) and isinstance(feedback.answers.get("ratings"), dict)


V2_KEY = "v2"
SUNU_KEY = "sunu"
V2 = Framework(
    V2_KEY, "Référentiel général v2 (tronc commun + modules Manager et Dirigeant)", V2_GROUPS,
    "Bilan des six derniers mois : à quelle fréquence avez-vous vu ces comportements ? "
    "Tronc commun de 24 comportements, plus des modules selon le rôle.",
)
SUNU = Framework(
    SUNU_KEY, "Maison SUNU : référentiel général + rubrique CAP", V2_GROUPS + CAP_GROUPS,
    "Bilan des six derniers mois : le référentiel général, complété par les principes CAP "
    "(Collaboration, Autonomie, Performance) du Groupe SUNU.",
)
FRAMEWORKS = {V2_KEY: V2, SUNU_KEY: SUNU}
CHOICES = [(f.key, f.label) for f in FRAMEWORKS.values()]
DEFAULT_KEY = V2_KEY


def for_company(company):
    """Le référentiel choisi pour l'entreprise (v2 par défaut)."""
    return FRAMEWORKS.get(getattr(company, "feedback360_framework", None) or DEFAULT_KEY, V2)
