"""Référentiels de démonstration pour SUNU ZONE CI : un référentiel Aptitudes et un
référentiel Attitudes par service, rattachés au service (utilisés par défaut par ses membres).

    python manage.py seed_sunu_zone_ci_skills [--company "SUNU ZONE CI"] [--dry-run]

Idempotent : un référentiel déjà présent pour un service et un type n'est pas modifié.
"""
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.core.models import Company, Department
from apps.skills.models import SkillItem, SkillMatrix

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


class Command(BaseCommand):
    help = "Crée les référentiels Aptitudes et Attitudes de démonstration pour SUNU ZONE CI."

    def add_arguments(self, parser):
        parser.add_argument("--company", default="SUNU ZONE CI")
        parser.add_argument("--dry-run", action="store_true")

    @transaction.atomic
    def handle(self, *args, **opts):
        try:
            company = Company.objects.get(name=opts["company"])
        except Company.DoesNotExist:
            raise CommandError(f"Entreprise introuvable : « {opts['company']} ».")
        depts = {d.code: d for d in Department.objects.filter(company=company)}
        missing = sorted(set(DEPARTMENTS) - set(depts))
        unknown = sorted(set(depts) - set(DEPARTMENTS))
        if missing:
            self.stdout.write(self.style.WARNING(f"Services absents, ignorés : {', '.join(missing)}"))
        if unknown:
            self.stdout.write(self.style.WARNING(f"Services sans référentiel prévu : {', '.join(unknown)}"))
        created = kept = 0
        for code, (family, soft) in DEPARTMENTS.items():
            dept = depts.get(code)
            if not dept:
                continue
            for kind, items in ((SkillMatrix.SkillType.HARD, HARD[family]), (SkillMatrix.SkillType.SOFT, soft)):
                if SkillMatrix.objects.filter(company=company, department=dept, type=kind).exists():
                    kept += 1
                    continue
                created += 1
                matrix = SkillMatrix.objects.create(company=company, department=dept, type=kind, name=dept.name)
                SkillItem.objects.bulk_create(
                    SkillItem(matrix=matrix, name=n, order=i) for i, n in enumerate(items, 1))
        if opts["dry_run"]:
            transaction.set_rollback(True)
        self.stdout.write(self.style.SUCCESS(
            f"{company.name} : {created} référentiels créés, {kept} déjà présents"
            f"{' (simulation, rien enregistré)' if opts['dry_run'] else ''}."))
