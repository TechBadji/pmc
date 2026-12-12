"""Révocation des sessions web.

Un compte porte `sessions_revoked_at` : toute session ouverte avant est
refusée. C'est ce qui coupe l'accès immédiatement après un blocage, une
réinitialisation de mot de passe ou la suspension d'une entreprise ; le
registre des sessions (UserSession) en garde le motif pour l'expliquer.
"""
from django.utils import timezone

from .models import User

REVOKED_MESSAGE = "Votre session a été fermée (mot de passe changé ou réinitialisé, ou accès retiré). Reconnectez-vous."
BLOCKED_MESSAGE = "Votre compte a été bloqué par votre administrateur."
SUSPENDED_MESSAGE = "Votre entreprise a été suspendue par l'administrateur de la plateforme."


def revoke_sessions(users, reason=None, by=None, keep_session_key=None):
    """Ferme toutes les sessions ouvertes des comptes donnés (queryset, liste
    d'objets ou d'identifiants). `reason` : motif
    affiché à la personne déconnectée (UserSession.Reason) ; `keep_session_key`
    : session web à garder ouverte (celle qui change son mot de passe).
    Renvoie le nombre de comptes touchés."""
    from .models import UserSession
    from .session_registry import mark_revoked

    ids = _ids(users)
    if not ids:
        return 0
    now = timezone.now()
    User.objects.filter(id__in=ids).update(sessions_revoked_at=now)
    mark_revoked(ids, reason or UserSession.Reason.SECURITY, by=by, keep_key=keep_session_key)
    return len(ids)


def _ids(users):
    if users is None:
        return []
    if hasattr(users, "values_list"):
        return list(users.values_list("id", flat=True))
    return [u if isinstance(u, int) else u.id for u in users]
