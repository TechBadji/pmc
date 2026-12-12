"""Ferme les sessions ouvertes (cookies web et jetons JWT) de toute la
plateforme ou d'une entreprise. Chacun devra se reconnecter ; rien d'autre
n'est modifié (mots de passe, comptes et données restent intacts).

    python manage.py revoke_sessions --company 12
    python manage.py revoke_sessions --all
"""
from django.core.management.base import BaseCommand, CommandError

from apps.core.audit import log_event
from apps.core.auth_tokens import revoke_sessions
from apps.core.models import Company, User


class Command(BaseCommand):
    help = "Déconnecte tous les comptes de la plateforme (--all) ou d'une entreprise (--company <id>)."

    def add_arguments(self, parser):
        group = parser.add_mutually_exclusive_group(required=True)
        group.add_argument("--all", action="store_true", help="Toute la plateforme, super administrateurs compris.")
        group.add_argument("--company", type=int, help="Identifiant de l'entreprise.")

    def handle(self, *args, **options):
        if options["all"]:
            users, scope, company = User.objects.all(), "toute la plateforme", None
        else:
            company = Company.objects.filter(pk=options["company"]).first()
            if company is None:
                raise CommandError(f"Aucune entreprise ne porte l'identifiant {options['company']}.")
            users, scope = User.objects.filter(company=company), f"l'entreprise « {company.name} »"
        count = revoke_sessions(users)
        log_event(None, "auth.sessions_revoked", f"Sessions fermées pour {scope} ({count} compte(s)), commande d'administration.", company=company)
        self.stdout.write(self.style.SUCCESS(f"{count} compte(s) déconnecté(s) : {scope}."))
