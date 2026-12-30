"""Référentiels de démonstration (avec leurs grilles 1 à 5) pour SUNU ZONE CI : un référentiel Aptitudes et un
référentiel Attitudes par service, rattachés au service (utilisés par défaut par ses membres).

    python manage.py seed_sunu_zone_ci_skills [--company "SUNU ZONE CI"] [--dry-run]

Idempotent : un référentiel déjà présent pour un service et un type n'est pas modifié.
"""
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.core.models import Company, Department
from apps.skills.models import SkillItem, SkillMatrix
from apps.skills.zone_ci_grids import BASE_GRIDS, HARD_GRIDS, UPPER

HARD = {
    "direction": ["Pilotage stratégique et plan triennal", "Gouvernance et réglementation CIMA",
                  "Lecture et analyse des états financiers", "Pilotage de la performance (KPI, tableaux de bord)",
                  "Gestion des risques de l'entreprise", "Conduite du changement et des projets",
                  "Relations avec le Groupe, les régulateurs et partenaires", "Allocation des ressources et budget",
                  "Développement commercial et part de marché", "Connaissance des produits d'assurance"],
    "risque": ["Cartographie des risques", "Contrôle permanent et plans de contrôle",
               "Conformité réglementaire CIMA", "Lutte contre le blanchiment (LBC/FT)",
               "Rédaction des procédures", "Tests et évaluation des dispositifs de contrôle",
               "Suivi des recommandations", "Reporting au comité des risques",
               "Contrôle actuariel des provisions", "Veille réglementaire"],
    "rh": ["Gestion administrative du personnel et paie", "Recrutement et intégration",
           "Gestion des carrières et des compétences (GPEC)", "Plan de formation",
           "Droit du travail ivoirien", "Relations sociales et dialogue avec les délégués",
           "Évaluation de la performance", "Communication interne",
           "Gestion des avantages sociaux", "Tableaux de bord RH"],
    "sante": ["Gestion des contrats santé collectifs", "Tarification et suivi de la sinistralité santé",
              "Gestion des prestations et remboursements", "Relation avec les prestataires de soins",
              "Contrôle médical et lutte contre la fraude", "Gestion des tiers payants",
              "Suivi des consommations par contrat", "Réglementation de l'assurance maladie",
              "Outils de gestion santé", "Reporting technique santé"],
    "pbp": ["Élaboration du budget", "Contrôle de gestion et analyse des écarts",
            "Tableaux de bord de pilotage", "Prévisions et atterrissages",
            "Gestion de portefeuille de projets (PMO)", "Organisation et méthodes",
            "Analyse de rentabilité par produit et canal", "Maîtrise des outils de BI et Excel avancé",
            "Reporting au Groupe", "Optimisation des coûts"],
    "actuariat": ["Tarification des produits", "Calcul des provisions techniques",
                  "Modélisation statistique et data analyse", "Surveillance du portefeuille",
                  "Études de rentabilité des produits", "Conception de nouveaux produits",
                  "Solvabilité et marge réglementaire", "Programmes de réassurance",
                  "Outils actuariels (R, Python, SAS)", "Rédaction des notes techniques"],
    "reassurance": ["Inventaire et arrêtés techniques", "Calcul des provisions mathématiques",
                    "Placement et suivi des traités de réassurance", "Comptes de réassurance et soldes",
                    "Récupérations sur sinistres", "Analyse des cessions",
                    "Relation avec les réassureurs", "Réglementation CIMA de la réassurance",
                    "Contrôle des bordereaux", "Reporting technique"],
    "finance": ["Comptabilité générale SYSCOHADA et plan CIMA", "Comptabilité technique d'assurance",
                "Établissement des états financiers", "Fiscalité des entreprises d'assurance",
                "Gestion de la trésorerie", "Gestion des placements et couverture des engagements",
                "Rapprochements et justification des comptes", "Clôtures mensuelles et annuelles",
                "Relation avec les commissaires aux comptes", "Maîtrise de l'ERP comptable"],
    "moyens": ["Gestion du patrimoine immobilier", "Achats et gestion des fournisseurs",
               "Gestion des stocks et fournitures", "Maintenance des locaux et équipements",
               "Sécurité des biens et des personnes", "Gestion du parc automobile",
               "Suivi des contrats de prestation", "Gestion budgétaire des moyens généraux",
               "Archivage et courrier", "Organisation logistique des événements"],
    "it": ["Support utilisateurs et assistance", "Administration du parc informatique",
           "Réseaux et télécommunications", "Sécurité informatique",
           "Administration des applications métier", "Sauvegardes et continuité d'activité",
           "Gestion des incidents (ITIL)", "Gestion des licences et des contrats",
           "Documentation technique", "Accompagnement des projets digitaux"],
    "operations": ["Gestion des contrats (émission, avenants, résiliations)", "Gestion des prestations et règlements",
                   "Respect des délais de traitement", "Contrôle de la qualité des dossiers",
                   "Encaissement et recouvrement des primes", "Gestion des réclamations",
                   "Optimisation des processus de gestion", "Maîtrise du système de gestion",
                   "Suivi des indicateurs opérationnels", "Coordination avec le commercial"],
    "commercial": ["Prospection et développement du portefeuille", "Connaissance des produits",
                   "Négociation et conclusion des affaires", "Animation des réseaux et partenaires",
                   "Suivi des objectifs de production", "Fidélisation des clients",
                   "Analyse du marché et de la concurrence", "Montage des offres et cotations",
                   "Recouvrement des primes", "Reporting commercial (CRM)"],
    "souscription": ["Analyse et appréciation des risques", "Tarification des risques divers et transport",
                     "Rédaction des contrats et conditions particulières", "Respect des pouvoirs de souscription",
                     "Visites de risques et prévention", "Gestion des renouvellements",
                     "Coassurance et réassurance facultative", "Connaissance des branches IARD",
                     "Suivi des résultats techniques", "Conseil au réseau commercial"],
    "indemnisation": ["Instruction des déclarations de sinistres", "Analyse des garanties et exclusions",
                      "Évaluation et provisionnement des dossiers", "Pilotage des expertises",
                      "Gestion des recours et conventions inter-sociétés", "Respect des délais de règlement",
                      "Lutte contre la fraude", "Gestion des sinistres corporels et matériels auto",
                      "Négociation des transactions", "Reporting sinistres"],
    "juridique": ["Droit des assurances (Code CIMA)", "Droit des sociétés OHADA",
                  "Fiscalité ivoirienne", "Rédaction et revue des contrats",
                  "Gestion des contentieux", "Secrétariat juridique des instances",
                  "Conseil juridique aux directions", "Veille juridique et fiscale",
                  "Relations avec avocats et huissiers", "Déclarations et contrôles fiscaux"],
    "marketing": ["Plan marketing opérationnel", "Lancement et promotion des produits",
                  "Études de marché et segmentation", "Animation des points de vente",
                  "Marketing digital et réseaux sociaux", "Gestion des campagnes",
                  "Suivi du budget marketing", "Mesure de l'efficacité des actions",
                  "Supports et outils d'aide à la vente", "Coordination avec les agences"],
    "communication": ["Stratégie de communication", "Relations presse et médias",
                      "Organisation d'événements", "Gestion de l'image de marque",
                      "Communication digitale", "Rédaction de contenus",
                      "Communication de crise", "Relations publiques et institutionnelles",
                      "Gestion des agences et prestataires", "Mesure de la notoriété"],
    "client": ["Accueil et traitement des demandes", "Gestion des réclamations",
               "Mesure de la satisfaction client", "Pilotage du centre de relation clients",
               "Parcours client et qualité de service", "Outils CRM",
               "Traitement multicanal (téléphone, e-mail, réseaux)", "Analyse des motifs de réclamation",
               "Respect des engagements de délais", "Fidélisation et rétention"],
    "audit": ["Méthodologie d'audit (normes IIA)", "Plan d'audit fondé sur les risques",
              "Évaluation du contrôle interne", "Techniques d'entretien et d'échantillonnage",
              "Analyse de données d'audit", "Rédaction des rapports d'audit",
              "Suivi des recommandations", "Connaissance des métiers de l'assurance",
              "Détection de la fraude", "Reporting au comité d'audit"],
    "rse": ["Stratégie RSE et développement durable", "Reporting extra-financier",
            "Gestion des parties prenantes", "Pilotage des projets sociétaux",
            "Critères ESG et investissement responsable", "Éthique et conformité",
            "Bilan carbone et environnement", "Mécénat et partenariats",
            "Communication RSE", "Inclusion et diversité"],
}

SOFT_MANAGER = ["Leadership et vision", "Prise de décision", "Capacité à fédérer et motiver",
                "Délégation et responsabilisation", "Communication", "Sens des responsabilités",
                "Gestion des conflits", "Intégrité et exemplarité", "Gestion du stress", "Orientation résultats"]
SOFT_TEAM = ["Rigueur et organisation", "Esprit d'équipe", "Sens des responsabilités", "Réactivité",
             "Esprit d'analyse", "Communication", "Écoute", "Intégrité et discrétion",
             "Orientation client", "Gestion du stress"]

# code du service → (famille Aptitudes, jeu Attitudes)
DEPARTMENTS = {
    "DGCI": ("direction", SOFT_MANAGER), "VIE": ("direction", SOFT_MANAGER),
    "IARD": ("direction", SOFT_MANAGER), "BUS": ("direction", SOFT_MANAGER),
    "VDCF": ("direction", SOFT_MANAGER), "VMEP": ("direction", SOFT_MANAGER),
    "VMP": ("direction", SOFT_MANAGER), "IDCO": ("direction", SOFT_MANAGER),
    "VRCC": ("risque", SOFT_TEAM), "ICPC": ("risque", SOFT_TEAM),
    "VCH": ("rh", SOFT_MANAGER), "IRH": ("rh", SOFT_TEAM),
    "VSAN": ("sante", SOFT_TEAM), "ISAN": ("sante", SOFT_TEAM),
    "VPBP": ("pbp", SOFT_TEAM), "IPBP": ("pbp", SOFT_TEAM),
    "VEA": ("actuariat", SOFT_MANAGER), "VPRI": ("actuariat", SOFT_TEAM), "IACT": ("actuariat", SOFT_TEAM),
    "VINV": ("reassurance", SOFT_TEAM),
    "VCF": ("finance", SOFT_MANAGER), "IDFC": ("finance", SOFT_TEAM),
    "VSG": ("moyens", SOFT_TEAM), "VSI": ("it", SOFT_TEAM),
    "VOME": ("operations", SOFT_MANAGER), "VOMP": ("operations", SOFT_MANAGER),
    "VBAN": ("commercial", SOFT_TEAM), "VGCC": ("commercial", SOFT_TEAM),
    "VRP": ("commercial", SOFT_TEAM), "VCA": ("commercial", SOFT_TEAM), "IDDC": ("commercial", SOFT_TEAM),
    "ISOU": ("souscription", SOFT_TEAM), "IIND": ("indemnisation", SOFT_TEAM),
    "IJUR": ("juridique", SOFT_TEAM), "BJUR": ("juridique", SOFT_TEAM),
    "BMKO": ("marketing", SOFT_TEAM), "BCOM": ("communication", SOFT_TEAM),
    "BREL": ("client", SOFT_TEAM), "BAUD": ("audit", SOFT_TEAM), "BRSE": ("rse", SOFT_TEAM),
}


# Grilles 1 à 5 des Attitudes : écrites une par une.
SOFT_GRIDS = {
    "Leadership et vision": ["Suit les consignes sans proposer de direction ; peu d'influence sur l'équipe.",
        "Donne des orientations ponctuelles, surtout sur les sujets immédiats.",
        "Fixe un cap clair à son équipe et l'explique ; l'équipe le suit.",
        "Porte une vision à moyen terme, l'incarne et entraîne au-delà de son équipe.",
        "Inspire l'organisation ; sa vision fait référence et oriente les choix de l'entreprise."],
    "Prise de décision": ["Reporte les décisions ou les renvoie systématiquement à sa hiérarchie.",
        "Décide sur les sujets simples, hésite dès qu'il y a du risque.",
        "Décide dans les délais en pesant les options et en assumant ses choix.",
        "Tranche des situations complexes ou incertaines avec des arguments solides.",
        "Prend les décisions difficiles à fort enjeu ; ses arbitrages sont reconnus et suivis."],
    "Capacité à fédérer et motiver": ["Travaille seul ; l'équipe ne se sent pas mobilisée.",
        "Mobilise l'équipe sur des actions ponctuelles.",
        "Crée un climat de confiance ; l'équipe s'implique dans les objectifs.",
        "Fédère des personnes de services différents autour d'un projet commun.",
        "Crée une adhésion durable ; ses équipes sont citées en exemple d'engagement."],
    "Délégation et responsabilisation": ["Fait tout lui-même ou contrôle chaque détail.",
        "Délègue des tâches simples avec un contrôle serré.",
        "Délègue des missions complètes avec des objectifs et des points de suivi clairs.",
        "Confie des responsabilités qui font grandir ses collaborateurs.",
        "Développe des successeurs ; son équipe fonctionne en autonomie."],
    "Communication": ["Messages peu clairs ou incomplets ; information mal transmise.",
        "Communique correctement à l'oral ou à l'écrit sur des sujets simples.",
        "S'exprime clairement, adapte son message à son interlocuteur et vérifie la compréhension.",
        "Convainc sur des sujets complexes ou sensibles, devant tout public.",
        "Communicant de référence ; porte la parole de l'entreprise en interne comme en externe."],
    "Sens des responsabilités": ["Rejette la faute sur les autres ; engagements souvent non tenus.",
        "Tient ses engagements quand il est relancé.",
        "Assume ses résultats et ses erreurs ; tient ses engagements sans relance.",
        "Prend en charge des sujets au-delà de son périmètre quand c'est nécessaire.",
        "Modèle de fiabilité ; on lui confie les dossiers les plus sensibles."],
    "Gestion des conflits": ["Évite les conflits ou les aggrave.",
        "Signale les tensions sans parvenir à les régler.",
        "Traite les désaccords rapidement par le dialogue et trouve des solutions acceptables.",
        "Désamorce des conflits complexes entre services ou avec des partenaires.",
        "Médiateur reconnu ; anticipe les tensions et installe des règles de fonctionnement durables."],
    "Intégrité et exemplarité": ["Écarts répétés entre ses paroles et ses actes.",
        "Respecte les règles quand il est contrôlé.",
        "Applique les règles et les valeurs de l'entreprise en toute circonstance.",
        "Défend l'éthique même sous pression ; sert de repère à son équipe.",
        "Référence éthique de l'organisation ; fait progresser la culture de l'intégrité."],
    "Gestion du stress": ["Perd ses moyens sous la pression ; la qualité de son travail chute.",
        "Garde son calme dans les situations habituelles, se déstabilise lors des pics.",
        "Reste efficace et posé lors des pics d'activité et des imprévus.",
        "Garde la maîtrise en situation de crise et rassure son entourage.",
        "Gère les crises majeures avec sang-froid ; stabilise toute l'organisation."],
    "Orientation résultats": ["Se concentre sur les tâches sans lien avec les objectifs.",
        "Atteint une partie de ses objectifs avec un suivi rapproché.",
        "Atteint ses objectifs et suit ses indicateurs de façon régulière.",
        "Dépasse ses objectifs et corrige le tir rapidement quand les résultats décrochent.",
        "Obtient des résultats exceptionnels de façon durable et relève le niveau d'exigence."],
    "Rigueur et organisation": ["Travail souvent incomplet ou en retard ; erreurs fréquentes.",
        "Organisé sur les tâches courantes, quelques oublis ou erreurs.",
        "Travail fiable, bien classé et rendu dans les délais.",
        "Organise aussi le travail des autres ; ses méthodes sont reprises.",
        "Référence de fiabilité ; conçoit les méthodes d'organisation du service."],
    "Esprit d'équipe": ["Travaille isolé ; partage peu l'information.",
        "Coopère quand on le lui demande.",
        "Partage l'information et aide ses collègues spontanément.",
        "Facilite la coopération entre services ; renforce la cohésion.",
        "Moteur de la cohésion ; crée des liens durables dans toute l'organisation."],
    "Réactivité": ["Délais de réponse longs ; relances nécessaires.",
        "Réagit vite sur les demandes simples.",
        "Traite les demandes et les imprévus dans des délais rapides et adaptés.",
        "Anticipe les besoins et agit avant qu'on le lui demande.",
        "Référence de réactivité ; met en place des dispositifs d'alerte et de traitement rapide."],
    "Esprit d'analyse": ["S'arrête aux faits apparents ; conclusions hâtives.",
        "Analyse des situations simples avec de l'aide.",
        "Identifie les causes d'un problème et propose des solutions argumentées.",
        "Analyse des situations complexes, croise les données et anticipe les conséquences.",
        "Ses analyses font référence et éclairent les décisions stratégiques."],
    "Écoute": ["Coupe la parole ; tient peu compte de l'avis des autres.",
        "Écoute, mais reformule rarement ou retient mal.",
        "Écoute activement, reformule et prend en compte les besoins exprimés.",
        "Perçoit les besoins non exprimés et adapte son action.",
        "Écoute reconnue ; on vient vers lui pour être compris et conseillé."],
    "Intégrité et discrétion": ["Divulgue des informations sensibles ; écarts avec les règles.",
        "Respecte la confidentialité quand elle est rappelée.",
        "Respecte en toute circonstance la confidentialité et les règles de l'entreprise.",
        "Protège les informations sensibles et alerte en cas de risque.",
        "Garant de la confidentialité ; on lui confie les sujets les plus sensibles."],
    "Orientation client": ["Peu attentif aux attentes des clients internes ou externes.",
        "Répond aux demandes des clients sans aller au-delà.",
        "Comprend les attentes des clients et y répond avec qualité et dans les délais.",
        "Anticipe les besoins des clients et propose des améliorations.",
        "Place le client au cœur de l'activité du service ; reconnu par les clients eux-mêmes."],
}

# Ancien modèle commun (2026-12-30), gardé pour reconnaître et remplacer les grilles qu'il a écrites.
FAMILY_CONTEXT = {
    "direction": "à l'échelle de l'entreprise et du Groupe", "risque": "sur l'ensemble du dispositif de contrôle",
    "rh": "pour l'ensemble du personnel", "sante": "sur tout le portefeuille santé",
    "pbp": "pour l'ensemble des directions", "actuariat": "sur l'ensemble des portefeuilles",
    "reassurance": "sur l'ensemble des traités", "finance": "sur l'ensemble des comptes de l'entreprise",
    "moyens": "pour l'ensemble des sites", "it": "pour l'ensemble des utilisateurs et systèmes",
    "operations": "sur l'ensemble des opérations de gestion", "commercial": "sur l'ensemble du portefeuille et des réseaux",
    "souscription": "sur les risques les plus importants", "indemnisation": "sur les dossiers les plus lourds",
    "juridique": "sur les dossiers les plus sensibles", "marketing": "sur l'ensemble des produits et canaux",
    "communication": "pour l'image de l'entreprise", "client": "sur l'ensemble des canaux de contact",
    "audit": "sur l'ensemble des processus audités", "rse": "pour l'ensemble des parties prenantes",
}


def hard_grid(name, family):
    ctx = FAMILY_CONTEXT[family]
    return [
        f"{name} : notions de base seulement ; a besoin d'être guidé pas à pas et commet des erreurs.",
        f"{name} : applique sur des cas simples et courants, avec un appui régulier.",
        f"{name} : maîtrise en autonomie sur les cas courants ; résultats fiables et dans les délais.",
        f"{name} : traite les cas complexes ou inhabituels, conseille et appuie ses collègues.",
        f"{name} : référent {ctx} ; fait évoluer les pratiques et forme les autres.",
    ]


class Command(BaseCommand):
    help = "Crée les référentiels Aptitudes et Attitudes de démonstration pour SUNU ZONE CI."

    def add_arguments(self, parser):
        parser.add_argument("--company", default="SUNU ZONE CI")
        parser.add_argument("--dry-run", action="store_true")
        parser.add_argument("--force-grids", action="store_true",
                            help="Remplace aussi les grilles 1 à 5 déjà saisies.")

    @transaction.atomic
    def handle(self, *args, **opts):
        try:
            company = Company.objects.get(name=opts["company"])
        except Company.DoesNotExist:
            raise CommandError(f"Entreprise introuvable : « {opts['company']} ».")
        absent = sorted({n for names in HARD.values() for n in names} - set(HARD_GRIDS))
        absent += sorted(set(UPPER) - set(BASE_GRIDS))
        if absent:
            raise CommandError(f"Grilles manquantes : {', '.join(absent)}")
        depts = {d.code: d for d in Department.objects.filter(company=company)}
        missing = sorted(set(DEPARTMENTS) - set(depts))
        unknown = sorted(set(depts) - set(DEPARTMENTS))
        if missing:
            self.stdout.write(self.style.WARNING(f"Services absents, ignorés : {', '.join(missing)}"))
        if unknown:
            self.stdout.write(self.style.WARNING(f"Services sans référentiel prévu : {', '.join(unknown)}"))
        created = kept = grids = 0
        for code, (family, soft) in DEPARTMENTS.items():
            dept = depts.get(code)
            if not dept:
                continue
            for kind, items in ((SkillMatrix.SkillType.HARD, HARD[family]), (SkillMatrix.SkillType.SOFT, soft)):
                matrix = SkillMatrix.objects.filter(company=company, department=dept, type=kind).first()
                if matrix:
                    kept += 1
                else:
                    created += 1
                    matrix = SkillMatrix.objects.create(company=company, department=dept, type=kind, name=dept.name)
                    SkillItem.objects.bulk_create(
                        SkillItem(matrix=matrix, name=n, order=i) for i, n in enumerate(items, 1))
                for item in matrix.items.all():
                    old_template = kind == SkillMatrix.SkillType.HARD and item.level_descriptors in (
                        hard_grid(item.name, family), BASE_GRIDS.get(item.name))
                    if item.level_descriptors and not old_template and not opts["force_grids"]:
                        continue
                    if kind == SkillMatrix.SkillType.SOFT:
                        grid = SOFT_GRIDS.get(item.name)
                    else:
                        grid = HARD_GRIDS.get(item.name)
                    if grid and item.level_descriptors != grid:
                        grids += 1
                        item.level_descriptors = grid
                        item.save(update_fields=["level_descriptors"])
        if opts["dry_run"]:
            transaction.set_rollback(True)
        self.stdout.write(self.style.SUCCESS(
            f"{company.name} : {created} référentiels créés, {kept} déjà présents, {grids} grilles 1 à 5 écrites"
            f"{' (simulation, rien enregistré)' if opts['dry_run'] else ''}."))
