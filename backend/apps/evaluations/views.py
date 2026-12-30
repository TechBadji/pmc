import threading
from datetime import timedelta
from urllib.parse import quote

from django.db.models import ProtectedError, Q
from django.http import HttpResponse
from django.utils import timezone
from rest_framework import mixins, permissions, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from apps.core.audit import log_event
from apps.core.models import User
from apps.core.permissions import (
    CompanyScopedQuerySetMixin,
    IsSuperAdmin,
    IsCompanyAdminOrManager,
    IsSuperAdminOrCompanyAdmin,
)
from apps.core.serializer_fields import normalize_decimal
from apps.core.validators import require_same_company

from apps.core.scoping import managed_department_ids, readable_department_ids, viewing_peer

from . import feedback360_framework
from .feedback360_report import build_feedback_report, feedback_report_filename
from .feedforward_report import ReportError, build_global_report, build_individual_report, generate_archive, report_filename
from .models import (
    Feedback360,
    ReportArchive,
    Evaluation,
    EvaluationCampaign,
    EmployeeSelfAssessment,
    ManagerialSelfAssessment,
    ManagerialSynthesis,
    MonkeyManagementAssessment,
    PerformanceObjective,
    SkillNote,
    recompute_evaluation_scores,
)
from .serializers import (
    Feedback360Serializer,
    ReportArchiveSerializer,
    EvaluationCampaignSerializer,
    EvaluationSerializer,
    EvaluationWriteSerializer,
    EmployeeSelfAssessmentSerializer,
    ManagerialSelfAssessmentSerializer,
    ManagerialSynthesisSerializer,
    MonkeyManagementAssessmentSerializer,
    PerformanceObjectiveSerializer,
    SkillNoteSerializer,
)


class EvaluationCampaignViewSet(CompanyScopedQuerySetMixin, viewsets.ModelViewSet):
    """Campagnes d'évaluation : créées par le Company Admin (ou le Super
    Admin), valables pour tous les départements de l'entreprise. Les
    managers peuvent seulement les consulter, pour y rattacher les
    évaluations de leur équipe."""

    queryset = EvaluationCampaign.objects.select_related("company", "created_by")
    serializer_class = EvaluationCampaignSerializer
    company_lookup = "company_id"
    filterset_fields = ["company", "is_closed"]

    def get_permissions(self):
        if self.action in ("create", "update", "partial_update", "destroy", "close", "reopen"):
            return [IsSuperAdminOrCompanyAdmin()]
        return [permissions.IsAuthenticated()]

    def perform_create(self, serializer):
        user = self.request.user
        if user.role == user.Role.SUPER_ADMIN:
            company_id = self.request.data.get("company")
            campaign = serializer.save(company_id=company_id, created_by=user)
        else:
            campaign = serializer.save(company=user.company, created_by=user)
        log_event(
            user,
            "campaign.created",
            f"a créé la campagne « {campaign.name} ».",
            company=campaign.company,
        )

    def perform_update(self, serializer):
        before = {"name": serializer.instance.name, "start_date": serializer.instance.start_date, "end_date": serializer.instance.end_date}
        campaign = serializer.save()
        changed = [
            field for field, old in before.items() if old != getattr(campaign, field)
        ]
        if changed:
            log_event(
                self.request.user,
                "campaign.updated",
                f"a modifié la campagne « {campaign.name} » ({', '.join(changed)}).",
                company=campaign.company,
            )

    def perform_destroy(self, instance):
        # Evaluation.campaign est en PROTECT (garde-fou volontaire) : on
        # transforme le ProtectedError brut en erreur de validation lisible
        # plutôt que de laisser remonter un 500.
        name, company = instance.name, instance.company
        try:
            instance.delete()
        except ProtectedError:
            raise ValidationError(
                {"detail": "Impossible de supprimer une campagne qui contient déjà des évaluations."}
            )
        log_event(
            self.request.user,
            "campaign.deleted",
            f"a supprimé la campagne « {name} ».",
            company=company,
        )

    @action(detail=True, methods=["post"], url_path="close")
    def close(self, request, pk=None):
        campaign = self.get_object()
        campaign.is_closed = True
        campaign.closed_on = timezone.localdate()
        campaign.save(update_fields=["is_closed", "closed_on"])
        log_event(
            request.user,
            "campaign.closed",
            f"a clôturé la campagne « {campaign.name} ».",
            company=campaign.company,
        )
        return Response(self.get_serializer(campaign).data)

    @action(detail=True, methods=["post"], url_path="reopen")
    def reopen(self, request, pk=None):
        campaign = self.get_object()
        campaign.is_closed = False
        campaign.closed_on = None
        campaign.save(update_fields=["is_closed", "closed_on"])
        log_event(
            request.user,
            "campaign.reopened",
            f"a rouvert la campagne « {campaign.name} ».",
            company=campaign.company,
        )
        return Response(self.get_serializer(campaign).data)


def check_manager_can_change(actor, instance, verb):
    """Le CEO modifie ou supprime toute évaluation de son entreprise (le queryset l'y limite) ;
    un manager, seulement celles des personnes qu'il encadre — jamais la sienne,
    ni dans une campagne clôturée. Vaut aussi pour les lignes d'objectifs rattachées
    à une évaluation, qui en changent l'Altitude."""
    if instance is None or actor.role != User.Role.MANAGER:
        return
    if instance.user_id == actor.id:
        raise PermissionDenied(f"Vous ne pouvez pas {verb} votre propre évaluation : demandez-le à votre CEO.")
    if not instance.user.department_id or instance.user.department_id not in set(managed_department_ids(actor)):
        raise PermissionDenied(f"Vous ne pouvez {verb} que les évaluations des personnes que vous encadrez.")
    if instance.campaign.is_closed:
        raise PermissionDenied(f"La campagne « {instance.campaign.name} » est clôturée : seul le CEO peut encore {verb} cette évaluation.")


def check_manager_campaign_open(actor, *campaigns):
    """Une campagne clôturée est figée pour un manager, lignes d'équipe comprises ; le CEO garde la main."""
    if actor.role != User.Role.MANAGER:
        return
    for campaign in campaigns:
        if campaign is not None and campaign.is_closed:
            raise PermissionDenied(f"La campagne « {campaign.name} » est clôturée : seul le CEO peut encore modifier ses objectifs.")


class EvaluationViewSet(CompanyScopedQuerySetMixin, viewsets.ModelViewSet):
    # `user__department` est indispensable : le serializer expose le nom du
    # département, qui déclenchait sinon une requête par évaluation.
    queryset = Evaluation.objects.select_related(
        "user", "user__department", "evaluator", "campaign"
    ).prefetch_related("skill_scores__skill_item__matrix")
    company_lookup = "user__company_id"
    filterset_fields = ["user", "campaign", "user__role"]

    def get_serializer_class(self):
        if self.action in ("create", "update", "partial_update"):
            return EvaluationWriteSerializer
        return EvaluationSerializer

    def get_permissions(self):
        if self.action in ("create", "update", "partial_update", "destroy"):
            return [IsCompanyAdminOrManager()]
        return [permissions.IsAuthenticated()]

    def get_queryset(self):
        qs = super().get_queryset()
        user = self.request.user
        if user.role == user.Role.MEMBER:
            qs = qs.filter(user=user)
        elif user.role == user.Role.MANAGER:
            # Un manager ne voit que les évaluations de son équipe (+ les siennes).
            own = qs.filter(user=user)
            qs = qs.filter(user__department_id__in=readable_department_ids(self.request, ("ID3A", "EVALUATIONS")))
            if not viewing_peer(self.request, ("ID3A", "EVALUATIONS")):
                qs = qs | own
        return qs.distinct()

    def perform_create(self, serializer):
        evaluation = serializer.save()
        log_event(
            self.request.user,
            "evaluation.created",
            f"a créé l'évaluation de {evaluation.user.get_full_name()} ({evaluation.campaign.name}).",
            company=evaluation.user.company,
        )

    def perform_update(self, serializer):
        check_manager_can_change(self.request.user, serializer.instance, "modifier")
        evaluation = serializer.save()
        log_event(
            self.request.user,
            "evaluation.updated",
            f"a modifié l'évaluation de {evaluation.user.get_full_name()} ({evaluation.campaign.name}).",
            company=evaluation.user.company,
        )

    def perform_destroy(self, instance):
        check_manager_can_change(self.request.user, instance, "supprimer")
        user_name, campaign_name, company = instance.user.get_full_name(), instance.campaign.name, instance.user.company
        instance.delete()
        log_event(
            self.request.user,
            "evaluation.deleted",
            f"a supprimé l'évaluation de {user_name} ({campaign_name}).",
            company=company,
        )


class SkillNoteViewSet(CompanyScopedQuerySetMixin, viewsets.ModelViewSet):
    """Fiche "Forces & Faiblesses" (Hard/Soft Skills) — rattachée à une
    évaluation précise (donc à sa campagne) plutôt qu'au seul collaborateur,
    pour conserver un historique par période. Mêmes règles de visibilité
    que les évaluations : un manager ne voit/édite que sa propre équipe
    (+ lui-même), un membre ne voit que la sienne."""

    queryset = SkillNote.objects.select_related("evaluation__user")
    serializer_class = SkillNoteSerializer
    company_lookup = "evaluation__user__company_id"
    filterset_fields = ["evaluation"]

    def get_permissions(self):
        if self.action in ("create", "update", "partial_update", "destroy", "bulk_save"):
            return [IsCompanyAdminOrManager()]
        return [permissions.IsAuthenticated()]

    def get_queryset(self):
        qs = super().get_queryset()
        user = self.request.user
        if user.role == user.Role.MEMBER:
            qs = qs.filter(evaluation__user=user)
        elif user.role == user.Role.MANAGER:
            own = qs.filter(evaluation__user=user)
            qs = qs.filter(evaluation__user__department_id__in=readable_department_ids(self.request, ("ID3A", "EVALUATIONS")))
            if not viewing_peer(self.request, ("ID3A", "EVALUATIONS")):
                qs = qs | own
        return qs.distinct()

    @action(detail=False, methods=["post"], url_path="bulk-save")
    def bulk_save(self, request):
        """Remplace en une fois les 20 lignes (4 catégories × 5) de la fiche
        d'une évaluation — même logique que les autres fiches "tout ou rien"
        de l'app (scores de compétences, critères de cohésion)."""
        evaluation_id = request.data.get("evaluation")
        notes = request.data.get("notes", [])
        try:
            evaluation = Evaluation.objects.select_related("user", "user__department").get(pk=evaluation_id)
        except (Evaluation.DoesNotExist, TypeError, ValueError):
            raise ValidationError({"evaluation": "Évaluation introuvable : elle a peut-être été supprimée. Actualisez la page puis réessayez."})
        require_same_company(request.user, target_user=evaluation.user)

        actor = request.user
        target_user = evaluation.user
        if actor.role == actor.Role.MANAGER and target_user.department_id and target_user.department.manager_id != actor.id and target_user.id != actor.id:
            raise ValidationError({"evaluation": "Ce collaborateur ne fait pas partie de votre équipe."})

        if not isinstance(notes, list):
            raise ValidationError({"notes": "Les lignes Forces & Faiblesses doivent être envoyées sous forme de liste."})
        section = {
            "SOFT_STRENGTH": "Forces — Soft Skills", "SOFT_WEAKNESS": "Faiblesses — Soft Skills",
            "HARD_STRENGTH": "Forces — Hard Skills", "HARD_WEAKNESS": "Faiblesses — Hard Skills",
        }
        valid_categories = {c.value for c in SkillNote.Category}
        cleaned = []
        for n in notes:
            if not isinstance(n, dict) or n.get("category") not in valid_categories:
                continue
            order = n.get("order")
            if not isinstance(order, int) or not (1 <= order <= 10):
                continue
            where = f"{section[n['category']]}, ligne {order}"
            if len(n.get("text") or "") > 255:
                raise ValidationError({"notes": f"{where} : le texte dépasse 255 caractères. Raccourcissez-le."})
            score = n.get("score")
            if score not in (None, ""):
                try:
                    # La virgule décimale passe ici comme ailleurs.
                    score = float(normalize_decimal(score))
                except (TypeError, ValueError):
                    raise ValidationError({"notes": f"{where} : l'indice « {score} » n'est pas un nombre. Saisissez une valeur entre 1 et 5, par exemple 3,5."})
                if not 1 <= score <= 5:
                    raise ValidationError({"notes": f"{where} : l'indice doit être compris entre 1 et 5 (vous avez saisi {score:g})."})
                # La colonne ne garde qu'une décimale : on arrondit ici
                # plutôt que de laisser le SGBD le faire en silence.
                score = round(score, 1)
            else:
                score = None
            cleaned.append(
                SkillNote(
                    evaluation=evaluation,
                    category=n["category"],
                    order=order,
                    text=(n.get("text") or "")[:255],
                    score=score,
                )
            )

        SkillNote.objects.filter(evaluation=evaluation).delete()
        SkillNote.objects.bulk_create(cleaned)
        log_event(
            actor,
            "skillnote.bulk_saved",
            f"a mis à jour la fiche Forces & Faiblesses de {target_user.get_full_name()} ({evaluation.campaign.name}).",
            company=target_user.company,
        )
        return Response(SkillNoteSerializer(SkillNote.objects.filter(evaluation=evaluation), many=True).data)


class ManagerialSelfAssessmentViewSet(CompanyScopedQuerySetMixin, viewsets.ModelViewSet):
    """Auto-évaluation managériale : chacun n'édite que la sienne — ni un
    Company Admin ni un Manager ne notent quelqu'un d'autre ici, `serializer.
    create()` force `user` au collaborateur connecté quoi qu'il arrive.

    En lecture, le CODIR (Company Admin) voit les fiches de tous les
    managers de son entreprise, pour pouvoir suivre leur auto-évaluation —
    un manager, lui, ne voit toujours que la sienne. La restriction en
    écriture (`update`/`partial_update`/`destroy` bornés à `user=request.
    user` ci-dessous, quel que soit le rôle) est ce qui empêche le CODIR de
    modifier la fiche d'un manager sous prétexte qu'il peut désormais la lire."""

    queryset = ManagerialSelfAssessment.objects.select_related("user", "campaign")
    serializer_class = ManagerialSelfAssessmentSerializer
    company_lookup = "user__company_id"
    filterset_fields = ["campaign", "category", "user"]

    def get_permissions(self):
        # Chacun ne remplit que sa propre fiche (le serializer force `user` et
        # `get_queryset` borne la modification à ses lignes) : tout rôle peut
        # donc écrire, un collaborateur comme un manager.
        return [permissions.IsAuthenticated()]

    def get_queryset(self):
        qs = super().get_queryset()
        user = self.request.user
        if self.action in ("list", "retrieve") and user.role == user.Role.COMPANY_ADMIN:
            return qs
        return qs.filter(user=user)

    def perform_create(self, serializer):
        assessment = serializer.save()
        log_event(
            self.request.user,
            "managerial_self_assessment.saved",
            f"a enregistré son auto-évaluation « {assessment.get_category_display()} » ({assessment.campaign.name}).",
            company=self.request.user.company,
        )

    def perform_update(self, serializer):
        assessment = serializer.save()
        log_event(
            self.request.user,
            "managerial_self_assessment.saved",
            f"a mis à jour son auto-évaluation « {assessment.get_category_display()} » ({assessment.campaign.name}).",
            company=self.request.user.company,
        )


def self_assessment_items(user):
    """Compétences sur lesquelles un collaborateur s'auto-évalue : référentiel de son
    poste, à défaut celui de son département (même règle que le formulaire d'évaluation)."""
    from apps.skills.models import SkillMatrix

    items = []
    for kind in ("HARD", "SOFT"):
        matrices = SkillMatrix.objects.filter(company_id=user.company_id, type=kind)
        matrix = matrices.filter(name=user.position).first() if user.position else None
        if matrix is None and user.department_id:
            matrix = matrices.filter(department_id=user.department_id).first()
        if matrix is not None:
            items.extend(matrix.items.all())
    return items


class EmployeeSelfAssessmentViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin,
                                    mixins.UpdateModelMixin, viewsets.GenericViewSet):
    """Auto-évaluation du collaborateur. Chacun n'écrit que la sienne ; en
    lecture, le manager voit celles de son périmètre (pour l'entretien), le CEO
    celles de son entreprise."""

    serializer_class = EmployeeSelfAssessmentSerializer
    permission_classes = [permissions.IsAuthenticated]
    filterset_fields = ["campaign", "user"]

    def get_queryset(self):
        qs = EmployeeSelfAssessment.objects.select_related("user", "campaign").order_by("-campaign__start_date", "user__last_name", "id")
        user = self.request.user
        if self.action not in ("list", "retrieve"):
            return qs.filter(user=user)
        # Un brouillon n'appartient qu'à son auteur : les autres ne lisent qu'une auto-évaluation soumise.
        own = Q(user=user)
        submitted = Q(submitted_at__isnull=False)
        if user.role == user.Role.SUPER_ADMIN:
            return qs.filter(own | submitted)
        qs = qs.filter(user__company_id=user.company_id)
        if user.role == user.Role.COMPANY_ADMIN:
            return qs.filter(own | submitted)
        if user.role == user.Role.MANAGER:
            # Seules les équipes qu'il encadre : l'accès à une direction paire ne couvre pas les auto-évaluations.
            return qs.filter(own | (submitted & Q(user__department_id__in=managed_department_ids(user)))).distinct()
        return qs.filter(own)

    def perform_create(self, serializer):
        campaign = serializer.validated_data["campaign"]
        if EmployeeSelfAssessment.objects.filter(user=self.request.user, campaign=campaign).exists():
            raise ValidationError({"campaign": f"Vous avez déjà une auto-évaluation pour « {campaign.name} » : rouvrez-la pour la compléter."})
        item = serializer.save(user=self.request.user)
        log_event(self.request.user, "self_assessment.saved", f"a commencé son auto-évaluation ({item.campaign.name}).", company=self.request.user.company)

    @action(detail=True, methods=["post"])
    def submit(self, request, pk=None):
        item = self.get_object()
        if item.submitted_at:
            raise ValidationError("Votre auto-évaluation a déjà été soumise.")
        if item.campaign.is_closed:
            raise ValidationError(f"La campagne « {item.campaign.name} » est clôturée : la soumission n'est plus possible.")
        missing = [it.name for it in self_assessment_items(item.user) if str(it.id) not in (item.skill_scores or {})]
        if missing:
            listed = ", ".join(missing[:5]) + (f" et {len(missing) - 5} autre(s)" if len(missing) > 5 else "")
            raise ValidationError(f"Donnez-vous une note sur chaque compétence avant de soumettre. Il manque : {listed}.")
        rates = [label for label, v in (("objectifs business", item.business_score), ("objectifs people", item.people_score)) if v is None]
        if rates:
            raise ValidationError(f"Indiquez le taux d'atteinte de vos {' et de vos '.join(rates)} (en %) avant de soumettre.")
        if not item.skill_scores:
            raise ValidationError("Aucun référentiel n'est rattaché à votre poste : prévenez votre manager ou les RH avant de soumettre.")
        item.submitted_at = timezone.now()
        item.save(update_fields=["submitted_at", "updated_at"])
        log_event(request.user, "self_assessment.submitted", f"a soumis son auto-évaluation ({item.campaign.name}) à son manager.", company=request.user.company)
        return Response(self.get_serializer(item).data)

    @action(detail=True, methods=["post"])
    def reopen(self, request, pk=None):
        """Seul le collaborateur rouvre sa propre auto-évaluation (get_queryset borne l'écriture à ses lignes)."""
        item = self.get_object()
        if not item.submitted_at:
            raise ValidationError("Votre auto-évaluation n'est pas soumise : elle est déjà modifiable.")
        if item.campaign.is_closed:
            raise ValidationError(f"La campagne « {item.campaign.name} » est clôturée : l'auto-évaluation ne peut plus être rouverte.")
        item.submitted_at = None
        item.save(update_fields=["submitted_at", "updated_at"])
        log_event(request.user, "self_assessment.reopened", f"a rouvert son auto-évaluation ({item.campaign.name}) pour la modifier.", company=request.user.company)
        return Response(self.get_serializer(item).data)


class ManagerialSynthesisViewSet(CompanyScopedQuerySetMixin, viewsets.ModelViewSet):
    """Compétences clés / axes d'amélioration de la synthèse — même portée
    que l'auto-évaluation managériale : le CODIR voit celles de tous les
    managers de son entreprise, chacun n'édite que la sienne."""

    queryset = ManagerialSynthesis.objects.select_related("user", "campaign")
    serializer_class = ManagerialSynthesisSerializer
    company_lookup = "user__company_id"
    filterset_fields = ["campaign", "user"]

    def get_permissions(self):
        # Chacun ne remplit que sa propre fiche (le serializer force `user` et
        # `get_queryset` borne la modification à ses lignes) : tout rôle peut
        # donc écrire, un collaborateur comme un manager.
        return [permissions.IsAuthenticated()]

    def get_queryset(self):
        qs = super().get_queryset()
        user = self.request.user
        if self.action in ("list", "retrieve") and user.role == user.Role.COMPANY_ADMIN:
            return qs
        return qs.filter(user=user)

    def perform_create(self, serializer):
        synthesis = serializer.save()
        log_event(
            self.request.user,
            "managerial_synthesis.saved",
            f"a enregistré sa synthèse d'auto-évaluation managériale ({synthesis.campaign.name}).",
            company=self.request.user.company,
        )

    def perform_update(self, serializer):
        synthesis = serializer.save()
        log_event(
            self.request.user,
            "managerial_synthesis.saved",
            f"a mis à jour sa synthèse d'auto-évaluation managériale ({synthesis.campaign.name}).",
            company=self.request.user.company,
        )


class MonkeyManagementAssessmentViewSet(CompanyScopedQuerySetMixin, viewsets.ModelViewSet):
    """Auto-diagnostic Monkey Management : même portée que l'auto-évaluation
    managériale — le CODIR voit celui de tous les managers de son
    entreprise, chacun n'édite que le sien."""

    queryset = MonkeyManagementAssessment.objects.select_related("user", "campaign")
    serializer_class = MonkeyManagementAssessmentSerializer
    company_lookup = "user__company_id"
    filterset_fields = ["campaign", "user"]

    def get_permissions(self):
        # Chacun ne remplit que sa propre fiche (le serializer force `user` et
        # `get_queryset` borne la modification à ses lignes) : tout rôle peut
        # donc écrire, un collaborateur comme un manager.
        return [permissions.IsAuthenticated()]

    def get_queryset(self):
        qs = super().get_queryset()
        user = self.request.user
        if self.action in ("list", "retrieve") and user.role == user.Role.COMPANY_ADMIN:
            return qs
        return qs.filter(user=user)

    def perform_create(self, serializer):
        assessment = serializer.save()
        log_event(
            self.request.user,
            "monkey_management_assessment.saved",
            f"a enregistré son auto-diagnostic Monkey Management ({assessment.campaign.name}).",
            company=self.request.user.company,
        )

    def perform_update(self, serializer):
        assessment = serializer.save()
        log_event(
            self.request.user,
            "monkey_management_assessment.saved",
            f"a mis à jour son auto-diagnostic Monkey Management ({assessment.campaign.name}).",
            company=self.request.user.company,
        )


class PerformanceObjectiveViewSet(CompanyScopedQuerySetMixin, viewsets.ModelViewSet):
    """Lignes de la fiche annuelle — d'un employé ou d'une équipe.

    La portée suit celle des évaluations : un manager ne voit que son périmètre,
    un membre que sa propre fiche. Les lignes d'équipe se filtrent, elles, sur
    les départements qu'il encadre.
    """

    queryset = PerformanceObjective.objects.select_related("evaluation__user", "team", "campaign")
    serializer_class = PerformanceObjectiveSerializer
    company_lookup = "campaign__company_id"
    filterset_fields = ["evaluation", "team", "campaign", "category"]

    def get_permissions(self):
        if self.action in ("create", "update", "partial_update", "destroy"):
            return [IsCompanyAdminOrManager()]
        return [permissions.IsAuthenticated()]

    def get_queryset(self):
        # `company_lookup` ne couvre pas les lignes d'un employé, dont la
        # campagne est portée par l'évaluation : on borne donc à la main.
        qs = PerformanceObjective.objects.select_related("evaluation__user", "team", "campaign")
        user = self.request.user
        if user.role == user.Role.SUPER_ADMIN:
            return qs
        qs = qs.filter(
            Q(evaluation__user__company_id=user.company_id) | Q(team__company_id=user.company_id)
        )
        if user.role == user.Role.MANAGER:
            scope = readable_department_ids(self.request, ("ID3A", "EVALUATIONS"))
            cond = Q(evaluation__user__department_id__in=scope) | Q(team_id__in=scope)
            if not viewing_peer(self.request, ("ID3A", "EVALUATIONS")):
                cond |= Q(evaluation__user=user)
            qs = qs.filter(cond)
        elif user.role == user.Role.MEMBER:
            # Sa fiche, plus celle de sa direction (lecture seule) : la vue
            # « Objectifs équipe » a un sens pour lui aussi.
            own = Q(evaluation__user=user)
            # Sans direction, `team_id=None` filtrerait « équipe IS NULL », soit
            # toutes les lignes d'employés : on n'ajoute l'équipe que si elle existe.
            if user.department_id:
                own |= Q(team_id=user.department_id)
            qs = qs.filter(own)
        return qs.distinct()

    def perform_create(self, serializer):
        check_manager_can_change(self.request.user, serializer.validated_data.get("evaluation"), "modifier")
        check_manager_campaign_open(self.request.user, serializer.validated_data.get("campaign"))
        super().perform_create(serializer)

    def perform_update(self, serializer):
        check_manager_can_change(self.request.user, serializer.instance.evaluation, "modifier")
        if "evaluation" in serializer.validated_data:
            check_manager_can_change(self.request.user, serializer.validated_data["evaluation"], "modifier")
        check_manager_campaign_open(self.request.user, serializer.instance.campaign, serializer.validated_data.get("campaign"))
        super().perform_update(serializer)

    def perform_destroy(self, instance):
        """Retirer une ligne change la moyenne : le report vaut aussi à la
        suppression, sans quoi l'Altitude garderait la trace d'un objectif
        effacé."""
        evaluation = instance.evaluation
        check_manager_can_change(self.request.user, evaluation, "modifier")
        check_manager_campaign_open(self.request.user, instance.campaign)
        super().perform_destroy(instance)
        if evaluation is not None:
            recompute_evaluation_scores(evaluation)


class Feedback360ViewSet(viewsets.ModelViewSet):
    """Avis 360° : chacun ne lit, ne modifie et ne supprime que ceux qu'il a
    donnés. Ce que l'on reçoit ne se lit que via `received` : un Feedback y
    est agrégé par relation, sans jamais nommer l'auteur ; un Feedforward y est
    signé, puisqu'il s'adresse à la personne et l'engage à ses côtés."""

    serializer_class = Feedback360Serializer
    permission_classes = [permissions.IsAuthenticated]
    filterset_fields = ["campaign", "kind", "subject"]
    MIN_GROUP = 2  # pairs et collaborateurs directs : publiés à partir de deux avis

    def get_queryset(self):
        return Feedback360.objects.filter(author=self.request.user).select_related("subject").order_by("-updated_at")

    @staticmethod
    def _relation(author, subject):
        if author.id == subject.id:
            return Feedback360.Relation.SELF
        if subject.manager_id == author.id or (
            subject.department_id and subject.department.manager_id == author.id
        ):
            return Feedback360.Relation.MANAGER
        if author.manager_id == subject.id:
            return Feedback360.Relation.REPORT
        return Feedback360.Relation.PEER

    def perform_create(self, serializer):
        user = self.request.user
        subject = serializer.validated_data["subject"]
        serializer.save(author=user, company=user.company, relation=self._relation(user, subject))

    def perform_update(self, serializer):
        user = self.request.user
        subject = serializer.validated_data.get("subject", serializer.instance.subject)
        serializer.save(relation=self._relation(user, subject))

    @action(detail=False, methods=["get"], url_path="report")
    def report(self, request):
        """Rapport PDF du 360° Feedforward, pour le seul dirigeant :
        `scope=global` (synthèse de l'organisation) ou `scope=individual`
        avec `subject` (Round 1 d'une personne). Rien n'est écrit en base."""
        user = request.user
        if user.role != user.Role.COMPANY_ADMIN:
            raise PermissionDenied("Les rapports du 360° Feedforward sont réservés au dirigeant de l'entreprise.")
        campaign = EvaluationCampaign.objects.filter(pk=request.query_params.get("campaign"), company_id=user.company_id).first()
        if campaign is None:
            raise ValidationError({"campaign": "Choisissez une campagne de votre entreprise."})
        scope = request.query_params.get("scope")
        prepared_for = f"{user.get_full_name()}{', ' + user.position if user.position else ''}"
        subject = None
        try:
            if scope == "global":
                pdf = build_global_report(user.company, campaign, prepared_for)
            elif scope == "individual":
                subject = User.objects.filter(pk=request.query_params.get("subject"), company_id=user.company_id).select_related("department").first()
                if subject is None:
                    raise ValidationError({"subject": "Choisissez la personne dont vous voulez le rapport individuel."})
                pdf = build_individual_report(user.company, campaign, subject, prepared_for)
            else:
                raise ValidationError({"scope": "Type de rapport inconnu : global ou individuel."})
        except ReportError as error:
            raise ValidationError({"detail": str(error)})
        filename = report_filename(user.company, campaign, subject)
        log_event(
            user,
            "feedforward.report",
            f"a généré le rapport {'individuel de ' + subject.get_full_name() if subject else 'global'} du 360° Feedforward ({campaign.name}).",
            company=user.company,
        )
        response = HttpResponse(pdf, content_type="application/pdf")
        response["Content-Disposition"] = f"attachment; filename=\"{filename}\"; filename*=UTF-8''{quote(filename)}"
        response["Access-Control-Expose-Headers"] = "Content-Disposition"
        return response

    @action(detail=False, methods=["get"], url_path="received")
    def received(self, request):
        """Avis reçus par une personne (soi par défaut) sur une campagne, par
        relation. Les groupes de pairs et de collaborateurs directs ne sont
        publiés qu'à partir de MIN_GROUP avis : en dessous, on ne dit que leur
        effectif, pour que personne ne soit reconnaissable."""
        user = request.user
        campaign = EvaluationCampaign.objects.filter(
            pk=request.query_params.get("campaign"), company_id=user.company_id
        ).first()
        if campaign is None:
            raise ValidationError({"campaign": "Choisissez une campagne."})
        kind = request.query_params.get("kind")
        if kind not in Feedback360.Kind.values:
            raise ValidationError({"kind": "Type d'avis inconnu."})
        subject = self._readable_subject(request)
        rows = list(Feedback360.objects.filter(subject=subject, campaign=campaign, kind=kind).select_related("author"))
        if kind == Feedback360.Kind.FORWARD:
            # Seuls les avis saisis d'après le guide sont rendus : ceux d'avant
            # (commencer / arrêter / continuer) avaient été donnés sous anonymat.
            own = next((r for r in rows if r.author_id == subject.id and r.answers), None)
            return Response({
                "subject": subject.id,
                "subject_name": subject.get_full_name(),
                "round1": [
                    {
                        "author": r.author_id,
                        "author_name": r.author.get_full_name(),
                        "author_position": r.author.position,
                        "author_avatar": r.author.avatar.url if r.author.avatar else None,
                        "relation": r.relation,
                        "answers": r.answers,
                        "updated_at": r.updated_at,
                    }
                    for r in sorted(rows, key=lambda r: r.author.get_full_name())
                    if r.author_id != subject.id and r.answers
                ],
                "round2": own.answers if own else None,
            })
        framework = feedback360_framework.for_company(user.company).for_subject(subject)
        return Response({"subject": subject.id, "subject_name": subject.get_full_name(), "framework": framework.key,
                         "framework_detail": framework.as_json(),
                         "groups": feedback_groups(rows, self.MIN_GROUP, framework)})

    def _readable_subject(self, request):
        """La personne dont on lit les avis reçus : soi, ou pour le dirigeant
        toute personne de l'entreprise, pour un manager les membres de ses équipes."""
        user = request.user
        subject_id = request.query_params.get("subject") or user.id
        subject = User.objects.filter(pk=subject_id, company_id=user.company_id).select_related("department").first()
        if subject is None:
            raise ValidationError({"subject": "Personne introuvable."})
        if subject.id != user.id:
            allowed = user.role == user.Role.COMPANY_ADMIN or (
                user.role == user.Role.MANAGER
                and (subject.manager_id == user.id or subject.department_id in managed_department_ids(user))
            )
            if not allowed:
                raise PermissionDenied("Vous ne pouvez consulter que vos propres avis reçus.")
        return subject

    @action(detail=False, methods=["get"], url_path="framework")
    def framework(self, request):
        """Le questionnaire du 360° Feedback : familles, comportements, échelle, questions ouvertes."""
        framework = feedback360_framework.for_company(request.user.company)
        subject_id = request.query_params.get("subject")
        if subject_id:
            subject = User.objects.filter(pk=subject_id, company_id=request.user.company_id).first()
            if subject is None:
                raise ValidationError({"subject": "Cette personne n'appartient pas à votre entreprise."})
            framework = framework.for_subject(subject)
        return Response(framework.as_json())

    @action(detail=False, methods=["get"], url_path="feedback-report")
    def feedback_report(self, request):
        """Rapport PDF individuel du 360° Feedback : lisible par la personne
        elle-même, son manager et le dirigeant (mêmes droits que `received`)."""
        user = request.user
        campaign = EvaluationCampaign.objects.filter(pk=request.query_params.get("campaign"), company_id=user.company_id).first()
        if campaign is None:
            raise ValidationError({"campaign": "Choisissez une campagne de votre entreprise."})
        subject = self._readable_subject(request)
        rows = list(Feedback360.objects.filter(subject=subject, campaign=campaign, kind=Feedback360.Kind.FEEDBACK))
        framework = feedback360_framework.for_company(user.company).for_subject(subject)
        try:
            # Campagnes précédentes de l'entreprise (les quatre dernières), pour la page « Évolution ».
            history = []
            previous = EvaluationCampaign.objects.filter(company_id=user.company_id, start_date__lt=campaign.start_date).order_by("-start_date")[:4]
            for past in reversed(list(previous)):
                past_rows = list(Feedback360.objects.filter(subject=subject, campaign=past, kind=Feedback360.Kind.FEEDBACK))
                if past_rows:
                    past_groups = feedback_groups(past_rows, self.MIN_GROUP, framework)
                    if past_groups:
                        history.append((past.name, past_groups))
            current = feedback_groups(rows, self.MIN_GROUP, framework)
            pdf = build_feedback_report(user.company, campaign, subject, current, history, framework=framework)
        except ReportError as error:
            raise ValidationError({"detail": str(error)})
        filename = feedback_report_filename(user.company, campaign, subject)
        log_event(user, "feedback360.report", f"a généré le rapport 360° Feedback de {subject.get_full_name()} ({campaign.name}).", company=user.company)
        response = HttpResponse(pdf, content_type="application/pdf")
        response["Content-Disposition"] = f"attachment; filename=\"{filename}\"; filename*=UTF-8''{quote(filename)}"
        response["Access-Control-Expose-Headers"] = "Content-Disposition"
        return response


RELATION_ORDER = [Feedback360.Relation.SELF, Feedback360.Relation.REPORT, Feedback360.Relation.PEER, Feedback360.Relation.MANAGER]


def feedback_groups(rows, min_group, framework=feedback360_framework.V2):
    """Avis 360° Feedback agrégés par relation. Pairs et collaborateurs directs
    ne sont publiés qu'à partir de `min_group` avis : en dessous, seul leur
    effectif est dit. Seuls les avis saisis avec `framework` (le référentiel
    de l'entreprise) sont pris en compte."""
    rows = [r for r in rows if framework.owns(r)]
    groups = []
    for rel in RELATION_ORDER:
        rs = [r for r in rows if r.relation == rel]
        if not rs:
            continue
        threshold = 1 if rel in (Feedback360.Relation.SELF, Feedback360.Relation.MANAGER) else min_group
        published = len(rs) >= threshold
        group = {"relation": rel, "count": len(rs), "published": published}
        if published:
            group.update(framework.aggregate(rs, threshold))
            comments = [framework.comments(r) for r in sorted(rs, key=lambda r: r.updated_at)]
            group["comments"] = [c for c in comments if any(c.values())]
        groups.append(group)
    return groups


class ReportArchiveViewSet(mixins.ListModelMixin, mixins.CreateModelMixin, mixins.DestroyModelMixin, viewsets.GenericViewSet):
    """Archives de rapports PDF (360° Feedforward : rapport global et tous les
    rapports individuels d'une campagne), pour le seul super administrateur.

    La création rend la main tout de suite : l'archive se construit dans un
    fil d'exécution à part, et la liste en donne l'état (en cours, prête,
    échec). Le téléchargement passe par `download`, jamais par une adresse
    publique."""

    serializer_class = ReportArchiveSerializer
    permission_classes = [IsSuperAdmin]
    queryset = ReportArchive.objects.select_related("company", "campaign", "created_by").defer("content")
    filterset_fields = ["company", "campaign", "status"]
    # Les tests construisent l'archive dans la requête : un fil à part ne
    # verrait pas leur transaction.
    run_in_background = True
    STALE_AFTER = timedelta(minutes=15)

    def list(self, request, *args, **kwargs):
        # Une génération interrompue (redémarrage du serveur) resterait « en cours » indéfiniment.
        ReportArchive.objects.filter(status=ReportArchive.Status.PENDING, created_at__lt=timezone.now() - self.STALE_AFTER).update(
            status=ReportArchive.Status.FAILED, error="La génération a été interrompue : relancez-la.", finished_at=timezone.now(),
        )
        return super().list(request, *args, **kwargs)

    def perform_create(self, serializer):
        record = serializer.save(created_by=self.request.user, status=ReportArchive.Status.PENDING)
        log_event(
            self.request.user,
            "reports.archive_requested",
            f"a lancé la production des rapports 360° Feedforward de « {record.company.name} » ({record.campaign.name}).",
            company=record.company,
        )
        if self.run_in_background:
            threading.Thread(target=generate_archive, args=(record.id, True), daemon=True).start()
        else:
            generate_archive(record.id)
            record.refresh_from_db()
        serializer.instance = ReportArchive.objects.select_related("company", "campaign", "created_by").defer("content").get(pk=record.id)

    @action(detail=True, methods=["get"], url_path="download")
    def download(self, request, pk=None):
        record = ReportArchive.objects.select_related("company", "campaign").filter(pk=pk).first()
        if record is None:
            raise ValidationError({"detail": "Cette archive n'existe plus."})
        if record.status != ReportArchive.Status.READY or not record.content:
            raise ValidationError({"detail": "Cette archive n'est pas prête : attendez la fin de sa production."})
        log_event(
            request.user,
            "reports.archive_downloaded",
            f"a téléchargé les rapports 360° Feedforward de « {record.company.name} » ({record.campaign.name}).",
            company=record.company,
        )
        response = HttpResponse(bytes(record.content), content_type="application/zip")
        response["Content-Disposition"] = f"attachment; filename=\"{record.filename}\"; filename*=UTF-8''{quote(record.filename)}"
        response["Access-Control-Expose-Headers"] = "Content-Disposition"
        return response

    def perform_destroy(self, instance):
        log_event(
            self.request.user,
            "reports.archive_deleted",
            f"a supprimé une archive de rapports 360° Feedforward de « {instance.company.name} » ({instance.campaign.name}).",
            company=instance.company,
        )
        instance.delete()

