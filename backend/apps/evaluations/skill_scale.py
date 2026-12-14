"""Échelles de lecture d'une note de compétence (1 à 5), reprises des écrans :
savoir-faire (aptitudes, HSI) et savoir-être (attitudes, SSI)."""

HARD = {
    1: ("Ne maîtrise pas les fondamentaux", "A besoin d'être accompagné pas à pas."),
    2: ("Maîtrise partielle", "Applique avec de l'aide, erreurs encore fréquentes."),
    3: ("Maîtrise opérationnelle", "Autonome sur les situations courantes : c'est le niveau attendu."),
    4: ("Maîtrise confirmée", "Autonome aussi sur les cas complexes, fiable."),
    5: ("Expertise", "Fait référence, transmet, fait évoluer les pratiques."),
}
SOFT = {
    1: ("Comportement absent", "Ou contraire à ce qui est attendu."),
    2: ("Comportement irrégulier", "Doit encore lui être rappelé."),
    3: ("Comportement acquis", "Régulier, conforme à l'attendu."),
    4: ("Comportement affirmé", "Entraîne les autres."),
    5: ("Comportement exemplaire", "Sert de modèle dans l'équipe."),
}


def scale_of(kind):
    """`kind` : une catégorie (HARD_STRENGTH…), un type de compétence (HARD/SOFT) ou « hard »/« soft »."""
    return HARD if str(kind).upper().startswith("HARD") else SOFT


def score_label(kind, score):
    """Libellé du niveau ; « Entre X et Y » pour une note à virgule ; None hors barème."""
    if score is None:
        return None
    n = float(score)
    if not 1 <= n <= 5:
        return None
    scale, low = scale_of(kind), int(n)
    if n == low:
        return scale[low][0]
    return f"Entre « {scale[low][0]} » et « {scale[low + 1][0]} »"


def legend(b, mm, kind, title):
    """Tableau légende d'une échelle (note, libellé, ce que ça veut dire)."""
    b.table(title, ["Note", "Libellé", "Ce que ça veut dire"],
            [[str(n), label, desc] for n, (label, desc) in scale_of(kind).items()],
            [14 * mm, 58 * mm, 98 * mm], align=["center", "left", "left"])
