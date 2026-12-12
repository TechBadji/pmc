"""Sessions du client web : cookie HttpOnly, données côté serveur.

La session porte, en plus de l'utilisateur :
- `_auth_at`       : heure de connexion (durée absolue, révocation) ;
- `_last_activity` : dernière activité (inactivité), écrite au plus une fois
                     par minute ;
- `_idle`, `_absolute` : politique de l'entreprise et du rôle, relue à
                     chaque requête (un changement s'applique tout de suite) ;
- `_remember`      : cookie conservé à la fermeture du navigateur ou non.
"""
import time

from django.conf import settings
from django.contrib.auth import login as django_login
from django.core.cache import cache
from django.middleware.csrf import get_token

from .models import User

AUTH_AT = "_auth_at"
LAST_ACTIVITY = "_last_activity"
IDLE = "_idle"
ABSOLUTE = "_absolute"
REMEMBER = "_remember"

# « Se souvenir de moi » refusé aux comptes qui administrent : leur session
# s'arrête toujours à la fermeture du navigateur.
NO_REMEMBER_ROLES = (User.Role.SUPER_ADMIN, User.Role.COMPANY_ADMIN)

MESSAGES = {
    "session_expired_idle": "Votre session a expiré après une période d'inactivité. Reconnectez-vous pour continuer.",
    "session_expired_absolute": "Votre session a atteint sa durée maximale. Reconnectez-vous pour continuer.",
    "session_revoked": "Votre session a été fermée (mot de passe changé ou réinitialisé, ou accès retiré). Reconnectez-vous.",
    "account_blocked": "Votre compte a été bloqué par votre administrateur.",
    "company_suspended": "Votre entreprise a été suspendue par l'administrateur de la plateforme.",
}


# Bornes de la politique réglable par entreprise et par rôle.
IDLE_MINUTES_RANGE = (5, 240)
ABSOLUTE_HOURS_RANGE = (1, 24)
POLICY_ROLES = (User.Role.COMPANY_ADMIN, User.Role.MANAGER, User.Role.MEMBER)
POLICY_CACHE_SECONDS = 300


def _policy_cache_key(company_id):
    return f"session_policy:{company_id}"


def company_policies(company):
    """Politique effective de chaque rôle d'une entreprise, en secondes."""
    base_idle = company.session_idle_minutes * 60 if company.session_idle_minutes else settings.SESSION_IDLE_TIMEOUT
    base_abs = company.session_absolute_hours * 3600 if company.session_absolute_hours else settings.SESSION_ABSOLUTE_TIMEOUT
    roles = company.session_role_policy or {}
    out = {}
    for role in POLICY_ROLES:
        override = roles.get(role) or {}
        idle = override.get("idle_minutes")
        absolute = override.get("absolute_hours")
        out[role] = {
            "idle": idle * 60 if idle else base_idle,
            "absolute": absolute * 3600 if absolute else base_abs,
        }
    return out


def forget_policy(company_id):
    cache.delete(_policy_cache_key(company_id))


def policy_for(user):
    """Inactivité et durée maximale (secondes) applicables à ce compte. Le
    super admin, sans entreprise, suit la plateforme. Mise en cache par
    entreprise : lue à chaque requête."""
    platform = {"idle": settings.SESSION_IDLE_TIMEOUT, "absolute": settings.SESSION_ABSOLUTE_TIMEOUT}
    if not user.company_id or user.role == User.Role.SUPER_ADMIN:
        return platform
    key = _policy_cache_key(user.company_id)
    policies = cache.get(key)
    if policies is None:
        company = user.company
        policies = company_policies(company)
        cache.set(key, policies, POLICY_CACHE_SECONDS)
    return policies.get(user.role, platform)


def sync_policy(session, user):
    """Aligne la session sur la politique en vigueur. Renvoie True si elle a
    changé (réglage modifié par le super admin depuis la connexion)."""
    policy = policy_for(user)
    if session.get(IDLE) == policy["idle"] and session.get(ABSOLUTE) == policy["absolute"]:
        return False
    session[IDLE] = policy["idle"]
    session[ABSOLUTE] = policy["absolute"]
    apply_expiry(session, time.time())
    from .models import UserSession

    UserSession.objects.filter(session_key=session.session_key).update(
        idle_timeout=policy["idle"], absolute_timeout=policy["absolute"]
    )
    return True


def start_session(request, user, remember=False):
    """Ouvre la session (nouvelle clé : pas de fixation de session possible)
    et renvoie ce que le front doit savoir."""
    django_request = getattr(request, "_request", request)
    django_login(django_request, user, backend=settings.AUTHENTICATION_BACKENDS[0])
    remember = bool(remember) and user.role not in NO_REMEMBER_ROLES
    policy = policy_for(user)
    now = time.time()
    session = django_request.session
    session[AUTH_AT] = now
    session[LAST_ACTIVITY] = now
    session[IDLE] = policy["idle"]
    session[ABSOLUTE] = policy["absolute"]
    session[REMEMBER] = remember
    apply_expiry(session, now)
    return {**session_info(django_request), "remember_me": remember, "csrf_token": get_token(django_request)}


def apply_expiry(session, now):
    """Cookie et TTL de stockage alignés sur l'échéance la plus proche.
    Sans « se souvenir de moi », cookie de navigateur (effacé à la fermeture) ;
    le serveur garde alors la session au plus la durée absolue."""
    if not session.get(REMEMBER):
        session.set_expiry(0)
        return
    remaining = deadlines(session)
    seconds = int(min(remaining["idle_expires_at"], remaining["expires_at"]) - now)
    session.set_expiry(max(seconds, 1))


def deadlines(session):
    auth_at = float(session.get(AUTH_AT) or time.time())
    last = float(session.get(LAST_ACTIVITY) or auth_at)
    idle = int(session.get(IDLE) or settings.SESSION_IDLE_TIMEOUT)
    absolute = int(session.get(ABSOLUTE) or settings.SESSION_ABSOLUTE_TIMEOUT)
    return {"expires_at": auth_at + absolute, "idle_expires_at": last + idle, "idle": idle, "absolute": absolute}


def touch(request, force=False):
    """Note l'activité : au plus une écriture par minute, sauf `force`
    (bouton « Rester connecté »)."""
    session = request.session
    now = time.time()
    last = float(session.get(LAST_ACTIVITY) or 0)
    if force or now - last >= settings.SESSION_ACTIVITY_WRITE_INTERVAL:
        session[LAST_ACTIVITY] = now
        apply_expiry(session, now)
        from .session_registry import touch as touch_registry

        touch_registry(session.session_key)
        return True
    return False


def session_info(request):
    session = request.session
    d = deadlines(session)
    return {
        "auth_mode": "session",
        "expires_at": int(d["expires_at"]),
        "idle_expires_at": int(d["idle_expires_at"]),
        "idle_timeout": d["idle"],
        "absolute_timeout": d["absolute"],
        "warn_before": settings.SESSION_WARNING_SECONDS,
        "activity_write_interval": settings.SESSION_ACTIVITY_WRITE_INTERVAL,
        "server_time": int(time.time()),
    }


def end_reason(request, user):
    """Motif de fin d'une session encore présente, ou None si elle reste
    valable. `user` : compte rattaché à la session (même s'il n'est plus
    authentifiable)."""
    session = request.session
    now = time.time()
    if not user.is_active:
        return "account_blocked"
    if user.company_id and user.role != User.Role.SUPER_ADMIN and not user.company.is_active:
        return "company_suspended"
    auth_at = float(session.get(AUTH_AT) or 0)
    if user.sessions_revoked_at is not None and user.sessions_revoked_at.timestamp() > auth_at:
        return "session_revoked"
    d = deadlines(session)
    if now >= d["expires_at"]:
        return "session_expired_absolute"
    if now >= d["idle_expires_at"]:
        return "session_expired_idle"
    return None


def require_csrf(request):
    """CSRF exigé pour ouvrir une session, même sans session existante (sans
    quoi un site tiers pourrait connecter le navigateur à son propre compte)."""
    from django.middleware.csrf import CsrfViewMiddleware
    from rest_framework.exceptions import PermissionDenied

    class _Check(CsrfViewMiddleware):
        def _reject(self, request, reason):
            return reason

    django_request = getattr(request, "_request", request)
    check = _Check(lambda r: None)
    check.process_request(django_request)
    if check.process_view(django_request, None, (), {}):
        raise PermissionDenied(
            "La vérification de sécurité de la page a expiré. Rechargez la page puis réessayez.",
            code="csrf_failed",
        )
