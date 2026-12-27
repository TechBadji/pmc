"""Remplit « Forces & faiblesses » à partir des notes de compétences de chaque évaluation.

Par évaluation et par famille (aptitudes, attitudes) : les compétences les mieux notées
deviennent des forces, les moins bien notées des faiblesses (5 au plus chacune, sans
qu'une compétence soit à la fois force et faiblesse). Les évaluations qui ont déjà des
lignes ne sont pas modifiées.

    python manage.py seed_skill_notes --company "PMC-DEMO" [--campaign "Nom"] [--dry-run]
"""
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.core.models import Company
from apps.evaluations.models import Evaluation, SkillNote


class Command(BaseCommand):
    help = "Remplit les forces et faiblesses des évaluations à partir de leurs notes."

    def add_arguments(self, parser):
        parser.add_argument("--company", required=True)
        parser.add_argument("--campaign")
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args, **o):
        if not Company.objects.filter(name=o["company"]).exists():
            raise CommandError(f"Entreprise introuvable : « {o['company']} ».")
        evals = Evaluation.objects.filter(campaign__company__name=o["company"], skill_notes__isnull=True)
        if o["campaign"]:
            evals = evals.filter(campaign__name=o["campaign"])
        evals = evals.select_related("campaign").prefetch_related("skill_scores__skill_item__matrix")
        notes, per_campaign = [], {}
        for ev in evals:
            groups = {"HARD": [], "SOFT": []}
            for s in ev.skill_scores.all():
                groups[s.skill_item.matrix.type].append((float(s.score), s.skill_item.order, s.skill_item.name, s.score))
            for kind, items in groups.items():
                if not items:
                    continue
                best = sorted(items, key=lambda x: (-x[0], x[1]))
                n_strong = min(5, (len(best) + 1) // 2)
                strong = best[:n_strong]
                weak = sorted(best[n_strong:], key=lambda x: (x[0], x[1]))[:5]
                for cat, lst in ((f"{kind}_STRENGTH", strong), (f"{kind}_WEAKNESS", weak)):
                    for order, (_, _, name, score) in enumerate(lst, start=1):
                        notes.append(SkillNote(evaluation=ev, category=cat, order=order, text=name[:255], score=score))
            per_campaign[ev.campaign.name] = per_campaign.get(ev.campaign.name, 0) + 1
        if not o["dry_run"]:
            with transaction.atomic():
                SkillNote.objects.bulk_create(notes)
        for name, n in per_campaign.items():
            self.stdout.write(f"  {name} : {n} évaluation(s)")
        self.stdout.write(self.style.SUCCESS(
            f"{len(notes)} ligne(s) de forces et faiblesses créée(s)" + (" (simulation)" if o["dry_run"] else "") + "."
        ))
