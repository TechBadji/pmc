"""
Référentiel du 360° Feedback : 7 familles de compétences, 42 comportements
observables, une question de performance générale, le choix de trois atouts et
de trois axes d'amélioration, et trois questions ouvertes.

Chaque comportement est formulé comme une conduite que l'observateur a pu
voir (« Tranche au bon moment… ») : on note ce que la personne fait, pas ce
qu'elle est. L'échelle va de 1 à 5, avec « non observé » (0) pour ne pas
forcer une note quand l'observateur n'a pas eu l'occasion de voir la
personne dans cette situation.

Ce module est l'unique source : le serializer valide avec, l'API le sert au
formulaire, le rapport PDF le lit.
"""

NOT_OBSERVED = 0
SCALE = [
    (0, "Non observé", "Je n'ai pas eu l'occasion d'observer ce comportement."),
    (1, "Très insatisfaisant", "Ce comportement demande une amélioration importante."),
    (2, "Insatisfaisant", "Ce comportement demande une amélioration."),
    (3, "Moyen", "Correct, mais peut encore progresser."),
    (4, "Bien", "C'est une force."),
    (5, "Excellent", "C'est une force remarquable."),
]
PICKS = 3  # atouts et axes d'amélioration à désigner

OVERALL = {
    "key": "overall",
    "label": "Performance générale",
    "question": "Comment jugez-vous sa performance générale au cours des six derniers mois ?",
}

GROUPS = [
    {
        "key": "analysis",
        "label": "Analyse et jugement",
        "description": "Comprendre les situations à partir d'informations fiables et décider avec discernement.",
        "items": [
            ("decision", "Prise de décision", "Tranche au bon moment, sur la base des informations disponibles, et sait expliquer ses choix."),
            ("reasoning", "Raisonnement analytique", "Décompose un problème complexe pour en identifier les causes et les solutions possibles."),
            ("learning", "Curiosité et apprentissage", "Cherche à apprendre, s'intéresse aux nouvelles pratiques et les met en œuvre."),
            ("expertise", "Maîtrise du métier", "Tient ses connaissances à jour et fait référence dans son domaine."),
            ("hindsight", "Prise de recul", "Examine les faits avec objectivité avant de réagir, y compris sous pression."),
            ("sharing", "Transmission du savoir", "Partage volontiers ses connaissances et aide les autres à progresser."),
        ],
    },
    {
        "key": "organisation",
        "label": "Organisation et vision",
        "description": "Organiser le travail avec efficacité et anticiper les conséquences de ses choix.",
        "items": [
            ("priorities", "Gestion des priorités", "Hiérarchise ses tâches avec cohérence et tient ses délais."),
            ("method", "Méthode et organisation", "Structure son travail et ses projets en étapes claires, suivies jusqu'au bout."),
            ("anticipation", "Anticipation", "Prépare l'avenir par des plans d'action qui devancent les besoins."),
            ("risks", "Maîtrise des risques", "Repère les risques et les opportunités et agit pour sécuriser les résultats."),
            ("innovation", "Innovation", "Propose des idées nouvelles et remet en question les façons de faire établies."),
            ("big_picture", "Vision d'ensemble", "Relie son activité aux enjeux globaux de l'entreprise."),
        ],
    },
    {
        "key": "self",
        "label": "Maîtrise de soi et adaptabilité",
        "description": "Se connaître, gérer ses émotions et s'ajuster aux circonstances.",
        "items": [
            ("framework", "Respect du cadre", "Applique les procédures et les consignes convenues."),
            ("change", "Adaptation au changement", "Ajuste sa manière de faire quand le contexte ou les interlocuteurs changent."),
            ("perseverance", "Persévérance", "Garde son énergie et sa détermination face aux difficultés."),
            ("stress", "Gestion du stress", "Reste calme et maîtrise ses émotions dans les situations tendues."),
            ("self_awareness", "Lucidité sur soi", "Porte un regard juste sur son travail, ses forces et ses limites."),
            ("reactivity", "Réactivité", "Réagit vite et à propos face aux imprévus."),
        ],
    },
    {
        "key": "integrity",
        "label": "Éthique et intégrité",
        "description": "Agir selon des principes clairs et contribuer à un climat de confiance.",
        "items": [
            ("reliability", "Fiabilité", "Tient ses engagements et respecte les règles de conduite."),
            ("humility", "Humilité", "Reconnaît ses erreurs et la contribution des autres."),
            ("openness", "Ouverture à la diversité", "Accueille les points de vue, les cultures et les façons de penser différents."),
            ("discretion", "Discrétion", "Respecte la confidentialité des informations qui lui sont confiées."),
            ("fairness", "Équité", "Traite chacun avec justice et décide sur des critères objectifs."),
            ("respect", "Respect d'autrui", "Tient compte des sentiments et des attentes des autres dans sa façon d'agir."),
        ],
    },
    {
        "key": "relations",
        "label": "Relations et coopération",
        "description": "Travailler avec les autres, limiter les tensions et faire avancer le collectif.",
        "items": [
            ("conflicts", "Gestion des désaccords", "Aide à dénouer les tensions et à trouver un terrain d'entente."),
            ("team_spirit", "Esprit d'équipe", "Favorise l'entraide et la cohésion autour d'objectifs communs."),
            ("trust", "Qualité relationnelle", "Construit des relations de confiance avec des interlocuteurs variés."),
            ("empathy", "Empathie", "Se met à la place de l'autre pour comprendre ses besoins et ses enjeux."),
            ("cross_team", "Coopération transverse", "Travaille efficacement avec les autres équipes et directions."),
            ("client", "Sens du client", "Comprend les attentes de ses clients, internes ou externes, et y répond."),
        ],
    },
    {
        "key": "engagement",
        "label": "Engagement professionnel",
        "description": "S'investir sincèrement et faire siens les objectifs de l'entreprise.",
        "items": [
            ("quality", "Exigence de qualité", "Soigne les détails pour livrer un travail de haut niveau."),
            ("initiative", "Initiative", "Saisit les occasions et fait avancer les choses sans attendre qu'on le lui demande."),
            ("ownership", "Sens des responsabilités", "Prend en charge ses dossiers et en assume les conséquences, bonnes ou mauvaises."),
            ("ambition", "Dépassement de soi", "Se fixe des objectifs ambitieux et cherche à les dépasser."),
            ("effort", "Investissement", "Mobilise l'énergie et les efforts nécessaires pour atteindre ses objectifs."),
            ("availability", "Disponibilité", "Se rend disponible et propose son aide quand le collectif en a besoin."),
        ],
    },
    {
        "key": "communication",
        "label": "Communication",
        "description": "Comprendre et se faire comprendre : écouter, partager, convaincre.",
        "items": [
            ("influence", "Force de conviction", "Défend ses idées avec des arguments et emporte l'adhésion."),
            ("clarity", "Clarté du message", "Transmet l'information utile, adaptée à son public."),
            ("listening", "Écoute active", "Écoute avec attention et reformule pour s'assurer d'avoir compris."),
            ("assertiveness", "Affirmation de soi", "Exprime son point de vue avec assurance, sans agressivité."),
            ("synthesis", "Esprit de synthèse", "Dégage l'essentiel et le présente de façon claire et structurée."),
            ("feedback", "Culture du feedback", "Donne des retours constructifs et accueille ceux qu'on lui fait."),
        ],
    },
]

QUESTIONS = {
    "text_a": ("Ce qu'il ou elle fait particulièrement bien", "Les comportements à poursuivre, avec si possible un exemple concret."),
    "text_b": ("Ce qui l'aiderait à gagner en efficacité", "Ce qu'il ou elle pourrait faire différemment, et comment."),
    "text_c": ("Autres commentaires", "Tout ce que vous souhaitez ajouter."),
}

ITEMS = {key: (group["key"], label, question) for group in GROUPS for key, label, question in group["items"]}
ITEM_KEYS = list(ITEMS)
GROUP_BY_KEY = {group["key"]: group for group in GROUPS}


def label_of(item_key):
    return ITEMS[item_key][1] if item_key in ITEMS else item_key


def as_json():
    """Le référentiel tel que l'API le sert au formulaire."""
    return {
        "scale": [{"value": v, "label": l, "hint": h} for v, l, h in SCALE],
        "picks": PICKS,
        "overall": OVERALL,
        "groups": [
            {
                "key": g["key"],
                "label": g["label"],
                "description": g["description"],
                "items": [{"key": k, "label": l, "question": q} for k, l, q in g["items"]],
            }
            for g in GROUPS
        ],
        "questions": [{"key": k, "label": l, "hint": h} for k, (l, h) in QUESTIONS.items()],
    }


def validate_answers(answers):
    """Rend (réponses nettoyées, erreur ou None). Format attendu :
    {"ratings": {item: 0..5}, "overall": 0..5, "strengths": [items], "improvements": [items]}"""
    if not isinstance(answers, dict):
        return None, "Les réponses n'ont pas pu être lues : rechargez la page puis réessayez."
    ratings = answers.get("ratings")
    if not isinstance(ratings, dict):
        return None, "Notez chaque comportement (ou indiquez « non observé »)."
    def ok(v):
        return isinstance(v, int) and not isinstance(v, bool) and 0 <= v <= 5
    unknown = set(ratings) - set(ITEM_KEYS)
    if unknown:
        return None, "Le questionnaire a changé : rechargez la page puis réessayez."
    missing = [k for k in ITEM_KEYS if k not in ratings]
    if missing:
        return None, f"Il reste {len(missing)} comportement(s) sans réponse : notez-les ou choisissez « non observé »."
    if not all(ok(v) for v in ratings.values()):
        return None, "Chaque note doit être un entier de 1 à 5, ou « non observé »."
    if all(v == NOT_OBSERVED for v in ratings.values()):
        return None, "Tous les comportements sont « non observés » : notez au moins ceux que vous avez pu constater."
    overall = answers.get("overall")
    if not ok(overall):
        return None, "Indiquez votre appréciation de la performance générale."
    picked = {}
    for field, name in (("strengths", "atouts"), ("improvements", "axes d'amélioration")):
        values = answers.get(field)
        if not isinstance(values, list) or any(v not in ITEMS for v in values) or len(set(values)) != len(values):
            return None, f"La liste des {name} n'a pas pu être lue : choisissez-les à nouveau."
        if len(values) != PICKS:
            return None, f"Choisissez exactement {PICKS} {name} ({len(values)} pour l'instant)."
        picked[field] = values
    if set(picked["strengths"]) & set(picked["improvements"]):
        return None, "Un même comportement ne peut pas être à la fois un atout et un axe d'amélioration."
    return {"ratings": {k: ratings[k] for k in ITEM_KEYS}, "overall": overall, **picked}, None


def _mean(values):
    vals = [v for v in values if v and v != NOT_OBSERVED]
    return round(sum(vals) / len(vals), 2) if vals else None


def aggregate(rows):
    """Agrège des avis (même relation) : moyenne par comportement (sans les
    « non observé » ; None si personne ne l'a observé), par famille, la
    performance générale, la répartition des notes, et le nombre de fois où
    chaque comportement est cité comme atout ou axe d'amélioration."""
    items = {k: _mean([r.answers["ratings"].get(k) for r in rows]) for k in ITEM_KEYS}
    groups = {g["key"]: _mean([items[k] for k, _l, _q in g["items"] if items[k] is not None]) for g in GROUPS}
    distribution = [0] * 6
    for r in rows:
        for v in r.answers["ratings"].values():
            distribution[v] += 1
    def count(field):
        out = {}
        for r in rows:
            for k in r.answers.get(field, []):
                out[k] = out.get(k, 0) + 1
        return out
    return {
        "items": items,
        "groups": groups,
        "overall": _mean([r.answers.get("overall") for r in rows]),
        "distribution": distribution,
        "strengths": count("strengths"),
        "improvements": count("improvements"),
    }


def is_current(feedback):
    """Avis saisi avec ce référentiel (les avis à 6 notes d'avant restent en base, non affichés)."""
    return isinstance(feedback.answers, dict) and isinstance(feedback.answers.get("ratings"), dict)
