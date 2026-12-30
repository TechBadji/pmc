from urllib.parse import quote

from django.db.models import Count, F, Q
from django.http import HttpResponse
from django.utils import timezone
from rest_framework import mixins, permissions, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from apps.core.audit import log_event
from apps.core.models import Department, User
from apps.evaluations.models import EvaluationCampaign
from apps.core.permissions import CompanyScopedQuerySetMixin, IsCompanyAdminOrManager, IsSuperAdmin
from apps.core.scoping import heads_by_department, managed_department_ids, readable_department_ids, team_of

from .aggregation import aggregate_organisation, aggregate_responses, company_score
from .models import CohesionResponse, EnpsResponse, PsychologicalSafetyResponse, TeamBoard, TeamCohesionAnalysis, TeamRelationship
from .serializers import (
    CohesionResponseSerializer,
    EnpsResponseSerializer,
    PSI_DIMENSIONS,
    PsychologicalSafetyResponseSerializer,
    PsychologicalSafetyReviewSerializer,
    TeamBoardSerializer,
    TeamCohesionAnalysisSerializer,
    TeamRelationshipSerializer,
)


class TeamCohesionAnalysisViewSet(CompanyScopedQuerySetMixin, viewsets.ModelViewSet):
    queryset = TeamCohesionAnalysis.objects.select_related("team").prefetch_related(
        "criterion_scores"
    )
    serializer_class = TeamCohesionAnalysisSerializer
    company_lookup = "team__company_id"
    filterset_fields = ["team"]

    def get_permissions(self):
        if self.action in ("create", "update", "partial_update", "destroy"):
            return [IsCompanyAdminOrManager()]
        return [permissions.IsAuthenticated()]

    def get_queryset(self):
        qs = super().get_queryset()
        user = self.request.user
        if user.role == user.Role.MANAGER:
            qs = qs.filter(team_id__in=readable_department_ids(self.request, ("COHESION",)))
        return qs

    def perform_create(self, serializer):
        analysis = serializer.save()
        log_event(
            self.request.user,
            "cohesion.created",
            f"a créé une analyse de cohésion pour « {analysis.team.name} » ({analysis.date}).",
            company=analysis.team.company,
        )

    def perform_update(self, serializer):
        analysis = serializer.save()
        log_event(
            self.request.user,
            "cohesion.updated",
            f"a modifié l'analyse de cohésion de « {analysis.team.name} » ({analysis.date}).",
            company=analysis.team.company,
        )

    def perform_destroy(self, instance):
        team_name, date, company = instance.team.name, instance.date, instance.team.company
        instance.delete()
        log_event(
            self.request.user,
            "cohesion.deleted",
            f"a supprimé l'analyse de cohésion de « {team_name} » ({date}).",
            company=company,
        )


class TeamRelationshipViewSet(CompanyScopedQuerySetMixin, viewsets.ModelViewSet):
    queryset = TeamRelationship.objects.select_related("from_user", "to_user", "team")
    serializer_class = TeamRelationshipSerializer
    company_lookup = "team__company_id"
    filterset_fields = ["team"]
    permission_classes = [IsCompanyAdminOrManager]

    def get_queryset(self):
        qs = super().get_queryset()
        user = self.request.user
        if user.role == user.Role.MANAGER:
            qs = qs.filter(team_id__in=readable_department_ids(self.request, ("COHESION",)))
        return qs

    def perform_create(self, serializer):
        rel = serializer.save()
        log_event(
            self.request.user,
            "relationship.created",
            f"a ajouté une relation « {rel.get_quality_display()} » entre {rel.from_user.get_full_name()} et {rel.to_user.get_full_name()}.",
            company=rel.team.company,
        )

    def perform_destroy(self, instance):
        from_name, to_name, quality, company = (
            instance.from_user.get_full_name(),
            instance.to_user.get_full_name(),
            instance.get_quality_display(),
            instance.team.company,
        )
        instance.delete()
        log_event(
            self.request.user,
            "relationship.deleted",
            f"a supprimé la relation « {quality} » entre {from_name} et {to_name}.",
            company=company,
        )


class TeamBoardViewSet(CompanyScopedQuerySetMixin, viewsets.ModelViewSet):
    """Cartes d'équipe (forces/faiblesses, dynamique relationnelle, Team
    Performance ID). Mêmes règles que la cohésion : lecture pour l'entreprise,
    écriture pour le CEO et l'encadrant de l'équipe."""

    queryset = TeamBoard.objects.select_related("team")
    serializer_class = TeamBoardSerializer
    company_lookup = "team__company_id"
    filterset_fields = ["team"]

    def get_permissions(self):
        if self.action in ("create", "update", "partial_update", "destroy"):
            return [IsCompanyAdminOrManager()]
        return [permissions.IsAuthenticated()]

    def get_queryset(self):
        qs = super().get_queryset()
        user = self.request.user
        if user.role == user.Role.MANAGER:
            qs = qs.filter(team_id__in=readable_department_ids(self.request, ("COHESION",)))
        return qs

    def perform_create(self, serializer):
        board = serializer.save()
        log_event(
            self.request.user,
            "teamboard.created",
            f"a créé la fiche d'équipe de « {board.team.name} » ({board.date}).",
            company=board.team.company,
        )

    def perform_update(self, serializer):
        board = serializer.save()
        log_event(
            self.request.user,
            "teamboard.updated",
            f"a modifié la fiche d'équipe de « {board.team.name} » ({board.date}).",
            company=board.team.company,
        )

    def perform_destroy(self, instance):
        team_name, date, company = instance.team.name, instance.date, instance.team.company
        instance.delete()
        log_event(
            self.request.user,
            "teamboard.deleted",
            f"a supprimé la fiche d'équipe de « {team_name} » ({date}).",
            company=company,
        )


class CohesionResponseViewSet(CompanyScopedQuerySetMixin, viewsets.ModelViewSet):
    """Les avis individuels — et le seul endroit d'où sortent les agrégats.

    Règle de confidentialité, qui conditionne la sincérité des réponses : un
    avis nominatif n'est jamais lisible que par son auteur. L'encadrement, CEO
    compris, n'accède qu'à l'agrégat, et seulement au-delà du seuil de
    répondants. C'est pour cela que le `get_queryset` ne fait aucune exception
    de rôle : y ouvrir une porte pour le CEO reviendrait à publier les avis
    nominatifs.
    """

    queryset = CohesionResponse.objects.select_related("team", "company", "respondent")
    serializer_class = CohesionResponseSerializer
    # Le cloisonnement passe par l'entreprise portée directement, et non par
    # la direction : un avis sur l'organisation n'en vise aucune, et le
    # chemin `team__company_id` le rendait invisible à son propre auteur —
    # donc impossible à relire ou à corriger.
    company_lookup = "company_id"
    filterset_fields = ["team", "date", "scope"]
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        return super().get_queryset().filter(respondent=self.request.user)

    def perform_create(self, serializer):
        """Redéposer un avis le même jour corrige le précédent.

        `respondent` étant imposé par le serveur et absent du payload, DRF ne
        peut pas construire le contrôle d'unicité sur (équipe, répondant,
        date) : un second envoi remontait l'erreur de base en 500. Or c'est un
        cas ordinaire — un double clic, ou une page rouverte le même jour après
        un chargement manqué. On écrit donc par-dessus, ce qui est aussi la
        sémantique attendue : un avis par personne et par jour, le dernier
        faisant foi.
        """
        data = serializer.validated_data
        scope = data.get("scope") or CohesionResponse.Scope.TEAM
        company = self.request.user.company
        if scope == CohesionResponse.Scope.ORGANISATION:
            # L'avis porte sur l'entreprise : aucune direction n'est visée, et
            # l'entreprise se lit sur le répondant plutôt que sur le payload —
            # personne ne juge une organisation qui n'est pas la sienne.
            response, _ = CohesionResponse.objects.update_or_create(
                scope=scope,
                company=company,
                respondent=self.request.user,
                date=data["date"],
                defaults={"scores": data.get("scores", []), "team": None},
            )
        else:
            response, _ = CohesionResponse.objects.update_or_create(
                scope=scope,
                team=data["team"],
                respondent=self.request.user,
                date=data["date"],
                defaults={"scores": data.get("scores", []), "company": company},
            )
        serializer.instance = response

    @action(detail=False, methods=["get"], url_path="aggregate")
    def aggregate(self, request):
        """Résultat par direction, pour l'encadrement.

        Le CEO voit toutes les directions de son entreprise, un encadrant les
        siennes. Chaque direction porte son indice, sa dispersion, sa
        participation — et l'écart avec la note que son propre encadrant lui a
        donnée sur sa fiche, qui est le signal le plus riche de l'exercice.
        """
        user = request.user
        if user.role == user.Role.MEMBER:
            raise PermissionDenied("Les résultats agrégés sont réservés à l'encadrement.")

        departments = Department.objects.filter(company_id=user.company_id)
        if user.role == user.Role.MANAGER:
            departments = departments.filter(id__in=readable_department_ids(request, ("COHESION",)))

        team = request.query_params.get("team")
        if team:
            departments = departments.filter(id=team)
        min_respondents = getattr(user.company, "cohesion_min_respondents", None)

        date = request.query_params.get("date")
        responses = CohesionResponse.objects.filter(team__in=departments)
        if date:
            responses = responses.filter(date=date)

        # Une campagne remplace la date isolée : elle borne une période, et
        # tout avis déposé dans cette fenêtre lui appartient. C'est ce qui
        # permet de comparer deux exercices sans imposer aux collaborateurs de
        # répondre tous le même jour.
        campaign_id = request.query_params.get("campaign")
        campaign = None
        if campaign_id:
            campaign = EvaluationCampaign.objects.filter(
                pk=campaign_id, company_id=user.company_id
            ).first()
            if campaign is None:
                raise ValidationError({"campaign": "Campagne introuvable."})
            responses = responses.filter(date__range=(campaign.start_date, campaign.effective_end_date))

        # Sans tour précisé, on lit l'état courant : le dernier avis de chacun.
        # Additionner tous les avis d'une personne la ferait peser autant de
        # fois qu'elle a répondu, et mêlerait des états d'esprit distants de
        # plusieurs mois.
        latest = {}
        heads, parents_of = heads_by_department(user.company_id)
        for response in responses.order_by("date"):
            # Le directeur ne note pas l'équipe qu'il dirige comme un membre :
            # son regard est sa fiche de cohésion, comparée à la note de l'équipe.
            if response.team_id and heads.get(response.team_id) == response.respondent_id:
                continue
            latest[(response.team_id, response.respondent_id)] = response

        by_team = {}
        for (team_id, _), response in latest.items():
            by_team.setdefault(team_id, []).append(response)

        # Effectif de l'équipe : ses membres, sans son chef.
        headcounts = {
            row["id"]: row["headcount"]
            for row in departments.annotate(
                headcount=Count("members", filter=~Q(members__id=F("manager_id")))
            ).values("id", "headcount")
        }
        # Note portée par l'encadrant sur sa propre fiche, pour l'écart.
        own_sheets = {}
        own_targets = {}
        sheets = TeamCohesionAnalysis.objects.filter(team__in=departments)
        if date:
            sheets = sheets.filter(date=date)
        if campaign is not None:
            sheets = sheets.filter(date__range=(campaign.start_date, campaign.effective_end_date))
        for sheet in sheets.order_by("team_id", "-date"):
            own_sheets.setdefault(sheet.team_id, float(sheet.ice_score))
            if sheet.oce_score:
                own_targets.setdefault(sheet.team_id, float(sheet.oce_score))

        directions = []
        for department in departments.order_by("name"):
            summary = aggregate_responses(
                by_team.get(department.id, []), headcount=headcounts.get(department.id),
                min_respondents=min_respondents,
            )
            manager_score = own_sheets.get(department.id)
            summary.update(
                {
                    "team": department.id,
                    "team_name": department.name,
                    "manager_score": manager_score,
                    "oce": own_targets.get(department.id),
                    # L'écart n'a de sens que si les deux notes existent : un
                    # zéro affiché faute de données se lirait comme un accord
                    # parfait, ce qui est l'inverse de la vérité.
                    "gap": (
                        round(manager_score - summary["score"], 2)
                        if manager_score is not None and summary["score"] is not None
                        else None
                    ),
                }
            )
            directions.append(summary)

        # Avis portant sur l'organisation elle-même, agrégés à part : ils ne
        # se déduisent pas de ceux des directions et se lisent en regard.
        org_responses = CohesionResponse.objects.filter(
            scope=CohesionResponse.Scope.ORGANISATION, company_id=user.company_id
        )
        if date:
            org_responses = org_responses.filter(date=date)
        if campaign is not None:
            org_responses = org_responses.filter(
                date__range=(campaign.start_date, campaign.effective_end_date)
            )
        latest_org = {}
        for response in org_responses.order_by("date"):
            latest_org[response.respondent_id] = response
        organisation = aggregate_organisation(
            list(latest_org.values()),
            headcount=User.objects.filter(company_id=user.company_id, is_active=True).count(),
            min_respondents=min_respondents,
        )
        # Même forme qu'une direction : l'écran affiche les deux avec le même
        # composant, et rien ne l'oblige à distinguer les cas.
        # L'OCE de l'organisation : la moyenne des objectifs que les directions
        # se sont fixés. L'entreprise n'a pas de fiche propre où en saisir un,
        # et l'inventer serait pire que de l'agréger — au moins celui-ci est
        # tenu par des engagements réels.
        cibles = list(own_targets.values())
        organisation.update({
            "team": 0,
            "team_name": user.company.name if user.company else "",
            "manager_score": None,
            "gap": None,
            "oce": (sum(cibles) / len(cibles)) if cibles else None,
            "oce_source_count": len(cibles),
        })

        payload = {"directions": directions, "company_score": company_score(directions)}
        # L'organisation se lit au niveau du CEO : le directeur de département
        # n'y a pas accès, ni à l'écran ni dans la réponse de l'API.
        if user.role in (user.Role.COMPANY_ADMIN, user.Role.SUPER_ADMIN):
            payload["organisation"] = organisation
        return Response(payload)

    @action(detail=False, methods=["get"], url_path="report")
    def report(self, request):
        """Rapport PDF de la rubrique Cohésion d'équipe : `kind=cohesion` (avis
        des collaborateurs) ou `kind=relational` (dynamique relationnelle), sur
        une campagne, pour une direction (`team`) ou l'organisation entière
        (sans `team`, dirigeant seulement). Mêmes droits que les résultats
        agrégés ; rien n'est écrit en base."""
        from .cohesion_report import ReportError, build_cohesion_report, build_relational_report, report_filename

        user = request.user
        if user.role not in (user.Role.COMPANY_ADMIN, user.Role.MANAGER):
            raise PermissionDenied("Les rapports de cohésion sont réservés au dirigeant et à l'encadrement.")
        campaign = EvaluationCampaign.objects.filter(pk=request.query_params.get("campaign"), company_id=user.company_id).first()
        if campaign is None:
            raise ValidationError({"campaign": "Choisissez une campagne de votre entreprise."})
        kind = request.query_params.get("kind")
        if kind not in ("cohesion", "relational"):
            raise ValidationError({"kind": "Type de rapport inconnu : cohésion d'équipe ou dynamique relationnelle."})
        team = None
        team_id = request.query_params.get("team")
        if team_id:
            departments = Department.objects.filter(company_id=user.company_id)
            if user.role == user.Role.MANAGER:
                departments = departments.filter(id__in=readable_department_ids(request, ("COHESION",)))
            team = departments.filter(pk=team_id).first()
            if team is None:
                raise ValidationError({"team": "Choisissez une direction que vous encadrez."})
        elif user.role != user.Role.COMPANY_ADMIN:
            raise ValidationError({"team": "Le rapport sur l'organisation entière est réservé au dirigeant : choisissez une de vos directions."})
        prepared_for = f"{user.get_full_name() or user.generated_login}{', ' + user.position if user.position else ''}"
        build = build_cohesion_report if kind == "cohesion" else build_relational_report
        try:
            pdf = build(user.company, campaign, team, prepared_for)
        except ReportError as error:
            raise ValidationError({"detail": str(error)})
        filename = report_filename(user.company, campaign, kind, team)
        label = "de cohésion d'équipe" if kind == "cohesion" else "de dynamique relationnelle"
        log_event(user, "cohesion.report", f"a généré le rapport {label} — {team.name if team else 'organisation'} ({campaign.name}).", company=user.company)
        response = HttpResponse(pdf, content_type="application/pdf")
        response["Content-Disposition"] = f"attachment; filename=\"{filename}\"; filename*=UTF-8''{quote(filename)}"
        response["Access-Control-Expose-Headers"] = "Content-Disposition"
        return response


class PsychologicalSafetyResponseViewSet(viewsets.ModelViewSet):
    """Questionnaire Psychological Safety Index : chacun dépose et relit ses propres
    réponses — sur son équipe et sur son organisation ; `results` livre les
    moyennes à l'encadrement, jamais une réponse nominative."""

    serializer_class = PsychologicalSafetyResponseSerializer
    permission_classes = [permissions.IsAuthenticated]
    filterset_fields = ["campaign", "scope"]

    def get_queryset(self):
        return PsychologicalSafetyResponse.objects.filter(respondent=self.request.user)

    def perform_create(self, serializer):
        user = self.request.user
        scope = serializer.validated_data.get("scope", PsychologicalSafetyResponse.Scope.TEAM)
        team = user.department if scope == PsychologicalSafetyResponse.Scope.TEAM else None
        serializer.save(respondent=user, company=user.company, team=team)

    @staticmethod
    def _safe_consolidation(root, scope_ids, scope_rs, subtree, children, minimum):
        """Vrai si le PSI consolidé de `root` peut être publié sans permettre,
        par différence entre scores publiés (quelles qu'en soient les
        combinaisons), d'isoler moins de `minimum` répondants.

        Règle stricte : aucun département du périmètre ne doit compter entre 1
        et `minimum`-1 réponses. Toute différence entre deux agrégats réunit
        alors des départements entiers, chacun vide ou au-dessus du seuil."""
        from collections import Counter

        per_dept = Counter(r.team_id for r in scope_rs)
        return all(n == 0 or n >= minimum for d, n in per_dept.items() if d in scope_ids)

    @action(detail=False, methods=["get"], url_path="results")
    def results(self, request):
        """Indice par département et par dimension pour une campagne ; chaque
        département qui porte des services reçoit aussi `consolidated`, le PSI de
        tout son périmètre (services et sous-services compris). Le CEO voit
        toutes les directions, un encadrant les siennes ; une direction n'est
        publiée qu'à partir du seuil de répondants de l'entreprise, pour que
        personne ne puisse être reconnu derrière une moyenne. Le CEO reçoit en
        plus `company` (toutes les réponses d'équipe réunies) et `organisation`
        (les avis donnés sur l'organisation elle-même), sous le même seuil."""
        user = request.user
        if user.role == user.Role.MEMBER:
            raise PermissionDenied("Les résultats sont réservés à l'encadrement.")
        campaign = EvaluationCampaign.objects.filter(
            pk=request.query_params.get("campaign"), company_id=user.company_id
        ).first()
        if campaign is None:
            raise ValidationError({"campaign": "Choisissez une campagne."})
        departments = Department.objects.filter(company_id=user.company_id)
        if user.role == user.Role.MANAGER:
            departments = departments.filter(id__in=readable_department_ids(request, ("COHESION",)))
        team = request.query_params.get("team")
        if team:
            departments = departments.filter(id=team)
        min_respondents = getattr(user.company, "cohesion_min_respondents", None) or 2

        def summarise(responses, headcount):
            n = len(responses)
            out = {"respondents": n, "headcount": headcount, "published": n >= min_respondents, "min_respondents": min_respondents}
            if out["published"]:
                dims = []
                for d, key in enumerate(PSI_DIMENSIONS):
                    vals = [sum(r.scores[d * 3 : d * 3 + 3]) / 3 for r in responses]
                    dims.append({"key": key, "score": round(sum(vals) / n, 2)})
                out["dimensions"] = dims
                out["global"] = round(sum(x["score"] for x in dims) / len(dims), 2)
            return out

        # Arborescence de l'entreprise : un département peut porter des services,
        # eux-mêmes des sous-services, sans limite de profondeur.
        tree = list(Department.objects.filter(company_id=user.company_id).values_list("id", "parent_id"))
        children = {}
        for dept_id, parent_id in tree:
            children.setdefault(parent_id, []).append(dept_id)

        def subtree(root):
            seen, stack = set(), [root]
            while stack:
                d = stack.pop()
                if d in seen:
                    continue
                seen.add(d)
                stack.extend(children.get(d, []))
            return seen

        all_team_rs = list(PsychologicalSafetyResponse.objects.filter(
            company_id=user.company_id, campaign=campaign, scope=PsychologicalSafetyResponse.Scope.TEAM
        ))
        # Le directeur n'est pas compté dans l'équipe qu'il dirige : sa réponse
        # et sa place dans l'effectif vont à l'équipe du niveau au-dessus.
        heads, parents_of = heads_by_department(user.company_id)
        for r in all_team_rs:
            r.team_id = team_of(r.respondent_id, r.team_id, heads, parents_of)
        active = [
            team_of(uid, dep, heads, parents_of)
            for uid, dep in User.objects.filter(company_id=user.company_id, is_active=True).values_list("id", "department_id")
        ]
        parents = dict(tree)

        teams, everything = [], []
        for dept in departments.order_by("name"):
            rs = [r for r in all_team_rs if r.team_id == dept.id]
            everything += rs
            summary = summarise(rs, sum(1 for d in active if d == dept.id))
            summary.update({"team": dept.id, "team_name": dept.name, "parent": dept.parent_id})
            # PSI consolidé : le département et tout ce qui en dépend, à tous les
            # niveaux. C'est le PSI « de direction » ; il n'existe que pour un
            # département qui porte des services.
            scope_ids = subtree(dept.id)
            if len(scope_ids) > 1:
                scope_rs = [r for r in all_team_rs if r.team_id in scope_ids]
                consolidated = summarise(scope_rs, sum(1 for d in active if d in scope_ids))
                consolidated["departments"] = len(scope_ids)
                # Anonymat : par soustraction des scores publiés (services
                # publiés, périmètres imbriqués), on ne doit jamais pouvoir isoler
                # moins de `min_respondents` personnes. Sinon le consolidé est
                # retenu, comme un département sous le seuil.
                if consolidated["published"] and not self._safe_consolidation(dept.id, scope_ids, scope_rs, subtree, children, min_respondents):
                    consolidated = {k: v for k, v in consolidated.items() if k not in ("dimensions", "global")}
                    consolidated["published"] = False
                summary["consolidated"] = consolidated
            # Profondeur dans l'organigramme (0 = direction).
            level, cursor, guard = 0, dept.parent_id, set()
            while cursor and cursor not in guard:
                guard.add(cursor)
                level += 1
                cursor = parents.get(cursor)
            summary["level"] = level
            teams.append(summary)
        payload = {"teams": teams}
        if user.role in (user.Role.COMPANY_ADMIN, user.Role.SUPER_ADMIN) and not team:
            headcount = User.objects.filter(company_id=user.company_id, is_active=True).count()
            company_summary = summarise(everything, headcount)
            # Règle stricte, comme pour le PSI consolidé d'une direction : dès
            # qu'un département a des réponses sans atteindre le seuil, le PSI
            # global n'est pas publié — sinon, rapproché des départements
            # publiés, il livrerait par différence les scores du groupe masqué.
            if company_summary["published"] and any(0 < t["respondents"] < min_respondents for t in teams):
                company_summary = {k: v for k, v in company_summary.items() if k not in ("dimensions", "global")}
                company_summary["published"] = False
            payload["company"] = company_summary
            payload["organisation"] = summarise(
                list(PsychologicalSafetyResponse.objects.filter(
                    company_id=user.company_id, campaign=campaign, scope=PsychologicalSafetyResponse.Scope.ORGANISATION
                )),
                headcount,
            )
        return Response(payload)


def enps_summary(responses, headcount, min_respondents):
    """Répartition eNPS d'un groupe de réponses. Rien n'est publié sous le seuil
    de répondants ; les commentaires sont livrés sans nom, rangés par note puis
    par texte — leur ordre ne trahit ni la date ni l'auteur."""
    n = len(responses)
    out = {"respondents": n, "headcount": headcount, "published": n >= min_respondents, "min_respondents": min_respondents}
    if not out["published"]:
        return out
    counts = {"detractor": 0, "passive": 0, "promoter": 0}
    distribution = [0] * 11
    for r in responses:
        counts[EnpsResponse.category(r.score)] += 1
        distribution[r.score] += 1
    pct = {k: round(v * 100 / n, 1) for k, v in counts.items()}
    out.update({
        "counts": counts,
        "percentages": pct,
        "enps": round((counts["promoter"] - counts["detractor"]) * 100 / n),
        "average": round(sum(r.score for r in responses) / n, 1),
        "distribution": distribution,
        "comments": [
            {"score": r.score, "category": EnpsResponse.category(r.score), "text": r.reason}
            for r in sorted(responses, key=lambda r: (r.score, r.reason.lower()))
        ],
        # Q3 / Q4 : listes à part, sans note ni ordre de dépôt — rien ne relie
        # ces phrases à une personne ni à sa réponse aux autres questions.
        "keep": sorted((r.keep_text for r in responses if r.keep_text), key=str.lower),
        "leave": sorted((r.leave_text for r in responses if r.leave_text), key=str.lower),
    })
    return out


class EnpsResponseViewSet(viewsets.ModelViewSet):
    """eNPS : chacun dépose et relit sa propre réponse (une par campagne) ;
    `results` livre à l'encadrement les répartitions et les commentaires
    anonymes, à partir du seuil de répondants de l'entreprise."""

    serializer_class = EnpsResponseSerializer
    permission_classes = [permissions.IsAuthenticated]
    filterset_fields = ["campaign"]
    http_method_names = ["get", "post", "put", "patch", "head", "options"]

    def get_queryset(self):
        return EnpsResponse.objects.filter(respondent=self.request.user)

    def perform_create(self, serializer):
        user = self.request.user
        if user.company_id is None:
            raise PermissionDenied("L'eNPS est réservé aux collaborateurs d'une entreprise.")
        serializer.save(respondent=user, company=user.company, team=user.department)

    @action(detail=False, methods=["get"], url_path="results")
    def results(self, request):
        user = request.user
        if user.role == user.Role.MEMBER:
            raise PermissionDenied("Les résultats eNPS sont réservés à l'encadrement.")
        campaign = EvaluationCampaign.objects.filter(
            pk=request.query_params.get("campaign"), company_id=user.company_id
        ).first()
        if campaign is None:
            raise ValidationError({"campaign": "Choisissez une campagne."})
        min_respondents = getattr(user.company, "cohesion_min_respondents", None) or 2
        departments = Department.objects.filter(company_id=user.company_id)
        if user.role == user.Role.MANAGER:
            departments = departments.filter(id__in=readable_department_ids(request, ("COHESION",)))
        team = request.query_params.get("team")
        if team:
            departments = departments.filter(id=team)
        all_responses = list(EnpsResponse.objects.filter(company_id=user.company_id, campaign=campaign))
        # Le directeur n'est pas compté dans l'équipe qu'il dirige (réponse et effectif).
        heads, parents_of = heads_by_department(user.company_id)
        for r in all_responses:
            r.team_id = team_of(r.respondent_id, r.team_id, heads, parents_of)
        active = [
            team_of(uid, dep, heads, parents_of)
            for uid, dep in User.objects.filter(company_id=user.company_id, is_active=True).values_list("id", "department_id")
        ]
        teams = []
        for dept in departments.order_by("name"):
            rs = [r for r in all_responses if r.team_id == dept.id]
            summary = enps_summary(rs, sum(1 for d in active if d == dept.id), min_respondents)
            summary.update({"team": dept.id, "team_name": dept.name})
            teams.append(summary)
        payload = {"teams": teams}
        if user.role in (user.Role.COMPANY_ADMIN, user.Role.SUPER_ADMIN) and not team:
            headcount = User.objects.filter(company_id=user.company_id, is_active=True).count()
            company = enps_summary(all_responses, headcount, min_respondents)
            # Pas de soustraction possible : si les réponses hors des équipes
            # publiées (chefs de direction, petites équipes) sont moins
            # nombreuses que le seuil, l'ensemble les trahirait.
            published = {t["team"] for t in teams if t["published"]}
            remainder = sum(1 for r in all_responses if r.team_id not in published)
            if company["published"] and 0 < remainder < min_respondents:
                company = {k: company[k] for k in ("respondents", "headcount", "min_respondents")}
                company.update({"published": False, "withheld": True})
            payload["company"] = company
        return Response(payload)


class PsychologicalSafetyReviewViewSet(
    mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.UpdateModelMixin, viewsets.GenericViewSet
):
    """Réponses individuelles au PSI, pour le seul super administrateur : il
    lit les douze notes de chaque collaborateur d'une entreprise et apprécie
    qui est en sécurité psychologique. Ni le CEO ni l'encadrement n'y ont
    accès — pour eux, le questionnaire reste anonyme (moyennes d'équipe)."""

    serializer_class = PsychologicalSafetyReviewSerializer
    permission_classes = [IsSuperAdmin]
    filterset_fields = ["company", "campaign", "team"]
    http_method_names = ["get", "patch", "head", "options"]
    queryset = PsychologicalSafetyResponse.objects.select_related(
        "campaign", "team", "respondent", "verdict_by"
    ).order_by("team__name", "respondent__last_name", "respondent__first_name")

    def perform_update(self, serializer):
        response = serializer.save(verdict_by=self.request.user, verdict_at=timezone.now())
        log_event(
            self.request.user,
            "psi.verdict",
            f"a apprécié la sécurité psychologique de {response.respondent.get_full_name()} ({response.campaign.name}).",
            company=response.company,
        )
