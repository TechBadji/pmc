"""Pose la description de chaque compétence d'une entreprise à partir d'un fichier JSON (nom → texte).

    python manage.py set_skill_descriptions --company "PMC-DEMO" [--file chemin.json] [--force] [--dry-run]

Les noms sont rapprochés sans tenir compte de la casse, des accents ni d'une numérotation.
Une description déjà saisie n'est remplacée qu'avec --force.
"""
import json
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError

from apps.core.models import Company
from apps.skills.models import SkillItem
from apps.skills.naming import norm_skill_name as norm

DEFAULT_FILE = Path(__file__).resolve().parents[2] / "data" / "descriptions_pmc_demo.json"


class Command(BaseCommand):
    help = "Pose la description de chaque compétence d'une entreprise."

    def add_arguments(self, parser):
        parser.add_argument("--company", required=True)
        parser.add_argument("--file", default=str(DEFAULT_FILE))
        parser.add_argument("--force", action="store_true")
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args, **opts):
        try:
            company = Company.objects.get(name=opts["company"])
        except Company.DoesNotExist:
            raise CommandError(f"Entreprise introuvable : « {opts['company']} ».")
        data = json.loads(Path(opts["file"]).read_text(encoding="utf-8"))
        texts = {}
        for name, text in data.items():
            if not isinstance(text, str) or not text.strip() or len(text) > 2000:
                raise CommandError(f"« {name} » : il faut un texte non vide de 2000 caractères au plus.")
            texts[norm(name)] = text.strip()
        updated = skipped = 0
        unmatched = set()
        for item in SkillItem.objects.filter(matrix__company=company):
            text = texts.get(norm(item.name))
            if text is None:
                unmatched.add(item.name)
                continue
            if item.description and not opts["force"]:
                skipped += 1
                continue
            if not opts["dry_run"]:
                item.description = text
                item.save(update_fields=["description"])
            updated += 1
        if unmatched:
            self.stdout.write(self.style.WARNING(f"Sans description dans le fichier : {', '.join(sorted(unmatched))}"))
        self.stdout.write(self.style.SUCCESS(
            f"{company.name} : {updated} descriptions posées, {skipped} déjà saisies conservées"
            f"{' (simulation)' if opts['dry_run'] else ''}."))
