from rest_framework import exceptions
from rest_framework.authentication import SessionAuthentication
from rest_framework_simplejwt.authentication import JWTAuthentication

from .auth_tokens import check_user_token


class PMCJWTAuthentication(JWTAuthentication):
    """Identique à JWTAuthentication, mais rejette aussi un jeton par
    ailleurs valide si son titulaire a été bloqué, si son entreprise a été
    suspendue, ou si ses sessions ont été fermées depuis l'émission du jeton
    (mot de passe changé ou réinitialisé). Sans ces vérifications, un JWT
    déjà émis resterait utilisable jusqu'à son expiration."""

    def authenticate(self, request):
        result = super().authenticate(request)
        if result is None:
            return None
        user, token = result
        check_user_token(user, token.payload.get("iat"))
        return user, token

    def get_user(self, validated_token):
        # Le message « compte bloqué » vient de check_user_token, plus précis
        # que celui de simplejwt : on laisse passer un compte inactif ici.
        from rest_framework_simplejwt.exceptions import AuthenticationFailed, InvalidToken
        from rest_framework_simplejwt.settings import api_settings

        from .models import User

        try:
            user_id = validated_token[api_settings.USER_ID_CLAIM]
        except KeyError:
            raise InvalidToken("Le jeton ne désigne aucun compte.")
        user = User.objects.select_related("company").filter(**{api_settings.USER_ID_FIELD: user_id}).first()
        if user is None:
            raise AuthenticationFailed("Compte introuvable. Reconnectez-vous.", code="user_not_found")
        return user


class PMCSessionAuthentication(SessionAuthentication):
    """Session Django (cookie HttpOnly) pour le client web. Le contrôle
    d'expiration et de révocation est fait plus tôt, par
    SessionTimeoutMiddleware ; ici, seul le refus CSRF reçoit un code et un
    message que le front sait traiter (nouveau jeton, puis un seul nouvel
    essai)."""

    def authenticate(self, request):
        # Une requête qui présente un en-tête Authorization n'est jamais
        # acceptée au titre du cookie : soit le JWT l'authentifie, soit elle
        # est refusée.
        if request.headers.get("Authorization"):
            return None
        result = super().authenticate(request)
        if result is None:
            return None
        # Seconde ligne de défense, au cas où la requête aurait échappé au
        # middleware : mêmes contrôles d'expiration et de révocation.
        from django.contrib.auth import logout

        from . import web_sessions

        reason = web_sessions.end_reason(request._request, result[0])
        if reason:
            logout(request._request)
            raise exceptions.AuthenticationFailed(web_sessions.MESSAGES[reason], code=reason)
        return result

    def enforce_csrf(self, request):
        try:
            super().enforce_csrf(request)
        except exceptions.PermissionDenied:
            raise exceptions.PermissionDenied(
                "La vérification de sécurité de la page a expiré. Rechargez la page puis réessayez.",
                code="csrf_failed",
            )
