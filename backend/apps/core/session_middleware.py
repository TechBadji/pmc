"""Double expiration des sessions web : inactivité et durée absolue.

Placé après AuthenticationMiddleware. Ne concerne que les requêtes portées
par le cookie de session ; celles qui présentent un JWT (anciens onglets,
pendant la cohabitation) sont contrôlées par PMCJWTAuthentication.

- Une session expirée, révoquée, d'un compte bloqué ou d'une entreprise
  suspendue est fermée ; sur /api/ la réponse est un 401 JSON avec un code
  précis, ailleurs (admin Django) la requête continue en anonyme et l'admin
  renvoie vers sa page de connexion.
- L'activité est notée au plus une fois par minute ; les requêtes marquées
  `X-Session-Passive: 1` (signal de présence, lecture de l'état de session)
  ne la prolongent pas.
"""
import time

from django.conf import settings
from django.contrib.auth.models import AnonymousUser
from django.contrib.auth import BACKEND_SESSION_KEY, SESSION_KEY, logout
from django.http import JsonResponse

from . import web_sessions
from .models import User


class SessionTimeoutMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        ended = self._check(request)
        if ended and request.path.startswith("/api/"):
            return JsonResponse({"code": ended, "detail": web_sessions.MESSAGES[ended]}, status=401)
        return self.get_response(request)

    def _check(self, request):
        session = getattr(request, "session", None)
        if session is None or SESSION_KEY not in session:
            return None
        if web_sessions.has_bearer(request):
            # Requête JWT : la session n'y sert jamais, quel que soit le
            # chemin (API ou admin Django). L'utilisateur Django est donc
            # anonyme ; sur l'API, PMCJWTAuthentication accepte ou refuse le
            # jeton (un jeton invalide n'est jamais repris par la session).
            request.user = AnonymousUser()
            return None
        # Identifiant relevé avant de lire request.user : Django vide la
        # session quand l'empreinte du mot de passe ne correspond plus.
        user_id = session.get(SESSION_KEY)
        user = request.user if request.user.is_authenticated else self._session_user(user_id)
        if user is None:
            logout(request)
            return "session_revoked"
        if not request.user.is_authenticated:
            # Compte présent mais refusé par Django : inactif, ou mot de passe
            # changé (l'empreinte de la session ne correspond plus).
            reason = web_sessions.end_reason(request, user) or "session_revoked"
            logout(request)
            return reason
        if web_sessions.AUTH_AT not in session:
            # Session ouverte ailleurs que par l'API (connexion à l'admin
            # Django) : la politique s'applique à partir de maintenant.
            self._adopt(session, user)
        reason = web_sessions.end_reason(request, user)
        if reason:
            logout(request)
            return reason
        if request.headers.get("X-Session-Passive") != "1":
            web_sessions.touch(request)
        return None

    @staticmethod
    def _session_user(user_id):
        try:
            return User.objects.select_related("company").get(pk=user_id)
        except (User.DoesNotExist, ValueError, TypeError):
            return None

    @staticmethod
    def _adopt(session, user):
        now = time.time()
        policy = web_sessions.policy_for(user)
        session[web_sessions.AUTH_AT] = now
        session[web_sessions.LAST_ACTIVITY] = now
        session[web_sessions.IDLE] = policy["idle"]
        session[web_sessions.ABSOLUTE] = policy["absolute"]
        session.setdefault(web_sessions.REMEMBER, False)
        if BACKEND_SESSION_KEY not in session:
            session[BACKEND_SESSION_KEY] = settings.AUTHENTICATION_BACKENDS[0]
