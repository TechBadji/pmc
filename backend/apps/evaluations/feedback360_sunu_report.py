"""
Chapitre « SUNU Attitude » du rapport 360° Feedback, pour les entreprises au
référentiel SUNU (référentiel général + rubrique CAP).

Le chapitre suit la maison SUNU du Groupe : la note SUNU Attitude au toit, les
principes CAP (Collaboration, Autonomie, Performance) au premier étage, les
cinq valeurs au rez-de-chaussée, lues dans les comportements du référentiel
général. La note est traduite sur la grille de la note de pratique NP 707
(gestion des talents) : 1 à 5 devient 80 à 120 %, 3 correspondant à 100 %.
"""
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.platypus import Flowable

from . import feedback360_framework as fwm
from .feedback360_framework import to_pct
from .feedback360_report import (
    INK, INK2, OTHERS_C, RELATION_COLOR, RELATION_LABEL, SELF_C,
    DotPlot, Trend, _legend, _shorten, fmt, heat, heat_ink, weighted,
)
from .feedforward_report import CONTENT_W, F_BOLD, F_REG, F_SEMI, para, safe

SUNU_RED = colors.HexColor("#BC1C3C")
SUNU_DARK = colors.HexColor("#7E1426")
STONE = colors.HexColor("#9A9A9A")

# Grille NP 707 (§ 5.2.3) : bornes en pourcentage et niveau correspondant.
GRID_NP707 = [
    (80, 90, "Faible", colors.HexColor("#E8A3A3")),
    (90, 100, "À renforcer", colors.HexColor("#F6D3D1")),
    (100, 110, "Au-delà des attentes", colors.HexColor("#BFD9F6")),
    (110, 120, "Excellent", colors.HexColor("#6FA6E6")),
]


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
        for value, ring in ((self.self_pct, True), (self.others_pct, False)):
            if value is None:
                continue
            cx, cy = X(value), y + h / 2
            if ring:
                c.setStrokeColor(SELF_C)
                c.setFillColor(colors.white)
                c.setLineWidth(1.8)
                c.circle(cx, cy, 2.9 * mm, stroke=1, fill=1)
            else:
                c.setFillColor(OTHERS_C)
                c.setStrokeColor(colors.white)
                c.setLineWidth(1)
                c.circle(cx, cy, 2.2 * mm, stroke=1, fill=1)
        entries = [("Entourage", OTHERS_C, "dot")] + ([("Auto-évaluation", SELF_C, "ring")] if self.self_pct is not None else [])
        _legend(c, x1 - 62 * mm, self.height - 4 * mm, entries)


def attitude_of(groups):
    """Note SUNU Attitude de l'entourage (sur 5) ; None sans réponse à la rubrique CAP."""
    return weighted(groups, lambda g: g["sunu"]["attitude"])


def sunu_chapter(b, F, shown, self_g, first, history, campaign_name):
    s = b.s
    attitude = attitude_of(shown)
    mine = self_g["sunu"] if self_g else None
    attitude_self = mine["attitude"] if mine else None
    pct, pct_self = to_pct(attitude), to_pct(attitude_self)
    if pct is None:
        b.h1("SUNU Attitude", "La rubrique CAP n'a pas encore reçu de réponse publiable de l'entourage : la note ne peut pas être calculée.")
        return
    principles = {g["key"]: weighted(shown, lambda x, k=g["key"]: x["sunu"]["principles"][k]) for g in F.cap}
    values = {k: weighted(shown, lambda x, k=k: x["sunu"]["values"][k]) for k, _l, _i in fwm.SUNU_VALUES}
    floor = weighted(shown, lambda x: x["sunu"]["values_mean"])

    # --- La maison ---
    above = pct >= 100
    b.h1("SUNU Attitude", f"<b>{pct_txt(pct)}</b> sur la grille NP 707 ({np707_level(pct).lower()}) : le seuil de 100 % est "
         + ("atteint." if above else "pas encore atteint."))
    b.figure_block(
        "La maison SUNU — scores de l'entourage, étage par étage",
        SunuHouse(attitude, [(g["letter"], g["short"], principles[g["key"]]) for g in F.cap],
                  [(l, values[k]) for k, l, _i in fwm.SUNU_VALUES], attitude_self),
        "au toit, la note SUNU Attitude : moyenne des trois principes CAP et de l'étage des valeurs")
    b.figure_block("Position sur la grille de la note de pratique NP 707", AttitudeGauge(pct, pct_self),
                   "1 à 5 traduit en 80 à 120 % : 3 correspond à 100 % (« aligné aux attentes »)")

    # --- Détail ---
    demand = {}
    for g in shown:
        if g["relation"] == "SELF":
            continue
        for k in principles:
            d = demand.setdefault(k, [0, 0])
            d[0] += g["directions"][k]["more"]
            d[1] += sum(g["directions"][k].values())

    def row(label, score, self_score, ask="–", bold=False):
        w = (lambda t: f"<b>{t}</b>") if bold else (lambda t: t)
        return [para(f"<b>{safe(label)}</b>", s["cell"]), para(w(fmt(score)), s["cell_center"]), para(w(pct_txt(to_pct(score))), s["cell_center"]),
                para(w(np707_level(to_pct(score))), s["cell"]), para(pct_txt(to_pct(self_score)), s["cell_center"]), para(ask, s["cell_center"])]

    rows = []
    for g in F.cap:
        n, total = demand.get(g["key"], (0, 0))
        rows.append(row(f"{g['letter']} — {g['short']}", principles[g["key"]], mine["principles"][g["key"]] if mine else None,
                        f"{round(100 * n / total)} %" if total else "–"))
    rows.append(row("Les cinq valeurs", floor, mine["values_mean"] if mine else None))
    rows.append(row("SUNU Attitude", attitude, attitude_self, bold=True))
    b.table("Détail de la note SUNU Attitude", ["", "Entourage /5", "Entourage %", "Niveau NP 707", "Auto-éval. %", "« En faire plus »"], rows,
            [38 * mm, 23 * mm, 23 * mm, CONTENT_W - 134 * mm, 23 * mm, 27 * mm], align=["left", "center", "center", "left", "center", "center"],
            note="« en faire plus » : part des observateurs qui le demandent, hors auto-évaluation")
    b.box("Dans la gestion des talents (NP 707)", [
        "Une note supérieure ou égale à <b>100 %</b> est requise pour être classé <b>Diamant</b>, <b>Rubis</b> ou <b>Saphir</b> ; la catégorie "
        "dépend ensuite de la position dans la Nine-box (performance × potentiel).",
        f"Pour {first} : la condition SUNU Attitude " + ("est <b>remplie</b>." if above else "n'est <b>pas remplie</b> à ce stade."),
    ])

    # --- Évolution ---
    hist = [(name, gs) for name, gs in (history or []) if attitude_of([g for g in gs if g["published"]]) is not None]
    if hist:
        pub = [(name, [g for g in gs if g["published"]]) for name, gs in hist]
        series_o = [attitude_of(gs) for _n, gs in pub] + [attitude]
        series_s = [next((g["sunu"]["attitude"] for g in gs if g["relation"] == "SELF"), None) for _n, gs in pub] + [attitude_self]
        path = ", puis ".join(pct_txt(to_pct(v)) for v in series_o)
        b.figure_block("Note SUNU Attitude d'une campagne à l'autre (sur 5)", Trend([n for n, _g in pub] + [campaign_name], series_o, series_s),
                       f"entourage sur la grille NP 707 : {path} ; trait plein : entourage ; tirets : auto-évaluation")

    # --- Analyse par principe ---
    series = [(g["relation"], RELATION_LABEL[g["relation"]], RELATION_COLOR[g["relation"]], "ring" if g["relation"] == "SELF" else "dot") for g in shown]
    for grp in F.cap:
        o = principles[grp["key"]]
        b.h2(f"{grp['letter']} — {grp['short']} — {fmt(o)}/5 · {pct_txt(to_pct(o))}", room=76 * mm)
        b.p(f"<b>{safe(grp['description'])}</b> <i>« {safe(grp['proverb'][0])} » ({safe(grp['proverb'][1])})</i>")
        rows = [(label, {**{g["relation"]: g["items"][k] for g in shown}, "avg": weighted(shown, lambda x, k=k: x["items"][k])})
                for k, label, _q in grp["items"]]
        b.figure_block(f"{grp['short']} — notes par comportement et par catégorie d'observateurs", DotPlot(rows, series, value_key="avg"))


def sunu_annex(b, F):
    s = b.s
    b.h2("Note SUNU Attitude")
    b.p("La note est la moyenne des trois principes CAP et de l'étage des valeurs, traduite en pourcentage : 100 + (note sur 5 − 3) × 10, "
        "bornée entre 80 et 120 %. Les valeurs ne font pas l'objet de questions dédiées : chacune est la moyenne de comportements du référentiel général.")
    b.table("Lecture des cinq valeurs", ["Valeur", "Comportements pris en compte"],
            [[para(f"<b>{safe(l)}</b>", s["cell"]), para(safe(", ".join(F.label_of(k) for k in keys if k in F.items)), s["cell"])]
             for _k, l, keys in fwm.SUNU_VALUES], [52 * mm, CONTENT_W - 52 * mm])
    b.table("Grille de la note de pratique NP 707 (§ 5.2.3)", ["Note", "Niveau SUNU Attitude"],
            [[para(a, s["cell"]), para(t, s["cell"])] for a, t in (
                ("[80 – 90 [", "Faible"), ("[90 – 100 [", "À renforcer"), ("100", "Alignée aux attentes"),
                ("] 100 – 110 ]", "Au-delà des attentes"), ("] 110 – 120 ]", "Excellent"))],
            [40 * mm, CONTENT_W - 40 * mm])
