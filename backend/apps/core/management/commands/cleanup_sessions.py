"""Nettoyage des sessions et des traces de connexion, sans effet pour les
personnes connectées :
- sessions Django expirées (clearsessions) ;
- lignes « Mes appareils » expirées, ou fermées depuis plus de 2 jours (leur
  motif n'a plus à être annoncé) ;
- échecs de connexion de plus d'un jour ;
- événements de connexion du journal au-delà de AUTH_LOG_RETENTION_DAYS
  (loi 2008-12 : conservation limitée au nécessaire).

Lancé à chaque démarrage du backend en production ; peut aussi être planifié
(cron ou tâche Coolify), par exemple chaque nuit.
"""
from datetime import timedelta

from django.conf import settings
from django.core.management import call_command
from django.core.management.base import BaseCommand
from django.utils import timezone

from apps.core.models import AuditLog, LoginFailure, UserSession
from apps.core.session_registry import is_active


class Command(BaseCommand):
    help = "Purge les sessions expirées, les échecs de connexion anciens et les événements de connexion au-delà de la durée de conservation."

    def handle(self, *args, **options):
        now = timezone.now()
        call_command("clearsessions")
        stale = [row.id for row in UserSession.objects.filter(revoked_at__isnull=True) if not is_active(row, now)]
        expired = UserSession.objects.filter(id__in=stale).delete()[0]
        closed = UserSession.objects.filter(revoked_at__lt=now - timedelta(days=2)).delete()[0]
        failures = LoginFailure.objects.filter(created_at__lt=now - timedelta(days=1)).delete()[0]
        logs = AuditLog.objects.filter(
            action__startswith="auth.", created_at__lt=now - timedelta(days=settings.AUTH_LOG_RETENTION_DAYS)
        ).delete()[0]
        self.stdout.write(
            f"Sessions expirées : {expired} ; fermées anciennes : {closed} ; échecs de connexion : {failures} ; "
            f"événements de connexion de plus de {settings.AUTH_LOG_RETENTION_DAYS} jours : {logs}."
        )
