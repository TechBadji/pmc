"""Registre des sessions web : une ligne `UserSession` par appareil connecté.

- connexion (signal `user_logged_in`) : ligne créée, puis limite de sessions
  simultanées appliquée (les plus anciennes sont fermées) ;
- activité : `last_seen` suit `_last_activity` (au plus une écriture par
  minute, voir web_sessions.touch) ;
- déconnexion ou expiration (signal `user_logged_out`) : ligne supprimée ;
- fermeture par un tiers : session retirée du stockage, ligne gardée avec son
  motif, pour que le titulaire lise pourquoi il a été déconnecté.
"""
from datetime import timedelta
from importlib import import_module

from django.conf import settings
from django.contrib.auth.signals import user_logged_in, user_logged_out
from django.db.models.signals import post_save
from django.dispatch import receiver
from django.utils import timezone

from .audit import log_event
from .middleware import client_ip
from .models import User, UserSession
from .presence import browser_label

SessionStore = import_module(settings.SESSION_ENGINE).SessionStore

REASON_MESSAGES = {
    UserSession.Reason.USER: "Cette session a été fermée depuis un autre de vos appareils. Reconnectez-vous pour continuer.",
    UserSession.Reason.ADMIN: "Votre session a été fermée par un administrateur. Reconnectez-vous pour continuer.",
    UserSession.Reason.LIMIT: (
        "Votre compte s'est connecté sur un autre appareil : le nombre de sessions ouvertes en même temps "
        "est limité, et celle-ci, la plus ancienne, a été fermée. Reconnectez-vous pour continuer."
    ),
}


# ----------------------------------------------------------------- signaux
@receiver(user_logged_in)
def on_login(sender, request, user, **kwargs):
    session = getattr(request, "session", None)
    if session is None or not session.session_key:
        return
    from .web_sessions import policy_for

    policy = policy_for(user)
    agent = request.META.get("HTTP_USER_AGENT", "")[:300]
    UserSession.objects.update_or_create(
        session_key=session.session_key,
        defaults={
            "user": user,
            "company_name": user.company.name if user.company_id else "",
            "ip_address": client_ip(request),
            "user_agent": agent,
            "device": browser_label(agent)[:120],
            "last_seen": timezone.now(),
            "idle_timeout": policy["idle"],
            "absolute_timeout": policy["absolute"],
            "revoked_at": None,
            "revoke_reason": "",
        },
    )
    enforce_limit(user, keep_key=session.session_key)


@receiver(user_logged_out)
def on_logout(sender, request, user, **kwargs):
    session = getattr(request, "session", None)
    key = session.session_key if session is not None else None
    if key:
        UserSession.objects.filter(session_key=key, revoked_at__isnull=True).delete()


# ------------------------------------------------------------------ lecture
def is_active(row, now=None):
    now = now or timezone.now()
    return (
        row.revoked_at is None
        and row.last_seen + timedelta(seconds=row.idle_timeout) > now
        and row.created_at + timedelta(seconds=row.absolute_timeout) > now
    )


def active_sessions(queryset=None):
    """Sessions encore ouvertes (ni fermées, ni expirées), les plus récentes d'abord."""
    qs = (queryset if queryset is not None else UserSession.objects.all()).filter(revoked_at__isnull=True)
    now = timezone.now()
    return [row for row in qs.select_related("user", "user__company").order_by("-last_seen") if is_active(row, now)]


def limit_for(user):
    """Nombre maximal de sessions simultanées du compte ; 0 = sans limite."""
    if user.company_id and user.company.max_sessions_per_user is not None:
        return user.company.max_sessions_per_user
    return settings.SESSION_MAX_CONCURRENT


def message_for(session_key):
    """Motif à afficher pour une session fermée par un tiers, ou None."""
    if not session_key:
        return None
    row = UserSession.objects.filter(session_key=session_key, revoked_at__isnull=False).first()
    return REASON_MESSAGES.get(row.revoke_reason) if row else None


# --------------------------------------------------------------- écriture
def touch(session_key):
    UserSession.objects.filter(session_key=session_key, revoked_at__isnull=True).update(last_seen=timezone.now())


def revoke(row, reason, by=None, log=True):
    """Ferme une session précise : retirée du stockage, ligne gardée avec son motif."""
    SessionStore(session_key=row.session_key).delete()
    row.revoked_at = timezone.now()
    row.revoke_reason = reason
    row.revoked_by = by
    row.save(update_fields=["revoked_at", "revoke_reason", "revoked_by"])
    if log:
        log_event(
            by or row.user,
            "auth.session_revoked",
            f"session « {row.device or 'appareil inconnu'} » de {row.user.get_full_name() or row.user.email} fermée "
            f"({row.get_revoke_reason_display().lower()}).",
            company=row.user.company,
        )


def mark_revoked(user_ids, reason, by=None, keep_key=None):
    """Note le motif sur les sessions ouvertes des comptes donnés (la coupure
    elle-même vient de `User.sessions_revoked_at`)."""
    qs = UserSession.objects.filter(user_id__in=user_ids, revoked_at__isnull=True)
    if keep_key:
        qs = qs.exclude(session_key=keep_key)
    return qs.update(revoked_at=timezone.now(), revoke_reason=reason, revoked_by=by)


def enforce_limit(user, keep_key=None):
    limit = limit_for(user)
    if not limit:
        return 0
    rows = active_sessions(UserSession.objects.filter(user=user))
    rows.sort(key=lambda r: (r.session_key == keep_key, r.created_at), reverse=True)
    closed = 0
    for row in rows[limit:]:
        revoke(row, UserSession.Reason.LIMIT, log=False)
        closed += 1
    if closed:
        log_event(user, "auth.session_limit", f"{closed} session(s) ancienne(s) fermée(s) : limite de {limit} session(s) simultanée(s).")
    return closed


def users_of(company=None):
    return User.objects.filter(company=company) if company is not None else User.objects.all()


@receiver(post_save, sender="core.Company")
def _company_saved(sender, instance, **kwargs):
    """Politique de session modifiée (page super admin ou admin Django) :
    relue dès la requête suivante."""
    from .web_sessions import forget_policy

    forget_policy(instance.pk)
