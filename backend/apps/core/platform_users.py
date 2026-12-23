"""Liste des utilisateurs de la plateforme (Super Admin).

Tous les comptes, toutes entreprises confondues, avec leur identifiant ; la
fiche de chacun ; et deux gestes en masse — bloquer/débloquer, forcer la
réinitialisation du mot de passe — sur toute la plateforme ou une entreprise.
Les comptes Super Admin ne sont jamais touchés par ces gestes.
"""
from django.db import transaction
from django.utils import timezone
from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.response import Response

from .audit import log_event
from .constants import DEFAULT_PASSWORD
from .auth_tokens import revoke_sessions
from .models import Company, PasswordResetRequest, User
from .permissions import IsSuperAdmin
from .serializers import UserSerializer


def _row(u):
    return {
        "id": u.id,
        "login": u.generated_login,
        "full_name": u.get_full_name(),
        "email": u.email,
        "role": u.role,
        "role_display": u.get_role_display(),
        "position": u.position,
        "company": u.company_id,
        "company_name": u.company.name if u.company else None,
        "department_name": u.department.name if u.department else None,
        "is_active": u.is_active,
        "must_change_password": u.must_change_password,
        "last_login": u.last_login,
        "avatar": u.avatar.url if u.avatar else None,
    }


class PlatformUserViewSet(viewsets.ViewSet):
    permission_classes = [IsSuperAdmin]

    def _users(self):
        return User.objects.exclude(role=User.Role.SUPER_ADMIN).select_related("company", "department", "manager")

    def list(self, request):
        users = self._users().order_by("company__name", "role", "generated_login", "id")
        companies = Company.objects.order_by("name").values("id", "name", "is_active")
        return Response({"users": [_row(u) for u in users], "companies": list(companies)})

    def retrieve(self, request, pk=None):
        user = self._users().filter(pk=pk).first()
        if user is None:
            raise NotFound("Utilisateur introuvable.")
        data = UserSerializer(user, context={"request": request}).data
        data.update(
            company_name=user.company.name if user.company else None,
            manager_name=user.manager.get_full_name() if user.manager else None,
            manager_login=user.manager.generated_login if user.manager else None,
            last_login=user.last_login,
        )
        return Response(data)

    def _targets(self, request):
        """Comptes visés : toute la plateforme, ou une entreprise (`company`)."""
        qs = self._users()
        company_id = request.data.get("company")
        company = None
        if company_id not in (None, "", "all"):
            company = Company.objects.filter(pk=company_id).first()
            if company is None:
                raise ValidationError({"company": "Entreprise introuvable."})
            qs = qs.filter(company=company)
        return qs, company

    @staticmethod
    def _scope(company):
        return f"de « {company.name} »" if company else "de toute la plateforme"

    @action(detail=False, methods=["post"], url_path="set-active")
    @transaction.atomic
    def set_active(self, request):
        active = request.data.get("is_active")
        if not isinstance(active, bool):
            raise ValidationError({"is_active": "Indiquez true pour débloquer ou false pour bloquer."})
        qs, company = self._targets(request)
        targets = qs.exclude(is_active=active)
        count = targets.count()
        if count:
            ids = list(targets.values_list("id", flat=True))
            targets.update(is_active=active)
            if not active:
                revoke_sessions(ids)
            log_event(
                request.user,
                "user.unblocked" if active else "user.blocked",
                f"a {'débloqué' if active else 'bloqué'} {count} compte(s) {self._scope(company)} (liste des utilisateurs).",
                company=company,
            )
        return Response({"updated": count, "is_active": active})

    @action(detail=False, methods=["post"], url_path="force-reset")
    @transaction.atomic
    def force_reset(self, request):
        """Oblige chacun à choisir un nouveau mot de passe à sa prochaine
        connexion. Avec `replace_password`, le mot de passe actuel est aussi
        remplacé (par défaut 123456), pour pouvoir le communiquer."""
        replace = request.data.get("replace_password", False)
        if not isinstance(replace, bool):
            raise ValidationError({"replace_password": "Indiquez true ou false."})
        password = request.data.get("password") or DEFAULT_PASSWORD
        if replace:
            if not isinstance(password, str) or len(password) < 6:
                raise ValidationError({"password": "Le mot de passe doit contenir au moins 6 caractères."})
            if len(password) > 128 or any(ch.isspace() for ch in password):
                raise ValidationError({"password": "Le mot de passe ne doit pas contenir d'espace ni dépasser 128 caractères."})
        qs, company = self._targets(request)
        ids = list(qs.values_list("id", flat=True))
        if not ids:
            raise ValidationError({"detail": "Aucun compte à réinitialiser."})
        fields = {"must_change_password": True}
        if replace:
            probe = User(email="probe@example.invalid")
            probe.set_password(password)
            fields["password"] = probe.password
        User.objects.filter(id__in=ids).update(**fields)
        revoke_sessions(ids)
        if replace:
            PasswordResetRequest.objects.filter(user_id__in=ids, resolved=False).update(
                resolved=True, resolved_at=timezone.now(), resolved_by=request.user
            )
        log_event(
            request.user,
            "user.password_reset",
            f"a forcé la réinitialisation du mot de passe de {len(ids)} compte(s) {self._scope(company)}"
            f"{' (mot de passe remplacé : ' + ('par défaut' if password == DEFAULT_PASSWORD else 'personnalisé') + ')' if replace else ''}.",
            company=company,
        )
        return Response({"updated": len(ids), "replaced": replace, "password": password if replace else None})

    @action(detail=True, methods=["post"], url_path="toggle-active")
    def toggle_active(self, request, pk=None):
        user = self._users().filter(pk=pk).first()
        if user is None:
            raise NotFound("Utilisateur introuvable.")
        user.is_active = not user.is_active
        user.save(update_fields=["is_active"])
        log_event(
            request.user,
            "user.unblocked" if user.is_active else "user.blocked",
            f"a {'débloqué' if user.is_active else 'bloqué'} le compte {user.generated_login or user.email}.",
            company=user.company,
        )
        return Response(_row(user))

    @action(detail=True, methods=["post"], url_path="reset-password")
    def reset_password(self, request, pk=None):
        """Remet le mot de passe par défaut (123456) à un compte ; la personne
        devra le changer à sa prochaine connexion, ses sessions sont fermées."""
        user = self._users().filter(pk=pk).first()
        if user is None:
            raise NotFound("Utilisateur introuvable.")
        user.set_password(DEFAULT_PASSWORD)
        user.must_change_password = True
        user.save(update_fields=["password", "must_change_password"])
        revoke_sessions([user])
        log_event(
            request.user,
            "user.password_reset",
            f"a remis le mot de passe par défaut au compte {user.generated_login or user.email}.",
            company=user.company,
        )
        return Response(_row(user))

    def destroy(self, request, pk=None):
        """Suppression définitive d'un compte (jamais un Super Admin)."""
        from django.db.models.deletion import ProtectedError

        user = self._users().filter(pk=pk).first()
        if user is None:
            raise NotFound("Utilisateur introuvable.")
        label, company = user.generated_login or user.email, user.company
        name = user.get_full_name() or label
        try:
            with transaction.atomic():
                user.delete()
        except ProtectedError:
            raise ValidationError({"detail": (
                f"Le compte de {name} ne peut pas être supprimé : des données protégées y sont rattachées. "
                "Bloquez-le plutôt."
            )})
        log_event(request.user, "user.deleted", f"a supprimé le compte {label} ({name}).", company=company)
        return Response(status=204)
