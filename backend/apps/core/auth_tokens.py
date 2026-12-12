"""Révocation des sessions (jetons JWT) et contrôles communs aux appels
d'API et au rafraîchissement.

Un compte porte `sessions_revoked_at` : tout jeton émis avant (champ `iat`)
est refusé. C'est ce qui coupe l'accès immédiatement après un blocage, une
réinitialisation de mot de passe ou la suspension d'une entreprise, y compris
pour les jetons émis avant l'installation de la liste noire de simplejwt.
La liste noire, elle, sert à fermer un seul appareil (déconnexion).
"""
from django.utils import timezone
from rest_framework import exceptions, serializers
from rest_framework_simplejwt.serializers import TokenRefreshSerializer
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken
from rest_framework_simplejwt.tokens import RefreshToken

from .models import User

REVOKED_MESSAGE = "Votre session a été fermée (mot de passe changé ou réinitialisé, ou accès retiré). Reconnectez-vous."
BLOCKED_MESSAGE = "Votre compte a été bloqué par votre administrateur."
SUSPENDED_MESSAGE = "Votre entreprise a été suspendue par l'administrateur de la plateforme."


def revoke_sessions(users, reason=None, by=None, keep_session_key=None):
    """Ferme toutes les sessions ouvertes des comptes donnés (queryset, liste
    d'objets ou d'identifiants) : sessions web et jetons JWT. `reason` : motif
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
    outstanding = OutstandingToken.objects.filter(user_id__in=ids, expires_at__gt=now).exclude(
        blacklistedtoken__isnull=False
    )
    BlacklistedToken.objects.bulk_create(
        [BlacklistedToken(token=t) for t in outstanding], ignore_conflicts=True
    )
    return len(ids)


def issue_tokens(user):
    """Nouvelle paire de jetons, par exemple pour la session courante juste
    après un changement de mot de passe qui a fermé toutes les autres."""
    from .serializers import PMCTokenObtainPairSerializer

    refresh = PMCTokenObtainPairSerializer.get_token(user)
    return {"access": str(refresh.access_token), "refresh": str(refresh)}


def check_user_token(user, issued_at):
    """Refuse un jeton (accès ou rafraîchissement) de ce compte s'il n'est
    plus valable. `issued_at` : champ `iat` du jeton, en secondes."""
    if not user.is_active:
        raise exceptions.AuthenticationFailed(BLOCKED_MESSAGE, code="account_blocked")
    if user.company_id and user.role != User.Role.SUPER_ADMIN and not user.company.is_active:
        raise exceptions.AuthenticationFailed(SUSPENDED_MESSAGE, code="company_suspended")
    revoked = user.sessions_revoked_at
    # `iat` est à la seconde près : un jeton émis dans la même seconde que la
    # révocation (la nouvelle paire remise après un changement de mot de
    # passe) reste valable.
    if revoked is not None and (issued_at is None or int(issued_at) < int(revoked.timestamp())):
        raise exceptions.AuthenticationFailed(REVOKED_MESSAGE, code="session_revoked")


class PMCTokenRefreshSerializer(TokenRefreshSerializer):
    """Le rafraîchissement standard de simplejwt ne relit pas le compte :
    un compte bloqué ou réinitialisé pouvait encore obtenir des jetons
    d'accès pendant toute la durée de son jeton de rafraîchissement."""

    def validate(self, attrs):
        try:
            refresh = RefreshToken(attrs["refresh"])
        except Exception:
            # Message et code standards de simplejwt (jeton expiré, invalide
            # ou en liste noire).
            return super().validate(attrs)
        user = (
            User.objects.select_related("company")
            .filter(id=refresh.payload.get("user_id"))
            .first()
        )
        if user is None:
            raise exceptions.AuthenticationFailed(REVOKED_MESSAGE, code="session_revoked")
        check_user_token(user, refresh.payload.get("iat"))
        return super().validate(attrs)


class LogoutSerializer(serializers.Serializer):
    refresh = serializers.CharField(required=False, allow_blank=True)


def _ids(users):
    if users is None:
        return []
    if hasattr(users, "values_list"):
        return list(users.values_list("id", flat=True))
    return [u if isinstance(u, int) else u.id for u in users]
