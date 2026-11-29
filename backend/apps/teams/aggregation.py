"""Agrégation des avis de cohésion.

La règle, et ce qui la dicte : une direction compte une poignée de personnes.
À cette taille, la plupart des statistiques d'enquête — pensées pour des
centaines de répondants — se comportent mal. D'où trois partis pris.

1. La moyenne, pas la médiane. Sur une échelle de 1 à 5 avec six répondants, la
   médiane ne prend que neuf valeurs et ne bouge pas quand une personne change
   d'avis d'un point. La cohésion se suit d'un tour à l'autre : il faut une
   mesure qui se déplace continûment.

2. Toujours la dispersion à côté du niveau. Deux directions à 3,5 — l'une où
   tout le monde répond 3 ou 4, l'autre partagée entre 1 et 5 — sont des
   situations opposées, et c'est la seconde qui appelle une intervention. La
   moyenne seule efface précisément ce que l'exercice cherche. On retient la
   part d'avis bas plutôt que l'écart-type : instable à six répondants, et
   illisible pour qui n'en fait pas métier.

3. Agréger critère par critère d'abord, puis les critères entre eux. L'ordre
   n'a d'importance que si quelqu'un saute une question — mais c'est justement
   là qu'il compte : chaque critère est alors moyenné sur ceux qui y ont
   répondu, et un questionnaire incomplet ne déforme rien.
"""

MIN_RESPONDENTS = 2
"""Seuil par défaut ; chaque entreprise peut le régler dans ses paramètres
(`Company.cohesion_min_respondents`). En dessous, aucun résultat n'est publié
pour la direction.

Deux réponses suffisent par défaut, pour que les indices (ICE, OCE, TCO)
apparaissent dès qu'un second collaborateur a répondu. Contrepartie assumée :
avec si peu de réponses, un résultat se laisse plus facilement rattacher à des
personnes — c'est ce que le CEO arbitre en relevant le seuil.
"""

LOW_SCORE = 2
"""Note à partir de laquelle un avis compte comme « en difficulté »."""


def _mean(values):
    return sum(values) / len(values) if values else None


def _distribution(values):
    """Nombre de fois que chaque note de 1 à 5 a été choisie."""
    return {note: sum(1 for v in values if round(v) == note) for note in range(1, 6)}


def _mode(values, moyenne):
    """La note la plus souvent choisie — le sentiment dominant, là où la
    moyenne ne donne qu'un point d'équilibre.

    Les deux disent des choses différentes et il faut les lire ensemble : une
    question notée 1 par la moitié des répondants et 5 par l'autre moitié a
    une moyenne de 3, qu'aucun d'eux n'a exprimée. Le mode, lui, nomme une
    réponse réellement donnée.

    En cas d'égalité entre deux notes, on retient celle qui est la plus proche
    de la moyenne : c'est le départage le moins arbitraire, et il garde le mode
    cohérent avec le niveau d'ensemble.
    """
    if not values:
        return None
    counts = _distribution(values)
    top = max(counts.values())
    candidats = [note for note, n in counts.items() if n == top]
    if len(candidats) == 1:
        return candidats[0]
    return min(candidats, key=lambda note: (abs(note - (moyenne or 3)), note))


def aggregate_responses(responses, criteria=None, headcount=None, min_respondents=None):
    """Résultat agrégé d'une direction pour un tour.

    `responses` est une suite de `CohesionResponse`. Renvoie le détail par
    critère, l'indice de la direction, la participation — et rien d'autre si le
    seuil de répondants n'est pas atteint, la structure étant alors vide de
    toute note.
    """
    threshold = min_respondents or MIN_RESPONDENTS
    responses = list(responses)
    respondents = len(responses)
    published = respondents >= threshold

    result = {
        "respondents": respondents,
        "headcount": headcount,
        "participation": (respondents / headcount) if headcount else None,
        "min_respondents": threshold,
        "published": published,
        "criteria": [],
        "score": None,
        "low_share": None,
    }
    if not published:
        return result

    # Notes rassemblées par critère. L'ordre de référence est celui du
    # questionnaire quand il est fourni : sans lui, deux directions
    # présenteraient leurs critères dans un ordre différent.
    # Le rapprochement se fait par numéro de critère (1 à 10) quand la note le
    # porte : une entreprise peut réécrire ses critères en cours de campagne,
    # et un avis donné sur l'ancien libellé doit compter avec les autres. Le
    # libellé affiché est le premier rencontré pour ce numéro ; les notes
    # anciennes, sans numéro, restent rapprochées par leur libellé.
    by_criterion = {}
    label_of = {}
    for response in responses:
        for entry in response.scores or []:
            label = entry.get("criterion")
            score = entry.get("score")
            if not label or not isinstance(score, (int, float)):
                continue
            index = entry.get("index")
            key = index if isinstance(index, int) and not isinstance(index, bool) else label
            label_of.setdefault(key, label)
            by_criterion.setdefault(key, []).append(float(score))

    # À défaut de liste de référence, l'ordre d'apparition fait foi : tous les
    # répondants parcourent le questionnaire dans le même ordre, si bien qu'un
    # tri alphabétique brouillerait la lecture pour rien.
    labels = list(criteria) if criteria else list(by_criterion)
    for label in criteria or []:
        by_criterion.setdefault(label, [])
    for label in by_criterion:
        if label not in labels:
            labels.append(label)

    for label in labels:
        scores = by_criterion.get(label, [])
        index = label if isinstance(label, int) else None
        label = label_of.get(label, label)
        moyenne = _mean(scores)
        mode = _mode(scores, moyenne)
        counts = _distribution(scores)
        result["criteria"].append(
            {
                "criterion": label,
                "index": index,
                "score": moyenne,
                "answers": len(scores),
                # Le sentiment dominant : la note que le plus de monde a
                # choisie, et la part des répondants qui l'ont choisie. Sans
                # cette part, un mode obtenu à 30 % se lirait comme un accord.
                "mode": mode,
                "mode_share": (counts[mode] / len(scores)) if mode and scores else None,
                "distribution": counts,
                "low_share": (
                    sum(1 for s in scores if s <= LOW_SCORE) / len(scores) if scores else None
                ),
            }
        )

    # L'indice de la direction : la moyenne des moyennes par critère, et non la
    # moyenne des moyennes individuelles — voir l'en-tête du module.
    criterion_means = [c["score"] for c in result["criteria"] if c["score"] is not None]
    result["score"] = _mean(criterion_means)

    all_scores = [s for scores in by_criterion.values() for s in scores]
    result["low_share"] = (
        sum(1 for s in all_scores if s <= LOW_SCORE) / len(all_scores) if all_scores else None
    )
    return result


def aggregate_organisation(responses, headcount=None, min_respondents=None):
    """Indice de l'organisation, vue par ses collaborateurs.

    C'est la même règle que pour une direction, appliquée à l'entreprise
    entière : moyenne par critère, puis moyenne des critères, avec la part
    d'avis bas à côté. Elle n'est pas la moyenne des directions — un
    collaborateur peut trouver sa direction soudée et l'organisation
    cloisonnée, et c'est justement ce que cette lecture révèle.

    Le seuil de publication vaut ici aussi, quoique moins protecteur : à
    l'échelle de l'entreprise, quelques réponses ne désignent personne, mais
    elles ne disent pas grand-chose non plus. La participation, affichée à
    côté, reste le meilleur garde-fou de lecture.
    """
    return aggregate_responses(responses, headcount=headcount, min_respondents=min_respondents)


def company_score(directions):
    """Indice de l'entreprise : la moyenne des directions, pondérée par leur
    nombre de répondants.

    La pondération répond à « que ressent le collaborateur moyen ». Sans elle,
    une direction de trois personnes pèserait autant qu'une de trente.
    """
    weighted = [
        (d["score"], d["respondents"])
        for d in directions
        if d.get("published") and d.get("score") is not None
    ]
    total = sum(w for _, w in weighted)
    if not total:
        return None
    return sum(score * w for score, w in weighted) / total
