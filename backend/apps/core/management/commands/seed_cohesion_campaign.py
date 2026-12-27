"""Remplit la cohésion d'une campagne de démo à partir des données précédentes.

- Réponses des collaborateurs : les répondants de la dernière fenêtre qui a des réponses
  répondent à nouveau, datés dans la fenêtre de la campagne visée.
- Fiches des directeurs (ICE / OCE) : chaque direction repart de sa dernière fiche
  complète (10 critères).
Chaque direction suit une tendance (progrès, stable, recul) ; rien n'est créé pour une
direction qui a déjà une réponse ou une fiche dans la fenêtre visée.

    python manage.py seed_cohesion_campaign --company "PMC-DEMO" --campaign "Campagne Décembre 2026" [--dry-run]
"""
import random
from datetime import date, timedelta
from decimal import Decimal

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models import Count

from apps.core.models import Company
from apps.evaluations.models import EvaluationCampaign
from apps.teams.models import CohesionCriterionScore, CohesionResponse, TeamCohesionAnalysis


def clamp(v, lo=1, hi=5):
    return max(lo, min(hi, v))


class Command(BaseCommand):
    help = "Remplit les réponses de cohésion et les fiches ICE/OCE d'une campagne de démo."

    def add_arguments(self, parser):
        parser.add_argument("--company", required=True)
        parser.add_argument("--campaign", required=True)
        parser.add_argument("--seed", type=int, default=2026)
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args, **o):
        try:
            company = Company.objects.get(name=o["company"])
            camp = EvaluationCampaign.objects.get(company=company, name=o["campaign"])
        except (Company.DoesNotExist, EvaluationCampaign.DoesNotExist):
            raise CommandError("Entreprise ou campagne introuvable.")
        start, end = camp.start_date, camp.end_date
        last_day = min(end, date.today())
        if last_day < start:
            raise CommandError("La campagne n'a pas encore commencé : aucune date possible.")
        rng = random.Random(f"{o['seed']}-{company.pk}-{camp.pk}")

        def day():
            return start + timedelta(days=rng.randint(0, (last_day - start).days))

        trend = {}

        def team_trend(team_id):
            if team_id not in trend:
                trend[team_id] = rng.choice([0.5, 0.35, 0.0, 0.0, -0.4])
            return trend[team_id]

        in_window = CohesionResponse.objects.filter(company=company, date__gte=start, date__lte=end)
        teams_done = set(in_window.values_list("team_id", flat=True))
        before = CohesionResponse.objects.filter(company=company, date__lt=start)
        last_date = before.order_by("-date").values_list("date", flat=True).first()
        responses = []
        if last_date:
            ref = [c for c in EvaluationCampaign.objects.filter(company=company, start_date__lte=last_date, end_date__gte=last_date)]
            lo, hi = (ref[0].start_date, ref[0].end_date) if ref else (last_date, last_date)
            for r in before.filter(date__gte=lo, date__lte=hi).exclude(team_id__in=teams_done):
                d = team_trend(r.team_id)
                scores = [dict(s, score=int(round(clamp(s["score"] + d + rng.uniform(-0.9, 0.9))))) for s in r.scores]
                responses.append(CohesionResponse(scope=r.scope, company=company, team_id=r.team_id, respondent_id=r.respondent_id, date=day(), scores=scores))

        sheets_done = set(TeamCohesionAnalysis.objects.filter(team__company=company, date__gte=start, date__lte=end).values_list("team_id", flat=True))
        sources = {}
        for a in (TeamCohesionAnalysis.objects.filter(team__company=company, date__lt=start)
                  .annotate(n=Count("criterion_scores")).filter(n__gte=10).order_by("-date").prefetch_related("criterion_scores")):
            sources.setdefault(a.team_id, a)
        sheets = []
        for team_id, a in sources.items():
            if team_id in sheets_done:
                continue
            d = team_trend(team_id)
            rows = []
            for s in a.criterion_scores.all():
                sc = int(round(clamp(float(s.score) + d + rng.uniform(-0.6, 0.6))))
                obj = clamp(max(sc, float(s.objective_score or sc)) + rng.choice([0, 0, 1]))
                ach = clamp(round(sc + rng.uniform(-0.5, 0.5), 1))
                rows.append(dict(criterion=s.criterion, criterion_index=s.criterion_index, score=sc,
                                 objective_score=Decimal(str(obj)), achieved_score=Decimal(str(ach))))
            sheets.append((team_id, rows))

        if not o["dry_run"]:
            with transaction.atomic():
                CohesionResponse.objects.bulk_create(responses)
                for team_id, rows in sheets:
                    a = TeamCohesionAnalysis.objects.create(team_id=team_id, date=day(), ice_score=0, oce_score=0,
                                                            notes="Fiche de démonstration (générée).")
                    CohesionCriterionScore.objects.bulk_create([CohesionCriterionScore(analysis=a, **r) for r in rows])
                    a.ice_score = round(sum(r["score"] for r in rows) / len(rows), 1)
                    a.oce_score = round(sum(float(r["objective_score"]) for r in rows) / len(rows), 1)
                    a.save(update_fields=["ice_score", "oce_score"])
        self.stdout.write(self.style.SUCCESS(
            f"{len(responses)} réponse(s) de collaborateurs et {len(sheets)} fiche(s) ICE/OCE créée(s) dans « {camp.name} »"
            + (" (simulation)" if o["dry_run"] else "") + "."
        ))
