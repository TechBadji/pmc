"""
Rapport PDF individuel du 360° Feedback « SUNU Attitude », pour les
entreprises qui ont choisi le référentiel SUNU (principes CAP et cinq valeurs).

Le rapport suit la maison SUNU du Groupe : les comportements observables au
toit, les principes CAP (Collaboration, Autonomie, Performance) au premier
étage, les cinq valeurs au rez-de-chaussée, l'héritage en fondation. Il
traduit la note obtenue en note SUNU Attitude sur la grille de la note de
pratique NP 707 (gestion des talents) : 1 à 5 devient 80 à 120 %, la note
moyenne 3 correspondant à 100 % (« aligné aux attentes »).

  Synthèse exécutive : la maison SUNU et ses scores, indicateurs, forces et priorités.
  1. Note SUNU Attitude : jauge sur la grille NP 707, détail par principe.
  2. Profil : carte de chaleur principes × observateurs, répartition des notes.
  3. Regards croisés : matrice des perceptions et écarts.
  4. Évolution : campagnes précédentes, s'il y en a.
  5. Analyse par principe : radar et graphique de points.
  6. Atouts et axes d'amélioration désignés.
  7. Verbatims.
  8. Plan de développement (70-20-10) et fiches à remplir.
  Annexe : méthodologie, grille NP 707 et référentiel.
"""
from django.utils import timezone
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import Flowable, KeepTogether, NextPageTemplate, Spacer, Table, TableStyle

from . import feedback360_framework as fwm
from .feedback360_report import (
    AXIS, GAP, GRID, INK, INK2, NEG, OTHERS_C, POS, RELATION_COLOR, RELATION_LABEL, SELF_C,
    DivergingBars, DotPlot, HeatGrid, HeatScale, Quadrant, Radar, StackedBars, Trend,
    _family_index, _legend, _make_builder, _shorten, fmt, heat, heat_ink, level_word, weighted,
)
from .feedforward_report import CONTENT_W, F_BOLD, F_REG, F_SEMI, TINT_BLUE, ReportError, fr_date, name_of, para, safe

fw = fwm.SUNU
SUNU_RED = colors.HexColor("#BC1C3C")
SUNU_DARK = colors.HexColor("#7E1426")
SUNU_TINT = colors.HexColor("#F8EEF0")
STONE = colors.HexColor("#9A9A9A")

# Grille NP 707 (§ 5.2.3) : bornes en pourcentage et niveau correspondant.
GRID_NP707 = [
    (80, 90, "Faible", colors.HexColor("#E8A3A3")),
    (90, 100, "À renforcer", colors.HexColor("#F6D3D1")),
    (100, 110, "Au-delà des attentes", colors.HexColor("#BFD9F6")),
    (110, 120, "Excellent", colors.HexColor("#6FA6E6")),
]

DEVELOPMENT = {
    "collaboration": ("Co-piloter un chantier avec une autre direction ou une autre filiale, autour d'un objectif commun.",
                      "Binôme avec un collègue reconnu pour son sens du collectif ; retour d'expérience chaque mois.",
                      "Atelier sur la coopération transverse et le partage de l'information."),
    "autonomy": ("Prendre un dossier en pleine responsabilité, avec un droit à l'essai explicite.",
                 "Revue mensuelle avec son manager des décisions prises et des enseignements tirés.",
                 "Formation à la décision fondée sur les faits et les données."),
    "performance": ("Fixer à chaque projet un indicateur d'impact et en rendre compte à l'échéance.",
                    "Point trimestriel avec son manager sur la contribution aux priorités stratégiques.",
                    "Formation au pilotage par les résultats et à l'écoute des clients."),
    "values": ("Porter une initiative concrète au service du client ou de l'équipe.",
               "Échanges réguliers avec un mentor sur l'incarnation des valeurs au quotidien.",
               "Séminaire culture SUNU : valeurs, éthique et principes CAP."),
}


def to_pct(score):
    """Note moyenne sur 5 → note en % de la grille NP 707 (3 = 100 %, bornée à 80-120)."""
    if score is None:
        return None
    return int(round(min(120, max(80, 100 + (score - 3) * 10))))


def np707_level(pct):
    if pct is None:
        return "non évalué"
    if pct < 90:
        return "Faible"
    if pct < 100:
        return "À renforcer"
    if pct == 100:
        return "Alignée aux attentes"
    return "Au-delà des attentes" if pct <= 110 else "Excellent"


def pct_txt(pct):
    return "–" if pct is None else f"{pct} %"


class SunuHouse(Flowable):
    """La maison SUNU : toit (note SUNU Attitude), trois piliers CAP, la rangée
    des cinq valeurs, les fondations. Chaque score est porté par une pastille
    de l'échelle divergente des notes."""

    def __init__(self, attitude, pillars, values, self_attitude=None, width=CONTENT_W, height=124 * mm):
        super().__init__()
        self.attitude, self.pillars, self.values, self.self_attitude = attitude, pillars, values, self_attitude
        self.width, self.height = width, height

    def wrap(self, *_a):
        return self.width, self.height

    def _chip(self, cx, y, score, w=20 * mm, h=7 * mm, big=False):
        c = self.canv
        c.setFillColor(heat(score))
        c.setStrokeColor(colors.white)
        c.setLineWidth(1)
        c.roundRect(cx - w / 2, y, w, h, 1.4 * mm, stroke=1, fill=1)
        c.setFillColor(heat_ink(score))
        c.setFont(F_BOLD, 10 if big else 8.5)
        c.drawCentredString(cx, y + h / 2 - (1.4 if big else 1.2) * mm, f"{fmt(score)}/5 · {pct_txt(to_pct(score))}")

    def draw(self):
        c = self.canv
        W = self.width
        x0, x1 = 14 * mm, W - 14 * mm
        # Fondations
        c.setFillColor(colors.HexColor("#8A8A8A"))
        c.rect(x0 - 6 * mm, 0, (x1 - x0) + 12 * mm, 4 * mm, stroke=0, fill=1)
        c.setFillColor(STONE)
        c.rect(x0 - 3 * mm, 4 * mm, (x1 - x0) + 6 * mm, 4 * mm, stroke=0, fill=1)
        c.setFillColor(colors.HexColor("#C9C9C9"))
        c.rect(x0 + 6 * mm, 8 * mm, (x1 - x0) - 12 * mm, 11 * mm, stroke=0, fill=1)
        c.setFillColor(INK)
        c.setFont(F_SEMI, 6.6)
        c.drawCentredString(W / 2, 15.2 * mm, "HÉRITAGE")
        c.setFont(F_REG, 7.4)
        c.drawCentredString(W / 2, 11 * mm, "L'œuvre de Pathé Dione · ancrage panafricain")
        # Rez-de-chaussée : les cinq valeurs
        vb, vh = 19 * mm, 27 * mm
        c.setFillColor(colors.HexColor("#F4F4F4"))
        c.setStrokeColor(SUNU_DARK)
        c.setLineWidth(0.8)
        c.rect(x0, vb, x1 - x0, vh, stroke=1, fill=1)
        c.setFillColor(SUNU_RED)
        c.rect(x0 - 2 * mm, vb + vh, (x1 - x0) + 4 * mm, 5.5 * mm, stroke=0, fill=1)
        c.setFillColor(colors.white)
        c.setFont(F_SEMI, 6.8)
        c.drawCentredString(W / 2, vb + vh + 1.8 * mm, "LES CINQ VALEURS")
        cw = (x1 - x0) / max(1, len(self.values))
        for i, (label, score) in enumerate(self.values):
            cx = x0 + (i + 0.5) * cw
            if i:
                c.setStrokeColor(colors.HexColor("#DDDDDD"))
                c.setLineWidth(0.5)
                c.line(x0 + i * cw, vb + 3 * mm, x0 + i * cw, vb + vh - 3 * mm)
            c.setFillColor(INK)
            c.setFont(F_SEMI, 7)
            words = label.upper().split(" ")
            mid = (len(words) + 1) // 2
            lines = [" ".join(words[:mid]), " ".join(words[mid:])] if len(words) > 2 else [label.upper()]
            for j, line in enumerate(lines):
                c.drawCentredString(cx, vb + vh - 6 * mm - j * 3.2 * mm, _shorten(line, F_SEMI, 7, cw - 2 * mm))
            c.setFillColor(heat(score))
            c.roundRect(cx - cw / 2 + 2.5 * mm, vb + 3 * mm, cw - 5 * mm, 7.5 * mm, 1.2 * mm, stroke=0, fill=1)
            c.setFillColor(heat_ink(score))
            c.setFont(F_BOLD, 8)
            c.drawCentredString(cx, vb + 7.2 * mm, fmt(score))
            c.setFont(F_REG, 6.4)
            c.drawCentredString(cx, vb + 4.2 * mm, pct_txt(to_pct(score)))
        # Premier étage : les principes CAP
        pb, ph = vb + vh + 5.5 * mm, 36 * mm
        px0, px1 = x0 + 4 * mm, x1 - 4 * mm
        c.setFillColor(SUNU_DARK)
        c.rect(px0, pb, px1 - px0, ph, stroke=0, fill=1)
        c.setFillColor(colors.white)
        c.setFont(F_SEMI, 6.8)
        c.drawCentredString(W / 2, pb + ph - 4.5 * mm, "LES PRINCIPES CAP")
        pw = (px1 - px0) / max(1, len(self.pillars))
        for i, (letter, label, score) in enumerate(self.pillars):
            cx = px0 + (i + 0.5) * pw
            c.setFillColor(colors.HexColor("#93202F"))
            c.rect(px0 + i * pw + 3 * mm, pb + 2 * mm, pw - 6 * mm, ph - 9 * mm, stroke=0, fill=1)
            c.setFillColor(colors.white)
            c.circle(cx, pb + 22.5 * mm, 3.2 * mm, stroke=0, fill=1)
            c.setFillColor(SUNU_DARK)
            c.setFont(F_BOLD, 9)
            c.drawCentredString(cx, pb + 21.2 * mm, letter)
            c.setFillColor(colors.white)
            c.setFont(F_SEMI, 7.4)
            c.drawCentredString(cx, pb + 13.5 * mm, label.upper())
            self._chip(cx, pb + 4 * mm, score, w=min(34 * mm, pw - 9 * mm))
        # Toit : comportements observables et note SUNU Attitude
        rb = pb + ph
        c.setFillColor(colors.HexColor("#BDBDBD"))
        c.rect(x0 - 3 * mm, rb, (x1 - x0) + 6 * mm, 1.6 * mm, stroke=0, fill=1)
        c.setFillColor(SUNU_RED)
        path = c.beginPath()
        path.moveTo(x0 - 6 * mm, rb + 1.6 * mm)
        path.lineTo(W / 2, self.height - 1 * mm)
        path.lineTo(x1 + 6 * mm, rb + 1.6 * mm)
        path.close()
        c.drawPath(path, stroke=0, fill=1)
        c.setFillColor(colors.white)
        c.setFont(F_SEMI, 6.8)
        c.drawCentredString(W / 2, rb + 15 * mm, "COMPORTEMENTS OBSERVABLES — SUNU ATTITUDE")
        pct = to_pct(self.attitude)
        c.setFont(F_BOLD, 15)
        c.drawCentredString(W / 2, rb + 7.5 * mm, pct_txt(pct))
        c.setFont(F_REG, 7)
        line = np707_level(pct)
        if self.self_attitude is not None:
            line += f" · auto-évaluation {pct_txt(to_pct(self.self_attitude))}"
        c.drawCentredString(W / 2, rb + 3.6 * mm, line)


class AttitudeGauge(Flowable):
    """Jauge de la note SUNU Attitude sur la grille NP 707 (80 à 120 %), seuil à
    100 % ; point plein : entourage, anneau : auto-évaluation."""

    def __init__(self, others_pct, self_pct=None, width=CONTENT_W, height=34 * mm):
        super().__init__()
        self.others_pct, self.self_pct, self.width, self.height = others_pct, self_pct, width, height

    def wrap(self, *_a):
        return self.width, self.height

    def draw(self):
        c = self.canv
        x0, x1 = 6 * mm, self.width - 6 * mm
        y, h = 13 * mm, 8 * mm
        X = lambda v: x0 + (x1 - x0) * (v - 80) / 40
        for lo, hi, label, col in GRID_NP707:
            c.setFillColor(col)
            c.setStrokeColor(colors.white)
            c.setLineWidth(1.2)
            c.rect(X(lo), y, X(hi) - X(lo), h, stroke=1, fill=1)
            c.setFillColor(INK)
            c.setFont(F_SEMI, 7)
            c.drawCentredString((X(lo) + X(hi)) / 2, y - 4.5 * mm, label)
            c.setFillColor(INK2)
            c.setFont(F_REG, 6.6)
            c.drawCentredString(X(lo), y - 8.5 * mm, f"{lo} %")
        c.drawCentredString(X(120), y - 8.5 * mm, "120 %")
        # Seuil : 100 % = aligné aux attentes
        c.setStrokeColor(INK)
        c.setLineWidth(1.6)
        c.line(X(100), y - 1.5 * mm, X(100), y + h + 2.5 * mm)
        c.setFillColor(INK)
        c.setFont(F_SEMI, 6.8)
        c.drawCentredString(X(100), y + h + 3.5 * mm, "Seuil 100 % · aligné")
        for value, ring in ((self.others_pct, False), (self.self_pct, True)):
            if value is None:
                continue
            cx, cy = X(value), y + h / 2
            if ring:
                c.setStrokeColor(SELF_C)
                c.setFillColor(colors.white)
                c.setLineWidth(1.8)
                c.circle(cx, cy, 2.2 * mm, stroke=1, fill=1)
            else:
                c.setFillColor(OTHERS_C)
                c.setStrokeColor(colors.white)
                c.setLineWidth(1)
                c.circle(cx, cy, 2.5 * mm, stroke=1, fill=1)
        entries = [("Entourage", OTHERS_C, "dot")] + ([("Auto-évaluation", SELF_C, "ring")] if self.self_pct is not None else [])
        _legend(c, x1 - 62 * mm, self.height - 4 * mm, entries)


def build_sunu_report(company, campaign, subject, groups, history=None):
    shown = [g for g in groups if g["published"]]
    others = [g for g in shown if g["relation"] != "SELF"]
    if not shown:
        raise ReportError(
            f"{name_of(subject)} n'a encore reçu aucun avis 360° Feedback publiable sur la campagne « {campaign.name} » : le rapport n'aurait rien à présenter."
        )
    today = timezone.localdate()
    person = safe(name_of(subject))
    first = safe(subject.first_name or name_of(subject))
    n_obs = sum(g["count"] for g in groups if g["relation"] != "SELF")
    self_g = next((g for g in shown if g["relation"] == "SELF"), None)
    source = f"ID-PMC, 360° Feedback SUNU Attitude — {campaign.name} — {n_obs} observateur{'s' if n_obs > 1 else ''}"
    b = _make_builder(source, company)
    s = b.s
    team = subject.department.name if subject.department_id else ""
    role = " · ".join(p for p in (subject.position, team) if p)
    lab = lambda k: fw.group_by_key[k]["label"]
    principles = [g for g in fw.groups if g.get("principle")]
    values_g = fw.group_by_key["values"]

    # --- Mesures ---
    fam_others = {g["key"]: weighted(shown, lambda x, k=g["key"]: x["groups"][k]) for g in fw.groups}
    fam_self = {g["key"]: (self_g["groups"][g["key"]] if self_g else None) for g in fw.groups}
    item_others = {k: weighted(shown, lambda x, k=k: x["items"][k]) for k in fw.item_keys}
    item_self = {k: (self_g["items"][k] if self_g else None) for k in fw.item_keys}
    overall_others = weighted(shown, lambda x: x["overall"])
    overall_self = self_g["overall"] if self_g else None
    attitude = weighted(shown, _family_index)
    attitude_self = _family_index(self_g) if self_g else None
    pct, pct_self = to_pct(attitude), to_pct(attitude_self)
    cited_plus, cited_minus = {}, {}
    for g in others:
        for k, n in g["strengths"].items():
            cited_plus[k] = cited_plus.get(k, 0) + n
        for k, n in g["improvements"].items():
            cited_minus[k] = cited_minus.get(k, 0) + n
    rated = [(k, v) for k, v in item_others.items() if v is not None]
    top_items = sorted(rated, key=lambda kv: (-kv[1], -cited_plus.get(kv[0], 0)))[:3]
    score = {k: (5 - v) + 0.35 * cited_minus.get(k, 0) for k, v in rated}
    priorities, used = [], set()
    for k in sorted(score, key=lambda k: -score[k]):
        if fw.items[k][0] in used:
            continue
        priorities.append(k)
        used.add(fw.items[k][0])
        if len(priorities) == 3:
            break
    valued = [g["key"] for g in principles if fam_others[g["key"]] is not None]
    best = max(valued, key=lambda k: fam_others[k], default=None)
    worst = min(valued, key=lambda k: fam_others[k], default=None)

    cover_info = dict(
        label="RAPPORT INDIVIDUEL", kicker="360° FEEDBACK · SUNU ATTITUDE",
        eyebrow="LA MAISON SUNU : PRINCIPES CAP ET CINQ VALEURS",
        title="SUNU Attitude", emphasis=name_of(subject),
        subtitle=(f"{role} — " if role else "") + f"{company.name}, {campaign.name}",
        meta=[
            ("Observateurs", f"{n_obs} avis" + (" et une auto-évaluation" if self_g else "")),
            ("Période couverte", f"Du {fr_date(campaign.start_date)} au {fr_date(campaign.end_date)}"),
            ("Référentiel", f"3 principes CAP et 5 valeurs, {len(fw.item_keys)} comportements"),
            ("Date d'édition", fr_date(today)),
        ],
        classification="CONFIDENTIEL · USAGE PERSONNEL ET MANAGÉRIAL", screen="CAP",
    )
    b.add(Spacer(1, 1), NextPageTemplate("body"))

    # --- À propos ---
    b.h1_plain("À propos de ce rapport")
    b.p(f"Ce rapport restitue le 360° Feedback de <b>{person}</b> sur le référentiel de la <b>maison SUNU</b>. {first} s'est évalué(e), "
        f"et son entourage professionnel (manager, pairs, collaborateurs) a décrit ce qu'il observe au quotidien sur les "
        f"<b>principes CAP</b> (Collaboration, Autonomie, Performance) et les <b>cinq valeurs</b> du Groupe, soit {len(fw.item_keys)} comportements.")
    b.p("La note obtenue est traduite en <b>note SUNU Attitude</b> sur la grille de la note de pratique NP 707 (gestion des talents), "
        "de 80 à 120 %, où 100 % signifie « aligné aux attentes ».")
    rows = []
    for r in ("SELF", "MANAGER", "PEER", "REPORT"):
        g = next((x for x in groups if x["relation"] == r), None)
        status = "Aucune réponse" if g is None else "Présenté" if g["published"] else "Masqué — moins de 2 réponses, pour préserver l'anonymat"
        rows.append([para(f"<b>{RELATION_LABEL[r]}</b>", s["cell"]), para(str(g["count"] if g else 0), s["cell_center"]), para(status, s["cell"])])
    b.table("Participation par catégorie d'observateurs", ["Catégorie", "Réponses", "Traitement dans le rapport"], rows,
            [55 * mm, 25 * mm, CONTENT_W - 80 * mm], align=["left", "center", "left"])
    b.box("Comment lire ce rapport", [
        "<b>1.</b> La synthèse exécutive tient en une page : la maison SUNU porte vos scores étage par étage.",
        "<b>2.</b> La note SUNU Attitude situe le regard de votre entourage sur la grille NP 707.",
        "<b>3.</b> Les écarts entre votre regard et celui des autres sont souvent plus instructifs que les notes elles-mêmes.",
        "<b>4.</b> Terminez par le plan de développement : deux ou trois priorités suffisent.",
    ])
    b.toc()

    # --- Synthèse exécutive ---
    headline = (f"Note SUNU Attitude de <b>{pct_txt(pct)}</b> ({np707_level(pct).lower()})"
                + (f" ; principe le plus reconnu : <b>{safe(lab(best))}</b>" if best else "")
                + (f" ; principe à développer en priorité : <b>{safe(lab(worst))}</b>." if worst and worst != best else "."))
    b.h1("Synthèse exécutive", headline)
    tiles = [(pct_txt(pct), "Note SUNU Attitude de l'entourage")]
    if self_g:
        tiles.append((pct_txt(pct_self), "Note SUNU Attitude auto-évaluée"))
        tiles.append((f"{pct_self - pct:+d} pts" if None not in (pct, pct_self) else "–", "Écart auto-évaluation − entourage"))
    tiles.append((str(n_obs), "Observateurs, hors auto-évaluation"))
    b.kpis(tiles, color=SUNU_RED)
    b.figure_block(
        "La maison SUNU — scores de l'entourage, étage par étage",
        SunuHouse(attitude, [(g["letter"], g["label"], fam_others[g["key"]]) for g in principles],
                  [(l, item_others[k]) for k, l, _q in values_g["items"]], attitude_self),
        "note sur 5 et sa traduction sur la grille NP 707 ; au toit, la note SUNU Attitude (moyenne des trois principes et des valeurs)")
    left = [para("FORCES À CAPITALISER", ParagraphStyle("t1", parent=s["box_title"], textColor=POS))] + [
        para(f"<b>{safe(fw.label_of(k))}</b> — {fmt(v)}/5" + (f" · cité {cited_plus[k]} fois comme atout" if cited_plus.get(k) else ""), s["box_body"])
        for k, v in top_items]
    right = [para("PRIORITÉS DE DÉVELOPPEMENT", ParagraphStyle("t2", parent=s["box_title"], textColor=NEG))] + [
        para(f"<b>{safe(fw.label_of(k))}</b> — {fmt(item_others[k])}/5" + (f" · cité {cited_minus[k]} fois comme axe" if cited_minus.get(k) else ""), s["box_body"])
        for k in priorities]
    duo = Table([[left, right]], colWidths=[CONTENT_W / 2 - 2 * mm, CONTENT_W / 2 - 2 * mm])
    duo.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (0, 0), TINT_BLUE), ("BACKGROUND", (1, 0), (1, 0), colors.HexColor("#FDF0EE")),
        ("LINEABOVE", (0, 0), (0, 0), 2.2, POS), ("LINEABOVE", (1, 0), (1, 0), 2.2, NEG),
        ("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 9), ("RIGHTPADDING", (0, 0), (-1, -1), 9),
        ("TOPPADDING", (0, 0), (-1, -1), 7), ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
    ]))
    b.add(KeepTogether([duo]), Spacer(1, 8))

    # --- 1. Note SUNU Attitude ---
    above = pct is not None and pct >= 100
    b.h1("Note SUNU Attitude",
         f"{pct_txt(pct)} sur la grille NP 707 : le seuil de 100 % est " + ("<b>atteint</b>." if above else "<b>pas encore atteint</b>."))
    b.figure_block("Position sur la grille de la note de pratique NP 707", AttitudeGauge(pct, pct_self),
                   "1 à 5 traduit en 80 à 120 % : 3 (« moyen ») correspond à 100 % (« aligné aux attentes »)")
    rows = []
    for g in fw.groups:
        o = fam_others[g["key"]]
        rows.append([para(f"<b>{safe(g['label'])}</b>", s["cell"]), para(fmt(o), s["cell_center"]), para(pct_txt(to_pct(o)), s["cell_center"]),
                     para(np707_level(to_pct(o)), s["cell"]), para(pct_txt(to_pct(fam_self[g["key"]])) if self_g else "–", s["cell_center"])])
    rows.append([para("<b>SUNU Attitude</b>", s["cell"]), para(f"<b>{fmt(attitude)}</b>", s["cell_center"]), para(f"<b>{pct_txt(pct)}</b>", s["cell_center"]),
                 para(f"<b>{np707_level(pct)}</b>", s["cell"]), para(pct_txt(pct_self) if self_g else "–", s["cell_center"])])
    b.table("Détail par principe et pour les valeurs", ["", "Entourage /5", "Entourage %", "Niveau NP 707", "Auto-éval. %"], rows,
            [46 * mm, 24 * mm, 24 * mm, CONTENT_W - 118 * mm, 24 * mm], align=["left", "center", "center", "left", "center"])
    b.box("Dans la gestion des talents (NP 707)", [
        "La note SUNU Attitude est l'une des quatre dimensions de la gestion des talents, avec la performance, le potentiel et l'engagement.",
        "Une note supérieure ou égale à <b>100 %</b> est requise pour être classé <b>Diamant</b>, <b>Rubis</b> ou <b>Saphir</b> : la catégorie "
        "dépend ensuite de la position dans la Nine-box (performance × potentiel), mesurée par le contrat de performance et les questionnaires dédiés.",
        f"Pour {first} : " + ("la condition SUNU Attitude est <b>remplie</b> ; son nom apparaîtrait en rouge sur la Nine-box." if above
                              else "la condition SUNU Attitude n'est <b>pas remplie</b> à ce stade ; son nom apparaîtrait en noir sur la Nine-box."),
    ])

    # --- 2. Profil ---
    b.h1("Profil CAP et valeurs", "Plus une case est bleue, plus le comportement est reconnu ; plus elle est rouge, plus il est à développer.")
    columns = [(RELATION_LABEL[g["relation"]], f"{g['count']} avis") for g in shown] + ([("Entourage", "moyenne")] if others else [])
    heat_rows = [(fwm.SUNU.overall["label"], [g["overall"] for g in shown] + ([overall_others] if others else []))]
    heat_rows += [(g["label"], [x["groups"][g["key"]] for x in shown] + ([fam_others[g["key"]]] if others else [])) for g in fw.groups]
    b.figure_block("Carte de chaleur — principes CAP et valeurs par catégorie d'observateurs", HeatGrid(heat_rows, columns))
    b.add(HeatScale(), Spacer(1, 8))
    pair = [("o", "Entourage", OTHERS_C, "dot")] + ([("s", "Auto-évaluation", SELF_C, "ring")] if self_g else [])
    prof_rows = [(fwm.SUNU.overall["label"], {"o": overall_others, "s": overall_self})]
    prof_rows += [(g["label"], {"o": fam_others[g["key"]], "s": fam_self[g["key"]]}) for g in fw.groups]
    b.figure_block("Entourage et auto-évaluation", DotPlot(prof_rows, pair, value_key="o", bold_rows=[fwm.SUNU.overall["label"]]),
                   "moyennes hors « non observé » ; l'entourage regroupe manager, pairs et collaborateurs, pondérés par leur nombre d'avis")
    b.figure_block("Répartition des notes par catégorie d'observateurs",
                   StackedBars([(RELATION_LABEL[g["relation"]], g["count"], g["distribution"]) for g in shown], scale=fwm.QUALITY_SCALE),
                   "part de chaque niveau de l'échelle sur l'ensemble des comportements ; à droite, part des notes « bien » ou « excellent »")

    # --- 3. Regards croisés ---
    if self_g and others:
        pts = [(fw.label_of(k), item_self[k], item_others[k]) for k in fw.item_keys if None not in (item_self[k], item_others[k])]
        gaps = sorted([(k, item_self[k], item_others[k]) for k in fw.item_keys
                       if None not in (item_self[k], item_others[k]) and abs(item_self[k] - item_others[k]) >= GAP],
                      key=lambda g: -abs(g[1] - g[2]))
        over = sum(1 for g in gaps if g[1] > g[2])
        under = len(gaps) - over
        msg = (f"{over} comportement{'s' if over > 1 else ''} où {first} se voit plus fort(e) que son entourage, "
               f"{under} où l'entourage le (la) voit plus fort(e) qu'il (elle) ne le pense.") if gaps else \
              f"Le regard de {first} rejoint celui de son entourage : aucun écart d'un point ou plus."
        b.h1("Regards croisés", msg)
        if len(pts) >= 4:
            b.figure_block("Matrice des perceptions — les comportements situés par l'auto-évaluation et l'entourage", Quadrant(pts),
                           "chaque point est un comportement ; les axes se croisent sur les moyennes de la personne ; les plus éloignés du centre sont nommés")
        if gaps:
            rows = [(fw.label_of(k), {"o": o, "s": m}) for k, m, o in gaps[:12]]
            b.figure_block("Écarts d'au moins un point entre l'auto-évaluation et l'entourage", DotPlot(rows, pair, value_key="o"),
                           "le trait gris mesure l'écart ; anneau à droite du point : possible surestimation ; à gauche : force sous-estimée")

    # --- 4. Évolution ---
    hist = [(name, gs) for name, gs in (history or []) if any(g["published"] and g["relation"] != "SELF" for g in gs)]
    if hist:
        labels = [name for name, _g in hist] + [campaign.name]
        series_o = [weighted(gs, _family_index) for _n, gs in hist] + [attitude]
        series_s = [next((_family_index(g) for g in gs if g["relation"] == "SELF" and g["published"]), None) for _n, gs in hist] + [attitude_self]
        start = next((v for v in series_o if v is not None), None)
        msg = (f"Depuis « {safe(labels[0])} », la note SUNU Attitude passe de <b>{pct_txt(to_pct(start))}</b> à <b>{pct_txt(pct)}</b>."
               if start is not None else "L'évolution d'une campagne à l'autre.")
        b.h1("Évolution", msg)
        b.figure_block("Note moyenne d'une campagne à l'autre (sur 5)", Trend(labels, series_o, series_s),
                       "3 = 100 % sur la grille NP 707 ; trait plein : entourage ; tirets : auto-évaluation")
        fam_hist = [(g["label"], [weighted(gs, lambda x, k=g["key"]: x["groups"][k]) for _n, gs in hist] + [fam_others[g["key"]]]) for g in fw.groups]
        b.figure_block("Principes CAP et valeurs d'une campagne à l'autre — regard de l'entourage",
                       HeatGrid(fam_hist, [(l, "") for l in labels], bold_first=False))
        b.add(HeatScale())

    # --- 5. Analyse par principe ---
    b.h1("Analyse par principe", f"Chaque étage de la maison, comportement par comportement : les appuis de {first} et ses marges de progrès.")
    rel_series = [(g["relation"], RELATION_LABEL[g["relation"]], RELATION_COLOR[g["relation"]], "ring" if g["relation"] == "SELF" else "dot") for g in shown]
    for grp in fw.groups:
        keys = [k for k, _l, _q in grp["items"]]
        o = fam_others[grp["key"]]
        title = f"{grp['letter']} — {grp['label']}" if grp.get("principle") else grp["label"]
        b.h2(f"{title} — {fmt(o)}/5 · {pct_txt(to_pct(o))}", room=170 * mm)
        b.p(f"<b>{safe(grp['description'])}</b>" + (f" <i>« {safe(grp['proverb'][0])} » ({safe(grp['proverb'][1])})</i>" if grp.get("proverb") else ""))
        b.add(Radar([fw.label_of(k) for k in keys], [(g["relation"], [g["items"][k] for k in keys]) for g in shown]), Spacer(1, 2))
        rows = [(fw.label_of(k), {**{g["relation"]: g["items"][k] for g in shown}, "avg": item_others[k]}) for k in keys]
        b.figure_block(f"{grp['label']} — notes par comportement et par catégorie d'observateurs", DotPlot(rows, rel_series, value_key="avg"))

    # --- 6. Atouts et axes ---
    if cited_plus or cited_minus:
        tp = max(cited_plus.items(), key=lambda kv: kv[1], default=(None, 0))
        tm = max(cited_minus.items(), key=lambda kv: kv[1], default=(None, 0))
        msg = " ; ".join(x for x in (
            f"atout le plus cité : <b>{safe(fw.label_of(tp[0]))}</b> ({tp[1]} fois)" if tp[0] else "",
            f"axe d'amélioration le plus cité : <b>{safe(fw.label_of(tm[0]))}</b> ({tm[1]} fois)" if tm[0] else "") if x)
        b.h1("Atouts et axes d'amélioration", msg[0].upper() + msg[1:] + ".")
        keys = sorted(set(cited_plus) | set(cited_minus), key=lambda k: -(cited_plus.get(k, 0) + cited_minus.get(k, 0)))[:16]
        keys.sort(key=lambda k: (cited_minus.get(k, 0) - cited_plus.get(k, 0), fw.label_of(k)))
        b.figure_block(f"Les {fwm.PICKS} atouts et les {fwm.PICKS} axes désignés par chaque observateur",
                       DivergingBars([(fw.label_of(k), cited_plus.get(k, 0), cited_minus.get(k, 0)) for k in keys]),
                       "comportements les plus cités par l'entourage, hors auto-évaluation")
        if self_g:
            b.p(f"<b>Choix de {first}</b> — atouts : " + ", ".join(safe(fw.label_of(k)) for k in self_g["strengths"]) +
                " ; axes : " + ", ".join(safe(fw.label_of(k)) for k in self_g["improvements"]) + ".", "small")

    # --- 7. Verbatims ---
    b.h1("Verbatims", "Les commentaires sont reproduits tels que rédigés ; leur ordre ne reflète pas leur importance.")
    any_text = False
    for key, (title, _hint) in fwm.SUNU_QUESTIONS.items():
        entries = [(g["relation"], c[key].strip()) for g in shown for c in g.get("comments", []) if (c.get(key) or "").strip()]
        if not entries:
            continue
        any_text = True
        b.h2(title, room=40 * mm)
        for rel, text in entries:
            b.quote(text, RELATION_LABEL[rel], color=RELATION_COLOR[rel])
    if not any_text:
        b.p("Aucun commentaire n'a été rédigé.", "small_grey")

    # --- 8. Plan de développement ---
    b.h1("Plan de développement", "Trois priorités, chacune déclinée selon le principe 70-20-10 : l'expérience, l'accompagnement, la formation.")
    plan_rows = []
    for k in priorities:
        exp, coach, train = DEVELOPMENT[fw.items[k][0]]
        plan_rows.append([
            para(f"<b>{safe(fw.label_of(k))}</b><br/><font color='#666666' size='7'>{safe(lab(fw.items[k][0]))} · {fmt(item_others[k])}/5</font>", s["cell"]),
            para(safe(exp), s["cell"]), para(safe(coach), s["cell"]), para(safe(train), s["cell"]),
        ])
    if plan_rows:
        b.table("Pistes d'action recommandées", ["Priorité", "70 % — en situation de travail", "20 % — avec les autres", "10 % — formation"],
                plan_rows, [38 * mm] + [(CONTENT_W - 38 * mm) / 3] * 3, note="pistes indicatives, à reprendre dans le Plan de Développement Individuel (NP 707)")
    for i in range(1, 4):
        title = fw.label_of(priorities[i - 1]) if i <= len(priorities) else f"Domaine {i}"
        zone = Table(
            [[para(f"<b>Priorité {i} — {safe(title)}</b>", ParagraphStyle("zt", parent=s["h3"], textColor=colors.white, spaceBefore=0, spaceAfter=0))],
             [para("<b>Objectif visé</b> (observable, daté)", s["small_grey"])], [""],
             [para("<b>Actions à trois mois</b>", s["small_grey"])], [""],
             [para("<b>Actions à un an</b>", s["small_grey"])], [""],
             [para("<b>Soutien attendu et indicateur de réussite</b>", s["small_grey"])], [""]],
            colWidths=[CONTENT_W], rowHeights=[8 * mm, 5.5 * mm, 13 * mm, 5.5 * mm, 13 * mm, 5.5 * mm, 13 * mm, 5.5 * mm, 11 * mm],
        )
        zone.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), SUNU_DARK), ("BOX", (0, 0), (-1, -1), 0.6, AXIS),
            ("LINEBELOW", (0, 2), (-1, 2), 0.4, GRID), ("LINEBELOW", (0, 4), (-1, 4), 0.4, GRID), ("LINEBELOW", (0, 6), (-1, 6), 0.4, GRID),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LEFTPADDING", (0, 0), (-1, -1), 8),
        ]))
        b.add(KeepTogether([zone]), Spacer(1, 7))

    # --- Annexe ---
    b.h1_plain("Annexe — méthodologie, grille NP 707 et référentiel")
    b.p("<b>Échelle.</b> " + " · ".join(f"{'–' if v == 0 else v} = {l.lower()}" for v, l, _h in fwm.QUALITY_SCALE) + ".")
    b.p("<b>Calculs.</b> Pour chaque catégorie, la note d'un comportement est la moyenne des observateurs qui l'ont noté ; les réponses "
        "« non observé » sont exclues. La note d'un principe (ou des valeurs) est la moyenne de ses comportements ; la note SUNU Attitude est "
        "la moyenne des trois principes CAP et des valeurs. L'« entourage » regroupe manager, pairs et collaborateurs, pondérés par leur nombre "
        "d'avis. Les avis des pairs et des collaborateurs ne sont présentés qu'à partir de deux réponses.")
    b.p("<b>Traduction en pourcentage.</b> Note % = 100 + (note sur 5 − 3) × 10, bornée entre 80 et 120 % : 1 = 80 %, 2 = 90 %, "
        "3 = 100 %, 4 = 110 %, 5 = 120 %.")
    b.table("Grille de la note de pratique NP 707 (§ 5.2.3)", ["Note", "Niveau SUNU Attitude"],
            [[para("[80 – 90 [", s["cell"]), para("Faible", s["cell"])],
             [para("[90 – 100 [", s["cell"]), para("À renforcer", s["cell"])],
             [para("100", s["cell"]), para("Alignée aux attentes", s["cell"])],
             [para("] 100 – 110 ]", s["cell"]), para("Au-delà des attentes", s["cell"])],
             [para("] 110 – 120 ]", s["cell"]), para("Excellent", s["cell"])]],
            [40 * mm, CONTENT_W - 40 * mm])
    for grp in fw.groups:
        rows = [[para(f"<b>{safe(l)}</b>", s["cell"]), para(safe(q), s["cell"])] for _k, l, q in grp["items"]]
        b.table(f"{grp['label']} — {grp['description']}", ["Comportement", "Ce qui est observé"], rows, [52 * mm, CONTENT_W - 52 * mm])

    return b.render(
        title=f"360° Feedback SUNU Attitude — {name_of(subject)}",
        subject=f"{company.name} · {campaign.name}",
        header_left=f"SUNU Attitude · {name_of(subject)}",
        header_right=f"{company.name} · {campaign.name}",
        classification="CONFIDENTIEL",
        cover_info=cover_info,
    )
