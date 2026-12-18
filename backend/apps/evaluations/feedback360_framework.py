"""
Référentiels du 360° Feedback. Le référentiel général : 7 familles de compétences, 42 comportements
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

# Référentiel SUNU : la « maison SUNU » du Groupe. Les trois principes CAP
# (Collaboration, Autonomie, Performance), mode opératoire qui fait vivre les
# valeurs, repris mot pour mot du support « SUNU Attitude », et les cinq
# valeurs, formulées en conduites observables. La note globale alimente la
# note SUNU Attitude de la note de pratique NP 707 (gestion des talents).
SUNU_GROUPS = [
    {
        "key": "collaboration",
        "label": "Collaboration",
        "letter": "C",
        "principle": True,
        "description": "Nous avançons plus loin ensemble.",
        "proverb": ("Une main seule ne peut attacher un paquet.", "proverbe camerounais"),
        "items": [
            ("common_interest", "Intérêt commun", "Privilégie l'intérêt commun à celui de son équipe ou au sien, et le montre dans ses arbitrages."),
            ("info_sharing", "Partage de l'information", "Partage l'information utile et de qualité avec ceux qui en ont besoin."),
            ("mutual_support", "Soutien collectif", "Soutient ses collègues et répond présent quand l'exigence monte."),
            ("mutual_learning", "Apprentissages mutuels", "Partage ce qu'il ou elle a appris et capitalise sur l'expérience des autres."),
        ],
    },
    {
        "key": "autonomy",
        "label": "Autonomie",
        "letter": "A",
        "principle": True,
        "description": "Nous ouvrons des voies et avançons avec discernement.",
        "proverb": ("Celui qui traverse la rivière doit accepter d'être mouillé.", "proverbe ivoirien"),
        "items": [
            ("accountability", "Responsabilité", "Prend ses responsabilités et assume les résultats de ses actions."),
            ("daring", "Oser et apprendre", "Ose, et progresse à partir de ses réussites comme de ses erreurs."),
            ("skills_growth", "Développement des compétences", "Développe et renforce régulièrement ses compétences."),
            ("fact_based", "Décisions fondées sur les faits", "Prend ses décisions sur la base de faits et ajuste ses actions."),
        ],
    },
    {
        "key": "performance",
        "label": "Performance",
        "letter": "P",
        "principle": True,
        "description": "Chaque pas doit compter pour ceux que nous servons.",
        "proverb": ("C'est le fruit qui montre la valeur de l'arbre.", "proverbe ghanéen"),
        "items": [
            ("stakeholders", "Écoute des parties prenantes", "Écoute clients, partenaires et collègues pour garantir leur satisfaction."),
            ("strategic_alignment", "Alignement stratégique", "S'assure que chacune de ses actions contribue aux priorités stratégiques."),
            ("impact", "Mesure de l'impact", "Mesure l'impact de ses actions et en tire les conséquences."),
        ],
    },
    {
        "key": "values",
        "label": "Les cinq valeurs",
        "letter": "V",
        "principle": False,
        "description": "Ce en quoi nous croyons : les convictions qui guident chacun de nos actes.",
        "items": [
            ("client_centric", "Client au centre", "Place le client au centre de ses décisions et de son travail."),
            ("respect", "Respect et valorisation", "Traite chacun avec respect et valorise la contribution des femmes et des hommes du Groupe."),
            ("agility", "Agilité et innovation", "Ose changer ses façons de faire et propose des solutions nouvelles."),
            ("results", "Performance et résultat", "Atteint ses objectifs et crée durablement de la valeur."),
            ("ethics", "Éthique et intégrité", "Agit avec honnêteté et respecte les règles, y compris sous pression."),
        ],
    },
]


class Framework:
    """Un référentiel de 360° Feedback : familles, comportements, et les
    règles qui en découlent (validation, agrégation, forme servie à l'API)."""

    def __init__(self, key, label, groups, intro):
        self.key = key
        self.label = label
        self.groups = groups
        self.intro = intro
        self.items = {k: (g["key"], label, q) for g in groups for k, label, q in g["items"]}
        self.item_keys = list(self.items)
        self.group_by_key = {g["key"]: g for g in groups}

    def label_of(self, item_key):
        return self.items[item_key][1] if item_key in self.items else item_key

    def as_json(self):
        """Le référentiel tel que l'API le sert au formulaire."""
        return {
            "key": self.key,
            "label": self.label,
            "intro": self.intro,
            "count": len(self.item_keys),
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
                for g in self.groups
            ],
            "questions": [{"key": k, "label": l, "hint": h} for k, (l, h) in QUESTIONS.items()],
        }

    def validate_answers(self, answers):
        """Rend (réponses nettoyées, erreur ou None). Format attendu :
        {"ratings": {item: 0..5}, "overall": 0..5, "strengths": [items], "improvements": [items]}"""
        if not isinstance(answers, dict):
            return None, "Les réponses n'ont pas pu être lues : rechargez la page puis réessayez."
        ratings = answers.get("ratings")
        if not isinstance(ratings, dict):
            return None, "Notez chaque comportement (ou indiquez « non observé »)."

        def ok(v):
            return isinstance(v, int) and not isinstance(v, bool) and 0 <= v <= 5

        if set(ratings) - set(self.item_keys):
            return None, "Le questionnaire a changé : rechargez la page puis réessayez."
        missing = [k for k in self.item_keys if k not in ratings]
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
            if not isinstance(values, list) or any(v not in self.items for v in values) or len(set(values)) != len(values):
                return None, f"La liste des {name} n'a pas pu être lue : choisissez-les à nouveau."
            if len(values) != PICKS:
                return None, f"Choisissez exactement {PICKS} {name} ({len(values)} pour l'instant)."
            picked[field] = values
        if set(picked["strengths"]) & set(picked["improvements"]):
            return None, "Un même comportement ne peut pas être à la fois un atout et un axe d'amélioration."
        cleaned = {"ratings": {k: ratings[k] for k in self.item_keys}, "overall": overall, **picked}
        if self.key != STANDARD_KEY:
            cleaned["framework"] = self.key
        return cleaned, None

    def aggregate(self, rows):
        """Agrège des avis (même relation) : moyenne par comportement (sans les
        « non observé » ; None si personne ne l'a observé), par famille, la
        performance générale, la répartition des notes, et le nombre de fois où
        chaque comportement est cité comme atout ou axe d'amélioration."""
        items = {k: _mean([r.answers["ratings"].get(k) for r in rows]) for k in self.item_keys}
        groups = {g["key"]: _mean([items[k] for k, _l, _q in g["items"] if items[k] is not None]) for g in self.groups}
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

    def owns(self, feedback):
        """Avis saisi avec ce référentiel (les avis à 6 notes d'avant, et ceux
        d'un autre référentiel, restent en base sans être agrégés)."""
        return is_current(feedback) and feedback.answers.get("framework", STANDARD_KEY) == self.key


def _mean(values):
    vals = [v for v in values if v and v != NOT_OBSERVED]
    return round(sum(vals) / len(vals), 2) if vals else None


def is_current(feedback):
    """Avis saisi avec un référentiel actuel (les avis à 6 notes d'avant restent en base, non affichés)."""
    return isinstance(feedback.answers, dict) and isinstance(feedback.answers.get("ratings"), dict)


STANDARD_KEY = "standard"
SUNU_KEY = "sunu"
STANDARD = Framework(
    STANDARD_KEY, "Référentiel général (42 comportements)", GROUPS,
    "Bilan des six derniers mois sur 42 comportements regroupés en 7 familles.",
)
SUNU = Framework(
    SUNU_KEY, "Maison SUNU : principes CAP et cinq valeurs", SUNU_GROUPS,
    "Bilan des six derniers mois sur les principes CAP (Collaboration, Autonomie, Performance) "
    "et les cinq valeurs du Groupe SUNU.",
)
FRAMEWORKS = {STANDARD_KEY: STANDARD, SUNU_KEY: SUNU}
CHOICES = [(f.key, f.label) for f in FRAMEWORKS.values()]


def for_company(company):
    """Le référentiel choisi pour l'entreprise (général par défaut)."""
    return FRAMEWORKS.get(getattr(company, "feedback360_framework", None) or STANDARD_KEY, STANDARD)


# Raccourcis du référentiel général, lus par le rapport standard et la commande de démonstration.
ITEMS = STANDARD.items
ITEM_KEYS = STANDARD.item_keys
GROUP_BY_KEY = STANDARD.group_by_key
label_of = STANDARD.label_of
as_json = STANDARD.as_json
validate_answers = STANDARD.validate_answers
aggregate = STANDARD.aggregate
