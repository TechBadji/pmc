"""
Rapport PDF individuel du 360° Feedback, mis en page à la manière des grands
cabinets : chaque section s'ouvre sur un titre qui énonce le constat, et chaque
constat est porté par une figure.

  Synthèse exécutive : message clé, indicateurs, profil des familles (entourage
  et auto-évaluation), forces à capitaliser, priorités de développement.
  1. Profil de compétences : carte de chaleur familles × observateurs,
     répartition des notes.
  2. Regards croisés : matrice des perceptions (quatre quadrants) et écarts.
  3. Évolution : tendance sur les campagnes précédentes, s'il y en a.
  4. Analyse détaillée : radar et graphique de points par famille.
  5. Atouts et axes d'amélioration désignés (barres opposées).
  6. Verbatims.
  7. Plan de développement (70-20-10) et fiches à remplir.
  Annexe : méthodologie et référentiel.

Couleurs (contrôlées avec le skill dataviz) : chaque catégorie d'observateurs
a une teinte fixe ; « entourage » et « auto-évaluation » se distinguent aussi
par la forme (point plein, anneau) ; les notes suivent une échelle divergente
rouge ↔ bleu autour d'un gris neutre à 3.
"""
import math

from django.utils import timezone
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.platypus import CondPageBreak, Flowable, KeepTogether, NextPageTemplate, Spacer, Table, TableStyle

from . import feedback360_framework as fw
from .feedforward_report import CONTENT_W, F_BOLD, F_REG, F_SEMI, NAVY, TINT_BLUE, Builder, ReportError, fr_date, name_of, para, safe, slug

# --- Charte des figures -------------------------------------------------------
INK = colors.HexColor("#191919")
INK2 = colors.HexColor("#666666")
GRID = colors.HexColor("#E7E7E7")
AXIS = colors.HexColor("#C2C2C2")
NEUTRAL = colors.HexColor("#EFEFEF")
OTHERS_C = colors.HexColor("#257DE0")
SELF_C = colors.HexColor("#F47230")
POS = colors.HexColor("#2370CD")
NEG = colors.HexColor("#DC3C3D")

RELATION_LABEL = {"SELF": "Auto-évaluation", "REPORT": "Collaborateurs", "PEER": "Pairs", "MANAGER": "Manager"}
RELATION_COLOR = {
    "MANAGER": colors.HexColor("#257DE0"),
    "PEER": colors.HexColor("#00B894"),
    "REPORT": colors.HexColor("#6A4CE2"),
    "SELF": colors.HexColor("#F47230"),
}
LEVEL_COLOR = {
    0: colors.HexColor("#F4F4F4"),
    1: colors.HexColor("#B8282A"),
    2: colors.HexColor("#EC8A8A"),
    3: colors.HexColor("#DADADA"),
    4: colors.HexColor("#84B9F3"),
    5: colors.HexColor("#1B64BE"),
}
LOW_POLE, HIGH_POLE = colors.HexColor("#C0392B"), colors.HexColor("#1757AC")
GAP = 1.0

DEVELOPMENT = {
    "results": ("Prendre un objectif chiffré et le suivre chaque semaine avec ses clients internes.",
                "Revue mensuelle des priorités et des engagements avec son manager.",
                "Formation au pilotage par les résultats et à la relation client."),
    "thinking": ("Instruire une décision importante avec données, options et risques, puis la présenter.",
                 "Faire challenger ses analyses par un pair d'une autre direction.",
                 "Formation à la prise de décision et à l'analyse de données."),
    "adapt": ("Piloter l'adoption d'un nouvel outil (numérique, données ou IA) dans son équipe.",
              "Demander après chaque dossier important un retour à deux interlocuteurs.",
              "Parcours de formation au numérique et à l'IA ; atelier de gestion du stress."),
    "collaborate": ("Conduire un chantier commun avec une autre direction, en binôme.",
                    "Médiation ou co-développement sur un désaccord réel.",
                    "Formation à la coopération, à l'inclusion et au travail hybride."),
    "communicate": ("Présenter régulièrement l'avancement de ses dossiers et oser y dire ce qui coince.",
                    "Débriefing après chaque prise de parole importante avec un pair.",
                    "Formation au feedback et à la communication assertive."),
    "integrity_v2": ("Tenir un registre de ses engagements et en rendre compte à l'équipe.",
                     "Solliciter des retours réguliers sur sa posture et ses arbitrages.",
                     "Module éthique professionnelle et prévention des biais."),
    "manager": ("Mettre en place des entretiens individuels réguliers centrés sur le développement de chacun.",
                "Coaching managérial ; co-développement entre managers.",
                "Programme de développement managérial (délégation, feedback, sécurité psychologique)."),
    "leader": ("Porter personnellement une transformation de bout en bout et en rendre compte.",
               "Mentorat par un dirigeant expérimenté ; coaching de dirigeant.",
               "Programme de leadership stratégique et de conduite du changement."),
    # Rubrique CAP (maison SUNU)
    "collaboration": ("Co-piloter un chantier avec une autre direction ou une autre filiale, autour d'un objectif commun.",
                      "Binôme avec un collègue reconnu pour son sens du collectif ; retour d'expérience chaque mois.",
                      "Atelier sur la coopération transverse et le partage de l'information."),
    "autonomy": ("Prendre un dossier en pleine responsabilité, avec un droit à l'essai explicite.",
                 "Revue mensuelle avec son manager des décisions prises et des enseignements tirés.",
                 "Formation à la décision fondée sur les faits et les données."),
    "performance": ("Fixer à chaque projet un indicateur d'impact et en rendre compte à l'échéance.",
                    "Point trimestriel avec son manager sur la contribution aux priorités stratégiques.",
                    "Formation au pilotage par les résultats et à l'écoute des clients."),
}


def fmt(value, signed=False):
    if value is None:
        return "–"
    return (f"{value:+.1f}" if signed else f"{value:.1f}").replace(".", ",")


def _avg(values):
    values = [v for v in values if v is not None]
    return round(sum(values) / len(values), 2) if values else None


def _mix(a, b, t):
    return colors.Color(a.red + (b.red - a.red) * t, a.green + (b.green - a.green) * t, a.blue + (b.blue - a.blue) * t)


def heat(value):
    """Couleur d'une note moyenne sur l'échelle divergente (3 = neutre)."""
    if value is None:
        return colors.white
    if value < 3:
        return _mix(NEUTRAL, LOW_POLE, min(1, (3 - value) / 2))
    return _mix(NEUTRAL, HIGH_POLE, min(1, (value - 3) / 2))


def heat_ink(value):
    return colors.white if value is not None and abs(value - 3) >= 1.1 else INK


def _shorten(text, font, size, width):
    if pdfmetrics.stringWidth(text, font, size) <= width:
        return text
    while len(text) > 4 and pdfmetrics.stringWidth(text + "…", font, size) > width:
        text = text[:-1]
    return text.rstrip() + "…"


def _legend(c, x, y, entries, size=7.2):
    """Légende horizontale : (libellé, couleur, forme) — 'dot', 'ring' ou 'square'."""
    for label, color, shape in entries:
        if shape == "ring":
            c.setStrokeColor(color)
            c.setFillColor(colors.white)
            c.setLineWidth(1.6)
            c.circle(x + 1.6 * mm, y + 1.1 * mm, 1.3 * mm, stroke=1, fill=1)
        elif shape == "square":
            c.setFillColor(color)
            c.roundRect(x, y, 3.2 * mm, 2.6 * mm, 0.5 * mm, stroke=0, fill=1)
        else:
            c.setFillColor(color)
            c.circle(x + 1.6 * mm, y + 1.1 * mm, 1.4 * mm, stroke=0, fill=1)
        c.setFillColor(INK2)
        c.setFont(F_REG, size)
        c.drawString(x + 4.6 * mm, y + 0.3 * mm, label)
        x += 4.6 * mm + pdfmetrics.stringWidth(label, F_REG, size) + 6 * mm


class DotPlot(Flowable):
    """Graphique de points : une ligne par élément, axe de 1 à 5, un repère par
    série, un trait gris entre les extrêmes ; la moyenne de l'entourage à droite."""

    ROW = 7.2 * mm

    def __init__(self, rows, series, label_w=58 * mm, width=CONTENT_W, value_key=None, bold_rows=()):
        super().__init__()
        self.rows, self.series = rows, series
        self.label_w, self.width, self.value_key, self.bold_rows = label_w, width, value_key, set(bold_rows)
        self.height = len(rows) * self.ROW + 16 * mm

    def wrap(self, *_a):
        return self.width, self.height

    def draw(self):
        c = self.canv
        right = 18 * mm if self.value_key else 4 * mm
        x0, x1 = self.label_w, self.width - right
        top = self.height - 8 * mm
        X = lambda v: x0 + (x1 - x0) * (v - 1) / 4
        for i in range(len(self.rows)):
            if i % 2 == 0:
                c.setFillColor(colors.HexColor("#FAFAFA"))
                c.rect(0, top - (i + 1) * self.ROW, self.width, self.ROW, stroke=0, fill=1)
        c.setFont(F_REG, 7)
        for v in range(1, 6):
            c.setStrokeColor(GRID if v != 3 else AXIS)
            c.setLineWidth(0.5)
            c.line(X(v), top - len(self.rows) * self.ROW, X(v), top + 1 * mm)
            c.setFillColor(INK2)
            c.drawCentredString(X(v), top + 2.5 * mm, str(v))
        if self.value_key:
            c.setFont(F_SEMI, 7)
            c.drawRightString(self.width, top + 2.5 * mm, "Entourage")
        for i, (label, values) in enumerate(self.rows):
            y = top - (i + 0.5) * self.ROW
            font = F_SEMI if label in self.bold_rows else F_REG
            c.setFillColor(INK)
            c.setFont(font, 8)
            c.drawString(0, y - 1 * mm, _shorten(label, font, 8, self.label_w - 3 * mm))
            pts = [values.get(k) for k, *_r in self.series if values.get(k) is not None]
            if len(pts) > 1:
                c.setStrokeColor(AXIS)
                c.setLineWidth(2)
                c.line(X(min(pts)), y, X(max(pts)), y)
            # L'anneau passe dessous, un peu plus large : à note égale, les deux repères restent visibles.
            for key, _l, color, shape in sorted(self.series, key=lambda x: x[3] != "ring"):
                v = values.get(key)
                if v is None:
                    continue
                if shape == "ring":
                    c.setStrokeColor(color)
                    c.setFillColor(colors.white)
                    c.setLineWidth(1.8)
                    c.circle(X(v), y, 1.9 * mm, stroke=1, fill=1)
                else:
                    c.setStrokeColor(colors.white)
                    c.setLineWidth(0.8)
                    c.setFillColor(color)
                    c.circle(X(v), y, 1.5 * mm, stroke=1, fill=1)
            if self.value_key:
                v = values.get(self.value_key)
                c.setFillColor(heat(v))
                c.roundRect(self.width - 12 * mm, y - 2.4 * mm, 12 * mm, 4.8 * mm, 1 * mm, stroke=0, fill=1)
                c.setFillColor(heat_ink(v))
                c.setFont(F_BOLD, 8)
                c.drawCentredString(self.width - 6 * mm, y - 1.1 * mm, fmt(v))
        _legend(c, x0, 1.5 * mm, [(l, col, shape) for _k, l, col, shape in self.series])


class HeatGrid(Flowable):
    """Carte de chaleur : lignes × colonnes, valeur inscrite dans chaque case."""

    def __init__(self, rows, columns, label_w=52 * mm, width=CONTENT_W, row_h=8 * mm, bold_first=True):
        super().__init__()
        self.rows, self.columns = rows, columns
        self.label_w, self.width, self.row_h, self.bold_first = label_w, width, row_h, bold_first
        self.height = len(rows) * row_h + 13 * mm

    def wrap(self, *_a):
        return self.width, self.height

    def draw(self):
        c = self.canv
        cw = (self.width - self.label_w) / len(self.columns)
        top = self.height - 11 * mm
        for j, (label, sub) in enumerate(self.columns):
            cx = self.label_w + (j + 0.5) * cw
            c.setFillColor(INK)
            c.setFont(F_SEMI, 7.2)
            c.drawCentredString(cx, top + 5.5 * mm, _shorten(label, F_SEMI, 7.2, cw - 1 * mm))
            if sub:
                c.setFillColor(INK2)
                c.setFont(F_REG, 6.8)
                c.drawCentredString(cx, top + 2 * mm, sub)
        for i, (label, values) in enumerate(self.rows):
            y = top - (i + 1) * self.row_h
            bold = self.bold_first and i == 0
            c.setFillColor(INK)
            c.setFont(F_BOLD if bold else F_REG, 8)
            c.drawString(0, y + self.row_h / 2 - 1 * mm, _shorten(label, F_REG, 8, self.label_w - 3 * mm))
            for j, v in enumerate(values):
                x = self.label_w + j * cw
                c.setFillColor(heat(v))
                c.setStrokeColor(colors.white)
                c.setLineWidth(1.5)
                c.rect(x, y, cw, self.row_h, stroke=1, fill=1)
                c.setFillColor(heat_ink(v))
                c.setFont(F_BOLD, 8.5)
                c.drawCentredString(x + cw / 2, y + self.row_h / 2 - 1.2 * mm, fmt(v))
            if bold:
                c.setStrokeColor(INK)
                c.setLineWidth(0.6)
                c.line(0, y, self.width, y)


class HeatScale(Flowable):
    """Clé de lecture de l'échelle de couleur 1 → 5."""

    def __init__(self, width=CONTENT_W):
        super().__init__()
        self.width, self.height = width, 9 * mm

    def wrap(self, *_a):
        return self.width, self.height

    def draw(self):
        c = self.canv
        w, x0 = 70 * mm, self.width - 70 * mm
        steps = 40
        for i in range(steps):
            c.setFillColor(heat(1 + 4 * i / (steps - 1)))
            c.rect(x0 + w * i / steps, 4 * mm, w / steps + 0.3, 3 * mm, stroke=0, fill=1)
        c.setFont(F_REG, 6.8)
        c.setFillColor(INK2)
        c.drawString(x0, 0.6 * mm, "1 · rarement")
        c.drawCentredString(x0 + w / 2, 0.6 * mm, "3 · souvent")
        c.drawRightString(x0 + w, 0.6 * mm, "5 · toujours")


class StackedBars(Flowable):
    """Barres empilées à 100 % : répartition des niveaux de l'échelle, par catégorie."""

    ROW = 9 * mm

    def __init__(self, rows, label_w=36 * mm, width=CONTENT_W, scale=None):
        super().__init__()
        self.rows, self.label_w, self.width = rows, label_w, width
        self.scale = scale or fw.V2.scale
        self.height = len(rows) * self.ROW + 11 * mm

    def wrap(self, *_a):
        return self.width, self.height

    def draw(self):
        c = self.canv
        track = self.width - self.label_w - 24 * mm
        top = self.height - 2 * mm
        for i, (label, count, dist) in enumerate(self.rows):
            y = top - (i + 1) * self.ROW + 2 * mm
            c.setFillColor(INK)
            c.setFont(F_SEMI, 8)
            c.drawString(0, y + 1.6 * mm, label)
            c.setFillColor(INK2)
            c.setFont(F_REG, 6.8)
            c.drawString(0, y - 1.4 * mm, f"{count} avis")
            total = sum(dist) or 1
            x = self.label_w
            for level in (1, 2, 3, 4, 5, 0):
                w = track * dist[level] / total
                if w <= 0:
                    continue
                c.setFillColor(LEVEL_COLOR[level])
                c.setStrokeColor(colors.white)
                c.setLineWidth(1)
                c.rect(x, y - 1 * mm, w, 5.4 * mm, stroke=1, fill=1)
                if w > 8 * mm:
                    c.setFillColor(colors.white if level in (1, 5) else INK)
                    c.setFont(F_SEMI, 6.8)
                    c.drawCentredString(x + w / 2, y + 0.8 * mm, f"{round(100 * dist[level] / total)} %")
                x += w
            favourable = round(100 * (dist[4] + dist[5]) / total)
            c.setFillColor(INK)
            c.setFont(F_BOLD, 9)
            c.drawRightString(self.width, y + 1.3 * mm, f"{favourable} %")
            c.setFillColor(INK2)
            c.setFont(F_REG, 6.2)
            c.drawRightString(self.width, y - 1.6 * mm, "notes 4 et 5")
        _legend(c, self.label_w, 0.5 * mm, [(self.scale[l][1], LEVEL_COLOR[l], "square") for l in (1, 2, 3, 4, 5, 0)], size=6.8)


class Quadrant(Flowable):
    """Matrice des perceptions : l'entourage en abscisse, la personne en ordonnée.
    Les axes se croisent sur les moyennes de la personne : chaque comportement
    est situé par rapport à son propre profil."""

    def __init__(self, points, width=CONTENT_W, height=118 * mm, labelled=12):
        super().__init__()
        self.points, self.width, self.height, self.labelled = points, width, height, labelled

    def wrap(self, *_a):
        return self.width, self.height

    def draw(self):
        c = self.canv
        xs, ys = [p[2] for p in self.points], [p[1] for p in self.points]
        mx, my = sum(xs) / len(xs), sum(ys) / len(ys)

        def bounds(vals, m):
            lo, hi = max(0.5, min(vals) - 0.45), min(5.5, max(vals) + 0.45)
            if hi - lo < 1.5:
                lo, hi = max(1, m - 0.9), min(5, m + 0.9)
            return lo, hi

        lo_x, hi_x = bounds(xs, mx)
        lo_y, hi_y = bounds(ys, my)
        L, B, R, T = 14 * mm, 12 * mm, self.width - 4 * mm, self.height - 4 * mm
        X = lambda v: L + (R - L) * (v - lo_x) / (hi_x - lo_x)
        Y = lambda v: B + (T - B) * (v - lo_y) / (hi_y - lo_y)
        quads = [
            (X(mx), Y(my), R, T, "FORCES RECONNUES", "les autres et vous-même les voyez", colors.HexColor("#EEF5FD"), True, True),
            (L, Y(my), X(mx), T, "ANGLES MORTS POSSIBLES", "vous vous voyez plus fort que les autres", colors.HexColor("#FDF0EE"), False, True),
            (X(mx), B, R, Y(my), "FORCES CACHÉES", "les autres vous voient plus fort", colors.HexColor("#EEF8F4"), True, False),
            (L, B, X(mx), Y(my), "AXES DE DÉVELOPPEMENT", "à travailler, de l'avis de tous", colors.HexColor("#F6F6F6"), False, False),
        ]
        for x0, y0, x1, y1, title, sub, tint, right, upper in quads:
            c.setFillColor(tint)
            c.rect(x0, y0, x1 - x0, y1 - y0, stroke=0, fill=1)
            tx = x1 - 2.5 * mm if right else x0 + 2.5 * mm
            ty = y1 - 5 * mm if upper else y0 + 5.5 * mm
            draw = c.drawRightString if right else c.drawString
            c.setFillColor(NAVY)
            c.setFont(F_BOLD, 7.4)
            draw(tx, ty, title)
            c.setFillColor(INK2)
            c.setFont(F_REG, 6.6)
            draw(tx, ty - 3.4 * mm, sub)
        c.setStrokeColor(AXIS)
        c.setLineWidth(0.8)
        c.setDash(3, 2)
        c.line(X(mx), B, X(mx), T)
        c.line(L, Y(my), R, Y(my))
        c.setDash()
        c.setFont(F_REG, 6.8)
        c.setFillColor(INK2)
        v = math.ceil(lo_x * 2) / 2
        while v <= hi_x + 1e-6:
            c.drawCentredString(X(v), B - 4 * mm, fmt(v))
            v += 0.5
        v = math.ceil(lo_y * 2) / 2
        while v <= hi_y + 1e-6:
            c.drawRightString(L - 2 * mm, Y(v) - 1 * mm, fmt(v))
            v += 0.5
        c.setFont(F_SEMI, 7.2)
        c.setFillColor(INK)
        c.drawCentredString((L + R) / 2, 1.5 * mm, "Note de l'entourage")
        c.saveState()
        c.translate(3 * mm, (B + T) / 2)
        c.rotate(90)
        c.drawCentredString(0, 0, "Auto-évaluation")
        c.restoreState()
        ranked = sorted(self.points, key=lambda p: -(((p[2] - mx) / (hi_x - lo_x)) ** 2 + ((p[1] - my) / (hi_y - lo_y)) ** 2))
        # Les points de même note d'auto-évaluation sont légèrement décalés en hauteur pour rester lisibles.
        rows = {}
        coords = {}
        for label, sv, ov in sorted(self.points, key=lambda p: p[2]):
            k = round(sv, 1)
            rows.setdefault(k, []).append(label)
            n = len(rows[k]) - 1
            coords[label] = (X(ov), Y(sv) + ((n % 3) - 1) * 1.6 * mm)
        named = [p[0] for p in ranked[: self.labelled]]
        for label, _sv, _ov in self.points:
            c.setFillColor(OTHERS_C if label in named else colors.HexColor("#9DC8F7"))
            c.setStrokeColor(colors.white)
            c.setLineWidth(0.8)
            c.circle(*coords[label], 1.4 * mm, stroke=1, fill=1)
        # Zones interdites : titres des quadrants et points.
        boxes = [(x0 + 1 * mm, y1 - 9.5 * mm, x0 + 62 * mm, y1) if not right else (x1 - 62 * mm, y1 - 9.5 * mm, x1, y1)
                 for x0, y0, x1, y1, _t, _s, _c, right, upper in quads if upper]
        boxes += [(x0, y0, x0 + 62 * mm, y0 + 9.5 * mm) if not right else (x1 - 62 * mm, y0, x1, y0 + 9.5 * mm)
                  for x0, y0, x1, y1, _t, _s, _c, right, upper in quads if not upper]
        boxes += [(x - 1.5 * mm, y - 1.5 * mm, x + 1.5 * mm, y + 1.5 * mm) for x, y in coords.values()]
        overlap = lambda a, b: not (a[2] <= b[0] or b[2] <= a[0] or a[3] <= b[1] or b[3] <= a[1])
        c.setFont(F_REG, 6.6)
        for label in named:
            px, py = coords[label]
            w = pdfmetrics.stringWidth(label, F_REG, 6.6)
            for dx, dy, anchor in ((2.2 * mm, -1 * mm, "l"), (-2.2 * mm, -1 * mm, "r"), (0, 2.4 * mm, "c"), (0, -4.6 * mm, "c"),
                                   (2.2 * mm, 2.2 * mm, "l"), (-2.2 * mm, 2.2 * mm, "r"), (2.2 * mm, -4.2 * mm, "l"), (-2.2 * mm, -4.2 * mm, "r")):
                x0 = px + dx if anchor == "l" else px + dx - w if anchor == "r" else px - w / 2
                box = (x0 - 0.5 * mm, py + dy - 0.6 * mm, x0 + w + 0.5 * mm, py + dy + 2.4 * mm)
                own = (px - 1.5 * mm, py - 1.5 * mm, px + 1.5 * mm, py + 1.5 * mm)
                if box[0] < L or box[2] > R or box[1] < B or box[3] > T:
                    continue
                if any(overlap(box, o) for o in boxes if o != own):
                    continue
                boxes.append(box)
                c.setFillColor(colors.white, alpha=0.75)
                c.rect(box[0], box[1], box[2] - box[0], box[3] - box[1], stroke=0, fill=1)
                c.setFillColor(INK)
                c.drawString(x0, py + dy, label)
                break


class DivergingBars(Flowable):
    """Barres opposées : axes d'amélioration à gauche du centre, atouts à droite."""

    ROW = 6 * mm
    LABEL_W = 46 * mm

    def __init__(self, rows, width=CONTENT_W):
        super().__init__()
        self.rows, self.width = rows, width
        self.height = len(rows) * self.ROW + 16 * mm

    def wrap(self, *_a):
        return self.width, self.height

    def draw(self):
        c = self.canv
        mid = self.LABEL_W + (self.width - self.LABEL_W) / 2
        half = (self.width - self.LABEL_W) / 2 - 8 * mm
        top = self.height - 9 * mm
        peak = max([max(a, b) for _l, a, b in self.rows] + [1])
        c.setFont(F_BOLD, 7.6)
        c.setFillColor(NEG)
        c.drawRightString(mid - 2 * mm, top + 3 * mm, "Cité comme axe d'amélioration")
        c.setFillColor(POS)
        c.drawString(mid + 2 * mm, top + 3 * mm, "Cité comme atout")
        for i, (label, plus, minus) in enumerate(self.rows):
            y = top - (i + 1) * self.ROW + 1.4 * mm
            if i % 2 == 0:
                c.setFillColor(colors.HexColor("#FAFAFA"))
                c.rect(0, y - 1.2 * mm, self.width, self.ROW, stroke=0, fill=1)
            c.setFillColor(INK)
            c.setFont(F_REG, 7.6)
            c.drawString(0, y + 0.9 * mm, _shorten(label, F_REG, 7.6, self.LABEL_W - 3 * mm))
            for n, color, sign in ((minus, NEG, -1), (plus, POS, 1)):
                if not n:
                    continue
                w = half * n / peak
                x = mid + 0.6 * mm if sign > 0 else mid - 0.6 * mm - w
                c.setFillColor(color)
                c.roundRect(x, y, w, 3.6 * mm, 0.8 * mm, stroke=0, fill=1)
                c.setFillColor(INK)
                c.setFont(F_SEMI, 7)
                (c.drawString(x + w + 1.6 * mm, y + 0.9 * mm, str(n)) if sign > 0 else c.drawRightString(x - 1.6 * mm, y + 0.9 * mm, str(n)))
        c.setStrokeColor(AXIS)
        c.setLineWidth(0.8)
        c.line(mid, 6 * mm, mid, top + 1 * mm)
        c.setFillColor(INK2)
        c.setFont(F_REG, 6.6)
        c.drawCentredString(mid, 1.5 * mm, "nombre d'observateurs ayant cité le comportement")


class Trend(Flowable):
    """Évolution de l'indice de l'entourage et de l'auto-évaluation d'une campagne à l'autre."""

    def __init__(self, labels, others, mine, width=CONTENT_W, height=62 * mm):
        super().__init__()
        self.labels, self.others, self.mine, self.width, self.height = labels, others, mine, width, height

    def wrap(self, *_a):
        return self.width, self.height

    def draw(self):
        c = self.canv
        vals = [v for v in self.others + self.mine if v is not None]
        lo, hi = max(1, math.floor(min(vals) * 2) / 2 - 0.5), min(5, math.ceil(max(vals) * 2) / 2 + 0.5)
        L, B, R, T = 12 * mm, 12 * mm, self.width - 36 * mm, self.height - 6 * mm
        n = len(self.labels)
        X = lambda i: L + 6 * mm + (R - L - 12 * mm) * (i / (n - 1) if n > 1 else 0.5)
        Y = lambda v: B + (T - B) * (v - lo) / (hi - lo)
        c.setFont(F_REG, 6.8)
        v = lo
        while v <= hi + 1e-6:
            c.setStrokeColor(GRID)
            c.setLineWidth(0.5)
            c.line(L, Y(v), R, Y(v))
            c.setFillColor(INK2)
            c.drawRightString(L - 2 * mm, Y(v) - 1 * mm, fmt(v))
            v += 0.5
        for i, label in enumerate(self.labels):
            c.setFillColor(INK2)
            c.drawCentredString(X(i), B - 5 * mm, _shorten(label, F_REG, 6.8, (R - L) / max(1, n) - 2 * mm))
        ends = []
        for series, color, ring, name in ((self.others, OTHERS_C, False, "Entourage"), (self.mine, SELF_C, True, "Auto-évaluation")):
            pts = [(X(i), Y(v), v) for i, v in enumerate(series) if v is not None]
            if not pts:
                continue
            c.setStrokeColor(color)
            c.setLineWidth(2)
            if ring:
                c.setDash(4, 2)
            path = c.beginPath()
            path.moveTo(pts[0][0], pts[0][1])
            for px, py, _v in pts[1:]:
                path.lineTo(px, py)
            c.drawPath(path, stroke=1, fill=0)
            c.setDash()
            for px, py, _v in pts:
                if ring:
                    c.setStrokeColor(color)
                    c.setFillColor(colors.white)
                    c.setLineWidth(1.6)
                    c.circle(px, py, 1.5 * mm, stroke=1, fill=1)
                else:
                    c.setFillColor(color)
                    c.setStrokeColor(colors.white)
                    c.setLineWidth(0.8)
                    c.circle(px, py, 1.6 * mm, stroke=1, fill=1)
            ends.append([pts[-1][0], pts[-1][1], f"{name} {fmt(pts[-1][2])}"])
        if len(ends) == 2 and abs(ends[0][1] - ends[1][1]) < 4 * mm:
            hi_e, lo_e = sorted(ends, key=lambda e: -e[1])
            hi_e[1] += 2 * mm
            lo_e[1] -= 2 * mm
        c.setFillColor(INK)
        c.setFont(F_SEMI, 7.4)
        for x, y, text in ends:
            c.drawString(x + 3.5 * mm, y - 1 * mm, text)


class DirectionBars(Flowable):
    """Feedforward : pour chaque rubrique, part des observateurs qui demandent
    d'en faire plus, de continuer ainsi ou d'en faire moins."""

    ROW = 8 * mm
    COLORS = {"more": colors.HexColor("#1757AC"), "keep": colors.HexColor("#9DB8D9"), "less": colors.HexColor("#C0392B")}
    LABELS = {"more": "En faire plus", "keep": "Continuer ainsi", "less": "En faire moins"}

    def __init__(self, rows, label_w=48 * mm, width=CONTENT_W):
        super().__init__()
        self.rows, self.label_w, self.width = rows, label_w, width
        self.height = len(rows) * self.ROW + 11 * mm

    def wrap(self, *_a):
        return self.width, self.height

    def draw(self):
        c = self.canv
        track = self.width - self.label_w - 4 * mm
        for i, (label, counts) in enumerate(self.rows):
            y = self.height - (i + 1) * self.ROW
            c.setFillColor(INK)
            c.setFont(F_REG, 7.6)
            c.drawString(0, y + 2.6 * mm, _shorten(label, F_REG, 7.6, self.label_w - 2 * mm))
            total = sum(counts.values())
            x = self.label_w
            if not total:
                continue
            for key in ("more", "keep", "less"):
                w = track * counts.get(key, 0) / total
                if w <= 0:
                    continue
                c.setFillColor(self.COLORS[key])
                c.rect(x, y + 1 * mm, max(w - 0.6, 0.1), 5 * mm, stroke=0, fill=1)
                if w > 9 * mm:
                    c.setFillColor(colors.white if key != "keep" else INK)
                    c.setFont(F_BOLD, 6.8)
                    c.drawCentredString(x + w / 2, y + 2.7 * mm, f"{round(100 * counts.get(key, 0) / total)} %")
                x += w
        _legend(c, self.label_w, 0.5 * mm, [(self.LABELS[k], self.COLORS[k], "square") for k in ("more", "keep", "less")], size=6.8)


class PriorityMatrix(Flowable):
    """Matrice des priorités (feedforward) : chaque rubrique est placée selon la
    note de l'entourage (abscisse) et la part des observateurs qui demandent
    d'en faire plus (ordonnée). Lecture en quatre zones, à la manière des
    matrices de priorisation des cabinets de conseil."""

    def __init__(self, points, width=CONTENT_W, height=100 * mm, threshold=0.4):
        super().__init__()
        self.points, self.width, self.height, self.threshold = points, width, height, threshold

    def wrap(self, *_a):
        return self.width, self.height

    def draw(self):
        c = self.canv
        xs = [p[1] for p in self.points]
        mx = sum(xs) / len(xs)
        lo_x, hi_x = max(1, min(xs) - 0.4), min(5, max(xs) + 0.4)
        if hi_x - lo_x < 1.4:
            lo_x, hi_x = max(1, mx - 0.8), min(5, mx + 0.8)
        lo_y, hi_y = -0.2, 1.18  # marge : les titres des zones ne recouvrent ni 0 % ni 100 %
        L, B, R, T = 16 * mm, 12 * mm, self.width - 4 * mm, self.height - 4 * mm
        X = lambda v: L + (R - L) * (v - lo_x) / (hi_x - lo_x)
        Y = lambda v: B + (T - B) * (v - lo_y) / (hi_y - lo_y)
        cx, cy = X(mx), Y(self.threshold)
        quads = [
            (L, cy, cx, T, "PRIORITÉS DE DÉVELOPPEMENT", "note plus basse, forte attente", colors.HexColor("#FDF0EE"), False, True),
            (cx, cy, R, T, "LEVIERS À AMPLIFIER", "déjà reconnu, l'entourage en veut plus", colors.HexColor("#EEF5FD"), True, True),
            (L, B, cx, cy, "À SURVEILLER", "note plus basse, attente modérée", colors.HexColor("#F6F6F6"), False, False),
            (cx, B, R, cy, "FORCES À MAINTENIR", "reconnu, continuer ainsi", colors.HexColor("#EEF8F4"), True, False),
        ]
        for x0, y0, x1, y1, title, sub, tint, right, upper in quads:
            c.setFillColor(tint)
            c.rect(x0, y0, x1 - x0, y1 - y0, stroke=0, fill=1)
            tx = x1 - 2.5 * mm if right else x0 + 2.5 * mm
            ty = y1 - 5 * mm if upper else y0 + 5.5 * mm
            draw = c.drawRightString if right else c.drawString
            c.setFillColor(NAVY)
            c.setFont(F_BOLD, 7.4)
            draw(tx, ty, title)
            c.setFillColor(INK2)
            c.setFont(F_REG, 6.6)
            draw(tx, ty - 3.4 * mm, sub)
        c.setStrokeColor(AXIS)
        c.setLineWidth(0.8)
        c.setDash(3, 2)
        c.line(cx, B, cx, T)
        c.line(L, cy, R, cy)
        c.setDash()
        c.setFont(F_REG, 6.8)
        c.setFillColor(INK2)
        v = math.ceil(lo_x * 2) / 2
        while v <= hi_x + 1e-6:
            c.drawCentredString(X(v), B - 4 * mm, fmt(v))
            v += 0.5
        for pct in (0, 25, 50, 75, 100):
            c.drawRightString(L - 2 * mm, Y(pct / 100) - 1 * mm, f"{pct} %")
        c.setFont(F_SEMI, 7.2)
        c.setFillColor(INK)
        c.drawCentredString((L + R) / 2, 1.5 * mm, "Note de l'entourage (sur 5)")
        c.saveState()
        c.translate(3.5 * mm, (B + T) / 2)
        c.rotate(90)
        c.drawCentredString(0, 0, "Part des observateurs : « en faire plus »")
        c.restoreState()
        r = 2.4 * mm
        dots = [(label, X(score), Y(share), share >= self.threshold and score < mx) for label, score, share in self.points]
        for _label, px, py, hot in dots:
            c.setFillColor(colors.HexColor("#C0392B") if hot else OTHERS_C)
            c.setStrokeColor(colors.white)
            c.setLineWidth(1)
            c.circle(px, py, r, stroke=1, fill=1)
        # Les étiquettes évitent les points, les autres étiquettes et les titres des zones.
        placed = [(px - r, py - r, px + r, py + r) for _l, px, py, _h in dots]
        placed += [(L, T - 9.5 * mm, L + 60 * mm, T), (R - 60 * mm, T - 9.5 * mm, R, T), (L, B, L + 60 * mm, B + 9.5 * mm), (R - 60 * mm, B, R, B + 9.5 * mm)]
        for label, px, py, _hot in sorted(dots, key=lambda d: -d[2]):
            c.setFont(F_SEMI, 6.8)
            w = pdfmetrics.stringWidth(label, F_SEMI, 6.8)
            for dx, dy in ((3.2 * mm, -1 * mm), (-3.2 * mm - w, -1 * mm), (-w / 2, 3.4 * mm), (-w / 2, -5.6 * mm),
                           (3.2 * mm, 2.6 * mm), (-3.2 * mm - w, 2.6 * mm), (3.2 * mm, -4.6 * mm), (-3.2 * mm - w, -4.6 * mm),
                           (-w / 2, 6.8 * mm), (-w / 2, -9 * mm), (-w / 2, 12 * mm), (-w / 2, -14 * mm), (-w / 2, 17 * mm), (-w / 2, -19 * mm)):
                box = (px + dx, py + dy - 0.6 * mm, px + dx + w, py + dy + 2.4 * mm)
                if box[0] < L or box[2] > R or box[1] < B or box[3] > T:
                    continue
                if any(not (box[2] <= o[0] or o[2] <= box[0] or box[3] <= o[1] or o[3] <= box[1]) for o in placed):
                    continue
                placed.append(box)
                if abs(dy) > 6 * mm:  # étiquette éloignée : un trait la relie à son point
                    c.setStrokeColor(AXIS)
                    c.setLineWidth(0.5)
                    c.line(px, py + (r if dy > 0 else -r), px, box[1] if dy > 0 else box[3])
                c.setFillColor(colors.white, alpha=0.8)
                c.rect(box[0] - 0.4 * mm, box[1], w + 0.8 * mm, box[3] - box[1], stroke=0, fill=1)
                c.setFillColor(INK)
                c.drawString(px + dx, py + dy, label)
                break


class Radar(Flowable):
    """Radar d'une famille : un axe par comportement, un polygone par catégorie."""

    def __init__(self, labels, series, width=CONTENT_W, height=76 * mm):
        super().__init__()
        self.labels, self.series, self.width, self.height = labels, series, width, height

    def wrap(self, *_a):
        return self.width, self.height

    def draw(self):
        c = self.canv
        n = len(self.labels)
        cx, cy, r = self.width / 2, self.height / 2 + 3 * mm, 27 * mm
        ang = lambda i: math.pi / 2 - 2 * math.pi * i / n
        P = lambda i, v: (cx + r * (v / 5) * math.cos(ang(i)), cy + r * (v / 5) * math.sin(ang(i)))
        for ring in range(1, 6):
            pts = [P(i, ring) for i in range(n)]
            path = c.beginPath()
            path.moveTo(*pts[0])
            for p in pts[1:]:
                path.lineTo(*p)
            path.close()
            c.setStrokeColor(GRID if ring != 3 else AXIS)
            c.setLineWidth(0.5)
            c.drawPath(path, stroke=1, fill=0)
        for i in range(n):
            c.setStrokeColor(GRID)
            c.line(cx, cy, *P(i, 5))
        for rel, values in self.series:
            color = RELATION_COLOR[rel]
            pts = [P(i, v or 0) for i, v in enumerate(values)]
            c.saveState()
            c.setFillColor(color, alpha=0.07)
            c.setStrokeColor(color)
            c.setLineWidth(1.6)
            if rel == "SELF":
                c.setDash(3, 2)
            path = c.beginPath()
            path.moveTo(*pts[0])
            for p in pts[1:]:
                path.lineTo(*p)
            path.close()
            c.drawPath(path, stroke=1, fill=1)
            c.restoreState()
        c.setFont(F_SEMI, 7.2)
        c.setFillColor(INK)
        for i, label in enumerate(self.labels):
            x, y = P(i, 5.9)
            if abs(math.cos(ang(i))) < 0.2:
                c.drawCentredString(x, y + (0 if math.sin(ang(i)) > 0 else -2.5 * mm), label)
            elif math.cos(ang(i)) > 0:
                c.drawString(x, y - 1 * mm, label)
            else:
                c.drawRightString(x, y - 1 * mm, label)
        _legend(c, 0, 0.5 * mm, [(RELATION_LABEL[rel], RELATION_COLOR[rel], "square") for rel, _v in self.series])


# --- Calculs ------------------------------------------------------------------------
def weighted(groups, getter):
    """Moyenne de l'entourage (catégories publiées hors auto-évaluation), pondérée par le nombre d'avis."""
    total, weight = 0.0, 0
    for g in groups:
        if not g["published"] or g["relation"] == "SELF":
            continue
        v = getter(g)
        if v is not None:
            total += v * g["count"]
            weight += g["count"]
    return round(total / weight, 2) if weight else None


def level_word(v):
    if v is None:
        return "non évalué"
    return "remarquable" if v >= 4.5 else "solide" if v >= 3.8 else "satisfaisant" if v >= 3.2 else "à consolider" if v >= 2.5 else "insuffisant"


def _family_index(g):
    """Indice global : moyenne des rubriques générales (sans la rubrique propre à l'entreprise)."""
    return g["index"]


def _make_builder(source, company):
    try:
        return Builder(source, company=company)
    except TypeError:  # version sans logo d'entreprise dans les rapports
        return Builder(source)


def build_feedback_report(company, campaign, subject, groups, history=None, framework=None):
    F = framework or fw.V2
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
    source = f"ID-PMC, 360° Feedback — {campaign.name} — {n_obs} observateur{'s' if n_obs > 1 else ''}"
    b = _make_builder(source, company)
    s = b.s
    team = subject.department.name if subject.department_id else ""
    role = " · ".join(p for p in (subject.position, team) if p)
    lab = lambda k: F.group_by_key[k]["label"]

    # --- Mesures ---
    fam_others = {g["key"]: weighted(shown, lambda x, k=g["key"]: x["groups"][k]) for g in F.groups}
    fam_self = {g["key"]: (self_g["groups"][g["key"]] if self_g else None) for g in F.groups}
    item_others = {k: weighted(shown, lambda x, k=k: x["items"][k]) for k in F.item_keys}
    item_self = {k: (self_g["items"][k] if self_g else None) for k in F.item_keys}
    overall_others = weighted(shown, lambda x: x["overall"])
    overall_self = self_g["overall"] if self_g else None
    index_others = weighted(shown, _family_index)
    index_self = _family_index(self_g) if self_g else None
    cited_plus, cited_minus = {}, {}
    for g in others:
        for k, n in g["strengths"].items():
            cited_plus[k] = cited_plus.get(k, 0) + n
        for k, n in g["improvements"].items():
            cited_minus[k] = cited_minus.get(k, 0) + n
    rated = [(k, v) for k, v in item_others.items() if v is not None]
    top_items = sorted(rated, key=lambda kv: (-kv[1], -cited_plus.get(kv[0], 0)))[:3]
    # Priorités : note basse de l'entourage, renforcée par les citations en axe ; une par famille.
    score = {k: (5 - v) + 0.35 * cited_minus.get(k, 0) for k, v in rated}
    priorities, used = [], set()
    for k in sorted(score, key=lambda k: -score[k]):
        if F.items[k][0] in used:
            continue
        priorities.append(k)
        used.add(F.items[k][0])
        if len(priorities) == 3:
            break
    valued = [k for k in fam_others if fam_others[k] is not None]
    best_fam = max(valued, key=lambda k: fam_others[k], default=None)
    worst_fam = min(valued, key=lambda k: fam_others[k], default=None)

    cover_info = dict(
        label="RAPPORT INDIVIDUEL", kicker="360° FEEDBACK · SUNU ATTITUDE" if F.cap else "360° FEEDBACK",
        eyebrow="REGARDS CROISÉS SUR LES COMPÉTENCES PROFESSIONNELLES",
        title="360° Feedback", emphasis=name_of(subject),
        subtitle=(f"{role} — " if role else "") + f"{company.name}, {campaign.name}",
        meta=[
            ("Observateurs", f"{n_obs} avis" + (" et une auto-évaluation" if self_g else "")),
            ("Période couverte", f"Du {fr_date(campaign.start_date)} au {fr_date(campaign.end_date)}"),
            ("Référentiel", f"{len(F.groups)} rubriques, {len(F.item_keys)} comportements"),
            ("Date d'édition", fr_date(today)),
        ],
        classification="CONFIDENTIEL · USAGE PERSONNEL ET MANAGÉRIAL", screen="360°",
    )
    b.add(Spacer(1, 1), NextPageTemplate("body"))

    # --- À propos ---
    b.h1_plain("À propos de ce rapport")
    b.p(f"Ce rapport restitue le 360° Feedback de <b>{person}</b>. {first} s'est évalué(e), et son entourage professionnel — manager, pairs, "
        f"collaborateurs — a décrit ce qu'il observe au quotidien sur <b>{len(F.item_keys)} comportements</b> regroupés en "
        f"<b>{len(F.groups)} rubriques</b>. C'est un support d'échange et de développement, pas une évaluation de la performance.")
    rows = []
    for r in ("SELF", "MANAGER", "PEER", "REPORT"):
        g = next((x for x in groups if x["relation"] == r), None)
        status = "Aucune réponse" if g is None else "Présenté" if g["published"] else "Masqué — moins de 2 réponses, pour préserver l'anonymat"
        rows.append([para(f"<b>{RELATION_LABEL[r]}</b>", s["cell"]), para(str(g["count"] if g else 0), s["cell_center"]), para(status, s["cell"])])
    b.table("Participation par catégorie d'observateurs", ["Catégorie", "Réponses", "Traitement dans le rapport"], rows,
            [55 * mm, 25 * mm, CONTENT_W - 80 * mm], align=["left", "center", "left"])
    b.box("Comment lire ce rapport", [
        "<b>1.</b> Commencez par la synthèse exécutive : elle tient en une page.",
        "<b>2.</b> Comparez votre regard à celui des autres : les écarts sont souvent plus instructifs que les notes elles-mêmes.",
        "<b>3.</b> Les notes traduisent des perceptions ; lisez-les au regard de votre poste et de votre contexte.",
        "<b>4.</b> Terminez par le plan de développement : deux ou trois priorités suffisent.",
    ])
    b.toc()

    # --- Synthèse exécutive ---
    headline = (f"{first} est perçu(e) par son entourage à un niveau <b>{level_word(index_others)}</b> ({fmt(index_others)}/5)"
                + (f" ; force la plus reconnue : <b>{safe(lab(best_fam))}</b>" if best_fam else "")
                + (f" ; principal levier de progrès : <b>{safe(lab(worst_fam))}</b>." if worst_fam and worst_fam != best_fam else "."))
    b.h1("Synthèse exécutive", headline)
    tiles = [(fmt(index_others), "Indice global de l'entourage (sur 5)")]
    if F.cap:
        from .feedback360_sunu_report import attitude_of, pct_txt, sunu_annex, sunu_chapter
        tiles.insert(0, (pct_txt(fw.to_pct(attitude_of(shown))), "Note SUNU Attitude (grille NP 707)"))
    if self_g:
        tiles.append((fmt(index_self), "Indice global auto-évalué (sur 5)"))
        gap_txt = fmt(round(index_self - index_others, 2), signed=True) if None not in (index_self, index_others) else "–"
        tiles.append((gap_txt, "Écart auto-évaluation − entourage"))
    tiles.append((str(n_obs), "Observateurs, hors auto-évaluation"))
    b.kpis(tiles, color=OTHERS_C)
    pair = [("o", "Entourage", OTHERS_C, "dot")] + ([("s", "Auto-évaluation", SELF_C, "ring")] if self_g else [])
    prof_rows = [(F.overall["label"], {"o": overall_others, "s": overall_self})]
    prof_rows += [(g["label"], {"o": fam_others[g["key"]], "s": fam_self[g["key"]]}) for g in F.groups]
    b.figure_block("Profil de compétences — entourage et auto-évaluation", DotPlot(prof_rows, pair, value_key="o", bold_rows=[F.overall["label"]]),
                   "moyennes hors « non observé » ; l'entourage regroupe manager, pairs et collaborateurs, pondérés par leur nombre d'avis")
    left = [para("FORCES À CAPITALISER", ParagraphStyle("t1", parent=s["box_title"], textColor=POS))] + [
        para(f"<b>{safe(F.label_of(k))}</b> — {fmt(v)}/5" + (f" · cité {cited_plus[k]} fois comme atout" if cited_plus.get(k) else ""), s["box_body"])
        for k, v in top_items]
    right = [para("PRIORITÉS DE DÉVELOPPEMENT", ParagraphStyle("t2", parent=s["box_title"], textColor=NEG))] + [
        para(f"<b>{safe(F.label_of(k))}</b> — {fmt(item_others[k])}/5" + (f" · cité {cited_minus[k]} fois comme axe" if cited_minus.get(k) else ""), s["box_body"])
        for k in priorities]
    duo = Table([[left, right]], colWidths=[CONTENT_W / 2 - 2 * mm, CONTENT_W / 2 - 2 * mm])
    duo.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (0, 0), TINT_BLUE), ("BACKGROUND", (1, 0), (1, 0), colors.HexColor("#FDF0EE")),
        ("LINEABOVE", (0, 0), (0, 0), 2.2, POS), ("LINEABOVE", (1, 0), (1, 0), 2.2, NEG),
        ("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 9), ("RIGHTPADDING", (0, 0), (-1, -1), 9),
        ("TOPPADDING", (0, 0), (-1, -1), 7), ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
    ]))
    b.add(KeepTogether([duo]), Spacer(1, 8))

    if F.cap:
        sunu_chapter(b, F, shown, self_g, first, history, campaign.name)
    _v2_section(b, F, shown, others, self_g, first)

    # --- 1. Profil ---
    b.h1("Profil de compétences",
         "Plus une case est bleue, plus le comportement est reconnu ; plus elle est rouge, plus il est à développer.")
    columns = [(RELATION_LABEL[g["relation"]], f"{g['count']} avis") for g in shown] + ([("Entourage", "moyenne")] if others else [])
    heat_rows = [(F.overall["label"], [g["overall"] for g in shown] + ([overall_others] if others else []))]
    heat_rows += [(g["label"], [x["groups"][g["key"]] for x in shown] + ([fam_others[g["key"]]] if others else [])) for g in F.groups]
    b.figure_block("Carte de chaleur — rubriques par catégorie d'observateurs", HeatGrid(heat_rows, columns))
    b.add(HeatScale(), Spacer(1, 8))
    b.figure_block("Répartition des notes par catégorie d'observateurs",
                   StackedBars([(RELATION_LABEL[g["relation"]], g["count"], g["distribution"]) for g in shown], scale=F.scale),
                   "part de chaque niveau de l'échelle sur l'ensemble des comportements ; à droite, part des deux niveaux les plus élevés")
    if len(others) > 1:
        warm = max(others, key=lambda g: _family_index(g) or 0)
        b.p(f"Les <b>{RELATION_LABEL[warm['relation']].lower()}</b> portent le regard le plus favorable. Une différence marquée entre "
            "catégories indique que le comportement varie selon l'interlocuteur : c'est un bon sujet d'échange.", "small_grey")

    # --- 2. Regards croisés ---
    if self_g and others:
        pts = [(F.label_of(k), item_self[k], item_others[k]) for k in F.item_keys if None not in (item_self[k], item_others[k])]
        gaps = sorted([(k, item_self[k], item_others[k]) for k in F.item_keys
                       if None not in (item_self[k], item_others[k]) and abs(item_self[k] - item_others[k]) >= GAP],
                      key=lambda g: -abs(g[1] - g[2]))
        over = sum(1 for g in gaps if g[1] > g[2])
        under = len(gaps) - over
        msg = (f"{over} comportement{'s' if over > 1 else ''} où {first} se voit plus fort(e) que son entourage, "
               f"{under} où l'entourage le (la) voit plus fort(e) qu'il (elle) ne le pense.") if gaps else \
              f"Le regard de {first} sur ses compétences rejoint celui de son entourage : aucun écart d'un point ou plus."
        b.h1("Regards croisés", msg)
        if len(pts) >= 4:
            b.figure_block("Matrice des perceptions — les comportements situés par l'auto-évaluation et l'entourage", Quadrant(pts),
                           "chaque point est un comportement ; les axes se croisent sur les moyennes de la personne ; les plus éloignés du centre sont nommés")
        if gaps:
            rows = [(F.label_of(k), {"o": o, "s": m}) for k, m, o in gaps[:12]]
            b.figure_block("Écarts d'au moins un point entre l'auto-évaluation et l'entourage", DotPlot(rows, pair, value_key="o"),
                           "le trait gris mesure l'écart ; anneau à droite du point : possible surestimation ; à gauche : force sous-estimée")

    # --- 3. Évolution ---
    hist = [(name, gs) for name, gs in (history or []) if any(g["published"] and g["relation"] != "SELF" for g in gs)]
    if hist:
        labels = [name for name, _g in hist] + [campaign.name]
        series_o = [weighted(gs, _family_index) for _n, gs in hist] + [index_others]
        series_s = [next((_family_index(g) for g in gs if g["relation"] == "SELF" and g["published"]), None) for _n, gs in hist] + [index_self]
        start = next((v for v in series_o if v is not None), None)
        delta = round(index_others - start, 2) if None not in (start, index_others) else None
        msg = (f"Depuis « {safe(labels[0])} », l'indice de l'entourage évolue de <b>{fmt(delta, signed=True)} point</b> "
               f"(de {fmt(start)} à {fmt(index_others)}).") if delta is not None else "L'évolution d'une campagne à l'autre."
        b.h1("Évolution", msg)
        b.figure_block("Indice global d'une campagne à l'autre", Trend(labels, series_o, series_s),
                       "moyenne des rubriques ; trait plein : entourage ; tirets : auto-évaluation")
        fam_hist = [(g["label"], [weighted(gs, lambda x, k=g["key"]: x["groups"][k]) for _n, gs in hist] + [fam_others[g["key"]]]) for g in F.groups]
        b.figure_block("Rubriques d'une campagne à l'autre — regard de l'entourage",
                       HeatGrid(fam_hist, [(l, "") for l in labels], bold_first=False))
        b.add(HeatScale())

    # --- 4. Analyse détaillée ---
    b.h1("Analyse détaillée par rubrique", f"Chaque rubrique, comportement par comportement : les appuis de {first} et ses marges de progrès.")
    rel_series = [(g["relation"], RELATION_LABEL[g["relation"]], RELATION_COLOR[g["relation"]], "ring" if g["relation"] == "SELF" else "dot") for g in shown]
    for grp in F.groups:
        if grp.get("rubric"):  # détaillée dans son propre chapitre
            continue
        keys = [k for k, _l, _q in grp["items"]]
        # Un radar n'a de sens qu'à partir de cinq branches : en dessous, le graphique de points suffit.
        radar = len(keys) >= 5
        b.h2(f"{grp['label']} — {fmt(fam_others[grp['key']])}/5", room=(170 if radar else 75) * mm)
        b.p(f"<i>{safe(grp['description'])}</i>")
        if radar:
            b.add(Radar([F.label_of(k) for k in keys], [(g["relation"], [g["items"][k] for k in keys]) for g in shown]), Spacer(1, 2))
        rows = [(F.label_of(k), {**{g["relation"]: g["items"][k] for g in shown}, "avg": item_others[k]}) for k in keys]
        b.figure_block(f"{grp['label']} — notes par comportement et par catégorie d'observateurs", DotPlot(rows, rel_series, value_key="avg"))

    # --- 5. Atouts et axes ---
    if cited_plus or cited_minus:
        tp = max(cited_plus.items(), key=lambda kv: kv[1], default=(None, 0))
        tm = max(cited_minus.items(), key=lambda kv: kv[1], default=(None, 0))
        msg = " ; ".join(x for x in (
            f"atout le plus cité : <b>{safe(F.label_of(tp[0]))}</b> ({tp[1]} fois)" if tp[0] else "",
            f"axe d'amélioration le plus cité : <b>{safe(F.label_of(tm[0]))}</b> ({tm[1]} fois)" if tm[0] else "") if x)
        b.h1("Atouts et axes d'amélioration", msg[0].upper() + msg[1:] + ".")
        keys = sorted(set(cited_plus) | set(cited_minus), key=lambda k: -(cited_plus.get(k, 0) + cited_minus.get(k, 0)))[:16]
        keys.sort(key=lambda k: (cited_minus.get(k, 0) - cited_plus.get(k, 0), F.label_of(k)))
        b.figure_block(f"Les {F.picks} atouts et les {F.picks} axes désignés par chaque observateur",
                       DivergingBars([(F.label_of(k), cited_plus.get(k, 0), cited_minus.get(k, 0)) for k in keys]),
                       "comportements les plus cités par l'entourage, hors auto-évaluation")
        if self_g:
            b.p(f"<b>Choix de {first}</b> — atouts : " + ", ".join(safe(F.label_of(k)) for k in self_g["strengths"]) +
                " ; axes : " + ", ".join(safe(F.label_of(k)) for k in self_g["improvements"]) + ".", "small")

    # --- 6. Verbatims ---
    b.h1("Verbatims", "Les commentaires sont reproduits tels que rédigés ; leur ordre ne reflète pas leur importance.")
    any_text = False
    for key, (title, _hint) in F.questions.items():
        entries = [(g["relation"], c[key].strip()) for g in shown for c in g.get("comments", []) if (c.get(key) or "").strip()]
        if not entries:
            continue
        any_text = True
        b.h2(title, room=40 * mm)
        # Un même commentaire, écrit par plusieurs observateurs, n'est cité qu'une fois.
        merged = {}
        for rel, text in entries:
            merged.setdefault(text, []).append(rel)
        for text, rels in merged.items():
            names = list(dict.fromkeys(RELATION_LABEL[r] for r in rels))
            who = ", ".join(names) + (f" — cité {len(rels)} fois" if len(rels) > 1 else "")
            b.quote(text, who, color=RELATION_COLOR[rels[0]])
    if not any_text:
        b.p("Aucun commentaire n'a été rédigé.", "small_grey")

    # --- 7. Plan de développement ---
    b.h1("Plan de développement", "Trois priorités, chacune déclinée selon le principe 70-20-10 : l'expérience, l'accompagnement, la formation.")
    plan_rows = []
    for k in priorities:
        exp, coach, train = DEVELOPMENT[F.items[k][0]]
        plan_rows.append([
            para(f"<b>{safe(F.label_of(k))}</b><br/><font color='#666666' size='7'>{safe(lab(F.items[k][0]))} · {fmt(item_others[k])}/5</font>", s["cell"]),
            para(safe(exp), s["cell"]), para(safe(coach), s["cell"]), para(safe(train), s["cell"]),
        ])
    if plan_rows:
        b.table("Pistes d'action recommandées", ["Priorité", "70 % — en situation de travail", "20 % — avec les autres", "10 % — formation"],
                plan_rows, [38 * mm] + [(CONTENT_W - 38 * mm) / 3] * 3, note="pistes indicatives, à adapter avec le manager")
    for i in range(1, 4):
        title = F.label_of(priorities[i - 1]) if i <= len(priorities) else f"Domaine {i}"
        zone = Table(
            [[para(f"<b>Priorité {i} — {safe(title)}</b>", ParagraphStyle("zt", parent=s["h3"], textColor=colors.white, spaceBefore=0, spaceAfter=0))],
             [para("<b>Objectif visé</b> (observable, daté)", s["small_grey"])], [""],
             [para("<b>Actions à trois mois</b>", s["small_grey"])], [""],
             [para("<b>Actions à un an</b>", s["small_grey"])], [""],
             [para("<b>Soutien attendu et indicateur de réussite</b>", s["small_grey"])], [""]],
            colWidths=[CONTENT_W], rowHeights=[8 * mm, 5.5 * mm, 13 * mm, 5.5 * mm, 13 * mm, 5.5 * mm, 13 * mm, 5.5 * mm, 11 * mm],
        )
        zone.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), NAVY), ("BOX", (0, 0), (-1, -1), 0.6, AXIS),
            ("LINEBELOW", (0, 2), (-1, 2), 0.4, GRID), ("LINEBELOW", (0, 4), (-1, 4), 0.4, GRID), ("LINEBELOW", (0, 6), (-1, 6), 0.4, GRID),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LEFTPADDING", (0, 0), (-1, -1), 8),
        ]))
        b.add(KeepTogether([zone]), Spacer(1, 7))

    # --- Annexe ---
    b.h1_plain("Annexe — méthodologie et référentiel")
    b.p("<b>Échelle.</b> " + " · ".join(f"{'–' if v == 0 else v} = {l.lower()}" for v, l, _h in F.scale) + ".")
    b.p("<b>Calculs.</b> Pour chaque catégorie, la note d'un comportement est la moyenne des observateurs qui l'ont noté ; les réponses "
        "« non observé » sont exclues. La note d'une rubrique est la moyenne de ses comportements, l'indice global la moyenne des rubriques" + (" générales (hors rubrique CAP)" if F.cap else "") + ". "
        "L'« entourage » regroupe manager, pairs et collaborateurs, pondérés par leur nombre d'avis. Les avis des pairs et des collaborateurs "
        "ne sont présentés qu'à partir de deux réponses.")
    if F.cap:
        sunu_annex(b, F)
    for grp in F.groups:
        rows = [[para(f"<b>{safe(l)}</b>", s["cell"]), para(safe(q), s["cell"])] for _k, l, q in grp["items"]]
        b.table(grp["label"], ["Comportement", "Ce qui est observé"], rows, [48 * mm, CONTENT_W - 48 * mm])

    return b.render(
        title=f"360° Feedback — {name_of(subject)}",
        subject=f"{company.name} · {campaign.name}",
        header_left=f"360° Feedback · {name_of(subject)}",
        header_right=f"{company.name} · {campaign.name}",
        classification="CONFIDENTIEL",
        cover_info=cover_info,
    )


def _v2_section(b, F, shown, others, self_g, first):
    """Référentiel v2 : l'instantané (quatre questions sur ce que l'observateur
    ferait), le feedforward par rubrique, l'accord entre observateurs et leur
    connaissance de la personne."""
    s = b.s
    b.h1("Instantané et feedforward",
         "Ce que l'entourage ferait, ce qu'il attend pour demain, et à quel point il est d'accord.")
    snap_o = {k: weighted(others, lambda x, k=k: (x.get("snapshot") or {}).get(k)) for k, _l, _q in fw.SNAPSHOT}
    snap_s = (self_g.get("snapshot") or {}) if self_g else {}
    b.kpis([(fmt(snap_o[k]), q) for k, _l, q in fw.SNAPSHOT], color=OTHERS_C)
    pair = [("o", "Entourage", OTHERS_C, "dot")] + ([("s", "Auto-évaluation", SELF_C, "ring")] if self_g else [])
    b.figure_block("Instantané — ce que l'entourage ferait (1 = pas du tout d'accord, 5 = tout à fait d'accord)",
                   DotPlot([(l, {"o": snap_o[k], "s": snap_s.get(k)}) for k, l, _q in fw.SNAPSHOT], pair, value_key="o"),
                   "la moyenne des quatre questions forme l'indice instantané ; « prêt pour plus » éclaire le potentiel dans la 9 Box")
    ready = snap_o.get("ready")
    if ready is not None:
        b.p(f"<b>Potentiel.</b> L'entourage juge {first} " + (
            "<b>prêt(e) à prendre plus de responsabilités dès maintenant</b>" if ready >= 4 else
            "<b>en bonne voie</b> pour prendre plus de responsabilités" if ready >= 3.2 else
            "<b>pas encore prêt(e)</b> à prendre plus de responsabilités") + f" ({fmt(ready)}/5).", "small")
    counts = {}
    for g in others:
        for key, d in (g.get("directions") or {}).items():
            agg = counts.setdefault(key, {"more": 0, "keep": 0, "less": 0})
            for v, n in d.items():
                agg[v] = agg.get(v, 0) + n
    dir_rows = [(g["label"], counts.get(g["key"], {})) for g in F.groups if sum(counts.get(g["key"], {}).values())]
    if dir_rows:
        b.figure_block("Feedforward — ce que l'entourage attend pour demain, rubrique par rubrique", DirectionBars(dir_rows),
                       "part des observateurs, hors auto-évaluation")
        fam_o = {g["key"]: weighted(others, lambda x, k=g["key"]: x["groups"][k]) for g in F.groups}
        pts = [(g["label"], fam_o[g["key"]], counts[g["key"]].get("more", 0) / sum(counts[g["key"]].values()))
               for g in F.groups if not g.get("rubric") and fam_o.get(g["key"]) is not None and sum(counts.get(g["key"], {}).values())]
        if len(pts) >= 3:
            b.figure_block("Matrice des priorités — note de l'entourage et demande d'en faire plus", PriorityMatrix(pts),
                           "axe vertical : 40 % d'observateurs demandant d'en faire plus ; axe horizontal : moyenne des rubriques ; en rouge, les priorités")
            hot = [p[0] for p in pts if p[2] >= 0.4 and p[1] < sum(x[1] for x in pts) / len(pts)]
            if hot:
                b.p("<b>Priorités de développement.</b> " + ", ".join(safe(h) for h in hot) +
                    " : note en retrait et forte attente de l'entourage. C'est là qu'un effort sera le plus visible.", "small")
        asks = sorted(dir_rows, key=lambda r: -(r[1].get("more", 0) / max(1, sum(r[1].values()))))
        if asks:
            b.p(f"<b>Demande la plus forte.</b> {safe(asks[0][0])} : {round(100 * asks[0][1].get('more', 0) / max(1, sum(asks[0][1].values())))} % "
                "des observateurs souhaitent qu'elle ou il en fasse plus.", "small")
    agree = []
    for g in F.groups:
        vals = [(x.get("spread") or {}).get(g["key"]) for x in others]
        vals = [v for v in vals if v is not None]
        if vals:
            sd = round(sum(vals) / len(vals), 2)
            word = "consensus" if sd < 0.5 else "avis nuancés" if sd < 0.9 else "avis partagés"
            agree.append([para(f"<b>{safe(g['label'])}</b>", s["cell"]), para(fmt(sd), s["cell_center"]), para(word, s["cell"])])
    if agree:
        b.table("Accord entre observateurs", ["Rubrique", "Écart-type", "Lecture"], agree, [CONTENT_W - 70 * mm, 25 * mm, 45 * mm],
                align=["left", "center", "left"],
                note="dispersion des notes moyennes des observateurs par rubrique, au sein de chaque catégorie ; des avis partagés invitent à "
                     "chercher dans quelles situations le comportement varie")
    known = {}
    for g in others:
        for key, d in (g.get("context") or {}).items():
            for v, n in d.items():
                known.setdefault(key, {})[v] = known.setdefault(key, {}).get(v, 0) + n
    if known:
        labels = {k: dict(opts) for k, (_q, opts) in fw.CONTEXT.items()}
        parts = []
        for key, title in (("duration", "ancienneté de la relation"), ("frequency", "fréquence des échanges")):
            d = {v: n for v, n in known.get(key, {}).items() if n}
            if d:
                parts.append(f"{title} : " + ", ".join(f"{labels[key][v].lower()} ({n})" for v, n in d.items()))
        if parts:
            b.p("<b>Connaissance de la personne.</b> " + " ; ".join(parts) + ".", "small_grey")


def feedback_report_filename(company, campaign, subject):
    return "_".join([slug(company.name), "360-Feedback", slug(name_of(subject)), slug(campaign.name)]) + ".pdf"
