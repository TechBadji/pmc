"""Dynamique relationnelle du comité de direction.

Le comité réunit le ou les CEO de l'entreprise et ses directeurs « de premier
rang » — même définition que la planche « Tous les directeurs » : la ligne
dirigeante fixée par l'entreprise (`leadership_rank`) quand elle existe,
sinon les managers rattachés à un CEO ou qui dirigent une direction de tête.

Chaque membre qualifie ses relations avec les autres ; le CEO lit l'ensemble.
"""
from django.db import transaction
from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from apps.core.audit import log_event
from apps.core.models import Department, User

from .models import LeadershipRelationship, TeamRelationship

QUALITIES = {q for q, _ in TeamRelationship.Quality.choices}


def leadership_circle(company):
    """Membres du comité, CEO d'abord, puis directeurs dans l'ordre fixé."""
    users = User.objects.filter(company=company, is_active=True)
    ceos = list(users.filter(role=User.Role.COMPANY_ADMIN).order_by("id"))
    managers = users.filter(role=User.Role.MANAGER)
    ranked = list(managers.filter(leadership_rank__isnull=False).order_by("leadership_rank", "id"))
    if ranked:
        directors = ranked
    else:
        heads = set(
            Department.objects.filter(company=company, parent__isnull=True, manager__isnull=False)
            .values_list("manager_id", flat=True)
        )
        ceo_ids = {c.id for c in ceos}
        directors = [m for m in managers.order_by("id") if m.manager_id in ceo_ids or m.id in heads]
    return ceos + directors


def _member(u):
    return {
        "id": u.id,
        "full_name": u.get_full_name() or u.generated_login,
        "login": u.generated_login,
        "position": u.position,
        "role": u.role,
        "avatar": u.avatar.url if u.avatar else None,
    }


class LeadershipRelationshipViewSet(viewsets.ViewSet):
    """`GET /leadership-relationships/` : le comité, mes propres regards et,
    pour le CEO, tous les regards du comité. `POST` : pose ou change (ou
    retire, `quality` vide) mon regard sur un membre du comité."""

    permission_classes = [permissions.IsAuthenticated]

    def _circle(self, request):
        user = request.user
        if user.company_id is None or user.role not in (User.Role.COMPANY_ADMIN, User.Role.MANAGER):
            raise PermissionDenied("La dynamique du comité de direction est réservée au CEO et aux directeurs.")
        circle = leadership_circle(user.company)
        if user.id not in {m.id for m in circle}:
            raise PermissionDenied("Vous ne faites pas partie du comité de direction de votre entreprise.")
        return circle

    def list(self, request):
        circle = self._circle(request)
        ids = {m.id for m in circle}
        qs = LeadershipRelationship.objects.filter(company=request.user.company, rater_id__in=ids, to_user_id__in=ids)
        is_ceo = request.user.role == User.Role.COMPANY_ADMIN
        if not is_ceo:
            qs = qs.filter(rater=request.user)
        return Response({
            "members": [_member(m) for m in circle],
            "can_read_all": is_ceo,
            "ratings": [
                {"rater": r.rater_id, "to_user": r.to_user_id, "quality": r.quality, "updated_at": r.updated_at}
                for r in qs
            ],
        })

    @transaction.atomic
    def create(self, request):
        circle = self._circle(request)
        ids = {m.id for m in circle}
        try:
            to_id = int(request.data.get("to_user"))
        except (TypeError, ValueError):
            raise ValidationError({"to_user": "Choisissez la personne avec qui vous qualifiez votre relation."})
        if to_id == request.user.id:
            raise ValidationError({"to_user": "Une relation lie deux personnes : choisissez un autre membre du comité."})
        if to_id not in ids:
            raise ValidationError({"to_user": "Cette personne ne fait pas partie du comité de direction."})
        quality = request.data.get("quality") or ""
        target = next(m for m in circle if m.id == to_id)
        if quality == "":
            LeadershipRelationship.objects.filter(rater=request.user, to_user_id=to_id).delete()
            return Response(status=status.HTTP_204_NO_CONTENT)
        if quality not in QUALITIES:
            raise ValidationError({"quality": "Choisissez une qualité : excellente, correcte, difficile ou toxique."})
        rel, _ = LeadershipRelationship.objects.update_or_create(
            rater=request.user, to_user_id=to_id,
            defaults={"company": request.user.company, "quality": quality},
        )
        log_event(
            request.user, "leadership_relationship.saved",
            f"a qualifié sa relation avec {target.get_full_name() or target.generated_login} : « {rel.get_quality_display()} ».",
            company=request.user.company,
        )
        return Response({"rater": rel.rater_id, "to_user": rel.to_user_id, "quality": rel.quality, "updated_at": rel.updated_at})

    @action(detail=False, methods=["post"], url_path="reset")
    def reset(self, request):
        """Retire d'un coup tous mes regards, pour tout requalifier."""
        self._circle(request)
        deleted, _ = LeadershipRelationship.objects.filter(rater=request.user).delete()
        if deleted:
            log_event(
                request.user, "leadership_relationship.reset",
                f"a réinitialisé ses {deleted} relation(s) au comité de direction.",
                company=request.user.company,
            )
        return Response({"deleted": deleted})
