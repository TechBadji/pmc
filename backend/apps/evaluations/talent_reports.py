"""
Rapports PDF des rubriques fondées sur les évaluations :

  - Matrice ID-3A : Aptitudes (HSI) × Attitudes (SSI) = Altitude ;
  - 9 Box : performance (Altitude) × progression depuis la campagne précédente ;
  - ID-TPD (Talents Performance Dashboard) : classement, paliers, trajectoires ;
  - Performance ID d'une personne : sa fiche, son historique, ses forces.

Les règles de classement reprennent exactement celles des écrans
(`ID3AMatrixPage.tsx`, `TalentsDashboardPage.tsx`) : un même collaborateur
doit tomber dans la même case à l'écran et dans le rapport. Même mise en page
que les autres rapports (briques de `feedforward_report`).
"""
import math
import re
from collections import Counter, defaultdict
from dataclasses import dataclass

from django.db.models import Q
from django.utils import timezone
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.platypus import CondPageBreak, Flowable, NextPageTemplate, Spacer

from apps.core.models import Department, PerformanceProfile, User

from .feedforward_report import (
    BLUE,
    CONTENT_W,
    F_BOLD,
    F_REG,
    F_SEMI,
    GREY,
    LIGHT,
    NAVY,
    ORANGE,
    RED,
    RULE,
    TEAL,
    TEXT,
    TINT_ORANGE,
    TINT_TEAL,
    BarList,
    Builder,
    para,
    ReportError,
    escape,
    fmt_num,
    fmt_pct,
    fr_date,
    name_of,
    pct,
    slug,
)
from .models import Evaluation, EvaluationCampaign, SkillNote
from .report_ai import render_executive, render_recommendations, strategic_summary
from . import report_filters as RF
from .skill_scale import legend as skill_legend, score_label
from .report_photos import PeopleStrip, Portrait, draw_photo, full_body_of
from .gap_pdf import GapFigure, gap_values, tier_legend_html

GREEN = colors.HexColor("#4A9A52")
RATINGS = [("VERY_LOW", "Très faible", "< 50 %", RED), ("LOW", "Faible", "50-74 %", ORANGE), ("AVERAGE", "Moyen", "75-89 %", colors.HexColor("#D9B42C")),
           ("GOOD", "Bon", "90-100 %", TEAL), ("OUTSTANDING", "Exceptionnel", "> 100 %", GREEN)]
RATING_LABEL = {k: label for k, label, _r, _c in RATINGS}
RATING_COLOR = {k: color for k, _l, _r, color in RATINGS}


# ---------------------------------------------------------------------------
# Périmètre commun : une direction (services compris) ou toute l'entreprise
# ---------------------------------------------------------------------------
GROUPS = {
    "leadership": "Équipe dirigeante",
    "directors": "Tous les directeurs",
    "service_heads": "Tous les responsables de services",
}


class People:
    """Ce sur quoi porte un rapport : l'organisation entière, un groupe
    (équipe dirigeante, directeurs, responsables de services — mêmes groupes
    qu'à l'écran), une direction avec ses services, ou une seule personne."""

    def __init__(self, company, team=None, group=None, person=None):
        self.company, self.team, self.group, self.person = company, team, group, person

    @classmethod
    def of(cls, company, target):
        return target if isinstance(target, cls) else cls(company, target)

    @property
    def is_org(self):
        return self.team is None and self.group is None and self.person is None

    @property
    def spans_departments(self):
        """Vrai quand le périmètre couvre plusieurs directions : la lecture par direction a alors un sens."""
        return self.is_org or self.group is not None

    @property
    def name(self):
        if self.person is not None:
            return name_of(self.person)
        if self.group:
            return GROUPS[self.group]
        return self.company.name if self.is_org else self.team.name

    @property
    def label(self):
        if self.person is not None:
            return name_of(self.person)
        if self.group:
            return f"le périmètre « {GROUPS[self.group]} » de {self.company.name}"
        return f"l'organisation {self.company.name}" if self.is_org else f"la direction « {self.team.name} »"

    def of_label(self, bold=True):
        """« de » suivi du libellé, contracté comme il se doit : du périmètre, de l'organisation, d'Aïcha…"""
        label = self.label
        if label.startswith("le "):
            prep, rest = "du ", label[3:]
        elif label.startswith("les "):
            prep, rest = "des ", label[4:]
        elif label[:1].lower() in "aeiouyhéèêàâîôûœ":
            prep, rest = "d'", label
        else:
            prep, rest = "de ", label
        return f"{prep}<b>{escape(rest)}</b>" if bold else f"{prep}{rest}"

    def department_ids(self):
        if self.team is None:
            return None
        from apps.core.scoping import descendant_ids

        return descendant_ids([self.team.id], self.team.company_id)

    def users(self):
        qs = User.objects.filter(company=self.company).exclude(role=User.Role.SUPER_ADMIN)
        if self.person is not None:
            return qs.filter(pk=self.person.pk)
        if self.group == "leadership":
            return qs.filter(role__in=[User.Role.COMPANY_ADMIN, User.Role.MANAGER])
        if self.group in ("directors", "service_heads"):
            heads = Department.objects.filter(company=self.company, manager__isnull=False, manager__role=User.Role.MANAGER)
            heads = heads.filter(parent__isnull=self.group == "directors")
            return qs.filter(pk__in=heads.values("manager_id")).distinct()
        if self.team is not None:
            # Le directeur n'est pas compté dans l'équipe qu'il dirige.
            qs = qs.filter(department_id__in=self.department_ids())
            if self.team.manager_id:
                qs = qs.exclude(pk=self.team.manager_id)
        return qs.distinct()

    def evaluations(self, campaign):
        qs = Evaluation.objects.filter(campaign=campaign, user__in=self.users())
        rows = list(qs
                    .select_related("user", "user__department", "campaign")
                    .prefetch_related("skill_scores__skill_item__matrix"))
        # Paliers retenus à l'écran (palier calculé, d'où le filtre en Python) : seule la
        # campagne du rapport est filtrée, la comparaison reste complète.
        if RF.get("ratings") and campaign.pk == RF.get("campaign_id"):
            rows = [e for e in rows if e.performance_rating in RF.get("ratings")]
        return rows


def _cover(kicker, eyebrow, title, subtitle, prepared_for, scope, campaign, screen, classification="CONFIDENTIEL"):
    today = timezone.localdate()
    return dict(
        label="RAPPORT D'ANALYSE", kicker=kicker, eyebrow=eyebrow, title=title, subtitle=subtitle,
        meta=[("Préparé pour", prepared_for), ("Périmètre", scope),
              ("Période couverte", f"Du {fr_date(campaign.start_date)} au {fr_date(campaign.end_date)}"), ("Date d'édition", fr_date(today))],
        classification=classification, screen=screen,
    )


def _intro(b, text, confidentiality):
    b.add(Spacer(1, 1), NextPageTemplate("body"))
    b.h1_plain("À propos de ce rapport")
    for paragraph in text:
        b.p(paragraph)
    b.box("Confidentialité", confidentiality, tint=TINT_ORANGE, color=ORANGE)
    b.toc()


def _recommendations(b, recs, intro="Des actions ciblées, portées et datées", ai=None):
    """Recommandations stratégiques rédigées (si la rédaction a répondu), puis le plan d'actions opérationnel."""
    if ai:
        b.h1("Recommandations stratégiques", "Les décisions qui comptent, portées et mesurées")
        render_recommendations(b, ai, escape, mm, CONTENT_W)
        if not recs:
            return
        b.h2("Plan d'actions opérationnel", room=40 * mm)
    else:
        b.h1("Plan de recommandations", intro)
    b.table("Actions opérationnelles" if ai else "Recommandations", ["#", "Action", "Porteur", "Horizon", "Priorité"],
            [[str(i), escape(r[0]), escape(r[1]), escape(r[2]), r[3]] for i, r in enumerate(recs, 1)],
            [8 * mm, 92 * mm, 30 * mm, 22 * mm, 18 * mm], align=["center", "left", "left", "center", "center"])


def _f(value):
    return float(value) if value is not None else None


def previous_campaign(company, campaign):
    if RF.get("compare") is not None:
        return RF.get("compare")
    return EvaluationCampaign.objects.filter(company=company, start_date__lt=campaign.start_date).order_by("-start_date").first()


def _department_name(user):
    return user.department.name if user.department_id else "—"


# ---------------------------------------------------------------------------
# Matrice ID-3A
# ---------------------------------------------------------------------------
QUADRANTS = [
    ("talents", "Talents clés", "Aptitudes et attitudes au-dessus du seuil : à fidéliser et à responsabiliser.", GREEN),
    ("experts", "Experts techniques", "Aptitudes solides, attitudes à développer : coaching comportemental, travail en équipe.", BLUE),
    ("relational", "Potentiel relationnel", "Attitudes porteuses, aptitudes à renforcer : formation technique, mentorat métier.", TEAL),
    ("watch", "Zone de vigilance", "Aptitudes et attitudes sous le seuil : plan de développement rapproché et décision à terme.", RED),
]
QUADRANT = {k: (label, text, color) for k, label, text, color in QUADRANTS}
# Niveau moyen d'une compétence : 3 sur 5, pour les savoir-faire comme pour les savoir-être.
ID3A_MID = 3.0


def quadrant_of(hsi, ssi):
    if hsi >= ID3A_MID:
        return "talents" if ssi >= ID3A_MID else "experts"
    return "relational" if ssi >= ID3A_MID else "watch"


def initials(user):
    name = name_of(user)
    parts = [p for p in name.replace("-", " ").split() if p]
    if len(parts) == 1:
        # Comptes de démonstration nommés d'après leur login (EMP12, SBS3) : le numéro les distingue.
        digits = re.search(r"\d+$", parts[0])
        return digits.group(0) if digits else parts[0][:3]
    return (parts[0][0] + parts[-1][0]).upper()


def _fit_domain(values, lo_min=1.0, hi_max=6.0, mid=3.0):
    """Cadrage « ajusté aux données », comme la page Matrice ID-3A : de l'indice le plus faible au plus
    élevé, avec une marge pour les vignettes, arrondi au 0,5, sans perdre 3 (frontière des quadrants)
    et sur une étendue d'au moins 2 points."""
    if not values:
        return lo_min, hi_max
    lo = max(lo_min, math.floor((min([mid] + values) - 0.3) * 2) / 2)
    hi = min(hi_max, math.ceil((max([mid] + values) + 0.3) * 2) / 2)
    while hi - lo < 2:
        if lo > lo_min:
            lo -= 0.5
        if hi - lo < 2 and hi < hi_max:
            hi += 0.5
    return lo, hi


class QuadrantChart(Flowable):
    """Matrice ID-3A : SSI en abscisse, HSI en ordonnée ; quadrants au niveau moyen (3) en pointillés,
    niveau élevé (4) en pointillés aussi ; axes cadrés sur les indices affichés, comme sur la plateforme."""

    HIGH = 4.0

    def __init__(self, points, size=118 * mm, axis_max=5.0, photo=3.4 * mm, trails=None):
        super().__init__()
        self.points, self.size, self.photo = points, size, photo
        # Trajectoires (comparaison) : (ssi_départ, hsi_départ, ssi_arrivée, hsi_arrivée), dans l'ordre du temps.
        self.trails = trails or []
        xs = [p[1] for p in points] + [t[0] for t in self.trails] + [t[2] for t in self.trails]
        ys = [p[2] for p in points] + [t[1] for t in self.trails] + [t[3] for t in self.trails]
        self.xd, self.yd = _fit_domain(xs), _fit_domain(ys)
        self.width, self.height = CONTENT_W, size + 14 * mm

    def wrap(self, *_args):
        return self.width, self.height

    def draw(self):
        c, s = self.canv, self.size
        x0, y0 = (self.width - s) / 2 + 6 * mm, 10 * mm
        (xl, xh), (yl, yh) = self.xd, self.yd
        X = lambda v: x0 + s * (min(max(v, xl), xh) - xl) / (xh - xl)
        Y = lambda v: y0 + s * (min(max(v, yl), yh) - yl) / (yh - yl)
        mx, my = X(ID3A_MID), Y(ID3A_MID)
        tints = {"watch": "#FBECEC", "relational": "#E7F6F4", "experts": "#EAF2FA", "talents": "#E9F4EA"}
        for key, (ax, ay, bx, by) in {"watch": (x0, y0, mx, my), "relational": (mx, y0, x0 + s, my),
                                      "experts": (x0, my, mx, y0 + s), "talents": (mx, my, x0 + s, y0 + s)}.items():
            if bx > ax and by > ay:
                c.setFillColor(colors.HexColor(tints[key]))
                c.rect(ax, ay, bx - ax, by - ay, stroke=0, fill=1)
        c.setStrokeColor(RULE)
        c.setLineWidth(0.5)
        c.setFont(F_REG, 6.5)
        c.setFillColor(GREY)
        v = xl
        while v <= xh + 1e-9:
            c.line(X(v), y0, X(v), y0 + s)
            c.drawCentredString(X(v), y0 - 3.5 * mm, fmt_num(v, 1 if v % 1 else 0))
            v += 0.5
        v = yl
        while v <= yh + 1e-9:
            c.line(x0, Y(v), x0 + s, Y(v))
            c.drawRightString(x0 - 1.5 * mm, Y(v) - 1, fmt_num(v, 1 if v % 1 else 0))
            v += 0.5
        # Niveau moyen (3) : frontière des quadrants ; niveau élevé (4) : compétences élevées.
        c.setStrokeColor(NAVY)
        c.setLineWidth(0.9)
        c.setDash(3, 2)
        c.line(mx, y0, mx, y0 + s)
        c.line(x0, my, x0 + s, my)
        c.setStrokeColor(GREEN)
        c.setDash(2, 2)
        hx, hy = (X(self.HIGH) if xl < self.HIGH < xh else None), (Y(self.HIGH) if yl < self.HIGH < yh else None)
        if hx is not None:
            c.line(hx, y0, hx, y0 + s)
        if hy is not None:
            c.line(x0, hy, x0 + s, hy)
        c.setDash()
        c.setFont(F_SEMI, 6)
        c.setFillColor(GREEN)
        if hx is not None:
            c.drawString(hx + 1 * mm, y0 + 6 * mm, "4 · élevé")
        if hy is not None:
            c.drawRightString(x0 + s - 1 * mm, hy + 1 * mm, "4 · élevé")
        c.setFont(F_SEMI, 7)
        c.setFillColor(NAVY)
        for key, (lx, ly, align) in {"experts": (2 * mm, s - 4 * mm, "l"), "talents": (s - 2 * mm, s - 4 * mm, "r"),
                                     "watch": (2 * mm, 2 * mm, "l"), "relational": (s - 2 * mm, 2 * mm, "r")}.items():
            text = QUADRANT[key][0].upper()
            (c.drawString if align == "l" else c.drawRightString)(x0 + lx, y0 + ly, text)
        c.setFont(F_SEMI, 7.5)
        c.drawCentredString(x0 + s / 2, y0 - 8 * mm, "ATTITUDES — SSI (Soft Skills)")
        c.saveState()
        c.translate(x0 - 8 * mm, y0 + s / 2)
        c.rotate(90)
        c.drawCentredString(0, 0, "APTITUDES — HSI (Hard Skills)")
        c.restoreState()
        at = lambda ssi, hsi: (X(ssi), Y(hsi))
        R, r_old = self.photo, 1.6 * mm
        # Positions de comparaison (estompées) sous les flèches, comme sur la plateforme.
        olds = [t[4] for t in self.trails if len(t) > 4]
        # Point de départ : un simple point à la couleur du palier (la vignette photo reste à l'arrivée).
        for o_ssi, o_hsi, _alt, col, _user in olds:
            ox, oy = at(o_ssi, o_hsi)
            c.setFillColor(colors.white)
            c.circle(ox, oy, r_old + 0.5, stroke=0, fill=1)
            c.setFillColor(col)
            c.circle(ox, oy, r_old, stroke=0, fill=1)
        for t in self.trails:
            a_ssi, a_hsi, z_ssi, z_hsi = t[:4]
            (ax, ay), (zx, zy) = at(a_ssi, a_hsi), at(z_ssi, z_hsi)
            if len(t) > 4:  # l'extrémité qui est la position de comparaison porte la petite vignette
                old_is_start = (t[4][0], t[4][1]) == (a_ssi, a_hsi)
                ga, gz = (r_old, R) if old_is_start else (R, r_old)
                ga, gz = ga + 0.8 * mm, gz + 0.8 * mm
            else:
                ga, gz = 1.1 * mm, R + 0.8 * mm
            dist = math.hypot(zx - ax, zy - ay)
            if dist <= ga + gz + 1 * mm:
                continue
            ux, uy = (zx - ax) / dist, (zy - ay) / dist
            sx_, sy_ = ax + ux * ga, ay + uy * ga
            tip_x, tip_y = zx - ux * gz, zy - uy * gz
            c.saveState()
            c.setStrokeColor(colors.HexColor("#7B8494"))
            c.setFillColor(colors.HexColor("#7B8494"))
            c.setLineWidth(0.9)
            c.setDash(3, 2)
            c.line(sx_, sy_, tip_x - ux * 1.4 * mm, tip_y - uy * 1.4 * mm)
            c.setDash()
            path = c.beginPath()
            path.moveTo(tip_x, tip_y)
            path.lineTo(tip_x - ux * 2 * mm - uy * 1 * mm, tip_y - uy * 2 * mm + ux * 1 * mm)
            path.lineTo(tip_x - ux * 2 * mm + uy * 1 * mm, tip_y - uy * 2 * mm - ux * 1 * mm)
            path.close()
            c.drawPath(path, stroke=0, fill=1)
            c.restoreState()
        taken = []
        labels = []
        for point in self.points:
            label, ssi, hsi, color = point[:4]
            user = point[4] if len(point) > 4 else None
            x, y = X(ssi), Y(hsi)
            # Vignette : la photo de la personne cerclée de la couleur de son palier, sinon ses initiales.
            draw_photo(c, user, x, y, R, ring=color, ring_width=1.6, label=label)
            taken.append((x - R, y - R, x + R, y + R))
            if len(point) > 5 and point[5] is not None:
                labels.append((x, y, R, f"{fmt_num(point[5], 1)} %", color, 1.0))
        for o_ssi, o_hsi, alt, col, _user in olds:
            ox, oy = at(o_ssi, o_hsi)
            taken.append((ox - r_old, oy - r_old, ox + r_old, oy + r_old))
            labels.append((ox, oy, r_old, f"{fmt_num(alt, 1)} %", col, 0.99))
            labels.append((ox, oy, r_old, f"HSI {fmt_num(o_hsi, 1)} · SSI {fmt_num(o_ssi, 1)}", GREY, 0.98))
        # Pourcentage au-dessus de la vignette (en dessous, ou à côté, s'il chevauche autre chose).
        for x, y, rad, txt, col, alpha in labels:
            size = 7 if alpha == 1.0 else 6.4 if alpha == 0.99 else 5.6
            from reportlab.pdfbase.pdfmetrics import stringWidth
            w = stringWidth(txt, F_BOLD, size)
            spots = [(x - w / 2, y + rad + 0.8 * mm), (x - w / 2, y - rad - 0.8 * mm - size), (x + rad + 0.8 * mm, y - size / 2), (x - rad - 0.8 * mm - w, y - size / 2)]
            if alpha == 0.98:
                spots = [spots[1], spots[2], spots[3], spots[0]]
            for lx, ly in spots:
                rect = (lx, ly - 0.5, lx + w, ly + size)
                if all(rect[2] < o[0] or rect[0] > o[2] or rect[3] < o[1] or rect[1] > o[3] for o in taken):
                    break
            else:
                lx, ly = x - w / 2, y + rad + 0.8 * mm
                rect = (lx, ly - 0.5, lx + w, ly + size)
            taken.append(rect)
            c.saveState()
            c.setFont(F_BOLD, size)
            c.setFillColor(col)
            c.drawString(lx, ly, txt)
            c.restoreState()

def filters_page(b, filters, indices_title, header, rows, widths, people=None, people_title=None, portrait=None):
    """Page « Filtres et indices de la période » : la sélection faite à l'écran
    (périmètre, campagne, effectif…) et les indices qui en découlent."""
    b.h1("Filtres et indices de la période", "La sélection faite à l'écran et les indices qui en découlent")
    if portrait is not None:  # rapport individuel : la personne filtrée, en grand
        b.add(portrait)
    filters = list(filters) + [(k, escape(v)) for k, v in RF.extra_rows()]
    b.table("Filtres sélectionnés", ["Filtre", "Valeur"], [[escape(k), v] for k, v in filters], [60 * mm, 110 * mm], align=["left", "left"])
    if people:
        # En grand, une rangée par bloc pour s'écouler d'une page à l'autre.
        b.h2(people_title or "Personnes concernées", room=60 * mm)
        for i in range(0, len(people), 6):
            b.add(PeopleStrip(people[i:i + 6], per_row=6, radius=8.5))
    if rows:
        b.table(indices_title, header, rows, widths, align=["left"] + ["center"] * (len(header) - 1))


def campaign_label(campaign):
    return f"{escape(campaign.name)} (du {fr_date(campaign.start_date)} au {fr_date(campaign.effective_end_date)})"


def scope_headcount(scope):
    users = scope.users()
    return users.filter(is_active=True).count() or users.count()


GAP_FIGURES_MAX = 20


def _gap_section(b, rows, campaign):
    """Évaluation finale : le réalisé face aux objectifs HSI/SSI et à l'Altitude visée (100 %)."""
    with_gap = [r for r in rows if r["gap"]]
    b.h1("Évaluation finale — analyse des écarts", "Le profil réalisé face au profil objectif, dans les trois dimensions ID-3A")
    if not with_gap:
        b.p("Aucune évaluation de la sélection ne porte d'objectifs HSI et SSI : l'analyse des écarts n'est pas possible. "
            "Les objectifs se fixent compétence par compétence dans l'évaluation.")
        return
    gaps = [(r, r["gap"][0] - r["gap"][2], r["gap"][1] - r["gap"][3], r["gap"][4] - 100) for r in with_gap]
    n = len(gaps)
    b.p("Pour chaque personne, l'écart (GAP) est le réalisé moins l'objectif : en points pour les indices HSI et SSI, notés de 1 à 5, "
        "en points de pourcentage (pp) pour l'Altitude, dont l'objectif est 100 %. Les objectifs HSI et SSI sont ceux fixés dans l'évaluation.")
    b.kpis([
        (str(n), "personnes avec des objectifs HSI / SSI"),
        (signed_avg(sum(g[1] for g in gaps) / n, " pt"), "écart HSI moyen"),
        (signed_avg(sum(g[2] for g in gaps) / n, " pt"), "écart SSI moyen"),
        (fmt_pct(pct(sum(1 for g in gaps if g[1] >= 0 and g[2] >= 0), n)), "atteignent leurs deux cibles"),
    ])
    ordered = sorted(gaps, key=lambda g: g[3] + 20 * (g[1] + g[2]))
    b.table("Écarts par personne (Réalisé − Objectif)", ["Personne", "HSI obj.", "HSI réal.", "GAP HSI", "SSI obj.", "SSI réal.", "GAP SSI", "Altitude", "GAP Alt."],
            [[escape(name_of(r["user"])), fmt_num(r["gap"][2], 1), fmt_num(r["gap"][0], 1), signed_avg(gh, ""), fmt_num(r["gap"][3], 1),
              fmt_num(r["gap"][1], 1), signed_avg(gs, ""), fmt_pct(round(r["gap"][4])), signed_avg(ga, " pp", 0)] for r, gh, gs, ga in ordered],
            [40 * mm, 15 * mm, 16 * mm, 16 * mm, 15 * mm, 16 * mm, 16 * mm, 17 * mm, 19 * mm], align=["left"] + ["center"] * 8,
            note="classement des écarts les plus défavorables aux plus favorables")
    shown = ordered[:GAP_FIGURES_MAX]
    b.h2("Fiches individuelles" + (f" — les {GAP_FIGURES_MAX} écarts les plus marqués" if n > GAP_FIGURES_MAX else ""), room=100 * mm)
    b.p("<b>Lecture du contour</b> (paliers de la matrice ID-3A) : " + tier_legend_html()
        + ". Le pourcentage au-dessus de chaque portrait est l'Altitude ; la flèche va de l'objectif (Obj.) au réalisé (Réal.).")
    for r, *_ in shown:
        b.add(CondPageBreak(100 * mm), GapFigure(r["user"], r["gap"], campaign.name), Spacer(1, 4 * mm))


def signed_avg(v, unit, digits=1):
    v = round(v, digits)
    sign = "+" if v > 0 else "−" if v < 0 else ""
    return f"{sign}{fmt_num(abs(v), digits)}{unit}"


def build_id3a_report(company, campaign, team, prepared_for):
    scope = People.of(company, team)
    evals = scope.evaluations(campaign)
    if not evals:
        raise ReportError(f"Aucune évaluation n'a été enregistrée pour {scope.label} sur la campagne « {campaign.name} » : la matrice ID-3A n'a rien à présenter.")
    rows = []
    for e in evals:
        hsi, ssi, alt = float(e.hsi), float(e.ssi), float(e.altitude_percentage)
        rows.append(dict(user=e.user, gap=gap_values(e), hsi=hsi, ssi=ssi, alt=alt, rating=e.performance_rating, q=quadrant_of(hsi, ssi),
                         biz=_f(e.business_objectives_score), ppl=_f(e.people_objectives_score)))
    n = len(rows)
    by_q = Counter(r["q"] for r in rows)
    avg = lambda key: sum(r[key] for r in rows) / n
    prev_camp = previous_campaign(company, campaign)
    # Campagne de comparaison postérieure (choisie sur la matrice) : l'évolution se lit de l'affichée vers elle.
    later = bool(prev_camp and prev_camp.start_date > campaign.start_date)
    prev = {}
    if prev_camp:
        for e in scope.evaluations(prev_camp):
            prev[e.user_id] = (float(e.hsi), float(e.ssi), float(e.altitude_percentage), e.performance_rating)

    today = timezone.localdate()
    b = Builder(f"ID-PMC, Matrice ID-3A, {company.name}, {campaign.name} — {n} évaluations, édition du {fr_date(today)}", company=company)
    chosen = RF.get("compare") is not None
    compare_txt = (f" comparée à « {prev_camp.name} »" if chosen and prev_camp else "")
    cover = _cover(f"MATRICE ID-3A · {campaign.name.upper()}", "APTITUDES × ATTITUDES = ALTITUDE", "Matrice ID-3A",
                   f"{scope.name} — {campaign.name}{compare_txt}", prepared_for, f"{scope.name} · {n} personnes évaluées", campaign, "3A")
    _intro(b, [
        f"Ce rapport présente la matrice ID-3A {scope.of_label()} sur la campagne « {escape(campaign.name)} ». Chaque "
        "personne évaluée y est placée selon ses <b>Aptitudes</b> (indice des savoir-faire, HSI) et ses <b>Attitudes</b> (indice des "
        "savoir-être, SSI), notées de 1 à 5 lors de l'évaluation ; son <b>Altitude</b> est la moyenne de ses objectifs business et people.",
        *([f"Comme demandé, chaque position est comparée à celle de la campagne <b>« {escape(prev_camp.name)} »</b> : la matrice trace "
           "le chemin de chacun d'une campagne à l'autre, et les mouvements de quadrant sont détaillés plus loin."
           + ("" if prev else f" Personne de ce périmètre n'a toutefois été évalué sur « {escape(prev_camp.name)} » : aucune trajectoire n'est tracée.")]
          if chosen and prev_camp else []),
        "La matrice éclaire les décisions de développement : qui fidéliser, qui accompagner, sur quelles compétences investir. "
        "Elle ne se lit jamais seule, mais avec la personne et son manager.",
    ], ["Ce rapport est nominatif. Il est destiné à la Direction Générale, à l'encadrement concerné et à la fonction RH."])

    talents_share = pct(by_q["talents"], n)
    # Les trois ratios d'équipe de la page Matrice ID-3A, toujours repris dans l'analyse.
    def team_ratios(alts):
        if not alts:
            return None
        return {"TAP": sum(alts) / len(alts), "TPR": 100 * sum(1 for v in alts if v >= 90) / len(alts),
                "TOPR": 100 * sum(1 for v in alts if v > 100) / len(alts)}
    # Arrondis au dixième une fois pour toutes : tableau, puces et synthèse donnent les mêmes écarts.
    ratios = {k: round(v, 1) for k, v in team_ratios([r["alt"] for r in rows]).items()}
    ratios_prev = {k: round(v, 1) for k, v in team_ratios([v[2] for v in prev.values()]).items()} if prev else None
    RATIO_LABEL = {"TAP": "TAP — Performance moyenne d'équipe", "TPR": "TPR — Équipe ≥ 90 %", "TOPR": "TOPR — Équipe > 100 %"}
    ratings = Counter(r["rating"] for r in rows)
    gap = avg("hsi") - avg("ssi")
    transitions = Counter()
    if prev:
        for r in rows:
            if r["user"].id in prev:
                transitions[f"{QUADRANT[quadrant_of(prev[r['user'].id][0], prev[r['user'].id][1])][0]} -> {QUADRANT[r['q']][0]}"] += 1
    by_dept_facts = defaultdict(list)
    for r in rows:
        by_dept_facts[_department_name(r["user"])].append(r)
    filters_page(b, [("Périmètre", escape(scope.name)), ("Campagne", campaign_label(campaign)),
                     ("Effectif", f"{scope_headcount(scope)} personnes"), ("Personnes évaluées", str(n))],
                 "Indices de la période", ["Indice", "Valeur"],
                 [["Aptitudes moyennes (HSI)", f"{fmt_num(avg('hsi'), 2)} / 5"], ["Attitudes moyennes (SSI)", f"{fmt_num(avg('ssi'), 2)} / 5"],
                  ["Altitude moyenne", fmt_pct(round(avg('alt')))]]
                 + [[RATIO_LABEL[k], fmt_pct(round(v))] for k, v in ratios.items()]
                 + [[QUADRANT[k][0], f"{by_q.get(k, 0)} personne(s)"] for k in ("talents", "experts", "relational", "watch")],
                 [110 * mm, 60 * mm])
    ai = strategic_summary("Matrice ID-3A (Aptitudes × Attitudes = Altitude)", scope.label, campaign.name, {
        "grille_du_cabinet": {
            "niveau_moyen_competence": "3 sur 5, en Hard Skills (HSI, aptitudes) comme en Soft Skills (SSI, attitudes)",
            "quadrants": {label: text for _k, label, text, _c in QUADRANTS},
            "altitude": "moyenne des taux d'atteinte des objectifs business et people ; paliers : très faible < 50 %, faible 50-74 %, moyen 75-89 %, bon 90-100 %, exceptionnel > 100 %",
        },
        "effectif_evalue": n,
        "ratios_d_equipe_a_analyser_systematiquement": {
            "definitions": {"TAP": "performance moyenne d'équipe : moyenne des Altitudes", "TPR": "part de l'équipe dont l'Altitude est d'au moins 90 %",
                            "TOPR": "part de l'équipe qui dépasse 100 % de ses objectifs"},
            "consigne": "commenter explicitement TAP, TPR et TOPR (niveau, lecture, et évolution s'il y a une campagne de comparaison) dans la synthèse et les recommandations",
            "valeurs_pct": {k: round(v, 1) for k, v in ratios.items()},
            "valeurs_campagne_de_comparaison_pct": {k: round(v, 1) for k, v in ratios_prev.items()} if ratios_prev else None,
        },
        "moyennes": {"HSI": round(avg("hsi"), 2), "SSI": round(avg("ssi"), 2), "altitude_pct": round(avg("alt"), 1), "ecart_HSI_moins_SSI": round(gap, 2)},
        "quadrants": {QUADRANT[k][0]: {"effectif": by_q[k], "part_pct": pct(by_q[k], n),
                                       "altitude_moyenne_pct": round(sum(r["alt"] for r in rows if r["q"] == k) / by_q[k], 1) if by_q[k] else None}
                      for k, *_ in QUADRANTS},
        "paliers_de_performance": {RATING_LABEL[k]: ratings[k] for k, *_ in RATINGS},
        "objectifs_moyens": {"business_pct": round(sum(r["biz"] or 0 for r in rows) / n, 1), "people_pct": round(sum(r["ppl"] or 0 for r in rows) / n, 1)},
        "campagne_precedente": prev_camp.name if prev else None,
        "comparaison_choisie_par_l_utilisateur": chosen,
        "changements_de_quadrant_depuis_la_campagne_precedente": dict(transitions) if prev else None,
        "par_direction": {d: {"evalues": len(rs), "HSI": round(sum(r["hsi"] for r in rs) / len(rs), 2), "SSI": round(sum(r["ssi"] for r in rs) / len(rs), 2),
                              "altitude_pct": round(sum(r["alt"] for r in rs) / len(rs), 1), "talents_cles_pct": pct(sum(1 for r in rs if r["q"] == "talents"), len(rs))}
                          for d, rs in sorted(by_dept_facts.items())} if scope.spans_departments else None,
        "personnes": [{"nom": name_of(r["user"]), "poste": r["user"].position, "HSI": round(r["hsi"], 2), "SSI": round(r["ssi"], 2),
                       "altitude_pct": round(r["alt"]), "quadrant": QUADRANT[r["q"]][0]} for r in rows[:80]],
    })
    b.h1("Synthèse exécutive", ai.headline if ai else ("Un vivier de talents clés à fidéliser" if talents_share >= 50 else
         "Un potentiel réel, mais une part importante des équipes à accompagner"))
    b.kpis([(str(n), "personnes évaluées"), (fmt_num(avg("hsi"), 2), "indice moyen des Aptitudes (HSI)"),
            (fmt_num(avg("ssi"), 2), "indice moyen des Attitudes (SSI)"), (fmt_pct(talents_share), "en quadrant « Talents clés »")])
    b.kpis([(fmt_pct(round(ratios["TAP"])), "TAP — performance moyenne d'équipe"), (fmt_pct(round(ratios["TPR"])), "TPR — équipe ≥ 90 %"),
            (fmt_pct(round(ratios["TOPR"])), "TOPR — équipe > 100 %")])
    if ai:
        render_executive(b, ai, para, escape)
    else:
        msgs = [f"<b>Répartition.</b> " + ", ".join(f"{by_q[k]} {QUADRANT[k][0].lower()} ({fmt_pct(pct(by_q[k], n))})" for k, *_ in QUADRANTS) + "."]
        msgs.append(f"<b>Équilibre.</b> " + ("Les aptitudes devancent les attitudes" if gap > 0.15 else "Les attitudes devancent les aptitudes" if gap < -0.15
                                             else "Aptitudes et attitudes sont équilibrées") + f" (écart moyen {fmt_num(abs(gap), 2)}).")
        msgs.append(f"<b>Altitude.</b> {ratings['GOOD'] + ratings['OUTSTANDING']} personnes atteignent ou dépassent leurs objectifs (≥ 90 %), "
                    f"{ratings['VERY_LOW'] + ratings['LOW']} restent sous 75 %.")
        if prev:
            moved = sum(transitions.values()) - sum(v for k, v in transitions.items() if k.split(' -> ')[0] == k.split(' -> ')[1])
            msgs.append(f"<b>Mouvements.</b> {moved} personne(s) " + (f"changent de quadrant entre « {escape(campaign.name)} » et « {escape(prev_camp.name)} »."
                        if later else f"ont changé de quadrant depuis « {escape(prev_camp.name)} »."))
        b.bullets(msgs)

    # Ratios d'équipe : toujours présentés et commentés, avec leur évolution quand une campagne de comparaison existe.
    def ratio_reading(k, v):
        if k == "TAP":
            return "objectifs atteints en moyenne" if v >= 90 else "en dessous du seuil de 90 % : performance collective à relever" if v >= 75 else "performance collective faible : priorité d'accompagnement"
        if k == "TPR":
            return "une majorité atteint ses objectifs" if v >= 50 else "moins de la moitié de l'équipe atteint ses objectifs"
        return "une part notable dépasse ses objectifs : à reconnaître" if v >= 25 else "peu de dépassements d'objectifs" if v > 0 else "personne ne dépasse ses objectifs"
    b.h1("Ratios d'équipe", "TAP, TPR et TOPR")
    head = ["Ratio", escape(campaign.name)] + ([escape(prev_camp.name), "Écart"] if ratios_prev else []) + ["Lecture"]
    body = []
    for k, v in ratios.items():
        row = [RATIO_LABEL[k], fmt_pct(round(v))]
        if ratios_prev:
            d = (v - ratios_prev[k]) if not later else (ratios_prev[k] - v)
            row += [fmt_pct(round(ratios_prev[k])), f"{'+' if d > 0 else ''}{fmt_num(d, 1)} pt"]
        body.append(row + [ratio_reading(k, v)])
    b.table("Ratios d'équipe de la matrice ID-3A", head, body,
            ([52 * mm, 22 * mm, 22 * mm, 18 * mm, 56 * mm] if ratios_prev else [55 * mm, 25 * mm, 90 * mm]),
            align=(["left", "center", "center", "center", "left"] if ratios_prev else ["left", "center", "left"]),
            note="TAP = moyenne des Altitudes ; TPR = part de l'équipe à 90 % et plus ; TOPR = part de l'équipe au-delà de 100 %"
                 + (" ; écart en points, de la campagne la plus ancienne vers la plus récente" if ratios_prev else ""))
    b.bullets([f"<b>{k}.</b> {fmt_pct(round(v))} : {ratio_reading(k, v)}"
               + (f" ({'+' if ((v - ratios_prev[k]) if not later else (ratios_prev[k] - v)) > 0 else ''}"
                  f"{fmt_num((v - ratios_prev[k]) if not later else (ratios_prev[k] - v), 1)} pt par rapport à « {escape(prev_camp.name)} »)." if ratios_prev else ".")
               for k, v in ratios.items()])

    b.h1("Méthodologie", "Deux indices de compétences, un seuil, quatre quadrants")
    b.bullets([
        "<b>HSI — Aptitudes.</b> Moyenne pondérée des notes (1 à 5) des savoir-faire du référentiel métier de la personne.",
        "<b>SSI — Attitudes.</b> Moyenne pondérée des notes (1 à 5) des savoir-être du référentiel comportemental.",
        f"<b>Quadrants.</b> Une compétence est jugée de niveau moyen à {fmt_num(ID3A_MID, 0)} sur 5, en Hard Skills comme en Soft Skills : "
        "ce niveau sépare les quadrants, comme à l'écran — Talents clés (les deux indices à 3 ou plus), Experts techniques, Potentiel relationnel, Zone de vigilance.",
        "<b>Altitude.</b> Moyenne du taux d'atteinte des objectifs business et people ; paliers : très faible (< 50 %), faible (50-74 %), "
        "moyen (75-89 %), bon (90-100 %), exceptionnel (> 100 %).",
    ])

    b.h1("La matrice", "Où se situe chacun")
    points = [(initials(r["user"]), r["ssi"], r["hsi"], RATING_COLOR.get(r["rating"], GREY), r["user"], r["alt"]) for r in rows]
    # Comparaison choisie : la trajectoire de chacun, toujours de la campagne la plus ancienne vers la plus récente.
    trails = []
    if chosen and prev:
        for r in rows:
            p = prev.get(r["user"].id)
            if p:
                # (ssi, hsi) de départ et d'arrivée, puis la position de comparaison : (ssi, hsi, %, couleur, personne).
                if later:  # comparaison postérieure : départ = campagne affichée (point), arrivée = comparaison (vignette)
                    trails.append((r["ssi"], r["hsi"], p[1], p[0], (r["ssi"], r["hsi"], r["alt"], RATING_COLOR.get(r["rating"], GREY), r["user"])))
                    points = [pt for pt in points if pt[4] is not r["user"]]
                    points.append((initials(r["user"]), p[1], p[0], RATING_COLOR.get(p[3], GREY), r["user"], p[2]))
                else:
                    trails.append((p[1], p[0], r["ssi"], r["hsi"], (p[1], p[0], p[2], RATING_COLOR.get(p[3], GREY), r["user"])))
    note = ("vignette = photo de la personne (initiales à défaut), cercle et pourcentage = performance et son palier ; "
            "point = position de départ (campagne la plus ancienne), avec sa performance au-dessus et ses indices HSI · SSI ; pointillés bleus = niveau moyen (3), frontière "
            "des quadrants ; pointillés verts = niveau élevé (4) ; axes cadrés de l'indice le plus faible au plus élevé, comme sur la plateforme ; "
            "chacun en grand au trombinoscope ci-dessous")
    if trails:
        first, last = (campaign.name, prev_camp.name) if later else (prev_camp.name, campaign.name)
        note += (f" ; flèche pointillée = trajectoire de « {first} » vers « {last} » ({len(trails)} personne(s) évaluée(s) sur les deux campagnes)"
                 + (" — le point marque « " + campaign.name + " », la campagne du rapport, la vignette « " + prev_camp.name + " »" if later else ""))
    b.figure_block("Matrice ID-3A — Aptitudes × Attitudes" + (f", comparée à « {prev_camp.name} »" if trails else ""),
                   QuadrantChart(points, size=158 * mm, photo=6.4 * mm, trails=trails), note=note)
    b.h1("Trombinoscope par quadrant", "Chaque personne de la sélection : ses indices HSI et SSI, puis son Altitude")
    for key, label, text, color in QUADRANTS:
        members = sorted([r for r in rows if r["q"] == key], key=lambda r: -(r["hsi"] + r["ssi"]))
        if members:
            # Trombinoscope du quadrant : chaque personne de la sélection en grand.
            b.h2(f"{label} — {len(members)} personne(s)", room=60 * mm)
            b.p(f"<i>{escape(text)}</i>", "small_grey")
            cards = [(r["user"], name_of(r["user"]), f"HSI {fmt_num(r['hsi'], 1)}, SSI {fmt_num(r['ssi'], 1)}, {fmt_pct(round(r['alt']))}", color)
                     for r in members]
            for i in range(0, len(cards), 6):  # une rangée par bloc : le trombinoscope s'écoule d'une page à l'autre
                b.add(PeopleStrip(cards[i:i + 6], per_row=6, radius=8.5))

    b.h1("Altitude et paliers de performance", "L'atteinte des objectifs, en regard des compétences")
    b.figure_block("Répartition par palier de performance",
                   BarList([(f"{label} ({rng})", ratings[k], str(ratings[k])) for k, label, rng, _c in RATINGS], color=BLUE, label_width=60 * mm))
    b.table("Altitude moyenne par quadrant", ["Quadrant", "Effectif", "HSI", "SSI", "Altitude"],
            [[label, str(by_q[k]), fmt_num(sum(r["hsi"] for r in rows if r["q"] == k) / by_q[k], 2) if by_q[k] else "—",
              fmt_num(sum(r["ssi"] for r in rows if r["q"] == k) / by_q[k], 2) if by_q[k] else "—",
              fmt_pct(round(sum(r["alt"] for r in rows if r["q"] == k) / by_q[k])) if by_q[k] else "—"] for k, label, *_ in QUADRANTS],
            [60 * mm, 25 * mm, 28 * mm, 28 * mm, 29 * mm], align=["left", "center", "center", "center", "center"])

    if prev:
        b.h1("Comparaison avec la campagne choisie" if chosen else "Évolution depuis la campagne précédente", f"Comparaison avec « {prev_camp.name} »")
        evo = []
        for r in rows:
            p = prev.get(r["user"].id)
            if not p:
                continue
            # Toujours dans l'ordre du temps : la campagne la plus ancienne d'abord.
            a, z = ((r["hsi"], r["ssi"], r["alt"]), p) if later else (p, (r["hsi"], r["ssi"], r["alt"]))
            evo.append([escape(name_of(r["user"])), f"{fmt_num(a[0], 2)} » {fmt_num(z[0], 2)}", f"{fmt_num(a[1], 2)} » {fmt_num(z[1], 2)}",
                        f"{fmt_pct(round(a[2]))} » {fmt_pct(round(z[2]))}", QUADRANT[quadrant_of(a[0], a[1])][0], QUADRANT[quadrant_of(z[0], z[1])][0]])
        evo.sort(key=lambda row: row[0])
        first, last = (campaign.name, prev_camp.name) if later else (prev_camp.name, campaign.name)
        b.table(f"Indices et quadrant, de « {first} » à « {last} »", ["Personne", "HSI", "SSI", "Altitude", "Avant", "Maintenant"], evo,
                [38 * mm, 25 * mm, 25 * mm, 28 * mm, 27 * mm, 27 * mm], align=["left", "center", "center", "center", "center", "center"])

    if scope.spans_departments:
        by_dept = defaultdict(list)
        for r in rows:
            by_dept[_department_name(r["user"])].append(r)
        b.h1("Lecture par direction", "Les équilibres diffèrent d'une direction à l'autre")
        b.table("Indices moyens par direction", ["Direction", "Évalués", "HSI", "SSI", "Altitude", "Talents clés"],
                [[escape(d), str(len(rs)), fmt_num(sum(r["hsi"] for r in rs) / len(rs), 2), fmt_num(sum(r["ssi"] for r in rs) / len(rs), 2),
                  fmt_pct(round(sum(r["alt"] for r in rs) / len(rs))), fmt_pct(pct(sum(1 for r in rs if r["q"] == "talents"), len(rs)))]
                 for d, rs in sorted(by_dept.items())],
                [56 * mm, 20 * mm, 22 * mm, 22 * mm, 24 * mm, 26 * mm], align=["left", "center", "center", "center", "center", "center"])

    _gap_section(b, rows, campaign)

    recs = []
    if by_q["watch"]:
        recs.append((f"Établir un plan de développement rapproché pour les {by_q['watch']} personne(s) en zone de vigilance, avec un point à 3 mois", "Managers et RH", "3 mois", "Haute"))
    if by_q["experts"]:
        recs.append(("Accompagner les experts techniques sur les savoir-être : coaching, feedback, travail en binôme", "Managers", "6 mois", "Moyenne"))
    if by_q["relational"]:
        recs.append(("Renforcer les savoir-faire du potentiel relationnel : formation métier et mentorat par un expert", "RH et managers", "6 mois", "Moyenne"))
    if by_q["talents"]:
        recs.append(("Fidéliser les talents clés : missions élargies, visibilité, plan de carrière et préparation de la relève", "Direction Générale et RH", "En continu", "Moyenne"))
    if ratings["VERY_LOW"] + ratings["LOW"]:
        recs.append(("Revoir avec chaque personne sous 75 % d'Altitude la faisabilité de ses objectifs et les moyens alloués", "Managers", "1 mois", "Haute"))
    _recommendations(b, recs or [("Maintenir le dispositif et mesurer à nouveau à la prochaine campagne", "Managers", "Prochaine campagne", "Basse")], ai=ai)

    b.h1_plain("Annexe — Détail par personne")
    b.table("Indices et Altitude par personne", ["Personne", "Direction", "HSI", "SSI", "Altitude", "Palier", "Quadrant"],
            [[escape(name_of(r["user"])), escape(_department_name(r["user"])), fmt_num(r["hsi"], 2), fmt_num(r["ssi"], 2),
              fmt_pct(round(r["alt"])), RATING_LABEL.get(r["rating"], ""), QUADRANT[r["q"]][0]] for r in sorted(rows, key=lambda r: name_of(r["user"]))],
            [34 * mm, 36 * mm, 15 * mm, 15 * mm, 19 * mm, 22 * mm, 29 * mm], align=["left", "left", "center", "center", "center", "center", "center"])
    return b.render(f"Matrice ID-3A — {scope.name} — {campaign.name}", "Rapport Matrice ID-3A", f"Matrice ID-3A · {scope.name}",
                    campaign.name, "CONFIDENTIEL", cover)


# ---------------------------------------------------------------------------
# 9 Box et ID-TPD
# ---------------------------------------------------------------------------
BOXES = {
    "02": ("Redressement prometteur", "Soutenir et sécuriser la progression"),
    "12": ("Talent en accélération", "Développer et responsabiliser davantage"),
    "22": ("Leader moteur", "Reconnaître, fidéliser et élargir l'impact"),
    "01": ("Progrès à consolider", "Accompagnement rapproché"),
    "11": ("Contributeur en développement", "Plan ciblé de progression"),
    "21": ("Performeur solide", "Maintenir, challenger et préparer la relève"),
    "00": ("Situation critique", "Diagnostic profond et décision rapide"),
    "10": ("Manager à risque", "Plan de redressement et suivi rapproché"),
    "20": ("Haut performeur en décélération", "Prévenir l'essoufflement ou le déclin"),
}
BOX_COLOR = {"22": GREEN, "21": TEAL, "12": TEAL, "20": colors.HexColor("#D9B42C"), "11": BLUE, "02": BLUE,
             "10": ORANGE, "01": ORANGE, "00": RED}
PERF_BANDS = ["Faible (< 75 %)", "Moyen (75-89 %)", "Élevé (≥ 90 %)"]
PROG_BANDS = ["Régression ou nulle (≤ 0 %)", "Modérée (0-6 %)", "Forte (≥ 6 %)"]


def perf_band(perf):
    return 0 if perf < 75 else 1 if perf < 90 else 2


def prog_band(prog):
    return 0 if prog <= 0 else 1 if prog < 6 else 2


@dataclass
class Talent:
    user: object
    performance: float
    previous: float | None
    rating: str

    @property
    def progression(self):
        if self.previous in (None, 0):
            return None
        return round((self.performance - self.previous) / self.previous * 1000) / 10

    @property
    def box(self):
        return None if self.progression is None else f"{perf_band(self.performance)}{prog_band(self.progression)}"


def talents(scope, campaign):
    """Un point par personne évaluée : sa progression se mesure depuis sa
    propre évaluation précédente, comme à l'écran."""
    users = scope.users()
    evals = list(Evaluation.objects.filter(user__in=users, campaign__start_date__lte=campaign.start_date, campaign__company=scope.company)
                 .select_related("user", "user__department", "campaign").order_by("campaign__start_date"))
    by_user = defaultdict(list)
    for e in evals:
        by_user[e.user_id].append(e)
    out, history = [], {}
    for uid, lst in by_user.items():
        idx = next((i for i, e in enumerate(lst) if e.campaign_id == campaign.id), None)
        history[uid] = lst
        if idx is None:
            continue
        e = lst[idx]
        # Référence : la campagne « Comparer à » de la page si elle est choisie, sinon la précédente évaluation.
        if RF.get("compare") is not None:
            base = next((x for x in lst[:idx] if x.campaign_id == RF.get("compare").id), None)
        else:
            base = lst[idx - 1] if idx > 0 else None
        prev = float(base.altitude_percentage) if base is not None else None
        out.append(Talent(e.user, float(e.altitude_percentage), prev, e.performance_rating))
    if RF.get("ratings"):
        out = [t for t in out if t.rating in RF.get("ratings")]
    return sorted(out, key=lambda t: -t.performance), history


def _fit(text, font, size, width):
    from reportlab.pdfbase.pdfmetrics import stringWidth
    if stringWidth(text, font, size) <= width:
        return text
    while text and stringWidth(text + "…", font, size) > width:
        text = text[:-1]
    return text.rstrip() + "…"


class NineBoxGrid(Flowable):
    def __init__(self, counts, names, axis_label="PROGRESSION vs campagne précédente"):
        super().__init__()
        self.counts, self.names, self.axis_label = counts, names, axis_label
        self.width, self.height = CONTENT_W, 196 * mm

    def wrap(self, *_args):
        return self.width, self.height

    def draw(self):
        c = self.canv
        left, bottom = 24 * mm, 14 * mm
        cw, ch = (self.width - left) / 3, (self.height - bottom - 2 * mm) / 3
        for px in range(3):
            for py in range(3):
                key = f"{px}{py}"
                x, y = left + px * cw, bottom + py * ch
                color = BOX_COLOR[key]
                c.setFillColor(colors.Color(color.red, color.green, color.blue, alpha=0.13))
                c.setStrokeColor(colors.white)
                c.setLineWidth(2)
                c.rect(x, y, cw, ch, stroke=1, fill=1)
                c.setFillColor(color)
                c.rect(x + 1, y + ch - 1.6 * mm, cw - 2, 1.6 * mm, stroke=0, fill=1)
                c.setFillColor(NAVY)
                c.setFont(F_BOLD, 7.6)
                c.drawString(x + 3 * mm, y + ch - 6.5 * mm, _fit(BOXES[key][0], F_BOLD, 7.6, cw - 6 * mm))
                c.setFont(F_REG, 6.4)
                c.setFillColor(GREY)
                c.drawString(x + 3 * mm, y + ch - 10 * mm, _fit(BOXES[key][1], F_REG, 6.4, cw - 6 * mm))
                c.setFont(F_BOLD, 18)
                c.setFillColor(color)
                c.drawRightString(x + cw - 3 * mm, y + 3 * mm, str(self.counts.get(key, 0)))
                names = self.names.get(key, [])
                fit = max(0, int((ch - 19 * mm) / (7.6 * mm)))
                shown = names if len(names) <= fit else names[: max(0, fit - 1)]
                for i, entry in enumerate(shown):
                    nm, person = entry if isinstance(entry, tuple) else (entry, None)
                    # Photos agrandies (5 mm de diamètre) : chacun se reconnaît d'un coup d'œil.
                    line_y = y + ch - 17 * mm - i * 7.6 * mm
                    draw_photo(c, person, x + 6.6 * mm, line_y + 1 * mm, 3.5 * mm, ring=color, ring_width=0.8)
                    c.setFillColor(TEXT)
                    c.setFont(F_REG, 7.2)
                    c.drawString(x + 11.6 * mm, line_y, _fit(nm, F_REG, 7.2, cw - 23 * mm))
                if len(names) > len(shown):
                    c.setFillColor(GREY)
                    c.setFont(F_REG, 6.8)
                    c.drawString(x + 3.4 * mm, y + ch - 17 * mm - len(shown) * 7.6 * mm, f"+ {len(names) - len(shown)} autre(s)")
        c.setFont(F_SEMI, 6.8)
        c.setFillColor(NAVY)
        for i, label in enumerate(PERF_BANDS):
            c.drawCentredString(left + (i + 0.5) * cw, bottom - 4.5 * mm, label)
        c.drawCentredString(left + 1.5 * cw, bottom - 10 * mm, "PERFORMANCE — Altitude (% des objectifs)")
        for i, label in enumerate(PROG_BANDS):
            c.saveState()
            c.translate(left - 4 * mm, bottom + (i + 0.5) * ch)
            c.rotate(90)
            c.drawCentredString(0, 0, label)
            c.restoreState()
        c.saveState()
        c.translate(left - 12 * mm, bottom + 1.5 * ch)
        c.rotate(90)
        c.drawCentredString(0, 0, self.axis_label)
        c.restoreState()


class TrajectoryChart(Flowable):
    """Trajectoire de la performance : pour chacun, l'Altitude de la campagne de
    référence (point gris) reliée par une flèche à l'Altitude actuelle (vignette),
    sur les paliers du 9 Box (75 % et 90 %)."""

    ROW = 9 * mm

    def __init__(self, rows, ref_name, now_name):
        super().__init__()
        # rows : (user, nom, altitude de référence, altitude actuelle, couleur de la case)
        self.rows, self.ref_name, self.now_name = rows, ref_name, now_name
        self.width, self.height = CONTENT_W, len(rows) * self.ROW + 22 * mm

    def wrap(self, *_args):
        return self.width, self.height

    def draw(self):
        c = self.canv
        left, right, bottom = 46 * mm, 8 * mm, 14 * mm
        w = self.width - left - right
        top = self.height - 6 * mm
        hi = max(125.0, max(max(r[2], r[3]) for r in self.rows) + 5)
        x = lambda v: left + w * max(0.0, min(v, hi)) / hi
        bands = [(0, 75, "#FBECEC", "Faible"), (75, 90, "#FDF3E6", "Moyen"), (90, hi, "#E9F4EA", "Élevé")]
        for a, z, tint, label in bands:
            c.setFillColor(colors.HexColor(tint))
            c.rect(x(a), bottom, x(z) - x(a), top - bottom, stroke=0, fill=1)
            c.setFont(F_SEMI, 6.5)
            c.setFillColor(GREY)
            c.drawCentredString((x(a) + x(z)) / 2, top + 1.5 * mm, label.upper())
        c.setFont(F_REG, 6.5)
        for v in range(0, int(hi) + 1, 25):
            c.setStrokeColor(RULE)
            c.setLineWidth(0.4)
            c.line(x(v), bottom, x(v), top)
            c.setFillColor(GREY)
            c.drawCentredString(x(v), bottom - 3.5 * mm, f"{v} %")
        for v in (75, 90):
            c.setStrokeColor(NAVY)
            c.setDash(3, 2)
            c.line(x(v), bottom, x(v), top)
            c.setDash()
        c.setFont(F_SEMI, 7.5)
        c.setFillColor(NAVY)
        c.drawCentredString(left + w / 2, bottom - 9 * mm, f"ALTITUDE — de « {self.ref_name} » (point gris) à « {self.now_name} » (photo)")
        for i, (user, name, ref, now, color) in enumerate(self.rows):
            y = top - (i + 0.5) * self.ROW
            c.setFont(F_REG, 7.5)
            c.setFillColor(TEXT)
            c.drawRightString(left - 3 * mm, y - 2.5, name[:30])
            ax, zx = x(ref), x(now)
            c.setStrokeColor(GREY)
            c.setFillColor(GREY)
            c.setLineWidth(0.9)
            c.circle(ax, y, 1.3 * mm, stroke=0, fill=1)
            photo = 3.4 * mm
            if abs(zx - ax) > photo + 1.5 * mm:
                d = 1 if zx > ax else -1
                tip = zx - d * (photo + 0.4 * mm)
                c.line(ax, y, tip - d * 1.2 * mm, y)
                path = c.beginPath()
                path.moveTo(tip, y)
                path.lineTo(tip - d * 1.8 * mm, y + 1 * mm)
                path.lineTo(tip - d * 1.8 * mm, y - 1 * mm)
                path.close()
                c.drawPath(path, stroke=0, fill=1)
            draw_photo(c, user, zx, y, photo, ring=color, ring_width=1.1)


def _de(name):
    """« de Charles », « d'Ibrahima »."""
    return f"d'{name}" if name[:1].lower() in "aeiouyéèêàâîïôöûü" else f"de {name}"


def _xpos(perf):
    raw = max(0.0, perf) / 75 if perf < 75 else 1 + (perf - 75) / 15 if perf < 90 else 2 + min(1.0, (perf - 90) / 35)
    return min(3 - 0.14, max(0.14, raw))


def _ypos(prog):
    raw = 1 + max(-30.0, prog) / 30 if prog <= 0 else 1 + prog / 6 if prog < 6 else 2 + min(1.0, (prog - 6) / 24)
    return min(3 - 0.2, max(0.2, raw))


def progression_trail(history, user_id, compare, campaign):
    """Tracé de progression d'une personne, comme à l'écran : ses évaluations
    de la campagne de comparaison jusqu'à la campagne affichée, chacune
    mesurée par rapport à l'Altitude de la campagne de comparaison."""
    lst = history.get(user_id, [])
    base = next((e for e in lst if e.campaign_id == compare.id), None)
    if base is None or not float(base.altitude_percentage):
        return []
    ref = float(base.altitude_percentage)
    out = []  # le tracé part de la campagne de comparaison elle-même (progression nulle) : même entre deux campagnes voisines, la flèche se voit
    for e in lst:
        if e.campaign.start_date < compare.start_date or e.campaign.start_date > campaign.start_date:
            continue
        perf = float(e.altitude_percentage)
        out.append((e.campaign.name, perf, round((perf - ref) / ref * 1000) / 10, e.performance_rating))
    return out


class TrailMatrix(Flowable):
    """Matrice 9 Box d'une personne avec son tracé de progression, comme sur la
    page Talents : un jalon par campagne (nom et Altitude), des flèches en
    pointillés colorées par le palier atteint, la photo à la position actuelle."""

    def __init__(self, user, steps, axis_label, height=92 * mm):
        super().__init__()
        self.user, self.steps, self.axis_label = user, steps, axis_label
        self.width, self.height = CONTENT_W, height

    def wrap(self, *_args):
        return self.width, self.height

    def draw(self):
        c = self.canv
        left, bottom = 14 * mm, 12 * mm
        cw, ch = (self.width - left) / 3, (self.height - bottom - 2 * mm) / 3
        for px in range(3):
            for py in range(3):
                key = f"{px}{py}"
                x, y = left + px * cw, bottom + py * ch
                color = BOX_COLOR[key]
                c.setFillColor(colors.Color(color.red, color.green, color.blue, alpha=0.10))
                c.setStrokeColor(colors.white)
                c.setLineWidth(1.5)
                c.rect(x, y, cw, ch, stroke=1, fill=1)
                c.setFillColor(color)
                c.rect(x + 1, y + ch - 1.1 * mm, cw - 2, 1.1 * mm, stroke=0, fill=1)
                c.setFillColor(GREY)
                c.setFont(F_SEMI, 6.2)
                c.drawString(x + 2.5 * mm, y + ch - 4.6 * mm, _fit(BOXES[key][0].upper(), F_SEMI, 6.2, cw - 5 * mm))
        c.setFont(F_SEMI, 6.4)
        c.setFillColor(NAVY)
        for i, label in enumerate(PERF_BANDS):
            c.drawCentredString(left + (i + 0.5) * cw, bottom - 4 * mm, label)
        c.drawCentredString(left + 1.5 * cw, bottom - 8.5 * mm, "PERFORMANCE — Altitude (% des objectifs)")
        c.saveState()
        c.translate(left - 4 * mm, bottom + 1.5 * ch)
        c.rotate(90)
        c.drawCentredString(0, 0, self.axis_label)
        c.restoreState()
        pts = [(left + _xpos(perf) * cw, bottom + _ypos(prog) * ch) for _n, perf, prog, _r in self.steps]
        step_r, photo_r = 1.6 * mm, 7 * mm
        for i in range(1, len(pts)):
            (x1, y1), (x2, y2) = pts[i - 1], pts[i]
            col = RATING_COLOR.get(self.steps[i][3], GREY)
            dx, dy = x2 - x1, y2 - y1
            dist = math.hypot(dx, dy) or 1
            ux, uy = dx / dist, dy / dist
            end_r = (photo_r + 0.8 * mm) if i == len(pts) - 1 else (step_r + 0.6 * mm)
            if dist <= step_r + end_r + 2 * mm:
                continue
            sx, sy = x1 + ux * (step_r + 0.6 * mm), y1 + uy * (step_r + 0.6 * mm)
            tx, ty = x2 - ux * end_r, y2 - uy * end_r
            head = 2.2 * mm
            c.setStrokeColor(col)
            c.setFillColor(col)
            c.setLineWidth(1.3)
            c.setDash(3, 2)
            c.line(sx, sy, tx - ux * head * 0.8, ty - uy * head * 0.8)
            c.setDash()
            path = c.beginPath()
            path.moveTo(tx, ty)
            path.lineTo(tx - ux * head - uy * head * 0.5, ty - uy * head + ux * head * 0.5)
            path.lineTo(tx - ux * head + uy * head * 0.5, ty - uy * head - ux * head * 0.5)
            path.close()
            c.drawPath(path, stroke=0, fill=1)
        from reportlab.pdfbase.pdfmetrics import stringWidth
        lo_x, hi_x = left + 1 * mm, self.width - 1 * mm
        taken = []  # rectangles déjà occupés (x0, y0, x1, y1) : les étiquettes ne se chevauchent pas

        def free(r):
            return all(r[2] < o[0] or r[0] > o[2] or r[3] < o[1] or r[1] > o[3] for o in taken)

        def place(text, font, size, x, y, gap, extra=()):
            """Étiquette centrée au-dessus du point, sinon dessous, sinon à droite ou à gauche."""
            w = stringWidth(text, font, size)
            cands = [(x + gap + w / 2, y - size / 3), (x - gap - w / 2, y - size / 3)]
            for k in range(6):
                cands[k * 2:k * 2] = [(x, y + gap + k * (size + 2.5)), (x, y - gap - size - k * (size + 2.5))]
            best = None
            for cx, by in cands:
                cx = min(hi_x - w / 2, max(lo_x + w / 2, cx))
                r = (cx - w / 2 - 0.5, by - 1, cx + w / 2 + 0.5, by + size)
                if r[3] <= bottom + 3 * ch - 1.2 * mm and r[1] >= bottom and free(r):
                    best = (cx, by, r)
                    break
            if best is None:
                cx, by = min(hi_x - w / 2, max(lo_x + w / 2, x)), y + gap
                best = (cx, by, (cx - w / 2, by - 1, cx + w / 2, by + size))
            cx, by, r = best
            taken.append(r)
            if abs(by - y) > gap + size + 1:  # étiquette éloignée : un trait fin la relie à son point
                c.setStrokeColor(GREY)
                c.setLineWidth(0.4)
                c.line(x, y, cx, by if by > y else by + size)
            return cx, by

        for px_ in range(3):  # titres des cases : les étiquettes du tracé ne les recouvrent pas
            for py_ in range(3):
                tx = left + px_ * cw + 2.5 * mm
                ty = bottom + py_ * ch + ch - 4.6 * mm
                taken.append((tx, ty - 1, tx + stringWidth(BOXES[f"{px_}{py_}"][0].upper(), F_SEMI, 6.2), ty + 6.2))
        if pts:
            px, py = pts[-1]
            taken.append((px - photo_r - 1, py - photo_r - 1, px + photo_r + 1, py + photo_r + 1))
        for (x, y) in pts[:-1]:
            taken.append((x - step_r, y - step_r, x + step_r, y + step_r))
        for i, ((x, y), (name, perf, _prog, rating)) in enumerate(zip(pts, self.steps)):
            if i == len(pts) - 1:
                continue
            col = RATING_COLOR.get(rating, GREY)
            c.setFillColor(colors.white)
            c.setStrokeColor(col)
            c.setLineWidth(1.6)
            c.circle(x, y, step_r, stroke=1, fill=1)
            text = f"{name} · {fmt_num(perf, 0)} %"
            cx, by = place(text, F_BOLD, 6.6, x, y, step_r + 1.2 * mm)
            c.setFont(F_BOLD, 6.6)
            c.setFillColor(col)
            c.drawCentredString(cx, by, text)
        if pts:
            x, y = pts[-1]
            name, perf, prog, rating = self.steps[-1]
            draw_photo(c, self.user, x, y, photo_r, ring=RATING_COLOR.get(rating, GREY), ring_width=1.4)
            # Performance au-dessus de la progression, à côté de la vignette (comme sur la plateforme).
            ptxt = f"{name} · {fmt_num(perf, 0)} %"
            text = f"{'+' if prog > 0 else ''}{fmt_num(prog, 1)} %"
            w = max(stringWidth(ptxt, F_BOLD, 7.4), stringWidth(text, F_BOLD, 7.4))
            g = photo_r + 1.2 * mm
            for lx, ly in [(x + g, y - 4.5), (x - g - w, y - 4.5), (x - w / 2, y + g), (x - w / 2, y - g - 17)]:
                rect = (lx, ly - 1, lx + w, ly + 17)
                if rect[0] >= lo_x and rect[2] <= hi_x and rect[3] <= bottom + 3 * ch and rect[1] >= bottom and free(rect):
                    break
            taken.append(rect)
            c.setFont(F_BOLD, 7.4)
            c.setFillColor(RATING_COLOR.get(rating, GREY))
            c.drawString(lx, ly + 8.6, ptxt)
            c.setFillColor(GREEN if prog > 0 else RED if prog < 0 else GREY)
            c.drawString(lx, ly, text)


class GroupTrailMatrix(Flowable):
    """Matrice 9 Box d'un groupe, comme la page Talents quand tout le monde est
    affiché : chacun posé à sa position avec sa photo, et son tracé de
    progression depuis la campagne de comparaison (flèches allégées)."""

    def __init__(self, people, axis_label, height=170 * mm):
        super().__init__()
        # people : (user, nom, étapes du tracé [(campagne, perf, prog, palier)], la dernière = position actuelle)
        self.people, self.axis_label = [p for p in people if p[2]], axis_label
        self.width, self.height = CONTENT_W, height

    def wrap(self, *_args):
        return self.width, self.height

    def draw(self):
        from reportlab.pdfbase.pdfmetrics import stringWidth
        c = self.canv
        left, bottom = 14 * mm, 12 * mm
        cw, ch = (self.width - left) / 3, (self.height - bottom - 2 * mm) / 3
        for px in range(3):
            for py in range(3):
                key = f"{px}{py}"
                x, y = left + px * cw, bottom + py * ch
                color = BOX_COLOR[key]
                c.setFillColor(colors.Color(color.red, color.green, color.blue, alpha=0.10))
                c.setStrokeColor(colors.white)
                c.setLineWidth(1.5)
                c.rect(x, y, cw, ch, stroke=1, fill=1)
                c.setFillColor(color)
                c.rect(x + 1, y + ch - 1.1 * mm, cw - 2, 1.1 * mm, stroke=0, fill=1)
                c.setFillColor(GREY)
                c.setFont(F_SEMI, 6.2)
                c.drawString(x + 2.5 * mm, y + ch - 4.6 * mm, _fit(BOXES[key][0].upper(), F_SEMI, 6.2, cw - 5 * mm))
        c.setFont(F_SEMI, 6.4)
        c.setFillColor(NAVY)
        for i, label in enumerate(PERF_BANDS):
            c.drawCentredString(left + (i + 0.5) * cw, bottom - 4 * mm, label)
        c.drawCentredString(left + 1.5 * cw, bottom - 8.5 * mm, "PERFORMANCE — Altitude (% des objectifs)")
        c.saveState()
        c.translate(left - 4 * mm, bottom + 1.5 * ch)
        c.rotate(90)
        c.drawCentredString(0, 0, self.axis_label)
        c.restoreState()
        n = len(self.people)
        r = 6 * mm if n <= 6 else 4.8 * mm if n <= 15 else 3.8 * mm if n <= 40 else 3 * mm
        step_r = 1.2 * mm
        xy = lambda perf, prog: (left + _xpos(perf) * cw, bottom + _ypos(prog) * ch)
        c.saveState()  # tracés semi-transparents, sous les photos
        for _user, _name, steps in self.people:
            pts = [xy(sp, sg) for _n, sp, sg, _r in steps]
            for i in range(1, len(pts)):
                col = RATING_COLOR.get(steps[i][3], GREY)
                _arrow(c, *pts[i - 1], *pts[i], colors.Color(col.red, col.green, col.blue, alpha=0.65), step_r + 0.4 * mm,
                       (r + 0.5 * mm) if i == len(pts) - 1 else step_r + 0.4 * mm, width=0.9, head=1.8 * mm)
            for (x, y), (_sn, _sp, _sg, srating) in zip(pts[:-1], steps[:-1]):
                c.setFillColor(colors.white)
                c.setStrokeColor(RATING_COLOR.get(srating, GREY))
                c.setLineWidth(1)
                c.circle(x, y, step_r, stroke=1, fill=1)
        c.restoreState()
        taken = []
        for _u, _n, steps in self.people:
            x, y = xy(steps[-1][1], steps[-1][2])
            taken.append((x - r, y - r, x + r, y + r))
        for px_ in range(3):
            for py_ in range(3):
                tx, ty = left + px_ * cw + 2.5 * mm, bottom + py_ * ch + ch - 4.6 * mm
                taken.append((tx, ty - 1, tx + stringWidth(BOXES[f"{px_}{py_}"][0].upper(), F_SEMI, 6.2), ty + 6.2))
        size = 6.6 if n <= 15 else 5.8
        for user, name, steps in sorted(self.people, key=lambda p: -p[2][-1][2]):
            _cn, perf, prog, rating = steps[-1]
            x, y = xy(perf, prog)
            draw_photo(c, user, x, y, r, ring=RATING_COLOR.get(rating, GREY), ring_width=1.1)
            # Performance au-dessus de la progression, à côté de la vignette (comme sur la plateforme).
            top = (f"{name.split()[0]} " if n <= 15 else "") + f"{fmt_num(perf, 0)} %"
            bot = f"{'+' if prog > 0 else ''}{fmt_num(prog, 1)} %"
            w = max(stringWidth(top, F_BOLD, size), stringWidth(bot, F_BOLD, size))
            hgt = 2 * size + 1.5
            for lx, ly in [(x + r + 0.8 * mm, y - size / 2 - 1), (x - r - 0.8 * mm - w, y - size / 2 - 1), (x - w / 2, y + r + 0.8 * mm),
                           (x - w / 2, y - r - 1 * mm - hgt), (x + r + 0.8 * mm, y + r * 0.5), (x + r + 0.8 * mm, y - r - hgt / 2)]:
                rect = (lx, ly - 0.6, lx + w, ly + hgt)
                if all(rect[2] < o[0] or rect[0] > o[2] or rect[3] < o[1] or rect[1] > o[3] for o in taken):
                    break
            else:
                lx, ly = x + r + 0.8 * mm, y - size / 2 - 1
                rect = (lx, ly - 0.6, lx + w, ly + hgt)
            taken.append(rect)
            c.setFont(F_BOLD, size)
            c.setFillColor(RATING_COLOR.get(rating, GREY))
            c.drawString(lx, ly + size + 1.5, top)
            c.setFillColor(GREEN if prog > 0 else RED if prog < 0 else GREY)
            c.drawString(lx, ly, bot)


def _arrow(c, x1, y1, x2, y2, color, start_gap, end_gap, width=1.2, head=2 * mm):
    """Flèche en pointillés de (x1, y1) vers (x2, y2), reculée des rayons des points qu'elle relie."""
    dx, dy = x2 - x1, y2 - y1
    dist = math.hypot(dx, dy) or 1
    if dist <= start_gap + end_gap + 1.5 * mm:
        return
    ux, uy = dx / dist, dy / dist
    sx, sy = x1 + ux * start_gap, y1 + uy * start_gap
    tx, ty = x2 - ux * end_gap, y2 - uy * end_gap
    c.setStrokeColor(color)
    c.setFillColor(color)
    c.setLineWidth(width)
    c.setDash(3, 2)
    c.line(sx, sy, tx - ux * head * 0.8, ty - uy * head * 0.8)
    c.setDash()
    path = c.beginPath()
    path.moveTo(tx, ty)
    path.lineTo(tx - ux * head - uy * head * 0.5, ty - uy * head + ux * head * 0.5)
    path.lineTo(tx - ux * head + uy * head * 0.5, ty - uy * head - ux * head * 0.5)
    path.close()
    c.drawPath(path, stroke=0, fill=1)


QUAD_TINT = {"tl": colors.HexColor("#eef4fd"), "tr": colors.HexColor("#ecf8ee"), "bl": colors.HexColor("#fdeeec"), "br": colors.HexColor("#fdf6e9")}
QUAD_EDGE = colors.HexColor("#3a5a8c")


class TalentPlane(Flowable):
    """Graphe performance × progression de la page Talents, en deux styles :
    « tpd » (le graphe ID-TPD, à plat) et « visio » (la planche TPD-VISIO, un
    plateau vu en perspective). Chaque personne est posée à sa position, cerclée
    de la couleur de son palier ; son tracé de progression, quand il existe, la
    relie à ses campagnes précédentes."""

    def __init__(self, people, variant="tpd", axis_label="+/- vs N-1", height=150 * mm):
        super().__init__()
        # people : (user, nom, performance, progression, palier, étapes du tracé [(campagne, perf, prog, palier)])
        self.people, self.variant, self.axis_label = people, variant, axis_label
        self.width, self.height = CONTENT_W, height

    def wrap(self, *_args):
        return self.width, self.height

    # --- géométrie ---------------------------------------------------------
    def _layout(self):
        self.left, self.right, self.bottom, self.top = 8 * mm, self.width - 8 * mm, 10 * mm, self.height - 4 * mm
        self.pmin, self.pmax = (50.0, 125.0) if self.variant == "tpd" else (50.0, 130.0)
        n = len(self.people)
        self.stand_h = 40 * mm if n <= 3 else 30 * mm if n <= 12 else 21 * mm if n <= 30 else 15 * mm
        if self.variant == "visio":
            # Place au-dessus du plateau pour ceux qui s'y tiennent debout près du fond, sans plus.
            plate = self.top - self.bottom
            need = 0.0
            for p in self.people:
                if p[3] is not None and full_body_of(p[0]) is not None:
                    _u, v = self._uv(p[2], p[3])
                    need = max(need, v * plate + self.stand_h * (1 - 0.3 * v) + 7 * mm - plate)
            if need > 0:
                self.top -= need

    def _uv(self, perf, prog):
        span = self.pmax - self.pmin
        pi, gi = (2.6, 2.0) if self.variant == "tpd" else (2.0, 1.5)
        perf = min(self.pmax - pi, max(self.pmin + pi, perf))
        prog = min(30 - gi, max(-30 + gi, prog))
        return (perf - self.pmin) / span, (prog + 30) / 60

    def _xy(self, u, v):
        w, h = self.right - self.left, self.top - self.bottom
        if self.variant == "tpd":
            return self.left + u * w, self.bottom + v * h
        shrink = 0.16 * v  # le fond du plateau est plus étroit que le bord : la table se lit en perspective
        return self.left + w * (shrink / 2 + u * (1 - shrink)), self.bottom + v * h

    def pos(self, perf, prog):
        return self._xy(*self._uv(perf, prog))

    # --- dessin ------------------------------------------------------------
    def draw(self):
        c = self.canv
        self._layout()
        u0 = (90 - self.pmin) / (self.pmax - self.pmin)
        v0 = 0.5
        quads = [("bl", 0, u0, 0, v0), ("br", u0, 1, 0, v0), ("tl", 0, u0, v0, 1), ("tr", u0, 1, v0, 1)]
        gap = 0.006
        for key, a, z, b0, b1 in quads:
            pts = [self._xy(a + gap, b0 + gap), self._xy(z - gap, b0 + gap), self._xy(z - gap, b1 - gap), self._xy(a + gap, b1 - gap)]
            path = c.beginPath()
            path.moveTo(*pts[0])
            for pt in pts[1:]:
                path.lineTo(*pt)
            path.close()
            c.setFillColor(QUAD_TINT[key])
            c.setStrokeColor(QUAD_EDGE)
            c.setLineWidth(0.8)
            c.setDash(1, 1.6)
            c.drawPath(path, stroke=1, fill=1)
            c.setDash()
        if self.variant == "visio":  # tranche du plateau
            c.setFillColor(colors.HexColor("#E6EBF2"))
            c.rect(self.left, self.bottom - 3 * mm, self.right - self.left, 3 * mm, stroke=0, fill=1)
        # axes fléchés se croisant à 90 % et 0 %
        c.setStrokeColor(QUAD_EDGE)
        c.setFillColor(QUAD_EDGE)
        c.setLineWidth(1.6)
        ax0, ay0 = self._xy(0, v0)
        ax1, ay1 = self._xy(1, v0)
        c.line(ax0, ay0, ax1, ay1)
        bx0, by0 = self._xy(u0, 0)
        bx1, by1 = self._xy(u0, 1)
        c.line(bx0, by0, bx1, by1)
        for (tx, ty, ux, uy) in ((ax1, ay1, 1, 0), (bx1, by1, (bx1 - bx0) / math.hypot(bx1 - bx0, by1 - by0), (by1 - by0) / math.hypot(bx1 - bx0, by1 - by0))):
            path = c.beginPath()
            path.moveTo(tx + ux * 2.4 * mm, ty + uy * 2.4 * mm)
            path.lineTo(tx - uy * 1.3 * mm, ty + ux * 1.3 * mm)
            path.lineTo(tx + uy * 1.3 * mm, ty - ux * 1.3 * mm)
            path.close()
            c.drawPath(path, stroke=0, fill=1)
        # graduations
        c.setFont(F_REG, 5.8)
        c.setFillColor(colors.HexColor("#5b7aa8"))
        step = 5 if self.variant == "tpd" else 10
        v = int(self.pmin) + step
        while v < self.pmax:
            if v != 90:
                x, y = self._xy((v - self.pmin) / (self.pmax - self.pmin), v0)
                c.drawCentredString(x, y - 3 * mm, f"{v} %")
            v += step
        for g in range(-30, 31, 5 if self.variant == "tpd" else 10):
            if g and abs(g) < 30:
                x, y = self._xy(u0, (g + 30) / 60)
                c.drawString(x + 1.2 * mm, y - 1, f"{'+' if g > 0 else ''}{g} %")
        # repère 90 %
        cx, cy = self._xy(u0, v0)
        c.setFillColor(GREEN)
        c.roundRect(cx - 5 * mm, cy - 2.2 * mm, 10 * mm, 4.4 * mm, 1 * mm, stroke=0, fill=1)
        c.setFillColor(colors.white)
        c.setFont(F_BOLD, 7)
        c.drawCentredString(cx, cy - 1.2 * mm, "90 %")
        # libellés d'axes
        c.setFont(F_BOLD, 6.6)
        c.setFillColor(NAVY)
        c.drawRightString(ax1 - 1 * mm, ay1 + 2.2 * mm, "PERFORMANCE % / OBJECTIFS")
        c.saveState()
        c.translate(bx1 - 2.2 * mm, by1 - 2 * mm)
        c.rotate(90)
        c.drawRightString(0, 0, self.axis_label)
        c.restoreState()

        many = len(self.people) > 1
        r = 6 * mm if len(self.people) <= 6 else 4.8 * mm if len(self.people) <= 15 else 3.8 * mm if len(self.people) <= 40 else 3 * mm
        step_r = 1.1 * mm if many else 1.7 * mm
        # tracés d'abord, sous les photos (la transparence ne doit pas déteindre sur elles)
        pending, steps_drawn = [], []
        c.saveState()
        for user, name, perf, prog, rating, steps in self.people:
            if len(steps) < 2:
                continue
            pts = [self.pos(sp, sg) for _n, sp, sg, _r in steps]
            for i in range(1, len(pts)):
                col = RATING_COLOR.get(steps[i][3], GREY)
                if many:
                    col = colors.Color(col.red, col.green, col.blue, alpha=0.6)
                end = r + 0.6 * mm if i == len(pts) - 1 else step_r + 0.5 * mm
                _arrow(c, *pts[i - 1], *pts[i], col, step_r + 0.5 * mm, end, width=0.8 if many else 1.3, head=1.5 * mm if many else 2.2 * mm)
            for (x, y), (sname, sperf, _g, srating) in zip(pts[:-1], steps[:-1]):
                col = RATING_COLOR.get(srating, GREY)
                c.setFillColor(colors.white)
                c.setStrokeColor(col)
                c.setLineWidth(1 if many else 1.6)
                c.circle(x, y, step_r, stroke=1, fill=1)
                steps_drawn.append((x, y))
                if not many:
                    pending.append((x, y, f"{sname} · {fmt_num(sperf, 0)} %", col))
        c.restoreState()
        from reportlab.pdfbase.pdfmetrics import stringWidth
        taken = []

        def put(text, font, size, cands):
            """Première position libre parmi les candidates (x gauche, y de base), sinon la première."""
            w = stringWidth(text, font, size)
            for x0, y0 in cands:
                r = (x0, y0 - 0.6, x0 + w, y0 + size)
                if all(r[2] < o[0] or r[0] > o[2] or r[3] < o[1] or r[1] > o[3] for o in taken):
                    break
            else:
                x0, y0 = cands[0]
                r = (x0, y0 - 0.6, x0 + w, y0 + size)
            taken.append(r)
            return x0, y0

        for user, name, perf, prog, rating, steps in self.people:
            if prog is not None and not (self.variant == "visio" and full_body_of(user) is not None):
                x, y = self.pos(perf, prog)
                taken.append((x - r, y - r, x + r, y + r))
        for x, y in steps_drawn:
            taken.append((x - step_r, y - step_r, x + step_r, y + step_r))
        aw = stringWidth(self.axis_label, F_BOLD, 6.6)  # libellé vertical de l'axe des progressions
        taken.append((bx1 - 4.6 * mm, by1 - 2 * mm - aw, bx1 - 1 * mm, by1))
        for x, y, text, col in pending:
            w = stringWidth(text, F_BOLD, 6.6)
            g = step_r + 1.3 * mm
            cands = [(x - w / 2, y + g), (x - w / 2, y - g - 6.6), (x + g, y - 2.2), (x - g - w, y - 2.2)]
            cands += [(x - w / 2, y - g - 6.6 - k * 3.6 * mm) for k in range(1, 4)] + [(x - w / 2, y + g + k * 3.6 * mm) for k in range(1, 3)]
            lx, ly = put(text, F_BOLD, 6.6, cands)
            c.setFont(F_BOLD, 6.6)
            c.setFillColor(col)
            c.drawString(lx, ly, text)
        # photos, du fond vers le bord
        for user, name, perf, prog, rating, steps in sorted(self.people, key=lambda p: -(p[3] if p[3] is not None else 0)):
            if prog is None:
                continue
            x, y = self.pos(perf, prog)
            body = full_body_of(user) if self.variant == "visio" else None
            if body is not None:
                # Debout sur le plateau : les pieds à la position, la silhouette plus petite au fond (perspective).
                reader, ratio, cut_out = body
                _u, v = self._uv(perf, prog)
                fh = (self.stand_h) * (1 - 0.3 * v)
                fw = fh * ratio
                c.saveState()
                c.setFillColor(colors.Color(0, 0, 0, alpha=0.16))
                c.ellipse(x - fw * 0.45, y - 0.9 * mm, x + fw * 0.45, y + 0.9 * mm, stroke=0, fill=1)
                c.restoreState()
                if cut_out:
                    c.drawImage(reader, x - fw / 2, y, width=fw, height=fh, mask="auto")
                else:  # photo de studio : posée dans un cadre arrondi à la couleur du palier
                    c.saveState()
                    frame = c.beginPath()
                    frame.roundRect(x - fw / 2, y, fw, fh, 1.4 * mm)
                    c.clipPath(frame, stroke=0, fill=0)
                    c.drawImage(reader, x - fw / 2, y, width=fw, height=fh)
                    c.restoreState()
                    c.setStrokeColor(RATING_COLOR.get(rating, GREY))
                    c.setLineWidth(1.1)
                    c.roundRect(x - fw / 2, y, fw, fh, 1.4 * mm, stroke=1, fill=0)
                c.setFillColor(RATING_COLOR.get(rating, GREY))
                c.circle(x, y + fh + 1.4 * mm, 0.9 * mm, stroke=0, fill=1)  # pastille du palier au-dessus de la tête
                taken.append((x - fw / 2, y, x + fw / 2, y + fh + 2.4 * mm))
                col = GREEN if prog > 0 else RED if prog < 0 else GREY
                size = 6.2 if many else 7.6
                txt = f"{'+' if prog > 0 else ''}{fmt_num(prog, 1)} %"
                ptxt = f"{fmt_num(perf, 0)} %"
                w = max(stringWidth(txt, F_BOLD, size), stringWidth(ptxt, F_BOLD, size))
                hgt = 2 * size + 1.5
                for lx, ly in [(x - w / 2, y + fh + 3 * mm), (x + fw / 2 + 0.6 * mm, y + fh * 0.6), (x - fw / 2 - 0.6 * mm - w, y + fh * 0.6)]:
                    rect = (lx, ly - 0.6, lx + w, ly + hgt)
                    if all(rect[2] < o[0] or rect[0] > o[2] or rect[3] < o[1] or rect[1] > o[3] for o in taken):
                        break
                taken.append(rect)
                c.setFont(F_BOLD, size)
                c.setFillColor(RATING_COLOR.get(rating, GREY))
                c.drawCentredString(lx + w / 2, ly + size + 1.5, ptxt)  # performance au-dessus de la progression
                c.setFillColor(col)
                c.drawCentredString(lx + w / 2, ly, txt)
                nsize = 5.6 if many else 7
                label = (name.split()[0] if many else name)[:22]
                nw = stringWidth(label, F_SEMI, nsize)
                nx, ny = put(label, F_SEMI, nsize, [(x - nw / 2, y - 2.8 * mm), (x - nw / 2, y - 5.2 * mm), (x + fw / 2 + 0.6 * mm, y + 1 * mm)])
                c.setFont(F_SEMI, nsize)
                c.setFillColor(TEXT)
                c.drawString(nx, ny, label)
                continue
            if self.variant == "visio":  # ombre portée sur le plateau
                c.saveState()
                c.setFillColor(colors.Color(0, 0, 0, alpha=0.12))
                c.ellipse(x - r, y - r - 0.9 * mm, x + r, y - r + 0.5 * mm, stroke=0, fill=1)
                c.restoreState()
            draw_photo(c, user, x, y, r, ring=RATING_COLOR.get(rating, GREY), ring_width=1.1)
            col = GREEN if prog > 0 else RED if prog < 0 else GREY
            size = 6.2 if many else 7.6
            txt = f"{'+' if prog > 0 else ''}{fmt_num(prog, 1)} %"
            if True:
                # Performance au-dessus de la progression, à côté de la vignette (comme sur la plateforme), à côté de la vignette (comme sur la plateforme).
                ptxt = f"{fmt_num(perf, 0)} %"
                w = max(stringWidth(txt, F_BOLD, size), stringWidth(ptxt, F_BOLD, size))
                hgt = 2 * size + 1.5
                cands = [(x + r + 0.8 * mm, y - size / 2 - 1), (x - r - 0.8 * mm - w, y - size / 2 - 1), (x - w / 2, y + r + 0.8 * mm),
                         (x - w / 2, y - r - 1 * mm - hgt), (x + r + 0.8 * mm, y + r * 0.5), (x + r + 0.8 * mm, y - r - hgt / 2)]
                for lx, ly in cands:
                    rect = (lx, ly - 0.6, lx + w, ly + hgt)
                    if all(rect[2] < o[0] or rect[0] > o[2] or rect[3] < o[1] or rect[1] > o[3] for o in taken):
                        break
                else:
                    lx, ly = cands[0]
                    rect = (lx, ly - 0.6, lx + w, ly + hgt)
                taken.append(rect)
                c.setFont(F_BOLD, size)
                c.setFillColor(RATING_COLOR.get(rating, GREY))
                c.drawString(lx, ly + size + 1.5, ptxt)
                c.setFillColor(col)
                c.drawString(lx, ly, txt)
            else:
                w = stringWidth(txt, F_BOLD, size)
                lx, ly = put(txt, F_BOLD, size, [(x + r + 0.8 * mm, y - 1), (x - r - 0.8 * mm - w, y - 1),
                                                  (x - w / 2, y + r + 0.8 * mm), (x - w / 2, y - r - 2.8 * mm), (x + r + 0.8 * mm, y + r * 0.6), (x + r + 0.8 * mm, y - r)])
                c.setFont(F_BOLD, size)
                c.setFillColor(col)
                c.drawString(lx, ly, txt)
            if self.variant == "visio" or not many:
                nsize = 5.6 if many else 7
                label = (name.split()[0] if many else name)[:22]
                nw = stringWidth(label, F_SEMI, nsize)
                nx, ny = put(label, F_SEMI, nsize, [(x - nw / 2, y - r - (2.6 * mm if many else 3.4 * mm)), (x - nw / 2, y - r - (5 * mm if many else 6.4 * mm)),
                                                   (x - nw / 2, y + r + 0.8 * mm), (x + r + 0.8 * mm, y - r - 1 * mm), (x - r - 0.8 * mm - nw, y - r - 1 * mm)])
                c.setFont(F_SEMI, nsize)
                c.setFillColor(TEXT)
                c.drawString(nx, ny, label)


def _group_by_department(talents_list):
    out = defaultdict(list)
    for t in talents_list:
        out[_department_name(t.user)].append(t)
    return out


def _talent_kpis(placed):
    improving = sum(1 for t in placed if t.progression > 0)
    leaders = sum(1 for t in placed if t.performance >= 90 and t.progression >= 6)
    at_risk = sum(1 for t in placed if t.performance < 90 and t.progression <= 0)
    return improving, leaders, at_risk


def build_ninebox_report(company, campaign, team, prepared_for):
    scope = People.of(company, team)
    points, _history = talents(scope, campaign)
    if not points:
        raise ReportError(f"Aucune évaluation n'a été enregistrée pour {scope.label} sur la campagne « {campaign.name} » : le 9 Box n'a rien à présenter.")
    placed = [t for t in points if t.box]
    unrated = [t for t in points if not t.box]
    if not placed:
        if RF.get("compare") is not None:
            raise ReportError(f"Aucune des {len(points)} personnes évaluées sur « {campaign.name} » ne l'a été sur « {RF.get('compare').name} », "
                              "la campagne de comparaison choisie : la progression, et donc le 9 Box, ne sont pas calculables. Choisissez une autre campagne à comparer.")
        raise ReportError(f"Les {len(points)} personnes évaluées sur « {campaign.name} » le sont pour la première fois : la progression, et donc le 9 Box, "
                          "ne sont calculables qu'à partir d'une deuxième campagne évaluée.")
    counts = Counter(t.box for t in placed)
    names = defaultdict(list)
    for t in placed:
        names[t.box].append((name_of(t.user), t.user))
    improving, leaders, at_risk = _talent_kpis(placed)
    n = len(placed)
    cmp = RF.get("compare")
    ref = f"la campagne « {cmp.name} »" if cmp is not None else "l'évaluation précédente"
    ref_col = escape(cmp.name) if cmp is not None else "Précédente"
    unrated_label = f"Non évalués sur « {cmp.name} »" if cmp is not None else "Évalués pour la première fois"
    today = timezone.localdate()
    b = Builder(f"ID-PMC, 9 Box Performance Trajectory, {company.name}, {campaign.name} — {n} talents positionnés, édition du {fr_date(today)}", company=company)
    cover = _cover(f"9 BOX · {campaign.name.upper()}", "PERFORMANCE × TRAJECTOIRE", "9 Box Performance",
                   f"{scope.name} — {campaign.name}" + (f" comparée à « {cmp.name} »" if cmp is not None else ""), prepared_for,
                   f"{scope.name} · {n} talents positionnés", campaign, "9B")
    _intro(b, [
        f"Ce rapport positionne les talents {scope.of_label()} dans la matrice ID-PMC 9 Box Performance Trajectory, sur la "
        f"campagne « {escape(campaign.name)} ». Chaque personne y est placée selon sa <b>performance</b> (Altitude : taux d'atteinte de ses "
        "objectifs) et sa <b>progression</b> ("
        + (f"écart relatif avec sa propre évaluation de la campagne <b>« {escape(cmp.name)} »</b>, choisie pour la comparaison)."
           + (f" Les {len(unrated)} personne(s) non évaluée(s) sur « {escape(cmp.name)} » ne peuvent pas être positionnées." if unrated else "")
           if cmp is not None else "écart relatif avec sa propre évaluation précédente)."),
        "À chaque case correspond une conduite à tenir. Le 9 Box guide les revues de talents, les plans de succession et les "
        "priorités d'accompagnement ; il se discute avec chaque manager avant toute décision.",
    ], ["Ce rapport est nominatif. Il est destiné à la Direction Générale, à l'encadrement concerné et à la fonction RH."])

    filters_page(b, [("Périmètre", escape(scope.name)), ("Campagne", campaign_label(campaign)),
                     ("Effectif", f"{scope_headcount(scope)} personnes"), ("Talents positionnés", str(n)),
                     (unrated_label, str(len(unrated)))],
                 "Indices de la période", ["Indice", "Valeur"],
                 [["En progression", str(improving)], ["Leaders (≥ 90 % et en progression)", str(leaders)], ["À risque", str(at_risk)]]
                 + [[BOXES[k][0], str(counts.get(k, 0))] for k in sorted(BOXES, key=lambda k: (-int(k[1]), -int(k[0])))],
                 [110 * mm, 60 * mm])
    ai = strategic_summary("9 Box Performance Trajectory", scope.label, campaign.name, {
        "grille_du_cabinet": {
            "performance": "Altitude = moyenne des taux d'atteinte des objectifs business et people ; paliers faible < 75 %, moyen 75-89 %, élevé >= 90 %",
            "progression": f"écart relatif avec la propre évaluation de la personne sur {ref} ; paliers régression ou nulle <= 0 %, modérée < 6 %, forte >= 6 %",
            "cases": {v[0]: v[1] for v in BOXES.values()},
            "leader_moteur": "performance >= 90 % et progression >= 6 %", "a_risque": "performance < 90 % et progression <= 0 %",
        },
        "campagne_de_comparaison_choisie": cmp.name if cmp is not None else None,
        "talents_positionnes": n, "evalues_pour_la_premiere_fois": len(unrated),
        "en_progression": improving, "leaders_moteurs": leaders, "a_risque": at_risk,
        "repartition_par_case": {BOXES[k][0]: counts.get(k, 0) for k in BOXES},
        "altitude_moyenne_pct": round(sum(t.performance for t in placed) / n, 1),
        "progression_moyenne_pct": round(sum(t.progression for t in placed) / n, 1),
        "par_direction": {d: {"talents": len(ts), "altitude_pct": round(sum(t.performance for t in ts) / len(ts), 1),
                              "progression_pct": round(sum(t.progression for t in ts) / len(ts), 1)}
                          for d, ts in sorted(_group_by_department(placed).items())} if scope.spans_departments else None,
        "personnes": [{"nom": name_of(t.user), "poste": t.user.position, "precedente_pct": round(t.previous), "actuelle_pct": round(t.performance),
                       "progression_pct": t.progression, "case": BOXES[t.box][0]} for t in placed[:80]],
    })
    b.h1("Synthèse exécutive", ai.headline if ai else ("Un vivier en dynamique positive" if pct(improving, n) >= 60 else
         "Des performances à relancer : la trajectoire d'une partie des talents s'infléchit"))
    b.kpis([(str(n), "talents positionnés"), (fmt_pct(pct(improving, n)), "en progression"), (str(leaders), "leaders moteurs"),
            (str(at_risk), "à risque (< 90 % et sans progression)")])
    if ai:
        render_executive(b, ai, para, escape)
    else:
        top_box = counts.most_common(1)[0]
        msgs = [f"<b>Case la plus peuplée.</b> « {BOXES[top_box[0]][0]} » ({top_box[1]} personnes, {fmt_pct(pct(top_box[1], n))}) : {BOXES[top_box[0]][1].lower()}."]
        if leaders:
            msgs.append(f"<b>Leaders moteurs.</b> {leaders} personne(s) cumulent haute performance et forte progression : à reconnaître et fidéliser.")
        if at_risk:
            msgs.append(f"<b>Vigilance.</b> {at_risk} personne(s) sont sous 90 % sans progresser : un plan de redressement s'impose.")
        if counts["20"]:
            msgs.append(f"<b>Décélération.</b> {counts['20']} haut(s) performeur(s) reculent : un signal d'essoufflement à traiter tôt.")
        if unrated:
            msgs.append(f"<b>Non positionnés.</b> {len(unrated)} personne(s) "
                        + (f"non évaluée(s) sur « {escape(cmp.name)} »" if cmp is not None else "évaluée(s) pour la première fois")
                        + " : progression non calculable.")
        b.bullets(msgs)

    b.h1("Méthodologie", "Trois paliers de performance, trois paliers de progression")
    b.bullets([
        "<b>Performance.</b> Altitude de la campagne : moyenne des taux d'atteinte des objectifs business et people. "
        "Paliers : faible (< 75 %), moyen (75-89 %), élevé (≥ 90 %).",
        ("<b>Progression.</b> (Altitude actuelle − Altitude de référence) / Altitude de référence, la référence étant la propre évaluation "
         f"de la personne sur la campagne « {escape(cmp.name)} », choisie pour la comparaison." if cmp is not None else
         "<b>Progression.</b> (Altitude actuelle − Altitude précédente) / Altitude précédente, mesurée sur la propre évaluation précédente "
         "de la personne.") + " Paliers : régression ou nulle (≤ 0 %), modérée (moins de 6 %), forte (6 % et plus).",
        "<b>Indicateurs.</b> Leader moteur : performance ≥ 90 % et progression ≥ 6 %. À risque : performance < 90 % et progression ≤ 0 %.",
    ])

    b.h1("La matrice 9 Box", "Où se situe chacun, et ce qu'il faut faire")
    # Une seule personne : un seul schéma, la matrice 9 Box portant son tracé de progression (comme sur la page Talents).
    solo_steps = None
    if len(placed) == 1:
        one = placed[0]
        if cmp is not None:
            solo_ref = cmp
        else:
            lst = _history.get(one.user.id, [])
            idx = next((k for k, e in enumerate(lst) if e.campaign_id == campaign.id), 0)
            solo_ref = lst[idx - 1].campaign if idx > 0 else None
        solo_steps = progression_trail(_history, one.user.id, solo_ref, campaign) if solo_ref is not None else None
    group_rows = None
    if cmp is not None and len(placed) > 1:
        group_rows = [(t.user, name_of(t.user), progression_trail(_history, t.user.id, cmp, campaign)) for t in placed]
    if group_rows:
        b.figure_block(f"Matrice 9 Box Performance Trajectory, tracés de progression depuis « {cmp.name} »",
                       GroupTrailMatrix(group_rows, f"PROGRESSION vs « {cmp.name} »"),
                       note="photo = position actuelle de chacun, cerclée de la couleur de son palier ; jalons et flèches en pointillés = son parcours de campagne "
                            f"en campagne depuis « {cmp.name} » ; progression mesurée par rapport à l'Altitude de « {cmp.name} » ; "
                            "liste complète au trombinoscope par case")
    elif solo_steps:
        b.figure_block(f"Matrice 9 Box Performance Trajectory, tracé de progression {_de(name_of(one.user))} depuis « {solo_ref.name} » "
                       f"({fmt_num(one.previous, 0)} %)",
                       TrailMatrix(one.user, solo_steps, f"PROGRESSION vs « {solo_ref.name} »", height=150 * mm),
                       note="jalon = une campagne (nom et Altitude), flèche en pointillés = passage d'une campagne à la suivante, couleur = palier "
                            f"de performance atteint, photo = position actuelle ; progression mesurée par rapport à l'Altitude de « {solo_ref.name} »")
    else:
        b.figure_block("Matrice 9 Box Performance Trajectory" + (f", progression depuis « {cmp.name} »" if cmp is not None else ""), NineBoxGrid(counts, names, f"PROGRESSION vs « {cmp.name} »" if cmp is not None else "PROGRESSION vs campagne précédente"),
                       note="vignette = photo de la personne, cercle = couleur de la case ; liste complète au trombinoscope par case ; progression mesurée par rapport à "
                            + (f"« {cmp.name} »" if cmp is not None else "l'évaluation précédente de chacun"))
        # Le tracé de la comparaison : la grille range chacun dans une case, ce graphique montre d'où il vient.
        traj = sorted(placed, key=lambda t: -t.performance)
        if cmp is not None:
            # Comme sur la page Talents : une matrice par personne, avec son tracé de campagne en campagne.
            for t in traj:
                steps = progression_trail(_history, t.user.id, cmp, campaign)
                if not steps:
                    continue
                b.figure_block(f"Tracé de progression {_de(name_of(t.user))}, depuis « {cmp.name} » ({fmt_num(t.previous, 0)} %)",
                               TrailMatrix(t.user, steps, f"PROGRESSION vs « {cmp.name} »"),
                               note="jalon = une campagne (nom et Altitude), flèche en pointillés = passage d'une campagne à la suivante, couleur = palier "
                                    "de performance atteint, photo = position actuelle ; progression mesurée par rapport à l'Altitude de « " + cmp.name + " »"
                                    + ("" if len(steps) > 1 else " ; une seule campagne évaluée depuis, d'où l'absence de flèche"))
        else:
            for i in range(0, len(traj), 22):  # 22 personnes par figure : la page suivante prend la suite
                part = traj[i:i + 22]
                b.figure_block("Trajectoire de la performance" + (f", de « {cmp.name} » à « {campaign.name} »" if cmp is not None else f", jusqu'à « {campaign.name} »")
                               + (f" ({i + 1}-{i + len(part)})" if len(traj) > 22 else ""),
                               TrajectoryChart([(t.user, name_of(t.user), t.previous, t.performance, BOX_COLOR[t.box]) for t in part],
                                               cmp.name if cmp is not None else "évaluation précédente", campaign.name),
                               note="point gris = Altitude de référence, flèche et photo = Altitude actuelle ; bandes = paliers de performance du 9 Box "
                                    "(faible < 75 %, moyen 75-89 %, élevé ≥ 90 %), cercle = couleur de la case")
    b.table("Effectif et conduite à tenir par case", ["Case", "Effectif", "Part", "Conduite à tenir"],
            [[BOXES[k][0], str(counts.get(k, 0)), fmt_pct(pct(counts.get(k, 0), n)), BOXES[k][1]]
             for k in ("22", "21", "12", "20", "11", "02", "10", "01", "00")],
            [55 * mm, 20 * mm, 18 * mm, 77 * mm], align=["left", "center", "center", "left"])

    # Trombinoscope : toutes les personnes de la sélection, en grand, case par case
    # (la matrice n'a la place que pour quelques noms par case).
    b.h1("Trombinoscope par case", "Chaque personne de la sélection : son Altitude et, entre parenthèses, sa progression")
    for k in ("22", "21", "12", "20", "11", "02", "10", "01", "00"):
        members = sorted([t for t in placed if t.box == k], key=lambda t: -t.performance)
        if not members:
            continue
        b.h2(f"{BOXES[k][0]} — {len(members)} personne(s)", room=60 * mm)
        b.p(f"<i>{escape(BOXES[k][1])}</i>", "small_grey")
        cards = [(t.user, name_of(t.user), f"Altitude {fmt_pct(round(t.performance))} ({'+' if t.progression > 0 else ''}{fmt_num(t.progression, 1)} %)", BOX_COLOR[k])
                 for t in members]
        for i in range(0, len(cards), 6):  # une rangée par bloc : le trombinoscope s'écoule d'une page à l'autre
            b.add(PeopleStrip(cards[i:i + 6], per_row=6, radius=8.5))

    b.h1("Détail par personne", "Performance, progression et case")
    b.table("Positionnement individuel", ["Personne", "Direction", ref_col, escape(campaign.name), "Progression", "Case"],
            [[escape(name_of(t.user)), escape(_department_name(t.user)), fmt_pct(round(t.previous)), fmt_pct(round(t.performance)),
              f"{'+' if t.progression > 0 else ''}{fmt_num(t.progression, 1)} %", BOXES[t.box][0]] for t in placed],
            [36 * mm, 36 * mm, 20 * mm, 18 * mm, 22 * mm, 38 * mm], align=["left", "left", "center", "center", "center", "left"])
    if unrated:
        b.p(f"<b>{escape(unrated_label)}</b> (non positionnés) : " + ", ".join(escape(name_of(t.user)) for t in unrated) + ".")

    recs = []
    if counts["00"] + counts["10"]:
        recs.append(("Engager un diagnostic et un plan de redressement formalisé pour les situations critiques et les profils à risque", "Managers et RH", "1 mois", "Haute"))
    if counts["20"]:
        recs.append(("Ouvrir un entretien de motivation avec les hauts performeurs en décélération : charge, perspectives, reconnaissance", "Managers", "1 mois", "Haute"))
    if counts["01"] + counts["11"] + counts["02"]:
        recs.append(("Bâtir des plans de progression ciblés pour les contributeurs en développement et sécuriser les redressements engagés", "Managers", "3 mois", "Moyenne"))
    if counts["22"] + counts["12"] + counts["21"]:
        recs.append(("Inscrire leaders moteurs, talents en accélération et performeurs solides dans les plans de succession", "Direction Générale et RH", "6 mois", "Moyenne"))
    _recommendations(b, recs, ai=ai)
    return b.render(f"9 Box — {scope.name} — {campaign.name}", "Rapport 9 Box", f"9 Box · {scope.name}", campaign.name, "CONFIDENTIEL", cover)


def build_tpd_report(company, campaign, team, prepared_for):
    scope = People.of(company, team)
    since = RF.get("since")
    # Comme à l'écran : avec « Comparer à », la progression se mesure depuis cette campagne.
    with RF.applied({**RF.current(), "compare": since}):
        points, history = talents(scope, campaign)
    if not points:
        raise ReportError(f"Aucune évaluation n'a été enregistrée pour {scope.label} sur la campagne « {campaign.name} » : le tableau de bord n'a rien à présenter.")
    n = len(points)
    placed = [t for t in points if t.progression is not None]
    ratings = Counter(t.rating for t in points)
    avg_perf = sum(t.performance for t in points) / n
    avg_prog = sum(t.progression for t in placed) / len(placed) if placed else None
    improving, leaders, at_risk = _talent_kpis(placed) if placed else (0, 0, 0)
    campaigns = EvaluationCampaign.objects.filter(company=company, start_date__lte=campaign.start_date).order_by("start_date")
    if RF.get("since") is not None:
        campaigns = list(campaigns.filter(start_date__gte=RF.get("since").start_date))
    else:
        campaigns = list(campaigns)[-4:]
    today = timezone.localdate()
    b = Builder(f"ID-PMC, Talents Performance Dashboard, {company.name}, {campaign.name} — {n} talents, édition du {fr_date(today)}", company=company)
    cover = _cover(f"ID-TPD · {campaign.name.upper()}", "TALENTS PERFORMANCE DASHBOARD", "ID-TPD",
                   f"{scope.name} — {campaign.name}", prepared_for, f"{scope.name} · {n} talents évalués", campaign, "TPD")
    _intro(b, [
        f"Ce rapport présente le tableau de bord de la performance des talents {scope.of_label()} (ID-TPD) sur la campagne "
        f"« {escape(campaign.name)} » : niveau de performance de chacun, progression depuis sa précédente évaluation, et trajectoire "
        "sur les dernières campagnes.",
        "Là où le 9 Box classe, l'ID-TPD mesure : il permet de suivre dans la durée la dynamique de chaque talent et de l'équipe.",
    ], ["Ce rapport est nominatif. Il est destiné à la Direction Générale, à l'encadrement concerné et à la fonction RH."])

    filters_page(b, [("Périmètre", escape(scope.name)), ("Campagne", campaign_label(campaign)),
                     ("Effectif", f"{scope_headcount(scope)} personnes"), ("Talents évalués", str(n))],
                 "Indices de la période", ["Indice", "Valeur"],
                 [["Performance moyenne (Altitude)", fmt_pct(round(avg_perf))],
                  ["Progression moyenne", (f"{'+' if avg_prog > 0 else ''}{fmt_num(avg_prog, 1)} %") if avg_prog is not None else "—"],
                  ["En progression", str(improving)], ["Leaders", str(leaders)], ["À risque", str(at_risk)]]
                 + [[f"Palier « {RATING_LABEL[k]} »", str(ratings.get(k, 0))] for k, _l, _r, _c in RATINGS],
                 [110 * mm, 60 * mm])
    ai = strategic_summary("ID-TPD — Talents Performance Dashboard", scope.label, campaign.name, {
        "grille_du_cabinet": {"paliers_de_performance": {label: rng for _k, label, rng, _c in RATINGS},
                              "progression": "écart relatif avec la propre évaluation précédente de la personne"},
        "talents_evalues": n, "avec_progression_calculable": len(placed),
        "altitude_moyenne_pct": round(avg_perf, 1), "progression_moyenne_pct": round(avg_prog, 1) if avg_prog is not None else None,
        "en_progression": improving, "leaders_moteurs": leaders, "a_risque": at_risk,
        "paliers": {RATING_LABEL[k]: ratings[k] for k, *_ in RATINGS},
        "campagnes_suivies": [c.name for c in campaigns],
        "altitude_moyenne_par_campagne_pct": {c.name: (lambda vals: round(sum(vals) / len(vals), 1) if vals else None)(
            [float(e.altitude_percentage) for lst in history.values() for e in lst if e.campaign_id == c.id]) for c in campaigns},
        "par_direction": {d: {"talents": len(ts), "altitude_pct": round(sum(t.performance for t in ts) / len(ts), 1)}
                          for d, ts in sorted(_group_by_department(points).items())} if scope.spans_departments else None,
        "personnes": [{"nom": name_of(t.user), "poste": t.user.position, "altitude_pct": round(t.performance),
                       "progression_pct": t.progression, "palier": RATING_LABEL.get(t.rating)} for t in points[:80]],
    })
    b.h1("Synthèse exécutive", ai.headline if ai else (f"Une Altitude moyenne de {fmt_num(avg_perf, 1)} %" + (f", en {'hausse' if avg_prog > 0 else 'baisse'} de {fmt_num(abs(avg_prog), 1)} % en moyenne" if avg_prog is not None else "")))
    b.kpis([(str(n), "talents évalués"), (fmt_pct(round(avg_perf)), "Altitude moyenne"),
            ((f"{'+' if avg_prog > 0 else ''}{fmt_num(avg_prog, 1)} %") if avg_prog is not None else "—", "progression moyenne"),
            (str(leaders), "leaders moteurs"), (str(at_risk), "à risque")])
    if ai:
        render_executive(b, ai, para, escape)
    else:
        msgs = [f"<b>Paliers.</b> " + ", ".join(f"{ratings[k]} {label.lower()}" for k, label, *_ in RATINGS) + "."]
        if placed:
            best = max(placed, key=lambda t: t.progression)
            worst = min(placed, key=lambda t: t.progression)
            msgs.append(f"<b>Plus forte progression.</b> {escape(name_of(best.user))} (+{fmt_num(best.progression, 1)} %).")
            if worst.progression < 0:
                msgs.append(f"<b>Plus fort recul.</b> {escape(name_of(worst.user))} ({fmt_num(worst.progression, 1)} %).")
            msgs.append(f"<b>Dynamique.</b> {improving} talents sur {len(placed)} progressent ({fmt_pct(pct(improving, len(placed)))}).")
        b.bullets(msgs)

    b.h1("Paliers de performance", "Comment se répartit l'atteinte des objectifs")
    b.figure_block("Talents par palier de performance",
                   BarList([(f"{label} ({rng})", ratings[k], str(ratings[k])) for k, label, rng, _c in RATINGS], color=BLUE, label_width=60 * mm))
    b.figure_block("Altitude par talent (%)",
                   BarList([(name_of(t.user), t.performance, fmt_pct(round(t.performance))) for t in points[:30]], color=TEAL,
                           max_value=max(125, max(t.performance for t in points)), label_width=55 * mm),
                   note="les 30 premiers talents" if n > 30 else None)

    if placed:
        ref_name = since.name if since is not None else "campagne précédente"
        plane_people = [(t.user, name_of(t.user), t.performance, t.progression, t.rating,
                         progression_trail(history, t.user.id, since, campaign) if since is not None else [])
                        for t in placed]
        solo = len(placed) == 1
        who = f" {_de(name_of(placed[0].user))}" if solo else ""
        trail_note = (f" ; tracé = parcours de campagne en campagne depuis « {since.name} » (jalon = une campagne, flèche colorée selon le palier atteint)"
                      if since is not None else " ; choisissez une période « Comparer à » pour voir les tracés de progression")
        b.h1("La planche TPD-VISIO" if RF.get("plane") == "visio" else "Le graphe ID-TPD", "Performance × progression" + (f", depuis « {since.name} »" if since is not None else ""))
        # Un seul graphe, celui de la vue d'où vient la demande (ID-TPD ou TPD-VISIO), comme sur la plateforme.
        visio_only = RF.get("plane") == "visio"
        if not visio_only:
            b.figure_block("Talents Performance Dashboard" + who + (f", progression depuis « {since.name} »" if since is not None else ""),
                           TalentPlane(plane_people, "tpd", f"+/- vs « {ref_name} »" if since is not None else "+/- vs N-1"),
                           note="abscisse = Altitude (% des objectifs), ordonnée = progression ; axes croisés à 90 % et 0 % ; cercle = couleur du palier"
                                + trail_note)
        if visio_only:
            b.figure_block("TPD-VISIO" + who + f", {campaign.name}",
                           TalentPlane(plane_people, "visio", f"+/- vs « {ref_name} »" if since is not None else "+/- vs N-1"),
                           note="la planche TPD-VISIO : chaque talent posé sur le plateau selon sa performance et sa progression" + trail_note)
        if len(placed) < len(points):
            b.p(f"<i>{len(points) - len(placed)} personne(s) sans progression calculable "
                + (f"(non évaluée(s) sur « {escape(since.name)} »)" if since is not None else "(première évaluation)") + " ne figurent pas sur les graphes.</i>", "small_grey")

    # Trombinoscope par palier : chaque personne de la sélection en grand,
    # cerclée de la couleur de son palier.
    b.h1("Trombinoscope par palier", "Chaque personne de la sélection : son Altitude et, entre parenthèses, sa progression")
    for k, label, rng, color in reversed(RATINGS):
        members = sorted([t for t in points if t.rating == k], key=lambda t: -t.performance)
        if not members:
            continue
        b.h2(f"{label} ({rng}) — {len(members)} personne(s)", room=60 * mm)
        cards = [(t.user, name_of(t.user), f"Altitude {fmt_pct(round(t.performance))}"
                  + (f" ({'+' if t.progression > 0 else ''}{fmt_num(t.progression, 1)} %)" if t.progression is not None else ""), color)
                 for t in members]
        for i in range(0, len(cards), 6):  # une rangée par bloc : le trombinoscope s'écoule d'une page à l'autre
            b.add(PeopleStrip(cards[i:i + 6], per_row=6, radius=8.5))

    if placed:
        b.h1("Progression", "Qui accélère, qui ralentit")
        ranked = sorted(placed, key=lambda t: -t.progression)
        b.table("Progression depuis la précédente évaluation", ["Personne", "Direction", "Précédente", "Actuelle", "Progression", "Lecture"],
                [[escape(name_of(t.user)), escape(_department_name(t.user)), fmt_pct(round(t.previous)), fmt_pct(round(t.performance)),
                  f"{'+' if t.progression > 0 else ''}{fmt_num(t.progression, 1)} %", BOXES[t.box][0]] for t in ranked],
                [36 * mm, 36 * mm, 20 * mm, 18 * mm, 22 * mm, 38 * mm], align=["left", "left", "center", "center", "center", "left"])

    if len(campaigns) >= 2:
        b.h1("Trajectoires", "L'Altitude de chacun sur les dernières campagnes")
        rows = []
        for t in points:
            lst = {e.campaign_id: float(e.altitude_percentage) for e in history.get(t.user.id, [])}
            rows.append([escape(name_of(t.user))] + [fmt_pct(round(lst[c.id])) if c.id in lst else "—" for c in campaigns])
        w = (CONTENT_W - 50 * mm) / len(campaigns)
        b.table("Altitude par campagne", ["Personne"] + [escape(c.name) for c in campaigns], rows,
                [50 * mm] + [w] * len(campaigns), align=["left"] + ["center"] * len(campaigns))

    if scope.spans_departments:
        by_dept = defaultdict(list)
        for t in points:
            by_dept[_department_name(t.user)].append(t)
        b.h1("Lecture par direction", "Performance et dynamique comparées")
        b.table("Indicateurs par direction", ["Direction", "Talents", "Altitude moyenne", "Progression moyenne", "≥ 90 %"],
                [[escape(d), str(len(ts)), fmt_pct(round(sum(t.performance for t in ts) / len(ts))),
                  (lambda ps: f"{fmt_num(sum(ps) / len(ps), 1)} %" if ps else "—")([t.progression for t in ts if t.progression is not None]),
                  fmt_pct(pct(sum(1 for t in ts if t.performance >= 90), len(ts)))] for d, ts in sorted(by_dept.items())],
                [62 * mm, 22 * mm, 30 * mm, 32 * mm, 24 * mm], align=["left", "center", "center", "center", "center"])

    recs = [("Partager le tableau de bord avec chaque manager et fixer, pour chaque talent, un objectif de trajectoire à la prochaine campagne",
             "Direction Générale", "1 mois", "Moyenne")]
    if at_risk:
        recs.insert(0, (f"Revoir sans attendre la situation des {at_risk} talent(s) à risque : objectifs, moyens, accompagnement", "Managers et RH", "1 mois", "Haute"))
    if ratings["OUTSTANDING"]:
        recs.append(("Vérifier que les objectifs dépassés (> 100 %) étaient suffisamment ambitieux, et reconnaître ces performances", "Managers", "Prochaine campagne", "Basse"))
    _recommendations(b, recs, ai=ai)
    return b.render(f"ID-TPD — {scope.name} — {campaign.name}", "Rapport ID-TPD", f"ID-TPD · {scope.name}", campaign.name, "CONFIDENTIEL", cover)


# ---------------------------------------------------------------------------
# Performance ID d'une personne
# ---------------------------------------------------------------------------
def _items(values):
    return [escape(str(v)) for v in (values or []) if str(v).strip()]


def build_person_id_report(company, campaign, subject, prepared_for):
    profile = PerformanceProfile.objects.filter(user=subject).first()
    evals = list(Evaluation.objects.filter(user=subject, campaign__start_date__lte=campaign.start_date)
                 .select_related("campaign").prefetch_related("skill_scores__skill_item__matrix").order_by("campaign__start_date"))
    current = next((e for e in evals if e.campaign_id == campaign.id), None)
    if profile is None and not evals:
        raise ReportError(f"La fiche Performance ID de {name_of(subject)} n'est pas renseignée et aucune évaluation n'existe : le rapport n'aurait rien à présenter.")
    today = timezone.localdate()
    b = Builder(f"ID-PMC, Performance ID, {company.name}, {campaign.name} — {name_of(subject)}, édition du {fr_date(today)}", company=company)
    cover = _cover(f"PERFORMANCE ID · {campaign.name.upper()}", "CARTE D'IDENTITÉ DE LA PERFORMANCE", "Performance ID",
                   name_of(subject) + (f" — {subject.position}" if subject.position else ""), prepared_for,
                   _department_name(subject) if subject.department_id else company.name, campaign, "ID", "STRICTEMENT CONFIDENTIEL")
    _intro(b, [
        f"Ce rapport présente la carte d'identité de la performance de <b>{escape(name_of(subject))}</b>"
        f"{', ' + escape(subject.position) if subject.position else ''} : son parcours, ses réalisations, ce qui le ou la motive, ses "
        f"évaluations successives jusqu'à la campagne « {escape(campaign.name)} », ses forces et ses axes de développement.",
        "C'est un support d'entretien : il se lit avec la personne, pour construire ensemble son plan de développement.",
    ], ["Ce rapport est personnel. Il est destiné à la personne concernée, à son manager, à la Direction Générale et à la fonction RH."])

    notes_now = list(SkillNote.objects.filter(evaluation=current).exclude(text="").order_by("category", "order")) if current else []
    prev_eval = next((e for e in reversed(evals) if e.campaign.start_date < campaign.start_date), None) if current else None
    talent = Talent(subject, float(current.altitude_percentage), float(prev_eval.altitude_percentage), current.performance_rating) if prev_eval else None
    profile_facts = {}
    if profile:
        for f in ("contract_type", "qualifications", "previous_positions", "professional_achievements", "personal_achievements", "vision_aspirations",
                  "personal_projects", "motivates", "dislikes", "personality_traits", "bono_hat", "brings_to_team", "brings_to_manager",
                  "expects_from_team", "expects_from_manager", "dev_priorities", "dev_professional_perspectives", "dev_actions_support", "dev_risks_obstacles"):
            value = getattr(profile, f)
            if value:
                profile_facts[PerformanceProfile._meta.get_field(f).verbose_name] = value
    filters_page(b, [("Personne", escape(name_of(subject)) + (f", {escape(subject.position)}" if subject.position else "")),
                     ("Direction", escape(_department_name(subject)) if subject.department_id else escape(company.name)),
                     ("Campagne", campaign_label(campaign)),
                     ("Évaluation de la campagne", "oui" if current else "aucune")],
                 "Indices de la période", ["Indice", "Valeur"],
                 ([["Objectifs Business", f"{fmt_num(float(current.business_objectives_score), 1)} %"],
                   ["Objectifs People", f"{fmt_num(float(current.people_objectives_score), 1)} %"],
                   ["Altitude", f"{f"{fmt_num(float(current.altitude_percentage), 1)} %"} — {RATING_LABEL.get(current.performance_rating, '')}"],
                   ["Aptitudes (HSI)", f"{fmt_num(float(current.hsi), 2)} / 5"], ["Attitudes (SSI)", f"{fmt_num(float(current.ssi), 2)} / 5"],
                   ["Quadrant ID-3A", QUADRANT[quadrant_of(float(current.hsi), float(current.ssi))][0]]]
                  + ([["Case 9 Box", BOXES[talent.box][0]]] if talent and talent.box else [])) if current else [],
                 [110 * mm, 60 * mm],
                 portrait=Portrait(subject, name_of(subject),
                                   [subject.position, _department_name(subject) if subject.department_id else company.name],
                                   ring=RATING_COLOR.get(current.performance_rating) if current else None))
    ai = strategic_summary("Performance ID individuelle (carte d'identité de la performance)", name_of(subject), campaign.name, {
        "grille_du_cabinet": {"niveau_moyen_competence": "3 sur 5 (HSI aptitudes, SSI attitudes)", "quadrants_ID3A": {label: text for _k, label, text, _c in QUADRANTS},
                              "cases_9_box": {v[0]: v[1] for v in BOXES.values()}},
        "consigne": "Rapport individuel adressé au manager et à la Direction : synthèse du potentiel, des risques et du plan de développement de la personne ; "
                    "les recommandations portent sur son développement, sa rétention et sa contribution.",
        "personne": {"nom": name_of(subject), "poste": subject.position, "direction": _department_name(subject), "age": subject.age,
                     "anciennete_entreprise_ans": subject.years_in_company, "experience_totale_ans": subject.total_experience_years,
                     "anciennete_dans_le_poste_ans": subject.years_in_current_role},
        "evaluations": [{"campagne": e.campaign.name, "business_pct": float(e.business_objectives_score), "people_pct": float(e.people_objectives_score),
                         "altitude_pct": float(e.altitude_percentage), "palier": RATING_LABEL.get(e.performance_rating), "HSI": float(e.hsi), "SSI": float(e.ssi)} for e in evals],
        "quadrant_ID3A_actuel": QUADRANT[quadrant_of(float(current.hsi), float(current.ssi))][0] if current else None,
        "case_9_box": BOXES[talent.box][0] if talent and talent.box else None,
        "forces_et_axes_de_progres": {
            label: [f"{n.text} ({float(n.score)})" if n.score is not None else n.text for n in notes_now if n.get_category_display() == label]
            for label in {n.get_category_display() for n in notes_now}},
        "fiche_performance_id": profile_facts,
    })
    b.h1("Synthèse", ai.headline if ai else "Le profil en un coup d'œil")
    tiles = []
    if current:
        tiles += [(fmt_pct(round(float(current.altitude_percentage))), f"Altitude {campaign.name}"), (fmt_num(float(current.hsi), 2), "Aptitudes (HSI)"),
                  (fmt_num(float(current.ssi), 2), "Attitudes (SSI)"), (RATING_LABEL.get(current.performance_rating, "—"), "palier de performance")]
    for value, label in ((subject.years_in_company, "ans dans l'entreprise"), (subject.total_experience_years, "ans d'expérience")):
        if value is not None and len(tiles) < 5:
            tiles.append((str(value), label))
    if tiles:
        b.kpis(tiles)
    facts = []
    if current:
        hsi, ssi = float(current.hsi), float(current.ssi)
        facts.append(f"<b>Matrice ID-3A.</b> Quadrant « {QUADRANT[quadrant_of(hsi, ssi)][0]} » : {QUADRANT[quadrant_of(hsi, ssi)][1][0].lower()}{QUADRANT[quadrant_of(hsi, ssi)][1][1:]}")
        prev = next((e for e in reversed(evals) if e.campaign.start_date < campaign.start_date), None)
        if prev:
            t = Talent(subject, float(current.altitude_percentage), float(prev.altitude_percentage), current.performance_rating)
            if t.box:
                facts.append(f"<b>9 Box.</b> « {BOXES[t.box][0]} » (progression {'+' if t.progression > 0 else ''}{fmt_num(t.progression, 1)} % depuis « {escape(prev.campaign.name)} ») : {BOXES[t.box][1].lower()}.")
    if profile and profile.bono_hat:
        facts.append(f"<b>Chapeau de Bono.</b> {escape(profile.bono_hat)}.")
    if profile and profile.vision_aspirations:
        facts.append(f"<b>Vision et aspirations.</b> {escape(profile.vision_aspirations)}")
    if ai:
        render_executive(b, ai, para, escape)
    elif facts:
        b.bullets(facts)

    if profile:
        b.h1("Parcours et réalisations", "D'où vient la performance")
        identity = [("Poste", subject.position), ("Direction", _department_name(subject)), ("Contrat", profile.contract_type),
                    ("Âge", f"{subject.age} ans" if subject.age is not None else ""), ("Ancienneté dans le poste", f"{subject.years_in_current_role} ans" if subject.years_in_current_role is not None else "")]
        b.table("Identité professionnelle", ["Élément", "Valeur"], [[k, escape(str(v))] for k, v in identity if v], [60 * mm, CONTENT_W - 60 * mm])
        for title, values in (("Qualifications", profile.qualifications), ("Postes précédents", [
                f"{p} ({d})" if i < len(profile.previous_position_dates or []) and (d := profile.previous_position_dates[i]) else p
                for i, p in enumerate(profile.previous_positions or [])]),
                ("Réalisations professionnelles", profile.professional_achievements), ("Réalisations personnelles", profile.personal_achievements)):
            if _items(values):
                b.h2(title)
                b.bullets(_items(values), color=TEAL)

        b.h1("Ce qui anime la personne", "Motivations, personnalité, relation à l'équipe")
        pairs = [("Ce qui le/la motive", profile.motivates), ("Traits de personnalité", profile.personality_traits),
                 ("Ce qu'il/elle n'aime pas", profile.dislikes), ("Loisirs", profile.hobbies),
                 ("Modèles professionnels", profile.professional_role_models), ("Modèles dans la vie", profile.role_models_in_life),
                 ("Apporte à l'équipe", profile.brings_to_team), ("Apporte au manager", profile.brings_to_manager),
                 ("Attend de l'équipe", profile.expects_from_team), ("Attend du manager", profile.expects_from_manager)]
        rows = [[k, "<br/>".join(_items(v))] for k, v in pairs if _items(v)]
        if rows:
            b.table("Profil personnel", ["Rubrique", "Éléments"], rows, [55 * mm, CONTENT_W - 55 * mm], align=["left", "left"])
        if profile.personal_projects:
            b.box("Projets personnels", escape(profile.personal_projects), tint=TINT_TEAL, color=TEAL)

    if evals:
        b.h1("Historique des évaluations", "La performance dans la durée")
        b.table("Évaluations successives", ["Campagne", "Business", "People", "Altitude", "Palier", "HSI", "SSI"],
                [[escape(e.campaign.name), fmt_pct(round(float(e.business_objectives_score))), fmt_pct(round(float(e.people_objectives_score))),
                  fmt_pct(round(float(e.altitude_percentage))), RATING_LABEL.get(e.performance_rating, ""), fmt_num(float(e.hsi), 2), fmt_num(float(e.ssi), 2)]
                 for e in evals], [38 * mm, 21 * mm, 21 * mm, 21 * mm, 27 * mm, 21 * mm, 21 * mm], align=["left"] + ["center"] * 6)
        if len(evals) >= 2:
            b.figure_block("Altitude par campagne (%)", BarList([(e.campaign.name, float(e.altitude_percentage), fmt_pct(round(float(e.altitude_percentage))))
                                                                 for e in evals], color=TEAL, max_value=125, label_width=50 * mm))

    if current:
        notes = list(SkillNote.objects.filter(evaluation=current).exclude(text="").order_by("category", "order"))
        if notes:
            b.h1("Forces et axes de développement", f"Relevés lors de l'évaluation « {campaign.name} »")
            labels = {"HARD_STRENGTH": "Forces — savoir-faire", "SOFT_STRENGTH": "Forces — savoir-être",
                      "HARD_WEAKNESS": "Axes de progrès — savoir-faire", "SOFT_WEAKNESS": "Axes de progrès — savoir-être"}
            for cat, label in labels.items():
                items = [n for n in notes if n.category == cat]
                if items:
                    b.h2(label)
                    b.bullets([f"{escape(n.text)}" + (f" <font color='#6B7280'>({fmt_num(float(n.score), 1)} — {escape(score_label(cat, n.score) or '')})</font>"
                                                      if n.score is not None else "")
                               for n in items], color=GREEN if "STRENGTH" in cat else ORANGE)
            b.h2("Lire les notes", room=70 * mm)
            if any(n.category.startswith("HARD") for n in notes):
                skill_legend(b, mm, "hard", "Échelle savoir-faire (aptitudes)")
            if any(n.category.startswith("SOFT") for n in notes):
                skill_legend(b, mm, "soft", "Échelle savoir-être (attitudes)")

    if profile and any(_items(v) for v in (profile.dev_priorities, profile.dev_professional_perspectives, profile.dev_actions_support, profile.dev_risks_obstacles)):
        b.h1("Plan de développement", "Les priorités convenues")
        rows = [[k, "<br/>".join(_items(v))] for k, v in (("Priorités de développement", profile.dev_priorities),
                ("Perspectives professionnelles", profile.dev_professional_perspectives), ("Actions de soutien", profile.dev_actions_support),
                ("Risques et obstacles", profile.dev_risks_obstacles)) if _items(v)]
        b.table("Plan de développement", ["Rubrique", "Éléments"], rows, [55 * mm, CONTENT_W - 55 * mm], align=["left", "left"])
    if ai:
        b.h1("Recommandations de développement", "Ce que le manager et la Direction peuvent décider")
        render_recommendations(b, ai, escape, mm, CONTENT_W)
    b.box("Prochaines étapes", ["Relire ce rapport avec la personne lors de son prochain entretien.",
                                "Convenir de deux ou trois priorités de développement et des moyens associés.",
                                "Mettre à jour la fiche Performance ID après l'entretien."])
    return b.render(f"Performance ID — {name_of(subject)} — {campaign.name}", "Rapport Performance ID", f"Performance ID · {name_of(subject)}",
                    campaign.name, "STRICTEMENT CONFIDENTIEL", cover)


def filename(company, campaign, label, target):
    return "_".join([slug(company.name), label, slug(target), slug(campaign.name)]) + ".pdf"
