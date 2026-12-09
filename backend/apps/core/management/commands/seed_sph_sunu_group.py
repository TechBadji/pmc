"""
Jeu de démonstration « SPH SUNU GROUP » : un CEO (DGDSPH, Directeur Général
Délégué), trois directions conduites chacune par un directeur (DIR1…DIR3) et
six collaborateurs par direction (EMP1…EMP18), mot de passe 123456, sans photo,
campagne « Décembre 2026 ».

Les plages ont été libérées au préalable (2026-12-09) par
`rename_aig_emp_accounts --company "DSI—SENELEC-2026" --new-prefix SEN` et
`rename_aig_emp_accounts --company "SUNU Bank Sénégal" --old-prefix DIR --new-prefix SBSDIR --up-to 10`.

Usage:
    python manage.py seed_sph_sunu_group

Idempotente : relancée, elle remet les comptes en état sans doublon.
"""
from datetime import date

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.core.models import Company, Department, User
from apps.core.text_utils import slugify_company
from apps.evaluations.models import EvaluationCampaign

COMPANY_NAME = "SPH DGD SUNU GROUP"  # renommée le 2026-12-09 (ex-SPH SUNU GROUP)
CEO_LOGIN = "DGDSPH"  # ex-CEOSPH, renommé le 2026-12-09
CEO_POSITION = "Directeur Général Délégué"
PASSWORD = "123456"
PER_DIRECTION = 6
CAMPAIGN_NAME = "Décembre 2026"
CAMPAIGN_START = date(2026, 12, 1)
CAMPAIGN_END = date(2026, 12, 31)

# code, nom, poste du directeur (DIR<rang>), poste des collaborateurs
DIRECTIONS = [
    ("DCF", "Direction Corporate Finance", "Directeur Corporate Finance", "Chargé de Corporate Finance"),
    ("DFG", "Direction Financière Groupe", "Directeur Financier Groupe", "Chargé financier Groupe"),
    ("DPBP", "Direction Planification-Budget-Pilotage Groupe",
     "Directeur Planification-Budget-Pilotage Groupe", "Contrôleur de gestion Groupe"),
]


class Command(BaseCommand):
    help = "Crée l'entreprise de démonstration SPH SUNU GROUP (CEO DGDSPH, DIR1…DIR3, EMP1…EMP18)."

    @transaction.atomic
    def handle(self, *args, **options):
        logins = [CEO_LOGIN] + [f"DIR{r}" for r in range(1, len(DIRECTIONS) + 1)] + [
            f"EMP{n}" for n in range(1, len(DIRECTIONS) * PER_DIRECTION + 1)]
        company = Company.objects.filter(name=COMPANY_NAME).first()
        taken = User.objects.filter(generated_login__in=logins)
        if company:
            taken = taken.exclude(company=company)
        if taken.exists():
            raise CommandError("Logins déjà pris ailleurs : " + ", ".join(
                f"{u.generated_login} ({u.company.name if u.company else '-'})" for u in taken))

        if company is None:
            company = Company.objects.create(
                name=COMPANY_NAME, slug=slugify_company(COMPANY_NAME), sector="Assurance",
                plan="STANDARD", admin_first_name=CEO_LOGIN, admin_last_name="",
            )
        ceo = self._user(company, CEO_LOGIN, User.Role.COMPANY_ADMIN, CEO_POSITION, None, None)
        company.admin_user = ceo
        users = [ceo]
        n = 1
        for rank, (code, name, dir_position, staff_position) in enumerate(DIRECTIONS, 1):
            dept, _ = Department.objects.get_or_create(company=company, code=code, defaults={"name": name})
            director = self._user(company, f"DIR{rank}", User.Role.MANAGER, dir_position, dept, ceo)
            dept.name, dept.parent, dept.manager = name, None, director
            dept.save()
            users.append(director)
            for _ in range(PER_DIRECTION):
                users.append(self._user(company, f"EMP{n}", User.Role.MEMBER, staff_position, dept, director))
                n += 1

        for user in users:
            # Les vraies photos des dirigeants (`<login>_photo`, hors dépôt) sont gardées.
            if user.avatar and "_photo" not in user.avatar.name:
                user.avatar.delete(save=True)

        if not EvaluationCampaign.objects.filter(company=company, name=CAMPAIGN_NAME).exists():
            EvaluationCampaign.objects.create(
                company=company, name=CAMPAIGN_NAME,
                start_date=CAMPAIGN_START, end_date=CAMPAIGN_END, created_by=ceo,
            )
        company.employee_count = company.users.count()
        company.save()
        self.stdout.write(self.style.SUCCESS(
            f"{company.name} : CEO {CEO_LOGIN}, DIR1…DIR{len(DIRECTIONS)}, EMP1…EMP{n - 1}, "
            f"mot de passe {PASSWORD}, {len(DIRECTIONS)} directions, campagne {CAMPAIGN_NAME}"))

    def _user(self, company, login, role, position, department, manager):
        user = User.objects.filter(generated_login=login).first()
        if user is None:
            user = User(email=f"{login.lower()}@{company.slug}.pmc.local", generated_login=login)
        user.set_password(PASSWORD)
        # Noms réels et postes posés hors dépôt (dirigeants) : on ne les écrase pas.
        if not user.first_name or user.first_name == login:
            user.first_name, user.last_name, user.position = login, "", position
        user.role = role
        user.company, user.department, user.manager = company, department, manager
        user.must_change_password = False
        user.is_active = True
        user.save()
        return user
