from rest_framework import exceptions
from rest_framework.authentication import SessionAuthentication


class PMCSessionAuthentication(SessionAuthentication):
    """Session Django (cookie HttpOnly), seul mode d'authentification de
    l'API. Le contrôle d'expiration et de révocation est fait plus tôt, par
    SessionTimeoutMiddleware ; ici, seul le refus CSRF reçoit un code et un
    message que le front sait traiter (nouveau jeton, puis un seul nouvel
    essai)."""

    def authenticate(self, request):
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

    def authenticate_header(self, request):
        # Sans en-tête WWW-Authenticate, DRF répondrait 403 à un visiteur non
        # connecté ; le front attend 401 pour renvoyer vers la connexion.
        return 'Session realm="api"'

    def enforce_csrf(self, request):
        try:
            super().enforce_csrf(request)
        except exceptions.PermissionDenied:
            raise exceptions.PermissionDenied(
                "La vérification de sécurité de la page a expiré. Rechargez la page puis réessayez.",
                code="csrf_failed",
            )
