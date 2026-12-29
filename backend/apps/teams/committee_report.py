"""Rapport PDF « Dynamique relationnelle — Comité de direction ».

Reprend l'onglet « Comité » de l'écran : chaque membre du comité (le CEO et sa
ligne de directeurs) qualifie sa propre relation avec chacun des autres ; le
CEO lit l'ensemble. Chaque binôme porte donc deux regards, que le rapport
confronte. Les regards ne sont pas datés par campagne : le rapport présente
leur état au jour de l'édition.
"""
from collections import Counter
from types import SimpleNamespace

from django.utils import timezone
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.platypus import CondPageBreak, NextPageTemplate, Spacer, Table, TableStyle

from apps.core.models import User
from apps.evaluations.feedforward_report import (
    CONTENT_W, GREY, ORANGE, RED, TEAL, TINT_ORANGE, TINT_TEAL,
    Builder, ReportError, StackedBar, escape, fmt_pct, fr_date, name_of, para, pct,
)
from apps.evaluations.report_photos import PeopleStrip

from .cohesion_report import GREEN, QUALITY, QUALITY_COLOR, QUALITY_LABEL, RelationNetwork
from .leadership import leadership_circle
from .models import LeadershipRelationship

TENSION = {"DIFFICULT", "TOXIC"}
POSITIVE = {"EXCELLENT", "CORRECT"}
SHORT = {"EXCELLENT": "Exc.", "CORRECT": "Corr.", "DIFFICULT": "Diff.", "TOXIC": "Tox."}
READING = {"agree": "Regards concordants", "diverge": "Regards divergents", "partial": "Un seul regard", "none": "Aucun regard"}


def committee_name(company):
    return f"Comité {company.name}"


def _matrix(b, members, view):
    """« Qui voit quoi » : une ligne par regard, cellules colorées par qualité."""
    n = len(members)
    first = 38 * mm
    col = (CONTENT_W - first) / n
    small = b.s["cell_center"]
    head = [para("Regard de…", b.s["head"])] + [para(f"<font size='6'>{'<br/>'.join(escape(w) for w in name_of(m).split(' ', 1))}</font>", b.s["head_center"]) for m in members]
    rows, style = [head], [
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1F2A44")),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("GRID", (0, 0), (-1, -1), 0.4, colors.white),
        ("FONTSIZE", (0, 0), (-1, -1), 7),
        ("LEFTPADDING", (0, 0), (-1, -1), 3), ("RIGHTPADDING", (0, 0), (-1, -1), 3),
    ]
    for i, row in enumerate(members, 1):
        cells = [para(f"<b>{escape(name_of(row))}</b>", b.s["cell"])]
        for j, colm in enumerate(members, 1):
            if row.id == colm.id:
                cells.append("")
                style.append(("BACKGROUND", (j, i), (j, i), colors.HexColor("#E5E7EB")))
                continue
            q = view(row.id, colm.id)
            cells.append(para(f"<font color='#FFFFFF'><b>{SHORT[q]}</b></font>" if q else "—", small))
            if q:
                style.append(("BACKGROUND", (j, i), (j, i), QUALITY_COLOR[q]))
        rows.append(cells)
    t = Table(rows, colWidths=[first] + [col] * n, repeatRows=1)
    t.setStyle(TableStyle(style))
    b.table_no += 1
    b.add(CondPageBreak(40 * mm), para(f"Tableau {b.table_no} — Qui voit quoi", b.s["caption"]), Spacer(1, 2), t,
          para("Note : chaque ligne est le regard d'une personne sur sa relation avec chacune des colonnes ; "
               "Exc. excellente, Corr. correcte, Diff. difficile, Tox. toxique, — non qualifiée. "
               f"Source : {escape(b.source)}.", b.s["source"]))


def build_committee_report(company, campaign, prepared_for):
    members = leadership_circle(company)
    name = committee_name(company)
    if len(members) < 2:
        raise ReportError(f"Le {name.lower()} ne compte qu'une personne : il n'y a pas de relation à présenter. "
                          "Fixez la ligne de directeurs dans l'Aperçu de l'Équipe Dirigeante, puis réessayez.")
    ids = {m.id for m in members}
    ratings = list(LeadershipRelationship.objects.filter(company=company, rater_id__in=ids, to_user_id__in=ids))
    if not ratings:
        raise ReportError(f"Aucun membre du {name.lower()} n'a encore qualifié ses relations : le rapport n'aurait rien à présenter. "
                          "Les directeurs et le CEO qualifient leurs relations dans l'onglet « Comité » de la Dynamique relationnelle.")
    views = {(r.rater_id, r.to_user_id): r.quality for r in ratings}
    view = lambda a, c: views.get((a, c))  # noqa: E731
    ceos = [m for m in members if m.role == User.Role.COMPANY_ADMIN]
    directors = [m for m in members if m.role == User.Role.MANAGER]

    def reading(a, c):
        x, y = view(a, c), view(c, a)
        if x and y:
            return "agree" if x == y else "diverge"
        return "partial" if x or y else "none"

    pairs = [(a, c) for i, a in enumerate(members) for c in members[i + 1:]]
    ceo_pairs = [(a, c) for a, c in pairs if a.role == User.Role.COMPANY_ADMIN or c.role == User.Role.COMPANY_ADMIN]
    peer_pairs = [(a, c) for a, c in pairs if a.role == User.Role.MANAGER and c.role == User.Role.MANAGER]
    tensions = [(a, c) for a, c in pairs if view(a.id, c.id) in TENSION or view(c.id, a.id) in TENSION]
    diverging = [(a, c) for a, c in pairs if reading(a.id, c.id) == "diverge"]
    opposed = [(a, c) for a, c in diverging if (view(a.id, c.id) in POSITIVE) != (view(c.id, a.id) in POSITIVE)]
    complete = [m for m in members if all(o.id == m.id or view(m.id, o.id) for o in members)]
    missing = [m for m in members if not any(view(m.id, o.id) for o in members if o.id != m.id)]
    counts = Counter(r.quality for r in ratings)
    total, possible = len(ratings), len(members) * (len(members) - 1)
    tension_n = sum(counts[q] for q in TENSION)
    today = timezone.localdate()

    source = f"ID-PMC, Dynamique relationnelle du comité, {company.name} — {total} regards, édition du {fr_date(today)}"
    b = Builder(source, company=company)
    cover_info = dict(
        label="RAPPORT D'ANALYSE", kicker=f"DYNAMIQUE RELATIONNELLE · {campaign.name.upper()}",
        eyebrow="REGARDS CROISÉS DU COMITÉ DE DIRECTION", title="Dynamique relationnelle", subtitle=f"{name} — {campaign.name}",
        meta=[("Préparé pour", prepared_for), ("Périmètre", f"{name} · {len(members)} personnes"),
              ("État des regards", f"Au {fr_date(today)}"), ("Date d'édition", fr_date(today))],
        classification="STRICTEMENT CONFIDENTIEL", screen="ID",
    )
    b.add(Spacer(1, 1), NextPageTemplate("body"))

    b.h1_plain("À propos de ce rapport")
    b.p(f"Ce rapport présente la dynamique relationnelle du <b>{escape(name)}</b> : le CEO et sa ligne de directeurs. "
        "Chaque membre a qualifié sa propre relation de travail avec chacun des autres (excellente, correcte, difficile, toxique). "
        "Chaque binôme porte donc deux regards, que le rapport confronte.")
    b.p(f"Les regards ne sont pas rattachés à une campagne : le rapport présente leur état au {fr_date(today)}.")
    b.box("Confidentialité", [
        "Les directeurs ne lisent que leurs propres regards ; seul le CEO lit l'ensemble.",
        "Ce rapport est nominatif et réservé au CEO : il ne doit pas être diffusé au comité.",
    ], tint=TINT_ORANGE, color=ORANGE)
    b.toc()

    action = ("Un comité aux relations solides, sur lequel l'entreprise peut s'appuyer" if pct(tension_n, total) < 15 else
              "Un comité majoritairement constructif, avec des binômes à accompagner" if pct(tension_n, total) < 30 else
              "Un comité sous tension, qui appelle une intervention rapide du CEO")
    b.h1("Synthèse exécutive", action)
    b.kpis([
        (str(len(members)), "membres du comité"),
        (f"{len(complete)} / {len(members)}", "ont qualifié toutes leurs relations"),
        (f"{total} / {possible}", "regards posés"),
        (fmt_pct(pct(tension_n, total)), "de regards difficiles ou toxiques"),
    ])
    msgs = [f"<b>Climat.</b> Sur {total} regards, {counts['EXCELLENT']} excellents, {counts['CORRECT']} corrects, "
            f"{counts['DIFFICULT']} difficiles et {counts['TOXIC']} toxiques."]
    if tensions:
        msgs.append(f"<b>Binômes à surveiller.</b> {len(tensions)} binôme(s) où au moins l'un des deux juge la relation difficile ou toxique.")
    if diverging:
        msgs.append(f"<b>Regards divergents.</b> {len(diverging)} binôme(s) ne qualifient pas leur relation de la même façon"
                    + (f", dont {len(opposed)} de façon opposée (positive d'un côté, tendue de l'autre)." if opposed else "."))
    if missing:
        msgs.append("<b>Participation.</b> " + ", ".join(escape(name_of(m)) for m in missing) + " n'ont encore qualifié aucune relation.")
    b.bullets(msgs)
    recs = []
    if tensions:
        recs.append("Recevoir individuellement les membres des binômes en tension, puis organiser un échange à deux, médié si besoin.")
    if opposed:
        recs.append("Faire se parler les binômes aux regards opposés : l'un vit la relation comme positive, l'autre comme tendue.")
    if missing or len(complete) < len(members):
        recs.append("Demander aux membres qui n'ont pas terminé de qualifier toutes leurs relations, pour une lecture complète.")
    recs.append("Refaire l'exercice au prochain trimestre pour mesurer l'évolution des binômes.")
    b.box("Priorités pour le CEO", [f"<b>{i}.</b> {escape(r)}" for i, r in enumerate(recs[:3], 1)], tint=TINT_TEAL, color=TEAL)

    b.h1("Cartographie du comité", "Chacun colore la moitié du lien de son côté")
    links = [SimpleNamespace(from_user_id=r.rater_id, to_user_id=r.to_user_id, quality=r.quality) for r in ratings]
    if len(members) <= 16:
        b.add(RelationNetwork(members, links, ceos[0].id if ceos else None), Spacer(1, 3 * mm))
    b.figure_block("Répartition des regards", StackedBar([(label, counts[k], color) for k, label, color in QUALITY]))
    b.h2("Membres du comité", room=60 * mm)
    strip = [(m, name_of(m), "Toutes qualifiées" if m in complete else
              ("Aucune qualifiée" if m in missing else "En cours"),
              GREEN if m in complete else (GREY if m in missing else None)) for m in members]
    for i in range(0, len(strip), 6):
        b.add(PeopleStrip(strip[i:i + 6], per_row=6, radius=8.5))
    _matrix(b, members, view)

    def pair_table(title, rows):
        if rows:
            b.table(title, ["Personne A", "A juge B", "Personne B", "B juge A", "Lecture"],
                    [[escape(name_of(a)), QUALITY_LABEL.get(view(a.id, c.id), "—"), escape(name_of(c)),
                      QUALITY_LABEL.get(view(c.id, a.id), "—"), READING[reading(a.id, c.id)]] for a, c in rows],
                    [42 * mm, 24 * mm, 42 * mm, 24 * mm, 38 * mm], align=["left", "center", "left", "center", "center"])

    b.h1("Regards croisés", "Les deux regards de chaque binôme")
    pair_table("Entre le CEO et ses directeurs", ceo_pairs)
    pair_table("Entre directeurs", peer_pairs)
    b.h2("Binômes à surveiller")
    if tensions:
        pair_table("Binômes à surveiller (au moins un regard difficile ou toxique)", tensions)
    else:
        b.bullets(["Aucun binôme jugé difficile ou toxique."], color=GREEN)

    title = f"Dynamique relationnelle — {name} — {campaign.name}"
    return b.render(title, "Rapport de dynamique relationnelle du comité", f"Dynamique relationnelle · {name}", campaign.name,
                    "STRICTEMENT CONFIDENTIEL", cover_info)
