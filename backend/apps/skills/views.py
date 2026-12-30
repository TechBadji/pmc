from django.db import transaction
from rest_framework import permissions, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from apps.core.audit import log_event
from apps.core.models import User
from apps.core.permissions import (
    CompanyScopedQuerySetMixin,
    IsSuperAdminOrCompanyAdminOrManager,
)

from .models import SkillItem, SkillMatrix
from .naming import norm_skill_name
from .serializers import SkillItemSerializer, SkillMatrixSerializer


class SkillMatrixViewSet(CompanyScopedQuerySetMixin, viewsets.ModelViewSet):
    queryset = SkillMatrix.objects.prefetch_related("items")
    serializer_class = SkillMatrixSerializer
    company_lookup = "company_id"
    filterset_fields = ["company", "type"]
    permission_classes = [permissions.IsAuthenticated]

    def get_permissions(self):
        if self.action in ("create", "update", "partial_update", "destroy"):
            return [IsSuperAdminOrCompanyAdminOrManager()]
        return [permissions.IsAuthenticated()]

    def perform_create(self, serializer):
        user = self.request.user
        if user.role == User.Role.SUPER_ADMIN:
            company_id = self.request.data.get("company")
            if not company_id:
                raise ValidationError({"company": "Champ requis pour le Super Admin."})
            matrix = serializer.save(company_id=company_id)
        else:
            matrix = serializer.save(company=user.company)
        log_event(
            user,
            "skillmatrix.created",
            f"a créé le référentiel « {matrix.name} » ({matrix.get_type_display()}).",
            company=matrix.company,
        )

    def perform_update(self, serializer):
        before = {"name": serializer.instance.name}
        matrix = serializer.save()
        if before["name"] != matrix.name:
            log_event(
                self.request.user,
                "skillmatrix.updated",
                f"a renommé le référentiel « {before['name']} » en « {matrix.name} ».",
                company=matrix.company,
            )

    def perform_destroy(self, instance):
        name, company = instance.name, instance.company
        instance.delete()
        log_event(
            self.request.user,
            "skillmatrix.deleted",
            f"a supprimé le référentiel « {name} ».",
            company=company,
        )


class SkillItemViewSet(CompanyScopedQuerySetMixin, viewsets.ModelViewSet):
    queryset = SkillItem.objects.select_related("matrix")
    serializer_class = SkillItemSerializer
    company_lookup = "matrix__company_id"
    filterset_fields = ["matrix"]
    permission_classes = [permissions.IsAuthenticated]

    def get_permissions(self):
        if self.action in ("create", "update", "partial_update", "destroy", "set_descriptors"):
            return [IsSuperAdminOrCompanyAdminOrManager()]
        return [permissions.IsAuthenticated()]

    def _same_name_items(self, item):
        """Les compétences de même nom et de même type (aptitude / attitude) dans la même entreprise."""
        key = norm_skill_name(item.name)
        siblings = SkillItem.objects.filter(
            matrix__company_id=item.matrix.company_id, matrix__type=item.matrix.type
        ).select_related("matrix")
        return [s for s in siblings if norm_skill_name(s.name) == key]

    @action(detail=True, methods=["post"], url_path="set-descriptors")
    def set_descriptors(self, request, pk=None):
        """Enregistre la grille 1 à 5 d'une compétence, et au besoin de toutes ses homonymes de l'entreprise."""
        item = self.get_object()
        serializer = self.get_serializer(item, data={"level_descriptors": request.data.get("level_descriptors")}, partial=True)
        serializer.is_valid(raise_exception=True)
        levels = serializer.validated_data["level_descriptors"]
        # Description détaillée de la compétence, facultative : absente = inchangée.
        description = request.data.get("description")
        if description is not None:
            if not isinstance(description, str):
                raise ValidationError({"description": "La description doit être un texte."})
            description = description.strip()
            if len(description) > 2000:
                raise ValidationError({"description": f"La description dépasse 2 000 caractères ({len(description)})."})
        targets = self._same_name_items(item) if request.data.get("apply_to_same_name") else [item]
        fields = ["level_descriptors"] + (["description"] if description is not None else [])
        with transaction.atomic():
            for target in targets:
                target.level_descriptors = levels
                if description is not None:
                    target.description = description
                target.save(update_fields=fields)
        verb = "a renseigné" if levels else "a retiré"
        log_event(
            request.user,
            "skillitem.descriptors",
            f"{verb} la grille des niveaux de « {item.name} » ({len(targets)} référentiel(s)).",
            company=item.matrix.company,
        )
        return Response({"updated": len(targets), "level_descriptors": levels, "description": targets[0].description})

    @action(detail=True, methods=["get"], url_path="descriptor-library")
    def descriptor_library(self, request, pk=None):
        """Grilles déjà rédigées pour une compétence de même nom, dans toutes les entreprises (super admin)."""
        if request.user.role != User.Role.SUPER_ADMIN:
            raise PermissionDenied("La bibliothèque des grilles est réservée au super admin.")
        item = self.get_object()
        key = norm_skill_name(item.name)
        grids = {}
        for other in SkillItem.objects.filter(matrix__type=item.matrix.type).exclude(level_descriptors=[]).select_related("matrix__company"):
            if norm_skill_name(other.name) != key or other.level_descriptors == item.level_descriptors:
                continue
            entry = grids.setdefault(tuple(other.level_descriptors), {"level_descriptors": other.level_descriptors, "companies": set()})
            entry["companies"].add(other.matrix.company.name)
        result = [{"level_descriptors": g["level_descriptors"], "companies": sorted(g["companies"])} for g in grids.values()]
        result.sort(key=lambda g: -len(g["companies"]))
        same = len(self._same_name_items(item))
        return Response({"grids": result, "same_name_count": same})

    def perform_create(self, serializer):
        item = serializer.save()
        log_event(
            self.request.user,
            "skillitem.created",
            f"a ajouté la compétence « {item.name} » au référentiel « {item.matrix.name} ».",
            company=item.matrix.company,
        )

    def perform_update(self, serializer):
        before_name = serializer.instance.name
        item = serializer.save()
        if before_name != item.name:
            log_event(
                self.request.user,
                "skillitem.updated",
                f"a renommé la compétence « {before_name} » en « {item.name} » ({item.matrix.name}).",
                company=item.matrix.company,
            )

    def perform_destroy(self, instance):
        name, matrix_name, company = instance.name, instance.matrix.name, instance.matrix.company
        instance.delete()
        log_event(
            self.request.user,
            "skillitem.deleted",
            f"a supprimé la compétence « {name} » du référentiel « {matrix_name} ».",
            company=company,
        )
