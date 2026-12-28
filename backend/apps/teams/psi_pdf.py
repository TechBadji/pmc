"""Visuels PDF du rapport Psychological Safety, au même style que l'écran :
bandeau de message clé, jauges segmentées des dimensions, barres d'évolution,
classement des directions et carte de chaleur colorée."""
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.platypus import Flowable, Paragraph, Table, TableStyle
from reportlab.lib.styles import ParagraphStyle

from apps.evaluations.feedforward_report import CONTENT_W, F_BOLD, F_REG, F_SEMI, GREY, NAVY, RULE, TEXT, fmt_num

# Mêmes teintes et mêmes seuils que l'écran (utils/psychologicalSafety.ts).
STRONG, CONSOLIDATE, WATCH, PRIORITY = (colors.HexColor(c) for c in ("#3F9142", "#2E8FCB", "#E08A34", "#B23F3F"))
MINT_LIGHT, MINT = colors.HexColor("#BFE8DA"), colors.HexColor("#7CC6AA")
UP, DOWN = colors.HexColor("#2E8B57"), colors.HexColor("#D64545")
PREV = colors.HexColor("#9AA4B2")
DIM_ZONES = [(1, 3.1, PRIORITY, "priorité"), (3.1, 3.6, WATCH, "vigilance"), (3.6, 4, CONSOLIDATE, "à consolider"), (4, 5, STRONG, "forte")]
GLOBAL_ZONES = [(1, 3.1, PRIORITY, "fragile"), (3.1, 4, WATCH, "perfectible"), (4, 5, STRONG, "solide")]


def dim_reading(score):
    for lo, hi, color, label in DIM_ZONES:
        if score < hi or hi == 5:
            if score >= lo or lo == 1:
                return label, color
    return "forte", STRONG


def global_color(score):
    tenth = round(score + 1e-9, 1)
    return STRONG if tenth >= 4 else WATCH if tenth >= 3.1 else PRIORITY


def _x(v, x0, w):
    return x0 + (min(5, max(1, v)) - 1) / 4 * w


def _tri_down(c, x, y, size, color):
    p = c.beginPath(); p.moveTo(x - size, y + size * 1.4); p.lineTo(x + size, y + size * 1.4); p.lineTo(x, y); p.close()
    c.setFillColor(color); c.drawPath(p, stroke=0, fill=1)


def _tri_up(c, x, y, size, color):
    p = c.beginPath(); p.moveTo(x - size, y); p.lineTo(x + size, y); p.lineTo(x, y + size * 1.4); p.close()
    c.setFillColor(color); c.drawPath(p, stroke=0, fill=1)


def _delta_text(d):
    if d is None:
        return "", GREY
    if abs(d) < 0.005:
        return "=", GREY
    return f"{'+' if d > 0 else '−'}{fmt_num(abs(d), 2)}", (UP if d > 0 else DOWN)


class HeadlineBand(Flowable):
    """Bandeau foncé : surtitre et message clé."""

    def __init__(self, kicker, text, width=CONTENT_W):
        super().__init__()
        self.kicker, self.width = kicker, width
        self.p = Paragraph(text, ParagraphStyle("hb", fontName=F_BOLD, fontSize=12.5, leading=16.5, textColor=colors.white))

    def wrap(self, *_a):
        _w, h = self.p.wrap(self.width - 12 * mm, 200 * mm)
        self.ph = h
        self.height = h + 15 * mm
        return self.width, self.height

    def draw(self):
        c = self.canv
        c.setFillColor(NAVY); c.roundRect(0, 0, self.width, self.height, 2.5 * mm, stroke=0, fill=1)
        c.setFillColor(colors.HexColor("#B9C2D3")); c.setFont(F_SEMI, 7.5)
        c.drawString(6 * mm, self.height - 7 * mm, self.kicker.upper())
        self.p.drawOn(c, 6 * mm, 5 * mm)


class DimensionGauges(Flowable):
    """Une jauge par dimension : nom, score coloré, évolution, barre segmentée, ▼ score, ▲ gris précédent."""

    ROW = 19 * mm

    def __init__(self, rows, previous_label="", width=CONTENT_W):
        """rows : [(nom, intitulé, score, précédent ou None)]"""
        super().__init__()
        self.rows, self.prev_label, self.width = rows, previous_label, width
        self.height = len(rows) * self.ROW + 8 * mm

    def wrap(self, *_a):
        return self.width, self.height

    def draw(self):
        c = self.canv
        for i, (name, title, score, before) in enumerate(self.rows):
            top = self.height - i * self.ROW
            label, color = dim_reading(score)
            c.setFillColor(TEXT); c.setFont(F_BOLD, 10); c.drawString(0, top - 5 * mm, name)
            c.setFillColor(color); c.setFont(F_BOLD, 12.5); c.drawRightString(self.width, top - 5.3 * mm, fmt_num(score, 2))
            dt, dc = _delta_text(None if before is None else score - before)
            if dt:
                c.setFillColor(dc); c.setFont(F_BOLD, 8)
                c.drawRightString(self.width - pdfmetrics.stringWidth(fmt_num(score, 2), F_BOLD, 12.5) - 3 * mm, top - 5 * mm, dt)
            bar_y = top - 11.5 * mm
            for lo, hi, zc, _l in DIM_ZONES:
                x1, x2 = _x(lo, 0, self.width), _x(hi, 0, self.width)
                c.setFillColor(zc); c.rect(x1 + (0.5 if lo > 1 else 0), bar_y, x2 - x1 - (0.5 if lo > 1 else 0) - (0.5 if hi < 5 else 0), 2.2 * mm, stroke=0, fill=1)
            _tri_down(c, _x(score, 0, self.width), bar_y + 2.6 * mm, 1.6 * mm, NAVY)
            if before is not None:
                _tri_up(c, _x(before, 0, self.width), bar_y - 2.6 * mm, 1.3 * mm, PREV)
            c.setFillColor(GREY); c.setFont(F_REG, 7.5); c.drawString(0, top - 16.5 * mm, f"{title} — {label}")
            if i < len(self.rows) - 1:
                c.setStrokeColor(RULE); c.setLineWidth(0.4); c.line(0, top - self.ROW + 0.5 * mm, self.width, top - self.ROW + 0.5 * mm)
        x = 0
        c.setFont(F_REG, 7.5)
        for _lo, _hi, zc, lab in DIM_ZONES:
            c.setFillColor(zc); c.rect(x, 1.2 * mm, 2.6 * mm, 2.6 * mm, stroke=0, fill=1)
            c.setFillColor(TEXT); c.drawString(x + 3.8 * mm, 1.6 * mm, lab); x += pdfmetrics.stringWidth(lab, F_REG, 7.5) + 9 * mm
        if self.prev_label:
            _tri_up(c, x + 1.3 * mm, 1.4 * mm, 1.3 * mm, PREV)
            c.setFillColor(TEXT); c.drawString(x + 4 * mm, 1.6 * mm, self.prev_label)


class HistoryBars(Flowable):
    """Barres verticales vert pâle : indice global par campagne, la campagne du rapport en vert soutenu."""

    def __init__(self, items, width=CONTENT_W, height=62 * mm):
        """items : [(campagne, valeur, actuelle)]"""
        super().__init__()
        self.items, self.width, self.height = items, width, height

    def wrap(self, *_a):
        return self.width, self.height

    def draw(self):
        c = self.canv
        left, bottom, top = 8 * mm, 10 * mm, 5 * mm
        plot_h, plot_w = self.height - bottom - top, self.width - left
        c.setFont(F_REG, 7)
        for v in range(6):
            y = bottom + plot_h * v / 5
            c.setStrokeColor(RULE); c.setLineWidth(0.4); c.line(left, y, self.width, y)
            c.setFillColor(GREY); c.drawRightString(left - 1.5 * mm, y - 1 * mm, str(v))
        n = len(self.items) or 1
        slot = plot_w / n
        bw = min(22 * mm, slot * 0.55)
        for i, (name, value, current) in enumerate(self.items):
            x = left + slot * i + (slot - bw) / 2
            h = plot_h * value / 5
            c.setFillColor(MINT if current else MINT_LIGHT); c.rect(x, bottom, bw, h, stroke=0, fill=1)
            c.setFillColor(TEXT); c.setFont(F_BOLD, 8); c.drawCentredString(x + bw / 2, bottom + h + 1.5 * mm, fmt_num(value, 2))
            c.setFont(F_REG, 7); c.setFillColor(GREY)
            shown = name
            while pdfmetrics.stringWidth(shown, F_REG, 7) > slot - 2 * mm and len(shown) > 4:
                shown = shown[:-2]
            c.drawCentredString(x + bw / 2, bottom - 4.5 * mm, shown if shown == name else shown.rstrip() + "…")


class DirectionsRanking(Flowable):
    """Classement des directions : rang, nom, point coloré sur l'échelle fragile/perfectible/solide,
    repère pointillé de l'organisation, rond gris de la campagne précédente, score et évolution."""

    ROW = 9 * mm

    def __init__(self, rows, org=None, previous_label="", width=CONTENT_W):
        """rows : [(nom, répondants, effectif, score, précédent ou None)] triés du plus solide au plus fragile."""
        super().__init__()
        self.rows, self.org, self.prev_label, self.width = rows, org, previous_label, width
        self.height = len(rows) * self.ROW + 14 * mm

    def wrap(self, *_a):
        return self.width, self.height

    def draw(self):
        c = self.canv
        name_w, val_w = 62 * mm, 24 * mm
        x0, w = 7 * mm + name_w, self.width - 7 * mm - name_w - val_w - 3 * mm
        top = self.height - 4 * mm
        c.setFont(F_REG, 7); c.setFillColor(GREY)
        for v in (1, 3.1, 4, 5):
            c.drawCentredString(_x(v, x0, w), top, fmt_num(v, 1) if v != int(v) else str(int(v)))
        for i, (name, n, head, score, before) in enumerate(self.rows):
            y = top - 3 * mm - (i + 1) * self.ROW
            c.setStrokeColor(RULE); c.setLineWidth(0.4); c.line(0, y + self.ROW, self.width, y + self.ROW)
            c.setFillColor(GREY); c.setFont(F_BOLD, 9); c.drawString(0, y + 4.2 * mm, str(i + 1))
            c.setFillColor(TEXT); c.setFont(F_BOLD, 8.5)
            shown = name
            while pdfmetrics.stringWidth(shown, F_BOLD, 8.5) > name_w - 2 * mm and len(shown) > 4:
                shown = shown[:-2]
            c.drawString(7 * mm, y + 5 * mm, shown if shown == name else shown.rstrip() + "…")
            c.setFillColor(GREY); c.setFont(F_REG, 6.8); c.drawString(7 * mm, y + 1.6 * mm, f"{n} répondants sur {head}")
            cy = y + 4.3 * mm
            for lo, hi, zc, _l in GLOBAL_ZONES:
                x1, x2 = _x(lo, x0, w), _x(hi, x0, w)
                c.setFillColor(colors.Color(zc.red, zc.green, zc.blue, alpha=0.22)); c.rect(x1, cy - 0.8 * mm, x2 - x1 - 0.5, 1.6 * mm, stroke=0, fill=1)
            if self.org is not None:
                c.setStrokeColor(NAVY); c.setDash(1.2, 1.2); c.setLineWidth(0.7)
                c.line(_x(self.org, x0, w), cy - 3 * mm, _x(self.org, x0, w), cy + 3 * mm); c.setDash()
            if before is not None:
                c.setStrokeColor(PREV); c.setFillColor(colors.white); c.setLineWidth(1)
                c.circle(_x(before, x0, w), cy, 1.3 * mm, stroke=1, fill=1)
            gc = global_color(score)
            c.setFillColor(gc); c.setStrokeColor(colors.white); c.setLineWidth(1)
            c.circle(_x(score, x0, w), cy, 1.8 * mm, stroke=1, fill=1)
            c.setFillColor(gc); c.setFont(F_BOLD, 10); c.drawRightString(self.width - 11 * mm, y + 3.3 * mm, fmt_num(score, 2))
            dt, dc = _delta_text(None if before is None else score - before)
            c.setFillColor(dc); c.setFont(F_BOLD, 7); c.drawRightString(self.width, y + 3.5 * mm, dt)
        x = 0
        c.setFont(F_REG, 7)
        for _lo, _hi, zc, lab in GLOBAL_ZONES:
            c.setFillColor(zc); c.circle(x + 1.3 * mm, 2.4 * mm, 1.3 * mm, stroke=0, fill=1)
            c.setFillColor(TEXT); c.drawString(x + 3.6 * mm, 1.6 * mm, lab); x += pdfmetrics.stringWidth(lab, F_REG, 7) + 8 * mm
        if self.prev_label:
            c.setStrokeColor(PREV); c.setFillColor(colors.white); c.circle(x + 1.3 * mm, 2.4 * mm, 1.1 * mm, stroke=1, fill=1)
            c.setFillColor(TEXT); c.drawString(x + 3.6 * mm, 1.6 * mm, self.prev_label); x += pdfmetrics.stringWidth(self.prev_label, F_REG, 7) + 8 * mm
        if self.org is not None:
            c.setStrokeColor(NAVY); c.setDash(1.2, 1.2); c.line(x + 1 * mm, 0.8 * mm, x + 1 * mm, 4 * mm); c.setDash()
            c.setFillColor(TEXT); c.drawString(x + 2.8 * mm, 1.6 * mm, "organisation")


FILL = {"forte": ("#2F7D4F", "#FFFFFF"), "à consolider": ("#A8D5BA", "#163D27"), "vigilance": ("#F6C98B", "#5A3200"), "priorité": ("#C8423B", "#FFFFFF")}
GLOBAL_LABEL = {STRONG: "SOLIDE", WATCH: "PERFECTIBLE", PRIORITY: "FRAGILE"}


def _signed(d):
    return "=" if abs(d) < 0.005 else f"{'+' if d > 0 else '−'}{fmt_num(abs(d), 2)}"


def heatmap_table(rows, org_row, dim_names, styles):
    """Carte de chaleur style cabinet, comme à l'écran : cases pleines graduées par lecture, écart à
    l'organisation sous chaque score (seulement si la ligne Organisation est publiée), point le plus
    faible de chaque direction encadré, colonne PSI global encadrée avec sa lecture, légende.
    rows / org_row : (nom, [scores des 4 dimensions], global, répondants)."""
    cell = ParagraphStyle("hm", parent=styles["cell_center"], fontName=F_BOLD, fontSize=10.5, leading=12)
    small = '<font size="7">{}</font>'
    head = [Paragraph("DIRECTION", styles["head"])] + [Paragraph(f'<font size="7">{h.upper()}</font>', styles["head_center"]) for h in dim_names] + ["", Paragraph("PSI GLOBAL", styles["head_center"])]
    data = [head]
    style = [("BACKGROUND", (0, 0), (-1, 0), NAVY), ("BACKGROUND", (5, 0), (5, -1), colors.white), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
             ("LINEBELOW", (0, 0), (-1, 0), 1.5, NAVY), ("LEFTPADDING", (1, 0), (4, 0), 1), ("RIGHTPADDING", (1, 0), (4, 0), 1), ("TOPPADDING", (0, 1), (-1, -1), 5), ("BOTTOMPADDING", (0, 1), (-1, -1), 5),
             ("GRID", (1, 1), (4, -1), 2, colors.white), ("LEFTPADDING", (5, 0), (5, -1), 0), ("RIGHTPADDING", (5, 0), (5, -1), 0)]
    org_dims, org_glob = (org_row[1], org_row[2]) if org_row else (None, None)
    all_rows = rows + ([org_row] if org_row else [])
    for r, (name, dims, glob, resp) in enumerate(all_rows, start=1):
        is_org = org_row is not None and r == len(all_rows)
        cells = [Paragraph(f'<b>{name}</b><br/><font size="7" color="#6B7280">{resp} répondants</font>', styles["cell"])]
        low = min(dims)
        for j, v in enumerate(dims):
            label, _c = dim_reading(v)
            bg, fg = FILL[label]
            text = f'<font color="{fg}">{fmt_num(v, 2)}'
            if org_dims is not None and not is_org:
                text += "<br/>" + small.format(_signed(v - org_dims[j]))
            cells.append(Paragraph(text + "</font>", cell))
            style.append(("BACKGROUND", (1 + j, r), (1 + j, r), colors.HexColor(bg)))
            if v == low and not is_org:
                style.append(("BOX", (1 + j, r), (1 + j, r), 2, NAVY))
        gc = global_color(glob)
        gtext = f'<font color="#{gc.hexval()[2:]}">{fmt_num(glob, 2)}<br/><font size="6.5">{GLOBAL_LABEL[gc]}</font></font>'
        if org_glob is not None and not is_org:
            gtext += "<br/>" + small.format(f'<font color="#6B7280">{_signed(glob - org_glob)}</font>')
        cells += ["", Paragraph(gtext, cell)]
        style += [("BOX", (6, r), (6, r), 1.5, gc), ("BACKGROUND", (6, r), (6, r), colors.Color(gc.red, gc.green, gc.blue, alpha=0.08))]
        data.append(cells)
    if org_row:
        style.append(("LINEABOVE", (0, len(all_rows)), (-1, len(all_rows)), 1.5, NAVY))
    t = Table(data, colWidths=[44 * mm] + [24 * mm] * 4 + [3 * mm, 27 * mm], repeatRows=1)
    t.setStyle(TableStyle(style))
    legend = [[Paragraph(f'<font color="{FILL[k][1]}"><b>{k.capitalize()}</b></font>', styles["cell_center"]) for k in ("priorité", "vigilance", "à consolider", "forte")]
              + [Paragraph('<font size="7" color="#6B7280">moins de 3,1 · 3,1 à 3,5 · 3,6 à 3,9 · 4 et plus — cadre foncé : point le plus faible de la direction</font>', styles["cell"])]]
    lg = Table(legend, colWidths=[25 * mm] * 4 + [CONTENT_W - 100 * mm])
    lg.setStyle(TableStyle([("BACKGROUND", (i, 0), (i, 0), colors.HexColor(FILL[k][0])) for i, k in enumerate(("priorité", "vigilance", "à consolider", "forte"))]
                           + [("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("TOPPADDING", (0, 0), (-1, -1), 2), ("BOTTOMPADDING", (0, 0), (-1, -1), 2)]))
    outer = Table([[t], [lg]], colWidths=[CONTENT_W])
    outer.setStyle(TableStyle([("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 1), (0, 1), 8)]))
    return outer
