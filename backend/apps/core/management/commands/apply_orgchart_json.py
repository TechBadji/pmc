"""
Applique un organigramme décrit dans un fichier JSON gardé hors dépôt (noms réels).

Format :
    {"company": "...", "ceo": {"login", "last", "first", "position", "photo_from"?},
     "campaign": {"name", "start", "end"}?,
     "departments": [{"code", "name", "parent": code|null, "head": login|null}],
     "people": [{"login", "last", "first", "position", "dept": code, "head": bool}]}

Services imbriqués sans limite. Le chef d'un service est MANAGER ; son responsable
est le chef du service parent le plus proche qui en a un, sinon le CEO. Un membre
sans chef dans son service remonte de la même façon. Mot de passe 123456.
Ne supprime rien ; relançable. Option --photos <dossier> : <login>.jpg par compte.

Première utilisation : SUNU ZONE CI (2026-12-29).
"""
import json
from datetime import date
from pathlib import Path

from django.core.files import File
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.core.models import Company, Department, User
from apps.core.text_utils import slugify_company
from apps.evaluations.models import EvaluationCampaign

PASSWORD = "123456"


class Command(BaseCommand):
    help = "Applique un organigramme JSON (hors dépôt) : entreprise, services imbriqués, comptes."

    def add_arguments(self, parser):
        parser.add_argument("json_path")
        parser.add_argument("--photos", default=None)
        parser.add_argument("--dry-run", action="store_true")

    @transaction.atomic
    def handle(self, json_path, photos=None, dry_run=False, **_):
        data = json.loads(Path(json_path).read_text(encoding="utf-8"))
        ceo_d, depts, people = data["ceo"], data["departments"], data["people"]
        codes = {d["code"] for d in depts}
        logins = [ceo_d["login"]] + [p["login"] for p in people]
        if len(set(logins)) != len(logins):
            raise CommandError("Logins en double dans le fichier.")
        for d in depts:
            if d["parent"] and d["parent"] not in codes:
                raise CommandError(f"Parent inconnu pour {d['code']} : {d['parent']}")
        for p in people:
            if p["dept"] not in codes:
                raise CommandError(f"Service inconnu pour {p['login']} : {p['dept']}")

        company = Company.objects.filter(name=data["company"]).first()
        taken = User.objects.filter(generated_login__in=logins)
        if company:
            taken = taken.exclude(company=company)
        if taken.exists():
            raise CommandError("Logins déjà pris ailleurs : " + ", ".join(
                f"{u.generated_login} ({u.company.name if u.company else '-'})" for u in taken))

        if company is None:
            company = Company.objects.create(
                name=data["company"], slug=slugify_company(data["company"]), sector="Assurance",
                plan="STANDARD", admin_first_name=ceo_d["first"], admin_last_name=ceo_d["last"],
            )
        ceo = self._user(company, ceo_d, User.Role.COMPANY_ADMIN, None, None)
        company.admin_user = ceo
        if ceo_d.get("photo_from") and not ceo.avatar:
            src = User.objects.filter(generated_login=ceo_d["photo_from"]).first()
            if src and src.avatar:
                with src.avatar.open("rb") as fh:
                    ceo.avatar.save(f"{ceo_d['login'].lower()}_photo.jpg", File(fh), save=True)

        # Services d'abord (parents avant enfants : l'ordre du fichier le garantit).
        dept_by_code, parent_of = {}, {}
        for d in depts:
            obj, _ = Department.objects.get_or_create(company=company, code=d["code"], defaults={"name": d["name"]})
            obj.name = d["name"]
            obj.parent = dept_by_code.get(d["parent"]) if d["parent"] else None
            obj.save()
            dept_by_code[d["code"]], parent_of[d["code"]] = obj, d["parent"]
        head_login = {d["code"]: d["head"] for d in depts}
        users = {}

        def boss_of(code, skip_self):
            c = parent_of[code] if skip_self else code
            while c:
                if head_login[c] and head_login[c] in users:
                    return users[head_login[c]]
                c = parent_of[c]
            return ceo

        # Chefs dans l'ordre des services, puis membres.
        for p in sorted(people, key=lambda p: not p["head"]):
            role = User.Role.MANAGER if p["head"] else User.Role.MEMBER
            manager = boss_of(p["dept"], skip_self=p["head"])
            users[p["login"]] = self._user(company, p, role, dept_by_code[p["dept"]], manager)
        for d in depts:
            obj = dept_by_code[d["code"]]
            obj.manager = users.get(d["head"]) if d["head"] else None
            obj.save()

        if photos:
            folder = Path(photos)
            for login, u in list(users.items()) + [(ceo_d["login"], ceo)]:
                f = folder / f"{login}.jpg"
                if f.exists():
                    with f.open("rb") as fh:
                        u.avatar.save(f"{login.lower()}_photo.jpg", File(fh), save=True)

        camp = data.get("campaign")
        if camp and not EvaluationCampaign.objects.filter(company=company, name=camp["name"]).exists():
            EvaluationCampaign.objects.create(
                company=company, name=camp["name"], created_by=ceo,
                start_date=date.fromisoformat(camp["start"]), end_date=date.fromisoformat(camp["end"]),
            )
        company.employee_count = company.users.count()
        company.save()
        self.stdout.write(self.style.SUCCESS(
            f"{company.name} : {len(depts)} services, {len(users) + 1} comptes, mot de passe {PASSWORD}"))
        if dry_run:
            transaction.set_rollback(True)
            self.stdout.write("--dry-run : rien n'est enregistré.")

    def _user(self, company, p, role, department, manager):
        login = p["login"]
        user = User.objects.filter(generated_login=login).first()
        if user is None:
            user = User(email=f"{login.lower()}@{company.slug}.pmc.local", generated_login=login)
            # Mot de passe de démo et état du compte posés à la création seulement :
            # relancer ne réactive pas un compte bloqué ni n'écrase un mot de passe changé.
            user.set_password(PASSWORD)
            user.must_change_password = False
            user.is_active = True
        user.first_name, user.last_name, user.position = p["first"], p["last"], p["position"]
        user.role = role
        user.company, user.department, user.manager = company, department, manager
        user.save()
        return user
