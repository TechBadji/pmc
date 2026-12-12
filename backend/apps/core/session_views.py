"""Sessions visibles et révocables.

- Chacun : ses appareils connectés, fermeture de l'un d'eux ou de tous les
  autres (`/api/auth/sessions/…`).
- Super administrateur : sessions ouvertes de la plateforme ou d'une
  entreprise, fermeture unitaire ou en masse, limite de sessions simultanées
  par entreprise, identifiants verrouillés (`/api/admin/sessions/…`).
"""
from datetime import timedelta

from django.conf import settings
from django.db.models import Count, Max
from django.utils import timezone
from rest_framework import permissions
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from . import session_registry as registry
from .audit import log_event
from .auth_tokens import revoke_sessions
from .geoip import country_for_ip
from .models import Company, LoginFailure, User, UserSession
from .permissions import IsSuperAdmin

MAX_LIMIT = 20


def _row(row, current_key=None, with_user=False):
    data = {
        "id": row.id,
        "device": row.device or "Navigateur",
        "ip": row.ip_address or "",
        "country": country_for_ip(row.ip_address)[1] if row.ip_address else "",
        "created_at": row.created_at,
        "last_seen": row.last_seen,
        "current": bool(current_key) and row.session_key == current_key,
    }
    if with_user:
        user = row.user
        data.update(
            user_id=user.id,
            login=user.generated_login or user.email,
            name=user.get_full_name(),
            role=user.role,
            company=user.company.name if user.company_id else "",
        )
    return data


def _current_key(request):
    return request.session.session_key if request.auth is None else None


class MySessionsView(APIView):
    """Mes appareils connectés (sessions web)."""

    def get(self, request):
        key = _current_key(request)
        rows = registry.active_sessions(UserSession.objects.filter(user=request.user))
        rows.sort(key=lambda r: r.session_key != key)  # l'appareil courant d'abord
        return Response({
            "sessions": [_row(r, key) for r in rows],
            "limit": registry.limit_for(request.user),
        })


class MySessionDetailView(APIView):
    def delete(self, request, pk):
        row = UserSession.objects.filter(pk=pk, user=request.user, revoked_at__isnull=True).first()
        if row is None or not registry.is_active(row):
            raise NotFound("Cette session est déjà fermée : actualisez la liste.")
        if row.session_key == _current_key(request):
            raise ValidationError({"detail": "C'est l'appareil que vous utilisez : pour le fermer, utilisez « Se déconnecter »."})
        registry.revoke(row, UserSession.Reason.USER, by=request.user)
        return Response(status=204)


class RevokeOtherSessionsView(APIView):
    def post(self, request):
        key = _current_key(request)
        rows = [r for r in registry.active_sessions(UserSession.objects.filter(user=request.user)) if r.session_key != key]
        for row in rows:
            registry.revoke(row, UserSession.Reason.USER, by=request.user, log=False)
        if rows:
            log_event(request.user, "auth.session_revoked", f"a fermé ses {len(rows)} autre(s) session(s).")
        return Response({"closed": len(rows)})


# ------------------------------------------------------------ super admin
def _company(value, required=False):
    if value in (None, "", "all"):
        if required:
            raise ValidationError({"company": "Choisissez une entreprise."})
        return None
    company = Company.objects.filter(pk=value).first()
    if company is None:
        raise ValidationError({"company": "Entreprise introuvable : elle a peut-être été supprimée. Actualisez la page."})
    return company


class AdminSessionsView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsSuperAdmin]

    def get(self, request):
        company = _company(request.query_params.get("company"))
        qs = UserSession.objects.all()
        if company is not None:
            qs = qs.filter(user__company=company)
        key = _current_key(request)
        rows = registry.active_sessions(qs)
        companies = [
            {
                "id": c.id,
                "name": c.name,
                "max_sessions_per_user": c.max_sessions_per_user,
            }
            for c in Company.objects.order_by("name")
        ]
        return Response({
            "sessions": [_row(r, key, with_user=True) for r in rows],
            "people": len({r.user_id for r in rows}),
            "companies": companies,
            "platform_limit": settings.SESSION_MAX_CONCURRENT,
        })


class AdminSessionDetailView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsSuperAdmin]

    def delete(self, request, pk):
        row = UserSession.objects.select_related("user", "user__company").filter(pk=pk, revoked_at__isnull=True).first()
        if row is None or not registry.is_active(row):
            raise NotFound("Cette session est déjà fermée : actualisez la liste.")
        if row.session_key == _current_key(request):
            raise ValidationError({"detail": "C'est votre propre session : pour la fermer, utilisez « Se déconnecter »."})
        registry.revoke(row, UserSession.Reason.ADMIN, by=request.user)
        return Response(status=204)


class AdminRevokeSessionsView(APIView):
    """Déconnecte une entreprise entière, ou toute la plateforme (sauf la
    session de l'administrateur qui le demande). Sessions web et jetons JWT."""

    permission_classes = [permissions.IsAuthenticated, IsSuperAdmin]

    def post(self, request):
        scope = request.data.get("company")
        if scope in (None, ""):
            raise ValidationError({"company": "Choisissez une entreprise, ou « all » pour toute la plateforme."})
        company = _company(scope)
        users = User.objects.filter(company=company) if company else User.objects.exclude(pk=request.user.pk)
        count = revoke_sessions(users, reason=UserSession.Reason.ADMIN, by=request.user)
        where = f"de « {company.name} »" if company else "de toute la plateforme"
        log_event(request.user, "auth.sessions_revoked", f"a déconnecté tous les comptes {where} ({count} compte(s)).", company=company)
        return Response({"accounts": count})


class AdminSessionLimitView(APIView):
    permission_classes = [permissions.IsAuthenticated, IsSuperAdmin]

    def post(self, request):
        company = _company(request.data.get("company"), required=True)
        value = request.data.get("max_sessions_per_user")
        if value is not None and (isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= MAX_LIMIT):
            raise ValidationError({
                "max_sessions_per_user": f"Indiquez un nombre entier de 0 (sans limite) à {MAX_LIMIT}, ou laissez vide pour la valeur de la plateforme."
            })
        company.max_sessions_per_user = value
        company.save(update_fields=["max_sessions_per_user"])
        label = "valeur de la plateforme" if value is None else ("sans limite" if value == 0 else f"{value} par compte")
        log_event(request.user, "company.session_limit", f"a réglé les sessions simultanées de « {company.name} » : {label}.", company=company)
        # Appliquée tout de suite aux comptes qui la dépassent.
        closed = 0
        if value:
            for user in User.objects.filter(company=company).select_related("company"):
                closed += registry.enforce_limit(user)
        return Response({"max_sessions_per_user": value, "closed": closed})


class AdminLoginLockoutsView(APIView):
    """Identifiants verrouillés après trop de mots de passe erronés."""

    permission_classes = [permissions.IsAuthenticated, IsSuperAdmin]

    def get(self, request):
        window = timedelta(minutes=settings.LOGIN_LOCKOUT_MINUTES)
        since = timezone.now() - window
        groups = (
            LoginFailure.objects.filter(created_at__gte=since)
            .values("identifier")
            .annotate(count=Count("id"), last=Max("created_at"))
            .filter(count__gte=settings.LOGIN_LOCKOUT_ATTEMPTS)
            .order_by("-last")
        )
        items = []
        for g in groups:
            last_ip = LoginFailure.objects.filter(identifier=g["identifier"]).order_by("-created_at").values_list("ip_address", flat=True).first()
            items.append({"identifier": g["identifier"], "failures": g["count"], "last": g["last"], "unlocks_at": g["last"] + window, "ip": last_ip or ""})
        return Response({"lockouts": items, "attempts": settings.LOGIN_LOCKOUT_ATTEMPTS, "minutes": settings.LOGIN_LOCKOUT_MINUTES})

    def delete(self, request):
        identifier = str(request.data.get("identifier") or "").strip().lower()
        if not identifier:
            raise ValidationError({"identifier": "Indiquez l'identifiant à déverrouiller."})
        deleted, _ = LoginFailure.objects.filter(identifier=identifier).delete()
        if not deleted:
            raise NotFound("Cet identifiant n'est plus verrouillé : actualisez la liste.")
        log_event(request.user, "auth.login_unlocked", f"a déverrouillé l'identifiant « {identifier} ».")
        return Response(status=204)
