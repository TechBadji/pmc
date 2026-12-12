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
    return request.session.session_key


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


ROLE_LABELS = {
    User.Role.COMPANY_ADMIN: "Admin Entreprise",
    User.Role.MANAGER: "Manager",
    User.Role.MEMBER: "Collaborateur",
}


def _policy_payload(company):
    from . import web_sessions

    effective = web_sessions.company_policies(company)
    roles = company.session_role_policy or {}
    return {
        "company": company.id,
        "platform": {
            "idle_minutes": round(settings.SESSION_IDLE_TIMEOUT / 60),
            "absolute_hours": round(settings.SESSION_ABSOLUTE_TIMEOUT / 3600, 1),
        },
        "idle_minutes": company.session_idle_minutes,
        "absolute_hours": company.session_absolute_hours,
        "roles": {
            role: {
                "idle_minutes": (roles.get(role) or {}).get("idle_minutes"),
                "absolute_hours": (roles.get(role) or {}).get("absolute_hours"),
                "effective_idle_minutes": round(effective[role]["idle"] / 60),
                "effective_absolute_hours": round(effective[role]["absolute"] / 3600, 1),
            }
            for role in web_sessions.POLICY_ROLES
        },
        "limits": {"idle_minutes": list(web_sessions.IDLE_MINUTES_RANGE), "absolute_hours": list(web_sessions.ABSOLUTE_HOURS_RANGE)},
    }


class AdminSessionPolicyView(APIView):
    """Politique de session d'une entreprise : inactivité tolérée et durée
    maximale, pour toute l'entreprise et, plus précisément, par rôle. Vide :
    la valeur du niveau au-dessus. Appliquée dès la requête suivante, sessions
    ouvertes comprises."""

    permission_classes = [permissions.IsAuthenticated, IsSuperAdmin]

    def get(self, request):
        return Response(_policy_payload(_company(request.query_params.get("company"), required=True)))

    def post(self, request):
        from . import web_sessions

        company = _company(request.data.get("company"), required=True)
        errors = []
        lo_i, hi_i = web_sessions.IDLE_MINUTES_RANGE
        lo_a, hi_a = web_sessions.ABSOLUTE_HOURS_RANGE

        def number(value, lo, hi, label):
            if value in (None, ""):
                return None
            if isinstance(value, bool) or not isinstance(value, int) or not lo <= value <= hi:
                errors.append(f"{label} : indiquez un nombre entier de {lo} à {hi}, ou laissez vide.")
                return None
            return value

        idle = number(request.data.get("idle_minutes"), lo_i, hi_i, "Inactivité de l'entreprise (minutes)")
        absolute = number(request.data.get("absolute_hours"), lo_a, hi_a, "Durée maximale de l'entreprise (heures)")
        raw_roles = request.data.get("roles") or {}
        if not isinstance(raw_roles, dict):
            raise ValidationError({"detail": "Format des réglages par rôle invalide. Actualisez la page."})
        roles = {}
        for role, label in ROLE_LABELS.items():
            entry = raw_roles.get(role) or {}
            if not isinstance(entry, dict):
                errors.append(f"{label} : réglage illisible.")
                continue
            r_idle = number(entry.get("idle_minutes"), lo_i, hi_i, f"{label}, inactivité (minutes)")
            r_abs = number(entry.get("absolute_hours"), lo_a, hi_a, f"{label}, durée maximale (heures)")
            if r_idle or r_abs:
                roles[role] = {k: v for k, v in (("idle_minutes", r_idle), ("absolute_hours", r_abs)) if v}
        unknown = set(raw_roles) - set(ROLE_LABELS)
        if unknown:
            errors.append("Rôle inconnu : " + ", ".join(sorted(unknown)) + ".")
        if not errors:
            # Contrôle sur les valeurs effectives : l'inactivité tolérée ne peut
            # pas dépasser la durée maximale de la session.
            probe = Company(session_idle_minutes=idle, session_absolute_hours=absolute, session_role_policy=roles)
            for role, policy in web_sessions.company_policies(probe).items():
                if policy["idle"] > policy["absolute"]:
                    errors.append(
                        f"{ROLE_LABELS[role]} : l'inactivité tolérée ({policy['idle'] // 60} min) dépasse "
                        f"la durée maximale ({policy['absolute'] // 3600} h)."
                    )
        if errors:
            raise ValidationError({"detail": " ".join(errors), "errors": errors})
        company.session_idle_minutes = idle
        company.session_absolute_hours = absolute
        company.session_role_policy = roles
        company.save(update_fields=["session_idle_minutes", "session_absolute_hours", "session_role_policy"])
        web_sessions.forget_policy(company.id)
        payload = _policy_payload(company)
        summary = "; ".join(
            f"{ROLE_LABELS[r]} {v['effective_idle_minutes']} min / {v['effective_absolute_hours']:g} h" for r, v in payload["roles"].items()
        )
        log_event(request.user, "company.session_policy", f"a réglé la politique de session de « {company.name} » : {summary}.", company=company)
        return Response(payload)
