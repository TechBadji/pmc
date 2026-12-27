"""Charge des grilles « ce qu'on observe à chaque niveau » sur les compétences d'une entreprise.

    python manage.py set_skill_descriptors --company "Nom" [--file chemin.json] [--force] [--dry-run]

Le fichier associe un nom de compétence à cinq textes (niveaux 1 à 5). Les noms sont
rapprochés sans tenir compte de la casse, des accents ni d'une numérotation « 3. ».
Une grille déjà saisie n'est remplacée qu'avec --force.
"""
import json
import re
import unicodedata
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError

from apps.core.models import Company
from apps.skills.models import SkillItem

DEFAULT_FILE = Path(__file__).resolve().parents[2] / "data" / "descripteurs_ingenierie.json"


def norm(name: str) -> str:
    name = re.sub(r"^\s*\d+\s*[.)-]\s*", "", name)
    name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", name).strip().lower()


class Command(BaseCommand):
    help = "Charge les descriptions des niveaux 1 à 5 sur les compétences d'une entreprise."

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
        grids = {}
        for name, levels in data.items():
            if not isinstance(levels, list) or len(levels) != 5 or not all(isinstance(t, str) and t.strip() for t in levels):
                raise CommandError(f"« {name} » : il faut exactement 5 textes non vides.")
            grids[norm(name)] = [t.strip() for t in levels]

        items = SkillItem.objects.filter(matrix__company=company).select_related("matrix")
        updated = skipped = 0
        matched = set()
        for item in items:
            key = norm(item.name)
            if key not in grids:
                continue
            matched.add(key)
            if item.level_descriptors and not opts["force"]:
                skipped += 1
                continue
            self.stdout.write(f"  {item.matrix.name} → {item.name}")
            if not opts["dry_run"]:
                item.level_descriptors = grids[key]
                item.save(update_fields=["level_descriptors"])
            updated += 1
        missing = [n for n in data if norm(n) not in matched]
        self.stdout.write(self.style.SUCCESS(
            f"{updated} compétence(s) renseignée(s), {skipped} déjà renseignée(s) laissée(s) telle(s) quelle(s)"
            + (" (simulation)" if opts["dry_run"] else "") + "."
        ))
        if missing:
            self.stdout.write(self.style.WARNING("Sans correspondance : " + " ; ".join(missing)))
