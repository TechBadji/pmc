"""
Rapport PDF individuel du 360° Feedback.

Plan :
  1. Introduction : objectifs du 360°, usage du rapport, précautions de lecture.
  2. Résumé : répartition des notes de chaque catégorie d'observateurs (anneaux).
  3. Analyse de la performance générale : note de chaque famille par catégorie.
  4. Synthèse : comportements les mieux et les moins bien notés par l'entourage,
     écarts entre l'auto-évaluation et le regard des autres (angles morts,
     forces sous-estimées).
  5. Analyse par famille : radar et tableau détaillé des comportements.
  6. Atouts et axes d'amélioration désignés par les observateurs.
  7. Commentaires (points forts, pistes d'amélioration, autres).
  8. Plan de développement personnel, à remplir.

Les avis des pairs et des collaborateurs directs ne sont repris qu'à partir de
deux avis par catégorie (voir `views.feedback_groups`) : en dessous, la
catégorie est signalée comme masquée.
"""
import math
from datetime import date

from django.utils import timezone
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.platypus import CondPageBreak, Flowable, KeepTogether, NextPageTemplate, Spacer, Table, TableStyle

from . import feedback360_framework as fw
from .feedforward_report import (
    CONTENT_W, F_BOLD, F_REG, F_SEMI, GREY, LIGHT, NAVY, ORANGE, RULE, TEAL, TEXT, TINT_ORANGE, TINT_TEAL,
    Builder, ReportError, fr_date, name_of, para, safe, slug,
)

RELATION_LABEL = {"SELF": "Auto-évaluation", "REPORT": "Collaborateurs", "PEER": "Pairs", "MANAGER": "Manager"}
RELATION_COLOR = {
    "SELF": colors.HexColor("#5F9EA0"),
    "REPORT": colors.HexColor("#D9599B"),
    "PEER": colors.HexColor("#C9A04C"),
    "MANAGER": colors.HexColor("#4A86C8"),
}
SCORE_COLOR = {
    0: colors.HexColor("#CFCBD2"),
    1: colors.HexColor("#C62828"),
    2: colors.HexColor("#F0883E"),
    3: colors.HexColor("#E3CF3F"),
    4: colors.HexColor("#6CD46C"),
    5: colors.HexColor("#169B48"),
}
SCALE_TEXT = [f"<b>{'–' if v == 0 else v}</b> = {label.lower()} ({hint[0].lower() + hint[1:]})" for v, label, hint in fw.SCALE]
GAP = 1.0  # écart (en points) entre l'auto-évaluation et l'entourage jugé significatif


def fmt(value):
    return "–" if value is None else f"{value:.1f}".replace(".", ",")


def score_color(value):
    return SCORE_COLOR[0] if value is None else SCORE_COLOR[max(1, min(5, int(round(value))))]


class ScoreChip(Flowable):
    """Pastille colorée portant une note moyenne."""

    def __init__(self, value, width=13 * mm, height=5.2 * mm):
        super().__init__()
        self.value, self.width, self.height = value, width, height

    def wrap(self, *_args):
        return self.width, self.height

    def draw(self):
        c = self.canv
        c.setFillColor(score_color(self.value))
        c.roundRect(0, 0, self.width, self.height, 1.3 * mm, stroke=0, fill=1)
        dark = self.value is not None and round(self.value) in (3, 4)
        c.setFillColor(TEXT if (dark or self.value is None) else colors.white)
        c.setFont(F_BOLD, 8.5)
        c.drawCentredString(self.width / 2, 1.55 * mm, fmt(self.value))


class Donut(Flowable):
    """Anneau de répartition des notes d'une catégorie, avec sa légende."""

    def __init__(self, label, distribution, count, width=CONTENT_W / 2, height=46 * mm):
        super().__init__()
        self.label, self.distribution, self.count = label, distribution, count
        self.width, self.height = width, height

    def wrap(self, *_args):
        return self.width, self.height

    def draw(self):
        c = self.canv
        total = sum(self.distribution) or 1
        r, cx, cy = 18 * mm, 21 * mm, self.height / 2
        start = 90
        for value in (0, 1, 2, 3, 4, 5):
            n = self.distribution[value]
            if not n:
                continue
            extent = -360 * n / total
            c.setFillColor(SCORE_COLOR[value])
            c.setStrokeColor(colors.white)
            c.setLineWidth(0.8)
            c.wedge(cx - r, cy - r, cx + r, cy + r, start, extent, stroke=1, fill=1)
            start += extent
        c.setFillColor(colors.white)
        c.circle(cx, cy, r * 0.68, stroke=0, fill=1)
        c.setFillColor(NAVY)
        c.setFont(F_BOLD, 8.5)
        c.drawCentredString(cx, cy + 0.6 * mm, self.label)
        c.setFont(F_REG, 7)
        c.setFillColor(GREY)
        c.drawCentredString(cx, cy - 3.4 * mm, f"{self.count} avis")
        x, y = cx + r + 6 * mm, cy + 13 * mm
        for value in (0, 1, 2, 3, 4, 5):
            n = self.distribution[value]
            c.setFillColor(SCORE_COLOR[value])
            c.rect(x, y, 3 * mm, 3 * mm, stroke=0, fill=1)
            c.setFillColor(TEXT)
            c.setFont(F_REG, 7.2)
            share = round(100 * n / total)
            c.drawString(x + 4.5 * mm, y + 0.6 * mm, f"{fw.SCALE[value][1]} — {share} %")
            y -= 5 * mm


class Radar(Flowable):
    """Radar d'une famille : un axe par comportement, un polygone par catégorie
    d'observateurs ; le centre vaut « non observé »."""

    def __init__(self, labels, series, width=CONTENT_W, height=88 * mm):
        super().__init__()
        self.labels, self.series = labels, series  # series : [(relation, [valeurs ou None])]
        self.width, self.height = width, height

    def wrap(self, *_args):
        return self.width, self.height

    def _point(self, i, value, cx, cy, r):
        n = len(self.labels)
        angle = math.pi / 2 - 2 * math.pi * i / n
        # Le centre (rayon 0) vaut « non observé » ; 1 à 5 occupent les anneaux 1 à 5 sur 6.
        rr = r * (value + 1) / 6 if value else 0
        return cx + rr * math.cos(angle), cy + rr * math.sin(angle)

    def draw(self):
        c = self.canv
        n = len(self.labels)
        cx, cy, r = self.width / 2 - 14 * mm, self.height / 2, 32 * mm
        c.setStrokeColor(RULE)
        c.setLineWidth(0.5)
        for ring in range(1, 7):
            rr = r * ring / 6
            pts = [(cx + rr * math.cos(math.pi / 2 - 2 * math.pi * i / n), cy + rr * math.sin(math.pi / 2 - 2 * math.pi * i / n)) for i in range(n)]
            path = c.beginPath()
            path.moveTo(*pts[0])
            for p in pts[1:]:
                path.lineTo(*p)
            path.close()
            c.drawPath(path, stroke=1, fill=0)
        for i in range(n):
            x, y = self._point(i, 5, cx, cy, r)
            c.line(cx, cy, x, y)
        c.setFont(F_REG, 6.5)
        c.setFillColor(GREY)
        for v in range(1, 6):
            c.drawString(cx + 1 * mm, cy + r * (v + 1) / 6 - 1 * mm, str(v))
        for rel, values in self.series:
            color = RELATION_COLOR[rel]
            pts = [self._point(i, v, cx, cy, r) for i, v in enumerate(values)]
            c.saveState()
            c.setFillColor(color, alpha=0.12)
            c.setStrokeColor(color)
            c.setLineWidth(1.3)
            path = c.beginPath()
            path.moveTo(*pts[0])
            for p in pts[1:]:
                path.lineTo(*p)
            path.close()
            c.drawPath(path, stroke=1, fill=1)
            c.setFillColor(color)
            for p in pts:
                c.circle(p[0], p[1], 0.9 * mm, stroke=0, fill=1)
            c.restoreState()
        c.setFont(F_SEMI, 7.5)
        c.setFillColor(NAVY)
        for i, label in enumerate(self.labels):
            angle = math.pi / 2 - 2 * math.pi * i / n
            x, y = cx + (r + 5 * mm) * math.cos(angle), cy + (r + 5 * mm) * math.sin(angle)
            if abs(math.cos(angle)) < 0.2:
                c.drawCentredString(x, y + (1 * mm if math.sin(angle) > 0 else -3 * mm), label)
            elif math.cos(angle) > 0:
                c.drawString(x, y - 1 * mm, label)
            else:
                c.drawRightString(x, y - 1 * mm, label)
        x, y = self.width - 34 * mm, self.height - 10 * mm
        for rel, _values in self.series:
            c.setFillColor(RELATION_COLOR[rel])
            c.circle(x, y + 1.2 * mm, 1.5 * mm, stroke=0, fill=1)
            c.setFillColor(TEXT)
            c.setFont(F_REG, 7.5)
            c.drawString(x + 3.5 * mm, y, RELATION_LABEL[rel])
            y -= 5 * mm


def _others_mean(groups, getter):
    """Moyenne de l'entourage (toutes catégories hors auto-évaluation), pondérée par le nombre d'avis."""
    total, weight = 0.0, 0
    for g in groups:
        if g["relation"] == "SELF" or not g["published"]:
            continue
        v = getter(g)
        if v is not None:
            total += v * g["count"]
            weight += g["count"]
    return round(total / weight, 2) if weight else None


def build_feedback_report(company, campaign, subject, groups):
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
    source = f"ID-PMC, 360° Feedback — {campaign.name} — {n_obs} observateur{'s' if n_obs > 1 else ''}, édition du {fr_date(today)}"
    b = Builder(source, company=company)
    s = b.s
    team = subject.department.name if subject.department_id else ""
    role = " · ".join(p for p in (subject.position, team) if p)
    self_g = next((g for g in shown if g["relation"] == "SELF"), None)
    cover_info = dict(
        label="RAPPORT INDIVIDUEL", kicker="360° FEEDBACK",
        eyebrow="COMMENT MES COMPÉTENCES SONT PERÇUES PAR MON ENTOURAGE",
        title="360° Feedback", emphasis=name_of(subject),
        subtitle=(f"{role} — " if role else "") + f"{company.name}, {campaign.name}",
        meta=[
            ("Observateurs", f"{n_obs} avis" + (" et une auto-évaluation" if self_g else "")),
            ("Période couverte", f"Du {fr_date(campaign.start_date)} au {fr_date(campaign.end_date)}"),
            ("Référentiel", f"{len(fw.GROUPS)} familles, {len(fw.ITEM_KEYS)} comportements"),
            ("Date d'édition", fr_date(today)),
        ],
        classification="CONFIDENTIEL · USAGE PERSONNEL ET MANAGÉRIAL",
    )
    b.add(Spacer(1, 1), NextPageTemplate("body"))

    # -- Introduction ------------------------------------------------------------
    b.h1_plain("Introduction")
    b.p(f"Ce rapport présente les résultats du 360° Feedback de <b>{person}</b>. Le 360° analyse les compétences professionnelles "
        "à partir de regards croisés : la personne s'évalue elle-même, puis son manager, ses pairs et ses collaborateurs "
        f"décrivent ce qu'ils observent au quotidien, sur {len(fw.ITEM_KEYS)} comportements regroupés en {len(fw.GROUPS)} familles.")
    b.h2("Ce que permet le 360°")
    b.bullets([
        f"Prendre conscience de la façon dont les compétences de {first} sont perçues par les autres.",
        "Identifier ses points forts et la manière de s'appuyer dessus.",
        "Cibler les axes d'amélioration qui lui permettraient de gagner en efficacité.",
        "Bâtir un plan de développement personnel fondé sur des besoins identifiés.",
    ])
    b.h2("Comment utiliser ce rapport")
    b.p(f"Ce rapport est un support de réflexion et de dialogue. Il sert à approfondir l'échange entre {first} et son manager, ou "
        "avec un accompagnant, sur ses compétences professionnelles et son développement.")
    b.box("Précautions de lecture", [
        "• Le 360° est un outil de connaissance de soi et de développement, plus qu'une évaluation au sens classique.",
        "• Les notes traduisent la perception de chaque observateur : plus les observateurs sont nombreux et variés, plus la lecture est fiable.",
        "• Les résultats se lisent au regard des exigences du poste et du contexte de travail.",
        "• Pour préserver l'anonymat, les avis des pairs et des collaborateurs ne sont présentés qu'à partir de deux réponses par catégorie.",
        "• Ce rapport est confidentiel : il ne doit pas être communiqué à un tiers sans l'accord de la personne évaluée.",
    ], tint=TINT_ORANGE, color=ORANGE)
    hidden = [g for g in groups if not g["published"]]
    if hidden:
        b.p("<b>Catégories masquées :</b> " + ", ".join(f"{RELATION_LABEL[g['relation']]} ({g['count']} avis)" for g in hidden)
            + " — moins de deux réponses, leur détail n'est pas présenté.", "small_grey")
    b.toc()

    # -- Résumé ----------------------------------------------------------------
    b.h1("Résumé", f"Répartition des notes attribuées à {person} par chaque catégorie d'observateurs, tous comportements confondus.")
    donuts = [Donut(RELATION_LABEL[g["relation"]], g["distribution"], g["count"]) for g in shown]
    rows = [donuts[i:i + 2] + [""] * (2 - len(donuts[i:i + 2])) for i in range(0, len(donuts), 2)]
    grid = Table(rows, colWidths=[CONTENT_W / 2] * 2)
    grid.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 6)]))
    b.figure_block("Répartition des notes par catégorie d'observateurs", grid, "part de chaque niveau de l'échelle sur l'ensemble des réponses")
    overall_others = _others_mean(shown, lambda g: g["overall"])
    tiles = [(fmt(overall_others), "Performance générale, vue par l'entourage (sur 5)")]
    if self_g:
        tiles.append((fmt(self_g["overall"]), "Performance générale, auto-évaluation (sur 5)"))
    tiles.append((str(n_obs), "Observateurs (hors auto-évaluation)"))
    b.kpis(tiles, color=TEAL)

    # -- Performance générale ----------------------------------------------------------
    b.h1("Analyse de la performance générale",
         "Note moyenne de chaque famille de compétences, par catégorie d'observateurs : les familles où la personne excelle et celles à développer.")
    b.p("Échelle utilisée :")
    for line in SCALE_TEXT:
        b.p(line, "body_tight")
    b.p("Pour une catégorie de plusieurs observateurs, la moyenne de leurs notes est présentée ; les réponses « non observé » n'entrent pas "
        "dans la moyenne, et « – » s'affiche lorsque toute la catégorie a répondu « non observé ».", "small_grey")
    b.add(Spacer(1, 6))
    header = ["Compétence", "Description"] + [RELATION_LABEL[g["relation"]] for g in shown]
    rel_w = 22 * mm
    widths = [40 * mm, CONTENT_W - 40 * mm - rel_w * len(shown)] + [rel_w] * len(shown)
    body = [[para("<b>Performance générale</b>", s["cell"]), para("Performance générale au cours des six derniers mois.", s["cell"])]
            + [ScoreChip(g["overall"]) for g in shown]]
    for grp in fw.GROUPS:
        body.append([para(f"<b>{safe(grp['label'])}</b>", s["cell"]), para(safe(grp["description"]), s["cell"])]
                    + [ScoreChip(g["groups"][grp["key"]]) for g in shown])
    b.table("Performance générale et familles de compétences", header, body, widths, align=["left", "left"] + ["center"] * len(shown))

    # -- Synthèse : forces, axes, écarts -------------------------------------------------
    if others:
        b.h1("Synthèse des regards", "Les comportements les plus et les moins reconnus par l'entourage, et les écarts avec l'auto-évaluation.")
        ranked = [(k, _others_mean(others, lambda g, k=k: g["items"][k])) for k in fw.ITEM_KEYS]
        ranked = [(k, v) for k, v in ranked if v is not None]
        ranked.sort(key=lambda kv: -kv[1])
        def rank_table(title, items):
            rows = [[para(safe(fw.label_of(k)), s["cell_bold"]), para(safe(fw.GROUP_BY_KEY[fw.ITEMS[k][0]]["label"]), s["cell"]), ScoreChip(v)] for k, v in items]
            b.table(title, ["Comportement", "Famille", "Entourage"], rows, [60 * mm, CONTENT_W - 60 * mm - 22 * mm, 22 * mm], align=["left", "left", "center"])
        rank_table("Les cinq comportements les mieux notés par l'entourage", ranked[:5])
        rank_table("Les cinq comportements les moins bien notés par l'entourage", list(reversed(ranked[-5:])))
        if self_g:
            gaps = []
            for k, v in ranked:
                mine = self_g["items"][k]
                if mine is not None and abs(mine - v) >= GAP:
                    gaps.append((k, mine, v))
            over = sorted([g for g in gaps if g[1] > g[2]], key=lambda g: g[2] - g[1])
            under = sorted([g for g in gaps if g[1] < g[2]], key=lambda g: g[1] - g[2])
            b.h2("Écarts entre l'auto-évaluation et l'entourage")
            b.p(f"Un écart d'au moins {fmt(GAP)} point entre la note que {first} s'attribue et celle de son entourage mérite d'être "
                "discuté : il signale une perception différente du même comportement.")
            def gap_rows(items):
                return [[para(safe(fw.label_of(k)), s["cell_bold"]), ScoreChip(m), ScoreChip(o), para(("+" if m - o > 0 else "") + fmt(m - o), s["cell_center"])] for k, m, o in items]
            gw = [CONTENT_W - 3 * 26 * mm, 26 * mm, 26 * mm, 26 * mm]
            if over:
                b.table("Angles morts possibles — la personne se note plus haut que son entourage",
                        ["Comportement", "Auto-évaluation", "Entourage", "Écart"], gap_rows(over), gw, align=["left", "center", "center", "center"])
            if under:
                b.table("Forces sous-estimées — l'entourage note plus haut que la personne",
                        ["Comportement", "Auto-évaluation", "Entourage", "Écart"], gap_rows(under), gw, align=["left", "center", "center", "center"])
            if not over and not under:
                b.box("Perceptions alignées", f"Aucun comportement ne présente d'écart d'au moins {fmt(GAP)} point : {first} se perçoit comme son entourage la perçoit.",
                      tint=TINT_TEAL, color=TEAL)

    # -- Analyse par famille -------------------------------------------------------
    b.h1("Analyse par groupe de compétences", f"Le détail de chaque famille, comportement par comportement, pour approfondir l'échange sur la performance de {first}.")
    b.box("Comment interpréter cette section", [
        f"• Un comportement « non observé » ne signifie pas que {first} ne le maîtrise pas, mais que l'observateur n'a pas eu l'occasion de le voir.",
        "• Repérez les comportements sur lesquels les catégories d'observateurs divergent : ce sont les meilleurs sujets de discussion.",
        f"• Face à une note basse, aidez {first} à comprendre ce qui l'explique avant de décider d'un plan d'action.",
    ])
    for grp in fw.GROUPS:
        b.h2(grp["label"], room=165 * mm)
        b.p(f"<b>{safe(grp['description'])}</b>")
        keys = [k for k, _l, _q in grp["items"]]
        series = [(g["relation"], [g["items"][k] for k in keys]) for g in shown]
        b.add(Radar([fw.label_of(k) for k in keys], series), Spacer(1, 4))
        header = ["Comportement", "Description"] + [RELATION_LABEL[g["relation"]] for g in shown]
        rows = [[para(f"<b>{safe(label)}</b>", s["cell"]), para(safe(question), s["cell"])] + [ScoreChip(g["items"][k]) for g in shown]
                for k, label, question in grp["items"]]
        b.table(grp["label"], header, rows, widths, align=["left", "left"] + ["center"] * len(shown))

    # -- Atouts et axes ------------------------------------------------------------
    b.h1("Compétences clés et rétroactions",
         f"Chaque observateur a désigné les {fw.PICKS} atouts et les {fw.PICKS} axes d'amélioration qui lui semblent les plus marquants.")
    for field, title, color, lead in (
        ("strengths", "Principaux atouts", TEAL, f"Ce que l'entourage de {first} considère comme ses forces."),
        ("improvements", "Axes d'amélioration", ORANGE, f"Ce que l'entourage de {first} considère comme ses principaux domaines de progrès."),
    ):
        b.h2(title, room=80 * mm)
        b.p(lead)
        totals = {}
        for g in others:
            for k, n in g[field].items():
                totals[k] = totals.get(k, 0) + n
        if totals:
            from .feedforward_report import BarList

            items = sorted(totals.items(), key=lambda kv: (-kv[1], fw.label_of(kv[0])))[:10]
            bars = BarList([(fw.label_of(k), n, f"{n} citation{'s' if n > 1 else ''}") for k, n in items], color=color, label_width=62 * mm)
            b.figure_block(f"{title} — citations de l'entourage", bars, "nombre d'observateurs ayant cité le comportement")
        for g in shown:
            cited = sorted(g[field].items(), key=lambda kv: (-kv[1], fw.label_of(kv[0])))
            text = ", ".join(f"{safe(fw.label_of(k))}{f' ({n})' if n > 1 else ''}" for k, n in cited) or "Aucune réponse donnée"
            b.add(KeepTogether([para(f"<b>{RELATION_LABEL[g['relation']]}</b>", s["h3"]), para(text, s["body"])]))

    # -- Commentaires ---------------------------------------------------------------
    b.h1("Commentaires — partie qualitative",
         "Les commentaires sont reproduits tels que les observateurs les ont rédigés ; leur ordre ne reflète pas leur importance.")
    b.p("Pour en tirer le meilleur parti, lisez-les en regard des notes présentées dans les sections précédentes.", "small_grey")
    for key, title in (("text_a", "Commentaires positifs"), ("text_b", "Pistes d'amélioration"), ("text_c", "Autres commentaires")):
        b.h2(title, room=50 * mm)
        for g in shown:
            texts = [c[key].strip() for c in g.get("comments", []) if (c.get(key) or "").strip()]
            b.add(para(f"<b>{RELATION_LABEL[g['relation']]}</b>", s["h3"]))
            if texts:
                b.bullets([safe(t) for t in texts], color=RELATION_COLOR[g["relation"]])
            else:
                b.p("Aucune réponse donnée", "small_grey")

    # -- Plan de développement ----------------------------------------------------
    b.h1("Plan de développement personnel", "Un plan d'action clair, centré sur les domaines qui comptent le plus.")
    b.bullets([
        "Choisissez trois domaines à améliorer, en vous aidant du résumé et des résultats détaillés.",
        "Pour chaque domaine, fixez un objectif précis et observable.",
        "Listez les actions concrètes qui vous y mèneront, à court terme (trois mois) et à long terme (un an).",
    ])
    totals = {}
    for g in others:
        for k, n in g["improvements"].items():
            totals[k] = totals.get(k, 0) + n
    suggested = [fw.label_of(k) for k, _n in sorted(totals.items(), key=lambda kv: -kv[1])[:3]]
    if suggested:
        b.p("<b>Pistes suggérées par l'entourage :</b> " + ", ".join(safe(x) for x in suggested) + ".")
    for i in range(1, 4):
        zone = Table(
            [[para(f"<b>Domaine de progrès {i}</b>", s["h3"])], [""], [para("<b>Objectif</b>", s["cell"])], [""],
             [para("<b>Plan d'action à court terme (trois prochains mois)</b>", s["cell"])], [""],
             [para("<b>Plan d'action à long terme (prochaine année)</b>", s["cell"])], [""]],
            colWidths=[CONTENT_W - 30 * mm], rowHeights=[8 * mm, 10 * mm, 6 * mm, 22 * mm, 6 * mm, 22 * mm, 6 * mm, 22 * mm],
        )
        zone.setStyle(TableStyle([
            ("BOX", (0, 0), (-1, -1), 1, NAVY),
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#E3E9F2")),
            ("BACKGROUND", (0, 2), (-1, 2), LIGHT), ("BACKGROUND", (0, 4), (-1, 4), LIGHT), ("BACKGROUND", (0, 6), (-1, 6), LIGHT),
            ("LINEBELOW", (0, 0), (-1, -2), 0.5, RULE),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ]))
        zone.hAlign = "CENTER"
        b.add(KeepTogether([zone]), Spacer(1, 10))

    return b.render(
        title=f"360° Feedback — {name_of(subject)}",
        subject=f"{company.name} · {campaign.name}",
        header_left=f"360° Feedback · {name_of(subject)}",
        header_right=f"{company.name} · {campaign.name}",
        classification="CONFIDENTIEL",
        cover_info=cover_info,
    )


def feedback_report_filename(company, campaign, subject):
    return "_".join([slug(company.name), "360-Feedback", slug(name_of(subject)), slug(campaign.name)]) + ".pdf"
