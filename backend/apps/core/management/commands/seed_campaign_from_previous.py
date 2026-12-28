"""Remplit une campagne d'évaluations de démo à partir de la campagne précédente.

Chaque personne qui a une évaluation dans la campagne précédente (et aucune dans la
campagne visée) reçoit une évaluation dérivée : même évaluateur, mêmes compétences
(celles qui existent encore), notes et Altitude qui évoluent de façon plausible.
Les évaluations déjà saisies dans la campagne visée ne sont jamais modifiées.

    python manage.py seed_campaign_from_previous --company "PMC-DEMO" --campaign "Campagne Décembre 2026" [--seed 27] [--dry-run]
"""
import random
from datetime import timedelta
from decimal import Decimal

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.core.models import Company
from apps.evaluations.models import Evaluation, EvaluationCampaign, EvaluationSkillScore


def clamp(v, lo, hi):
    return max(lo, min(hi, v))


class Command(BaseCommand):
    help = "Crée des évaluations de démo dans une campagne à partir de la campagne précédente."

    def add_arguments(self, parser):
        parser.add_argument("--company", required=True)
        parser.add_argument("--campaign", required=True, help="Nom exact de la campagne à remplir.")
        parser.add_argument("--seed", type=int, default=27)
        parser.add_argument("--dry-run", action="store_true")
        parser.add_argument("--user", type=int, help="Id d'une seule personne : part de sa dernière évaluation avant la campagne.")

    def handle(self, *args, **o):
        rng = random.Random(o["seed"])
        try:
            company = Company.objects.get(name=o["company"])
            target = EvaluationCampaign.objects.get(company=company, name=o["campaign"])
        except Company.DoesNotExist:
            raise CommandError(f"Entreprise introuvable : « {o['company']} ».")
        except EvaluationCampaign.DoesNotExist:
            raise CommandError(f"Campagne « {o['campaign']} » introuvable dans {company.name}.")

        previous = (
            EvaluationCampaign.objects.filter(company=company, start_date__lt=target.start_date, evaluations__isnull=False)
            .distinct().order_by("-start_date").first()
        )
        if not previous:
            raise CommandError("Aucune campagne précédente avec des évaluations.")
        already = set(Evaluation.objects.filter(campaign=target).values_list("user_id", flat=True))
        if o.get("user"):
            if o["user"] in already:
                raise CommandError(f"La personne {o['user']} a déjà une évaluation sur « {target.name} » : rien n'est modifié.")
            last = (Evaluation.objects.filter(user_id=o["user"], user__company=company, campaign__start_date__lt=target.start_date)
                    .order_by("-campaign__start_date").first())
            if not last:
                raise CommandError(f"Aucune évaluation antérieure à « {target.name} » pour la personne {o['user']} dans {company.name}.")
            previous = last.campaign
        sources = (
            Evaluation.objects.filter(campaign=previous, user__is_active=True)
            .exclude(user_id__in=already)
            .filter(**({"user_id": o["user"]} if o.get("user") else {}))
            .select_related("user")
            .prefetch_related("skill_scores__skill_item__matrix")
        )
        self.stdout.write(f"Campagne de référence : {previous.name} → {target.name} ; {len(already)} évaluation(s) déjà présente(s), conservée(s).")

        created = 0
        with transaction.atomic():
            for src in sources:
                # Tendance individuelle : la plupart progressent un peu, quelques-uns reculent.
                trend = rng.choice([1, 1, 1, 0, -1])
                alt_drift = {1: rng.uniform(2, 12), 0: rng.uniform(-3, 3), -1: rng.uniform(-14, -3)}[trend]
                biz = clamp(float(src.business_objectives_score or 80) + alt_drift + rng.uniform(-4, 4), 30, 130)
                ppl = clamp(float(src.people_objectives_score or 80) + alt_drift + rng.uniform(-4, 4), 30, 130)
                score_drift = {1: 0.35, 0: 0.0, -1: -0.3}[trend]
                day = target.start_date + timedelta(days=rng.randint(1, 20))
                if o["dry_run"]:
                    created += 1
                    continue
                ev = Evaluation.objects.create(
                    user=src.user,
                    evaluator=src.evaluator,
                    campaign=target,
                    business_objectives_score=Decimal(str(round(biz, 1))),
                    people_objectives_score=Decimal(str(round(ppl, 1))),
                    notes="Évaluation de démonstration (générée).",
                    evaluated_on=day,
                    objectives_set_on=target.start_date,
                )
                rows = []
                for s in src.skill_scores.all():
                    new = clamp(float(s.score) + score_drift + rng.uniform(-0.4, 0.4), 1, 5)
                    obj = clamp(round(new + rng.choice([0, 0.5, 0.5, 1]), 1), 1, 5)
                    rows.append(EvaluationSkillScore(
                        evaluation=ev, skill_item=s.skill_item,
                        score=Decimal(str(round(new, 1))), objective_score=Decimal(str(obj)),
                    ))
                EvaluationSkillScore.objects.bulk_create(rows)
                created += 1
            if o["dry_run"]:
                transaction.set_rollback(True)
        self.stdout.write(self.style.SUCCESS(
            f"{created} évaluation(s) créée(s) dans « {target.name} »" + (" (simulation)" if o["dry_run"] else "") + "."
        ))
