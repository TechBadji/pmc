"""ID-3A Gap Analysis dans les rapports PDF : le profil objectif (cibles HSI et
SSI fixées dans l'évaluation, Altitude visée 100 %) face au profil réalisé,
comme la vue « Évaluation finale » de la Matrice ID-3A. GAP = Réalisé − Objectif."""
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.platypus import Flowable

from .feedforward_report import CONTENT_W, F_BOLD, F_REG, name_of
from .report_photos import draw_photo

GREEN = colors.HexColor("#1F7A4D")
RED = colors.HexColor("#C0392B")
NAVY = colors.HexColor("#1F2A44")
MUTED = colors.HexColor("#6B7280")
GRID = colors.HexColor("#E5E7EB")
PANEL = colors.HexColor("#F1F5F4")
ALTITUDE_TARGET = 100
# Paliers de performance de la matrice ID-3A (frontend theme.ts performanceColors).
TIERS = [("Très faible (< 50 %)", "#d03b3b"), ("Faible (50-74 %)", "#ec835a"), ("Moyenne (75-89 %)", "#898781"),
         ("Bonne (90-100 %)", "#81C784"), ("Exceptionnelle (> 100 %)", "#0ca30c")]


def tier_color(a):
    i = 0 if a < 50 else 1 if a < 75 else 2 if a < 90 else 3 if a <= 100 else 4
    return colors.HexColor(TIERS[i][1])


def tier_legend_html():
    """Légende « Lecture du contour » en balisage Paragraph."""
    return " · ".join(f'<font color="{c}"><b>{label}</b></font>' for label, c in TIERS)


def fmt(v):
    return f"{v:.1f}".replace(".", ",")


def signed(v, unit=""):
    sign = "+" if v > 0.04 else "−" if v < -0.04 else ""
    return f"{sign}{fmt(abs(v))}{unit}"


def signed_int(v, unit):
    v = round(v)
    return f"{'+' if v > 0 else '−' if v < 0 else ''}{abs(v)}{unit}"


def gap_values(e):
    """(hsi, ssi, hso, ssio, altitude) d'une évaluation, ou None sans objectif HSI/SSI."""
    hso, ssio = float(e.hso or 0), float(e.ssio or 0)
    if hso <= 0 or ssio <= 0:
        return None
    return float(e.hsi), float(e.ssi), hso, ssio, float(e.altitude_percentage)


class GapFigure(Flowable):
    """Une fiche d'analyse des écarts : repère SSI × HSI à gauche, panneau Altitude à droite."""

    def __init__(self, user, values, campaign_name, height=96 * mm):
        super().__init__()
        self.user, self.values, self.campaign, self.h = user, values, campaign_name, height

    def wrap(self, *_args):
        return CONTENT_W, self.h

    def draw(self):
        c = self.canv
        hsi, ssi, hso, ssio, alt = self.values
        gh, gs, ga = hsi - hso, ssi - ssio, alt - ALTITUDE_TARGET
        obj = tier_color(ALTITUDE_TARGET)
        real = tier_color(alt)
        altc = real
        H = self.h

        # Titre
        c.setFillColor(NAVY)
        c.setFont(F_BOLD, 10.5)
        title = f"ID-3A  |  GAP ANALYSIS {self.campaign.upper()}"
        c.drawString(0, H - 5 * mm, title)
        c.setFont(F_REG, 8)
        c.setFillColor(MUTED)
        c.drawString(c.stringWidth(title, F_BOLD, 10.5) + 4 * mm, H - 5 * mm,
                     name_of(self.user) + (f" · {self.user.position}" if self.user.position else ""))
        c.setStrokeColor(GREEN)
        c.setLineWidth(1.2)
        c.line(0, H - 7.5 * mm, CONTENT_W, H - 7.5 * mm)

        # Repère 1 à 5
        panel_w = 52 * mm
        x0, y0 = 14 * mm, 12 * mm
        pw, ph = CONTENT_W - panel_w - 6 * mm - x0, H - 7.5 * mm - 6 * mm - y0
        clamp = lambda v: min(5, max(1, v))  # noqa: E731
        sx = lambda v: x0 + (clamp(v) - 1) / 4 * pw  # noqa: E731
        sy = lambda v: y0 + (clamp(v) - 1) / 4 * ph  # noqa: E731
        c.setFont(F_REG, 6.5)
        for v in range(1, 6):
            c.setStrokeColor(GRID)
            c.setLineWidth(0.4)
            c.line(sx(v), y0, sx(v), y0 + ph)
            c.line(x0, sy(v), x0 + pw, sy(v))
            c.setFillColor(MUTED)
            c.drawCentredString(sx(v), y0 - 3.5 * mm, str(v))
            c.drawRightString(x0 - 2 * mm, sy(v) - 2, str(v))
        c.setStrokeColor(NAVY)
        c.setLineWidth(1)
        c.line(x0, y0, x0, y0 + ph)
        c.line(x0, y0, x0 + pw, y0)
        c.setFillColor(NAVY)
        c.setFont(F_BOLD, 7)
        c.drawCentredString(x0 + pw / 2, 2 * mm, "ATTITUDES — Soft Skills Index (SSI) /5")
        c.saveState()
        c.translate(3 * mm, y0 + ph / 2)
        c.rotate(90)
        c.drawCentredString(0, 0, "APTITUDES — Hard Skills Index (HSI) /5")
        c.restoreState()

        ox, oy, rx, ry = sx(ssio), sy(hso), sx(ssi), sy(hsi)
        bx, by = x0 + 4 * mm, y0 + 5 * mm
        # Projections
        for x, y, col in ((ox, oy, obj), (rx, ry, real)):
            c.saveState()
            c.setStrokeColor(col)
            c.setLineWidth(0.6)
            c.setDash(1.2, 1.8)
            c.line(bx, y, x, y)
            c.line(x, y, x, by)
            c.restoreState()
        # Accolades GAP
        for (x1, y1, x2, y2), g in (((bx, oy, bx, ry), gh), ((ox, by, rx, by), gs)):
            col = RED if g < 0 else GREEN
            c.setStrokeColor(col)
            c.setFillColor(col)
            c.setLineWidth(1.3)
            c.line(x1, y1, x2, y2)
            c.circle(x1, y1, 0.8 * mm, stroke=0, fill=1)
            c.circle(x2, y2, 0.8 * mm, stroke=0, fill=1)
        c.setFont(F_BOLD, 6.5)
        obj_above = oy >= ry
        c.setFillColor(obj)
        c.drawString(bx + 2 * mm, oy + (1.5 * mm if obj_above else -3.5 * mm), fmt(hso))
        c.setFillColor(real)
        c.drawString(bx + 2 * mm, ry + (-3.5 * mm if obj_above else 1.5 * mm), fmt(hsi))
        if abs(oy - ry) > 9 * mm:
            c.setFont(F_BOLD, 7.5)
            c.setFillColor(RED if gh < 0 else GREEN)
            c.drawString(bx + 2 * mm, (oy + ry) / 2 - 1, f"GAP HSI : {signed(gh)} pt")
        c.setFont(F_BOLD, 7.5)
        c.setFillColor(RED if gs < 0 else GREEN)
        c.drawCentredString((ox + rx) / 2, by + 6.5 * mm, f"GAP SSI : {signed(gs)} pt")
        c.setFont(F_BOLD, 6.5)
        left_real = rx < ox
        c.setFillColor(real)
        (c.drawRightString if left_real else c.drawString)(rx, by + 2 * mm, fmt(ssi))
        c.setFillColor(obj)
        (c.drawString if left_real else c.drawRightString)(ox, by + 2 * mm, fmt(ssio))

        # Flèche Objectif → Réalisé, dans le sens de la progression
        r = 5.5 * mm
        dx, dy = rx - ox, ry - oy
        d = (dx * dx + dy * dy) ** 0.5
        if d > 2 * r + 4 * mm:
            ux, uy, g = dx / d, dy / d, r + 1.6 * mm
            x1, y1, x2, y2 = ox + ux * g, oy + uy * g, rx - ux * g, ry - uy * g
            col = RED if ga < 0 or (gh < 0 and gs < 0) else GREEN
            c.setStrokeColor(col)
            c.setFillColor(col)
            c.setLineWidth(1.5)
            c.line(x1, y1, x2 - ux * 2 * mm, y2 - uy * 2 * mm)
            p = c.beginPath()
            p.moveTo(x2, y2)
            p.lineTo(x2 - ux * 3 * mm - uy * 1.6 * mm, y2 - uy * 3 * mm + ux * 1.6 * mm)
            p.lineTo(x2 - ux * 3 * mm + uy * 1.6 * mm, y2 - uy * 3 * mm - ux * 1.6 * mm)
            p.close()
            c.drawPath(p, stroke=0, fill=1)

        # Portraits : pourcentage au-dessus (comme la matrice), Obj. / Réal. en dessous
        profiles = ((ox, oy, obj, "Obj.", ALTITUDE_TARGET), (rx, ry, real, "Réal.", alt))
        for x, y, col, _label, _a in profiles:
            c.setFillColor(colors.white)
            c.setStrokeColor(col)
            c.setLineWidth(1.6)
            c.circle(x, y, r + 0.8 * mm, stroke=1, fill=1)
            draw_photo(c, self.user, x, y, r, ring=col)
        # Textes après les portraits, sur fond blanc : lisibles même quand les portraits se chevauchent.
        for x, y, col, label, a in profiles:
            for txt, size, ty in ((f"{round(a)}%", 8.5, y + r + 2.2 * mm), (label, 6.5, y - r - 3.6 * mm)):
                w = c.stringWidth(txt, F_BOLD, size)
                c.setFillColor(colors.white)
                c.rect(x - w / 2 - 0.6 * mm, ty - 0.5 * mm, w + 1.2 * mm, size * 0.8 + 0.8 * mm, stroke=0, fill=1)
                c.setFillColor(col)
                c.setFont(F_BOLD, size)
                c.drawCentredString(x, ty, txt)

        # Panneau Altitude
        px = CONTENT_W - panel_w
        top = H - 7.5 * mm - 4 * mm
        c.setFillColor(PANEL)
        c.roundRect(px, y0 - 4 * mm, panel_w, top - y0 + 4 * mm, 2 * mm, stroke=0, fill=1)
        ix = px + 4 * mm
        c.setFillColor(NAVY)
        c.setFont(F_BOLD, 9)
        c.drawString(ix, top - 6 * mm, "ALTITUDE")
        c.setFont(F_REG, 6.5)
        c.setFillColor(MUTED)
        c.drawString(ix, top - 9.5 * mm, "Performance individuelle (%)")
        for i, (label, value, col) in enumerate((("Objectif initial", f"{ALTITUDE_TARGET} %", obj), ("Résultat atteint", f"{round(alt)} %", altc))):
            yy = top - 17 * mm - i * 10 * mm
            c.setStrokeColor(col)
            c.setFillColor(colors.white)
            c.setLineWidth(1.2)
            c.circle(ix + 3.5 * mm, yy, 3.6 * mm, stroke=1, fill=1)
            draw_photo(c, self.user, ix + 3.5 * mm, yy, 3 * mm, ring=col)
            c.setFont(F_REG, 6.3)
            c.setFillColor(MUTED)
            c.drawString(ix + 9 * mm, yy + 1 * mm, label)
            c.setFont(F_BOLD, 9.5)
            c.setFillColor(col)
            c.drawString(ix + 9 * mm, yy - 3 * mm, value)
        yy = top - 38 * mm
        c.setStrokeColor(GRID)
        c.setLineWidth(0.5)
        c.line(ix, yy + 3 * mm, px + panel_w - 4 * mm, yy + 3 * mm)
        c.setFont(F_BOLD, 6.5)
        c.setFillColor(NAVY)
        c.drawString(ix, yy - 1 * mm, "GAP PERFORMANCE")
        c.setFont(F_BOLD, 16)
        c.setFillColor(altc)
        c.drawString(ix, yy - 8 * mm, signed_int(ga, " pts"))
        c.setFont(F_REG, 6.3)
        c.setFillColor(MUTED)
        c.drawString(ix, yy - 11.5 * mm, f"{round(alt)} % − {ALTITUDE_TARGET} %")
        # Synthèse des écarts
        yy -= 15 * mm
        c.line(ix, yy, px + panel_w - 4 * mm, yy)
        for i, (k, v, g) in enumerate((("HSI", f"{signed(gh)} pt", gh), ("SSI", f"{signed(gs)} pt", gs), ("Altitude", signed_int(ga, " pp"), ga))):
            ty = yy - 5 * mm - i * 4.6 * mm
            c.setFont(F_BOLD, 8.5)
            c.setFillColor(NAVY)
            c.drawString(ix, ty, k)
            c.setFillColor(RED if g < 0 else GREEN)
            c.drawRightString(px + panel_w - 4 * mm, ty, v)
