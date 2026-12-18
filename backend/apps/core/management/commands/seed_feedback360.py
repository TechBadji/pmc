"""
Peuple le 360° Feedback d'une entreprise de démonstration, une campagne par
année : auto-évaluation, avis du manager, de deux ou trois pairs et des
collaborateurs directs, pour chaque personne.

Chaque personne a un profil stable d'une année à l'autre (niveau de base,
familles fortes et faibles, tendance à se surestimer ou se sous-estimer) et
progresse légèrement chaque année ; les observateurs notent autour de ce
profil, avec leur propre sévérité. Les commentaires sont tirés de phrases
rattachées aux familles fortes et faibles de la personne.

    python manage.py seed_feedback360 --company pmc-demo --years 2022 2023 2024 2025
    python manage.py seed_feedback360 --company pmc-demo --years 2025 --reset

Une campagne « Année AAAA » (close) est créée pour chaque année sans campagne ;
sinon la campagne existante de l'année est reprise. Sans --reset, les avis
360° Feedback déjà présents sur ces campagnes sont laissés tels quels.
"""
import random
from datetime import date

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.core.models import Company, User
from apps.evaluations import feedback360_framework as fw
from apps.evaluations.models import EvaluationCampaign, Feedback360
from apps.evaluations.views import Feedback360ViewSet

POSITIVE = {
    "analysis": ["Analyse les dossiers avec beaucoup de rigueur avant de décider.", "Ses décisions sont toujours argumentées et bien expliquées.", "Une vraie référence technique dans son domaine."],
    "organisation": ["Très bien organisé(e), ses dossiers sont toujours à jour.", "Anticipe les échéances et tient ses délais.", "Apporte régulièrement des idées nouvelles."],
    "self": ["Garde son calme dans les périodes de forte pression.", "S'adapte vite aux changements d'organisation.", "Persévérant(e), ne lâche rien face aux difficultés."],
    "integrity": ["Fiable : ce qui est promis est tenu.", "Discret(ète) et respectueux(se) de la confidentialité.", "Traite chacun avec équité."],
    "relations": ["Crée un bon climat dans l'équipe.", "À l'écoute des autres, toujours prêt(e) à aider.", "Travaille facilement avec les autres directions."],
    "engagement": ["Très investi(e), exigeant(e) sur la qualité du travail rendu.", "Prend des initiatives sans attendre qu'on le lui demande.", "Assume ses responsabilités, y compris quand ça ne va pas."],
    "communication": ["Communique clairement, sait aller à l'essentiel.", "Sait convaincre et emporter l'adhésion.", "Donne des retours constructifs."],
}
IMPROVE = {
    "analysis": ["Prendre davantage de recul avant de réagir.", "Approfondir l'analyse avant de trancher.", "Partager davantage ses connaissances avec l'équipe."],
    "organisation": ["Mieux hiérarchiser ses priorités.", "Prendre de la hauteur sur les enjeux globaux de l'entreprise.", "Formaliser davantage le suivi de ses projets."],
    "self": ["Mieux gérer le stress dans les périodes chargées.", "Accepter plus facilement les changements de dernière minute.", "Porter un regard plus critique sur son propre travail."],
    "integrity": ["Faire preuve de plus d'humilité dans les échanges.", "Être plus ouvert(e) aux points de vue différents.", "Veiller à traiter tout le monde de la même façon."],
    "relations": ["Mieux coopérer avec les autres équipes.", "Intervenir plus tôt pour désamorcer les tensions.", "Être plus attentif(ve) aux besoins des autres."],
    "engagement": ["Se fixer des objectifs plus ambitieux.", "Se rendre plus disponible pour l'équipe.", "Prendre plus d'initiatives."],
    "communication": ["S'affirmer davantage en réunion.", "Écouter jusqu'au bout avant de répondre.", "Être plus synthétique dans ses présentations."],
}
OTHER = ["RAS", "Bonne continuation.", "Une personne sur qui l'on peut compter.", "Un bel état d'esprit, à encourager.", ""]


def clamp(v):
    return max(1, min(5, int(round(v))))


class Command(BaseCommand):
    help = "Peuple le 360° Feedback d'une entreprise de démonstration, une campagne par année."

    def add_arguments(self, parser):
        parser.add_argument("--company", required=True, help="Slug ou nom exact de l'entreprise.")
        parser.add_argument("--years", type=int, nargs="+", required=True)
        parser.add_argument("--reset", action="store_true", help="Remplace les avis 360° Feedback existants de ces campagnes.")
        parser.add_argument("--seed", type=int, default=360)

    @transaction.atomic
    def handle(self, *args, **opts):
        company = Company.objects.filter(slug=opts["company"]).first() or Company.objects.filter(name=opts["company"]).first()
        if company is None:
            raise CommandError(f"Entreprise introuvable : {opts['company']}")
        people = list(User.objects.filter(company=company, is_active=True).select_related("department", "department__manager").order_by("id"))
        if len(people) < 3:
            raise CommandError("Pas assez de personnes dans cette entreprise.")
        rnd = random.Random(opts["seed"])
        group_keys = [g["key"] for g in fw.GROUPS]
        profiles = {}
        for p in people:
            strong, weak = rnd.sample(group_keys, 2)
            profiles[p.id] = {
                "base": rnd.uniform(3.2, 4.3),
                "strong": strong,
                "weak": weak,
                "self_bias": rnd.choice([-0.6, -0.3, 0, 0.3, 0.6]),
                "items": {k: rnd.uniform(-0.4, 0.4) for k in fw.ITEM_KEYS},
            }
        by_id = {p.id: p for p in people}

        def manager_of(p):
            if p.manager_id and p.manager_id in by_id:
                return by_id[p.manager_id]
            if p.department_id and p.department.manager_id and p.department.manager_id != p.id and p.department.manager_id in by_id:
                return by_id[p.department.manager_id]
            return None

        total = 0
        for index, year in enumerate(sorted(opts["years"])):
            campaign = EvaluationCampaign.objects.filter(company=company, start_date__year=year).order_by("start_date").first()
            if campaign is None:
                campaign = EvaluationCampaign.objects.create(
                    company=company, name=f"Année {year}", start_date=date(year, 1, 1), end_date=date(year, 12, 31), is_closed=True, closed_on=date(year, 12, 31),
                )
            existing = Feedback360.objects.filter(campaign=campaign, kind=Feedback360.Kind.FEEDBACK)
            if opts["reset"]:
                existing.delete()
            elif existing.exists():
                self.stdout.write(f"{campaign.name} : {existing.count()} avis déjà présents, campagne laissée telle quelle.")
                continue
            created = 0
            for subject in people:
                prof = profiles[subject.id]
                progress = 0.12 * index
                mgr = manager_of(subject)
                peers = [p for p in people if p.id != subject.id and p.id != getattr(mgr, "id", None)
                         and ((subject.manager_id and p.manager_id == subject.manager_id) or (subject.department_id and p.department_id == subject.department_id))
                         and p.manager_id != subject.id]
                observers = [(subject, prof["self_bias"])]
                if mgr:
                    observers.append((mgr, rnd.uniform(-0.3, 0.1)))
                observers += [(p, rnd.uniform(-0.4, 0.3)) for p in rnd.sample(peers, min(len(peers), rnd.choice([2, 3])))]
                observers += [(r, rnd.uniform(-0.1, 0.5)) for r in people if r.manager_id == subject.id][:5]
                for author, severity in observers:
                    ratings = {}
                    for g in fw.GROUPS:
                        shift = 0.6 if g["key"] == prof["strong"] else -0.7 if g["key"] == prof["weak"] else 0
                        for key, _l, _q in g["items"]:
                            v = prof["base"] + progress + shift + prof["items"][key] + severity + rnd.gauss(0, 0.45)
                            ratings[key] = clamp(v)
                    if author.id != subject.id:
                        for key in rnd.sample(fw.ITEM_KEYS, rnd.choice([0, 1, 2, 3])):
                            ratings[key] = fw.NOT_OBSERVED
                    ranked = sorted(fw.ITEM_KEYS, key=lambda k: ratings[k] + rnd.random() * 0.9)
                    rated = [k for k in ranked if ratings[k] != fw.NOT_OBSERVED]
                    improvements, strengths = rated[:3], rated[-3:]
                    overall = clamp(prof["base"] + progress + severity + rnd.gauss(0, 0.3))
                    pos = POSITIVE[prof["strong"]] + POSITIVE[fw.ITEMS[strengths[-1]][0]]
                    neg = IMPROVE[prof["weak"]] + IMPROVE[fw.ITEMS[improvements[0]][0]]
                    Feedback360.objects.create(
                        company=company, campaign=campaign, subject=subject, author=author, kind=Feedback360.Kind.FEEDBACK,
                        relation=Feedback360ViewSet._relation(author, subject),
                        answers={"ratings": ratings, "overall": overall, "strengths": strengths, "improvements": improvements},
                        text_a=rnd.choice(pos) if rnd.random() < 0.8 else "",
                        text_b=rnd.choice(neg) if rnd.random() < 0.75 else "",
                        text_c=rnd.choice(OTHER) if rnd.random() < 0.3 else "",
                        scores=[],
                    )
                    created += 1
            total += created
            self.stdout.write(f"{campaign.name} : {created} avis créés pour {len(people)} personnes.")
        self.stdout.write(self.style.SUCCESS(f"Terminé : {total} avis 360° Feedback créés."))
