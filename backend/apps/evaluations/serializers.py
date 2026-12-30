from django.db import transaction
from rest_framework import serializers

from apps.core.serializer_fields import DecimalCommaMixin, normalize_decimal
from apps.core.validators import require_manages_team, require_same_company
from apps.skills.models import SkillItem

from apps.core.scoping import manages_user

from . import feedback360_framework
from .models import (
    EmployeeSelfAssessment,
    ReportArchive,
    Feedback360,
    Evaluation,
    EvaluationCampaign,
    EvaluationSkillScore,
    ManagerialSelfAssessment,
    ManagerialSynthesis,
    MonkeyManagementAssessment,
    PerformanceObjective,
    SkillNote,
    recompute_evaluation_scores,
)


class SkillNoteSerializer(DecimalCommaMixin, serializers.ModelSerializer):
    class Meta:
        model = SkillNote
        fields = ["id", "evaluation", "category", "order", "text", "score"]
        read_only_fields = ["id"]


class EvaluationCampaignSerializer(serializers.ModelSerializer):
    created_by_name = serializers.CharField(source="created_by.get_full_name", read_only=True, default=None)
    evaluations_count = serializers.IntegerField(source="evaluations.count", read_only=True)
    effective_end_date = serializers.DateField(read_only=True)
    feedforward_activity = serializers.SerializerMethodField()

    class Meta:
        model = EvaluationCampaign
        fields = [
            "id", "company", "name", "start_date", "end_date", "effective_end_date", "is_closed",
            "created_by", "created_by_name", "evaluations_count", "created_at", "feedforward_participants", "feedforward_activity",
        ]
        read_only_fields = ["id", "company", "created_by", "created_at"]

    def get_feedforward_activity(self, obj):
        """Contributions Round 1 données et reçues par personne, pour aider à
        désigner les participants de la séance. Sur demande (`?activity=1`)
        et pour la direction seulement : la liste des campagnes sert partout."""
        request = self.context.get("request")
        if not request or request.query_params.get("activity") != "1" or request.user.role not in ("SUPER_ADMIN", "COMPANY_ADMIN"):
            return None
        rows = Feedback360.objects.filter(campaign=obj, kind=Feedback360.Kind.FORWARD).exclude(answers={}).values_list("author_id", "subject_id")
        activity = {}
        for author, subject in rows:
            if author == subject:
                continue
            activity.setdefault(author, {"given": 0, "received": 0})["given"] += 1
            activity.setdefault(subject, {"given": 0, "received": 0})["received"] += 1
        return activity

    def validate_feedforward_participants(self, value):
        if not isinstance(value, list) or len(value) > 2000 or any(isinstance(v, bool) or not isinstance(v, int) for v in value):
            raise serializers.ValidationError("La liste des participants n'a pas pu être lue : rechargez la page puis réessayez.")
        ids = sorted(set(value))
        company_id = getattr(self.instance, "company_id", None)
        if ids and company_id:
            from apps.core.models import User

            known = set(User.objects.filter(company_id=company_id, id__in=ids).values_list("id", flat=True))
            if len(known) != len(ids):
                raise serializers.ValidationError("Certaines personnes choisies n'appartiennent pas à l'entreprise de cette campagne : rechargez la page.")
        return ids

    def validate(self, attrs):
        start_date = attrs.get("start_date", getattr(self.instance, "start_date", None))
        end_date = attrs.get("end_date", getattr(self.instance, "end_date", None))
        if start_date and end_date and end_date < start_date:
            raise serializers.ValidationError(
                {"end_date": "La date de fin doit être postérieure à la date de début."}
            )
        name = (attrs.get("name") or "").strip()
        if "name" in attrs and not name:
            raise serializers.ValidationError({"name": "Donnez un nom à la campagne (exemple : Semestre 2 2026)."})
        request_user = self.context["request"].user
        company_id = getattr(self.instance, "company_id", None) or request_user.company_id or self.initial_data.get("company")
        if name and company_id:
            clash = EvaluationCampaign.objects.filter(company_id=company_id, name__iexact=name)
            if self.instance is not None:
                clash = clash.exclude(pk=self.instance.pk)
            if clash.exists():
                raise serializers.ValidationError({"name": f"Une campagne nommée « {name} » existe déjà. Choisissez un nom différent pour la distinguer."})
            attrs["name"] = name
        return attrs


class EvaluationSkillScoreSerializer(DecimalCommaMixin, serializers.ModelSerializer):
    skill_name = serializers.CharField(source="skill_item.name", read_only=True)
    skill_type = serializers.CharField(source="skill_item.matrix.type", read_only=True)

    class Meta:
        model = EvaluationSkillScore
        fields = [
            "id", "evaluation", "skill_item", "skill_name", "skill_type",
            "score", "objective_score", "achievement_rate",
        ]


class EvaluationSerializer(DecimalCommaMixin, serializers.ModelSerializer):
    """Sérialiseur de lecture : expose les indices calculés HSI/SSI/Altitude
    utilisés pour positionner le collaborateur sur la matrice ID-3A."""

    skill_scores = EvaluationSkillScoreSerializer(many=True, read_only=True)
    user_name = serializers.CharField(source="user.get_full_name", read_only=True)
    user_position = serializers.CharField(source="user.position", read_only=True)
    user_age = serializers.IntegerField(source="user.age", read_only=True)
    user_role = serializers.CharField(source="user.role", read_only=True)
    user_department = serializers.CharField(source="user.department.name", read_only=True, default=None)
    user_avatar = serializers.SerializerMethodField()
    campaign_name = serializers.CharField(source="campaign.name", read_only=True)
    campaign_start_date = serializers.DateField(source="campaign.start_date", read_only=True)
    campaign_end_date = serializers.DateField(source="campaign.end_date", read_only=True)
    campaign_is_closed = serializers.BooleanField(source="campaign.is_closed", read_only=True)
    hsi = serializers.DecimalField(max_digits=3, decimal_places=2, read_only=True)
    ssi = serializers.DecimalField(max_digits=3, decimal_places=2, read_only=True)
    hso = serializers.DecimalField(max_digits=3, decimal_places=2, read_only=True)
    ssio = serializers.DecimalField(max_digits=3, decimal_places=2, read_only=True)
    altitude_percentage = serializers.DecimalField(max_digits=5, decimal_places=1, read_only=True)
    performance_rating = serializers.CharField(read_only=True)

    def get_user_avatar(self, obj):
        return obj.user.avatar.url if obj.user.avatar else None

    class Meta:
        model = Evaluation
        fields = [
            "id", "user", "user_name", "user_position", "user_age", "user_role",
            "user_department", "user_avatar",
            "evaluator", "campaign", "campaign_name", "campaign_start_date",
            "campaign_end_date", "campaign_is_closed",
            "business_objectives_score", "people_objectives_score",
            "objectives_set_on", "evaluated_on", "next_evaluation_on", "manager_visa",
            "notes", "skill_scores", "hsi", "ssi", "hso", "ssio", "altitude_percentage",
            "performance_rating", "created_at", "updated_at",
        ]
        read_only_fields = ["id", "evaluator", "created_at", "updated_at"]


class EvaluationWriteSerializer(DecimalCommaMixin, serializers.ModelSerializer):
    """Sérialiseur d'écriture : permet de soumettre les notes des compétences
    en une seule requête (formulaire d'évaluation Hard/Soft Skills)."""

    skill_scores = serializers.ListField(
        child=serializers.DictField(), write_only=True, required=False
    )

    class Meta:
        model = Evaluation
        fields = [
            "id", "user", "campaign", "business_objectives_score",
            "people_objectives_score", "notes", "skill_scores",
            "objectives_set_on", "evaluated_on", "next_evaluation_on", "manager_visa",
        ]
        # Le contrôle d'unicité (collaborateur, campagne) est fait plus bas, avec
        # un message qui dit quoi faire ; celui de DRF n'énonçait que les champs.
        validators = []

    def validate_campaign(self, campaign):
        # Une campagne clôturée n'accepte plus de nouvelles évaluations, ni de
        # changement vers celle-ci — mais on peut toujours corriger une
        # évaluation déjà rattachée à cette campagne avant sa clôture.
        already_on_this_campaign = self.instance and self.instance.campaign_id == campaign.id
        if campaign.is_closed and not already_on_this_campaign:
            raise serializers.ValidationError("Cette campagne d'évaluation est clôturée.")
        return campaign

    def validate(self, attrs):
        actor = self.context["request"].user
        # Une évaluation reste attachée à sa personne et à sa campagne : les changer
        # après coup contournerait les règles de modification et de suppression.
        if self.instance is not None:
            if "user" in attrs and attrs["user"].pk != self.instance.user_id:
                raise serializers.ValidationError({"user": "Une évaluation ne change pas de collaborateur : supprimez-la et créez-en une pour la bonne personne."})
            if "campaign" in attrs and attrs["campaign"].pk != self.instance.campaign_id:
                raise serializers.ValidationError({"campaign": "Une évaluation ne change pas de campagne : supprimez-la et créez-en une sur la bonne campagne."})
        target_user = attrs.get("user", getattr(self.instance, "user", None))
        campaign = attrs.get("campaign", getattr(self.instance, "campaign", None))
        require_same_company(actor, user=target_user, campaign=campaign)
        if target_user and campaign and target_user.company_id != campaign.company_id:
            raise serializers.ValidationError(
                {"campaign": "Cette campagne ne correspond pas à l'entreprise du collaborateur."}
            )
        if target_user and campaign:
            existing = Evaluation.objects.filter(user=target_user, campaign=campaign)
            if self.instance is not None:
                existing = existing.exclude(pk=self.instance.pk)
            if existing.exists():
                raise serializers.ValidationError({
                    "user": f"{target_user.get_full_name()} a déjà une évaluation pour la campagne « {campaign.name} ». Ouvrez-la pour la modifier au lieu d'en créer une seconde."
                })
        if actor.role == actor.Role.MANAGER and target_user and target_user.id != actor.id:
            is_own_team_member = (
                manages_user(actor, target_user)
            )
            if not is_own_team_member:
                raise serializers.ValidationError(
                    {"user": "Vous ne pouvez évaluer que les membres de votre équipe."}
                )
        # Un Company Admin évalue les directeurs (rôle Manager) ; les
        # collaborateurs sont évalués par leur propre manager. Sans ce
        # garde-fou, rien n'empêchait le CEO de noter n'importe qui
        # directement, contournant silencieusement la hiérarchie.
        if actor.role == actor.Role.COMPANY_ADMIN and target_user and target_user.role != target_user.Role.MANAGER:
            raise serializers.ValidationError(
                {"user": "Vous ne pouvez évaluer directement que les managers. Les collaborateurs sont évalués par leur manager."}
            )
        skill_scores = attrs.get("skill_scores")
        if skill_scores:
            company_id = target_user.company_id if target_user else getattr(campaign, "company_id", None)
            requested_ids = {item.get("skill_item") for item in skill_scores}
            valid_ids = set(
                SkillItem.objects.filter(
                    id__in=requested_ids, matrix__company_id=company_id
                ).values_list("id", flat=True)
            )
            if requested_ids - valid_ids:
                raise serializers.ValidationError(
                    {"skill_scores": "Une des compétences envoyées n'existe plus ou n'appartient pas à votre entreprise. Actualisez la page pour recharger la grille de compétences."}
                )
            # skill_scores est un ListField(DictField()) écrit ensuite via
            # bulk_create (_save_scores) : ni les validators du modèle
            # EvaluationSkillScore, ni full_clean(), ne s'exécutent sur ce
            # chemin — la borne 1-5 doit donc être vérifiée ici explicitement.
            for item in skill_scores:
                for field in ("score", "objective_score", "achievement_rate"):
                    value = normalize_decimal(item.get(field))
                    if value in (None, ""):
                        continue
                    # La valeur normalisée est réécrite dans l'entrée : c'est
                    # elle qui part en base plus bas, `_save_scores` écrivant
                    # le dictionnaire tel quel.
                    item[field] = value
                    label = {"score": "La note", "objective_score": "L'objectif", "achievement_rate": "Le taux de réalisation"}[field]
                    try:
                        value = float(value)
                    except (TypeError, ValueError):
                        raise serializers.ValidationError(
                            {"skill_scores": f"{label} d'une compétence n'est pas un nombre valide ({item.get(field)!r}). Saisissez un nombre entre 1 et 5, par exemple 3,5."}
                        )
                    if not 1 <= value <= 5:
                        raise serializers.ValidationError(
                            {"skill_scores": f"{label} d'une compétence doit être compris entre 1 et 5 (vous avez saisi {value:g})."}
                        )
        return attrs

    @transaction.atomic
    def create(self, validated_data):
        scores = validated_data.pop("skill_scores", [])
        evaluation = Evaluation.objects.create(
            evaluator=self.context["request"].user, **validated_data
        )
        self._save_scores(evaluation, scores)
        return evaluation

    @transaction.atomic
    def update(self, instance, validated_data):
        # atomic : sans ça, un bulk_create qui échoue après le delete()
        # laisserait l'évaluation sans aucune note (perte de données).
        scores = validated_data.pop("skill_scores", None)
        for attr, value in validated_data.items():
            setattr(instance, attr, value)
        instance.save()
        if scores is not None:
            instance.skill_scores.all().delete()
            self._save_scores(instance, scores)
        return instance

    @staticmethod
    def _save_scores(evaluation, scores):
        EvaluationSkillScore.objects.bulk_create(
            [
                EvaluationSkillScore(
                    evaluation=evaluation,
                    skill_item_id=item["skill_item"],
                    score=item["score"],
                    objective_score=item.get("objective_score") or None,
                    achievement_rate=item.get("achievement_rate") or None,
                )
                for item in scores
            ]
        )


class ManagerialSelfAssessmentSerializer(DecimalCommaMixin, serializers.ModelSerializer):
    """Fiche d'auto-évaluation managériale : le manager ne note que lui-même,
    `user` est donc forcé côté serveur (jamais fourni par le client) — même
    principe que `respondent` sur `CohesionResponse`."""

    campaign_name = serializers.CharField(source="campaign.name", read_only=True)
    campaign_is_closed = serializers.BooleanField(source="campaign.is_closed", read_only=True)

    class Meta:
        model = ManagerialSelfAssessment
        fields = [
            "id", "user", "campaign", "campaign_name", "campaign_is_closed",
            "category", "scores", "ic_score", "oc_score", "created_at", "updated_at",
        ]
        read_only_fields = ["id", "user", "ic_score", "oc_score", "created_at", "updated_at"]

    def validate_campaign(self, campaign):
        already_on_this_campaign = self.instance and self.instance.campaign_id == campaign.id
        if campaign.is_closed and not already_on_this_campaign:
            raise serializers.ValidationError("Cette campagne d'évaluation est clôturée.")
        return campaign

    def validate_scores(self, value):
        if not isinstance(value, list):
            raise serializers.ValidationError("Les notes doivent être une liste.")
        seen_orders = set()
        cleaned = []
        for entry in value:
            if not isinstance(entry, dict) or "order" not in entry:
                raise serializers.ValidationError("Chaque note porte un rang (order).")
            order = entry.get("order")
            if not isinstance(order, int) or not (1 <= order <= 10) or order in seen_orders:
                raise serializers.ValidationError("Rang de question invalide ou dupliqué.")
            seen_orders.add(order)
            cleaned_entry = {"order": order}
            for field in ("score", "objective_score"):
                raw = entry.get(field)
                if raw in (None, ""):
                    cleaned_entry[field] = None
                    continue
                raw = normalize_decimal(raw)
                try:
                    num = float(raw)
                except (TypeError, ValueError):
                    raise serializers.ValidationError(f"Valeur invalide pour {field}.")
                if not 1 <= num <= 5:
                    raise serializers.ValidationError(f"{field} doit être compris entre 1 et 5 (reçu {num}).")
                cleaned_entry[field] = round(num, 1)
            comment = entry.get("comment")
            cleaned_entry["comment"] = comment[:255] if isinstance(comment, str) else ""
            cleaned.append(cleaned_entry)
        return cleaned

    def validate(self, attrs):
        actor = self.context["request"].user
        campaign = attrs.get("campaign", getattr(self.instance, "campaign", None))
        require_same_company(actor, campaign=campaign)
        category = attrs.get("category", getattr(self.instance, "category", None))
        # `user` est read_only (forcé au serveur) : le UniqueTogetherValidator
        # que DRF génère automatiquement à partir de `unique_together` exclut
        # les champs read_only de son contrôle, donc ne voit jamais ce
        # doublon — sans ce contrôle explicite, une seconde fiche pour la
        # même campagne remontait un 500 (IntegrityError brut) au lieu d'un
        # message clair.
        duplicate = ManagerialSelfAssessment.objects.filter(
            user=actor, campaign=campaign, category=category
        )
        if self.instance:
            duplicate = duplicate.exclude(pk=self.instance.pk)
        if duplicate.exists():
            raise serializers.ValidationError(
                {"category": "Une auto-évaluation existe déjà pour cette fiche et cette campagne."}
            )
        return attrs

    def create(self, validated_data):
        validated_data["user"] = self.context["request"].user
        instance = super().create(validated_data)
        self._recompute(instance)
        return instance

    def update(self, instance, validated_data):
        instance = super().update(instance, validated_data)
        self._recompute(instance)
        return instance

    @staticmethod
    def _recompute(instance):
        """Même logique que `TeamCohesionAnalysis._sync_criteria` : IC/OC sont
        des colonnes mises en cache, recalculées à chaque écriture plutôt que
        lues à l'affichage — cette fiche est consultée aussi souvent que les
        autres indices ID-3A/cohésion."""
        scores = [e["score"] for e in instance.scores if e.get("score") is not None]
        objectives = [e["objective_score"] for e in instance.scores if e.get("objective_score") is not None]
        instance.ic_score = round(sum(scores) / len(scores), 1) if scores else 0
        instance.oc_score = round(sum(objectives) / len(objectives), 1) if objectives else 0
        instance.save(update_fields=["ic_score", "oc_score"])


class ManagerialSynthesisSerializer(serializers.ModelSerializer):
    """Compétences clés / axes d'amélioration de la synthèse — `user` forcé
    côté serveur, même principe que les autres fiches d'auto-évaluation."""

    class Meta:
        model = ManagerialSynthesis
        fields = ["id", "user", "campaign", "key_skills", "improvement_areas", "created_at", "updated_at"]
        read_only_fields = ["id", "user", "created_at", "updated_at"]

    def validate_campaign(self, campaign):
        already_on_this_campaign = self.instance and self.instance.campaign_id == campaign.id
        if campaign.is_closed and not already_on_this_campaign:
            raise serializers.ValidationError("Cette campagne d'évaluation est clôturée.")
        return campaign

    def _validate_list(self, value, field_name):
        if not isinstance(value, list) or len(value) > 10 or not all(isinstance(v, str) for v in value):
            raise serializers.ValidationError(f"{field_name} : dix réponses courtes au plus.")
        return [v[:255] for v in value]

    def validate_key_skills(self, value):
        return self._validate_list(value, "Compétences clés")

    def validate_improvement_areas(self, value):
        return self._validate_list(value, "Axes d'amélioration")

    def validate(self, attrs):
        actor = self.context["request"].user
        campaign = attrs.get("campaign", getattr(self.instance, "campaign", None))
        require_same_company(actor, campaign=campaign)
        duplicate = ManagerialSynthesis.objects.filter(user=actor, campaign=campaign)
        if self.instance:
            duplicate = duplicate.exclude(pk=self.instance.pk)
        if duplicate.exists():
            raise serializers.ValidationError(
                {"campaign": "Une synthèse existe déjà pour cette campagne."}
            )
        return attrs

    def create(self, validated_data):
        validated_data["user"] = self.context["request"].user
        return super().create(validated_data)


class MonkeyManagementAssessmentSerializer(serializers.ModelSerializer):
    """Auto-diagnostic Monkey Management : comme `ManagerialSelfAssessment`,
    `user` est forcé côté serveur — personne ne note quelqu'un d'autre que
    soi-même. Contrairement à cette dernière, les scores sont des entiers
    (pas de virgule décimale : l'échelle Jamais..Toujours de la fiche papier
    n'a pas de position intermédiaire), d'où l'absence de `DecimalCommaMixin`."""

    campaign_name = serializers.CharField(source="campaign.name", read_only=True)
    campaign_is_closed = serializers.BooleanField(source="campaign.is_closed", read_only=True)
    level = serializers.SerializerMethodField()

    class Meta:
        model = MonkeyManagementAssessment
        fields = [
            "id", "user", "campaign", "campaign_name", "campaign_is_closed",
            "scores", "total_score", "level",
            "monkeys", "why_accepted", "return_to_whom", "behavior_to_change", "next_responsibility",
            "created_at", "updated_at",
        ]
        read_only_fields = ["id", "user", "total_score", "level", "created_at", "updated_at"]

    def get_level(self, obj):
        """Palier d'interprétation — seulement une fois les 10 affirmations
        notées : un total partiel (fiche en cours de saisie) ne veut rien dire
        rapporté aux bornes 10-50 de la fiche papier, toutes conçues pour une
        fiche complète."""
        answered = [e for e in obj.scores if e.get("score") is not None]
        if len(answered) < 10:
            return None
        total = obj.total_score
        if total >= 41:
            return "EMPOWERING_LEADER"
        if total >= 31:
            return "GOOD_DELEGATOR"
        if total >= 21:
            return "MONKEY_RISK"
        return "MONKEY_MAGNET"

    def validate_campaign(self, campaign):
        already_on_this_campaign = self.instance and self.instance.campaign_id == campaign.id
        if campaign.is_closed and not already_on_this_campaign:
            raise serializers.ValidationError("Cette campagne d'évaluation est clôturée.")
        return campaign

    def validate_scores(self, value):
        if not isinstance(value, list):
            raise serializers.ValidationError("Les notes doivent être une liste.")
        seen_orders = set()
        cleaned = []
        for entry in value:
            if not isinstance(entry, dict) or "order" not in entry:
                raise serializers.ValidationError("Chaque note porte un rang (order).")
            order = entry.get("order")
            if not isinstance(order, int) or not (1 <= order <= 10) or order in seen_orders:
                raise serializers.ValidationError("Rang de question invalide ou dupliqué.")
            seen_orders.add(order)
            score = entry.get("score")
            if score is None:
                cleaned.append({"order": order, "score": None})
                continue
            if not isinstance(score, int) or not (1 <= score <= 5):
                raise serializers.ValidationError(f"Le score doit être un entier entre 1 et 5 (reçu {score!r}).")
            cleaned.append({"order": order, "score": score})
        return cleaned

    def validate_monkeys(self, value):
        if not isinstance(value, list) or len(value) > 3 or not all(isinstance(v, str) for v in value):
            raise serializers.ValidationError("Trois réponses courtes au plus.")
        return [v[:255] for v in value]

    def validate(self, attrs):
        actor = self.context["request"].user
        campaign = attrs.get("campaign", getattr(self.instance, "campaign", None))
        require_same_company(actor, campaign=campaign)
        # `user` est read_only (forcé au serveur) : le UniqueTogetherValidator
        # généré par DRF à partir de `unique_together` exclut les champs
        # read_only de son contrôle, donc ne voit jamais ce doublon (même
        # constat que sur ManagerialSelfAssessmentSerializer).
        duplicate = MonkeyManagementAssessment.objects.filter(user=actor, campaign=campaign)
        if self.instance:
            duplicate = duplicate.exclude(pk=self.instance.pk)
        if duplicate.exists():
            raise serializers.ValidationError(
                {"campaign": "Un auto-diagnostic Monkey Management existe déjà pour cette campagne."}
            )
        return attrs

    def create(self, validated_data):
        validated_data["user"] = self.context["request"].user
        instance = super().create(validated_data)
        self._recompute(instance)
        return instance

    def update(self, instance, validated_data):
        instance = super().update(instance, validated_data)
        self._recompute(instance)
        return instance

    @staticmethod
    def _recompute(instance):
        valid = [e["score"] for e in instance.scores if e.get("score") is not None]
        instance.total_score = sum(valid) if valid else 0
        instance.save(update_fields=["total_score"])


class PerformanceObjectiveSerializer(DecimalCommaMixin, serializers.ModelSerializer):
    """Ligne de la fiche annuelle. Le taux d'atteinte est calculé, jamais saisi."""

    achievement_percent = serializers.FloatField(read_only=True)

    class Meta:
        model = PerformanceObjective
        fields = [
            "id", "evaluation", "team", "campaign", "category", "order",
            "label", "indicator", "reference_value", "target_value",
            "actual_value", "weight", "achievement_percent", "created_at",
        ]
        read_only_fields = ["id", "created_at"]

    def validate(self, attrs):
        """La ligne appartient soit à l'évaluation d'un employé, soit à la
        fiche d'une équipe pour une campagne — jamais aux deux, jamais à
        aucune."""
        evaluation = attrs.get("evaluation", getattr(self.instance, "evaluation", None))
        team = attrs.get("team", getattr(self.instance, "team", None))
        campaign = attrs.get("campaign", getattr(self.instance, "campaign", None))
        actor = self.context["request"].user

        if evaluation is not None and team is not None:
            raise serializers.ValidationError(
                {"team": "Une ligne se rattache à un employé ou à une équipe, pas aux deux."}
            )
        if evaluation is None and team is None:
            raise serializers.ValidationError(
                {"evaluation": "Choisissez d'abord la personne (ou l'équipe) et la campagne concernées avant d'ajouter un objectif."}
            )
        weight = attrs.get("weight")
        if weight is not None and weight < 0:
            raise serializers.ValidationError({"weight": "Le coefficient de pondération ne peut pas être négatif."})
        if team is not None:
            if campaign is None:
                raise serializers.ValidationError({"campaign": "La fiche d'équipe se rapporte à une campagne : choisissez la campagne concernée."})
            require_same_company(actor, team=team, campaign=campaign)
            if team.company_id != campaign.company_id:
                raise serializers.ValidationError({"campaign": "Cette campagne n'appartient pas à l'entreprise de l'équipe."})
            require_manages_team(actor, team)
        else:
            require_same_company(actor, target_user=evaluation.user, campaign=campaign)
            if campaign is not None and campaign.pk != evaluation.campaign_id:
                raise serializers.ValidationError({"campaign": "Une ligne d'objectif suit la campagne de son évaluation."})
        return attrs

    def create(self, validated_data):
        line = super().create(validated_data)
        self._report_to_evaluation(line)
        return line

    def update(self, instance, validated_data):
        line = super().update(instance, validated_data)
        self._report_to_evaluation(line)
        return line

    @staticmethod
    def _report_to_evaluation(line):
        """La fiche est la source : ses totaux redescendent dans l'évaluation,
        d'où l'Altitude est lue par tout le reste de l'application."""
        if line.evaluation_id:
            recompute_evaluation_scores(line.evaluation)


FEEDBACK_TEXT_MAX = 1000
# Guide ID-PMC Feedforward. Round 1 : ce qu'un collègue dit à la personne ;
# Round 2 : ce que la personne retient et décide (elle en est l'auteur).
FEEDFORWARD_ROUND1 = [
    "human_qualities", "professional_contribution", "achievements", "impact_leadership", "impact_skills",
    "potential", "commitment", "commitment_first_action", "commitment_from", "commitment_how",
]
FEEDFORWARD_ROUND2 = ["touched", "strengths", "priorities", "commitment_90_days", "support"]
FEEDFORWARD_TEXT_MAX = 2000


class Feedback360Serializer(serializers.ModelSerializer):
    """Avis 360° : `author` et `relation` sont fixés par le serveur, jamais lus
    dans le payload."""

    subject_name = serializers.SerializerMethodField()

    def get_subject_name(self, obj):
        return obj.subject.get_full_name()

    class Meta:
        model = Feedback360
        fields = ["id", "campaign", "subject", "subject_name", "kind", "relation", "text_a", "text_b", "text_c", "answers", "updated_at"]
        read_only_fields = ["id", "relation", "subject_name", "updated_at"]

    def validate_campaign(self, campaign):
        user = self.context["request"].user
        if campaign.company_id != user.company_id:
            raise serializers.ValidationError("Campagne introuvable.")
        already = self.instance and self.instance.campaign_id == campaign.id
        if campaign.is_closed and not already:
            raise serializers.ValidationError("Cette campagne d'évaluation est clôturée.")
        return campaign

    def validate_subject(self, subject):
        user = self.context["request"].user
        if subject.company_id != user.company_id:
            raise serializers.ValidationError("Cette personne n'appartient pas à votre entreprise.")
        return subject

    def validate(self, attrs):
        user = self.context["request"].user
        kind = attrs.get("kind", getattr(self.instance, "kind", None))
        texts = [attrs.get(k, getattr(self.instance, k, "")) or "" for k in ("text_a", "text_b", "text_c")]
        errors = {}
        if kind == Feedback360.Kind.FEEDBACK:
            # Référentiel de l'entreprise (feedback360_framework) : les notes
            # sont dans `answers`, `scores` n'est plus utilisé.
            # En v2, les modules dépendent du rôle de la personne évaluée.
            subject = attrs.get("subject", getattr(self.instance, "subject", None))
            framework = feedback360_framework.for_company(user.company).for_subject(subject)
            cleaned, error = framework.validate_answers(
                attrs.get("answers", getattr(self.instance, "answers", {})), is_self=subject is not None and subject.pk == user.pk
            )
            if error:
                errors["answers"] = error
            else:
                attrs["answers"] = cleaned
        else:
            subject = attrs.get("subject", getattr(self.instance, "subject", None))
            allowed = FEEDFORWARD_ROUND2 if subject is not None and subject.id == user.id else FEEDFORWARD_ROUND1
            answers = attrs.get("answers", getattr(self.instance, "answers", {}))
            if not isinstance(answers, dict) or any(not isinstance(v, str) for v in answers.values()):
                errors["answers"] = "Les réponses du guide n'ont pas pu être lues : rechargez la page puis réessayez."
            elif set(answers) - set(allowed):
                errors["answers"] = "Ces réponses ne correspondent pas à cette partie du guide : rechargez la page puis réessayez."
            elif any(len(v) > FEEDFORWARD_TEXT_MAX for v in answers.values()):
                errors["answers"] = f"Chaque réponse est limitée à {FEEDFORWARD_TEXT_MAX} caractères."
            else:
                answers = {key: answers[key].strip() for key in allowed if answers.get(key, "").strip()}
                if not answers:
                    errors["answers"] = "Renseignez au moins une rubrique du guide avant d'enregistrer."
                attrs["answers"] = answers
        if any(len(t) > FEEDBACK_TEXT_MAX for t in texts):
            errors["text_a"] = f"Chaque commentaire est limité à {FEEDBACK_TEXT_MAX} caractères."
        if errors:
            raise serializers.ValidationError(errors)
        subject = attrs.get("subject", getattr(self.instance, "subject", None))
        campaign = attrs.get("campaign", getattr(self.instance, "campaign", None))
        if self.instance is None and Feedback360.objects.filter(author=user, subject=subject, campaign=campaign, kind=kind).exists():
            raise serializers.ValidationError("Vous avez déjà donné cet avis pour cette campagne : ouvrez-le pour le modifier.")
        return attrs


class ReportArchiveSerializer(serializers.ModelSerializer):
    """Archive de rapports, telle que la liste le super administrateur : le
    fichier lui-même ne passe que par le téléchargement."""

    company_name = serializers.CharField(source="company.name", read_only=True)
    campaign_name = serializers.CharField(source="campaign.name", read_only=True)
    created_by_name = serializers.SerializerMethodField()

    class Meta:
        model = ReportArchive
        fields = [
            "id", "company", "company_name", "campaign", "campaign_name", "kind", "status", "filename", "size",
            "individual_count", "skipped", "error", "created_by_name", "created_at", "finished_at",
        ]
        read_only_fields = [f for f in fields if f not in ("company", "campaign")]

    def get_created_by_name(self, obj):
        return obj.created_by.get_full_name() if obj.created_by else "Commande serveur"

    def validate(self, attrs):
        if attrs["campaign"].company_id != attrs["company"].id:
            raise serializers.ValidationError({"campaign": "Cette campagne n'appartient pas à l'entreprise choisie : choisissez l'une de ses campagnes."})
        return attrs



class EmployeeSelfAssessmentSerializer(DecimalCommaMixin, serializers.ModelSerializer):
    """Auto-évaluation du collaborateur : `user` est forcé au compte connecté
    (voir la vue) ; chaque note est contrôlée et chaque refus expliqué."""

    campaign_name = serializers.CharField(source="campaign.name", read_only=True)
    campaign_is_closed = serializers.BooleanField(source="campaign.is_closed", read_only=True)
    user_name = serializers.CharField(source="user.get_full_name", read_only=True)

    class Meta:
        model = EmployeeSelfAssessment
        fields = ["id", "user", "user_name", "campaign", "campaign_name", "campaign_is_closed",
                  "skill_scores", "objective_scores", "business_score", "people_score", "comment", "submitted_at", "created_at", "updated_at"]
        read_only_fields = ["id", "user", "submitted_at", "created_at", "updated_at"]

    def _owner(self):
        return self.instance.user if self.instance else self.context["request"].user

    def validate_campaign(self, campaign):
        owner = self._owner()
        if campaign.company_id != owner.company_id:
            raise serializers.ValidationError("Cette campagne n'appartient pas à votre entreprise.")
        if self.instance and self.instance.campaign_id != campaign.id:
            raise serializers.ValidationError("On ne change pas la campagne d'une auto-évaluation : créez-en une sur l'autre campagne.")
        if campaign.is_closed:
            raise serializers.ValidationError(f"La campagne « {campaign.name} » est clôturée : l'auto-évaluation n'est plus possible.")
        return campaign

    @staticmethod
    def _number(raw, label, low, high):
        try:
            value = float(normalize_decimal(raw) if isinstance(raw, str) else raw)
        except (TypeError, ValueError):
            raise serializers.ValidationError(f"{label} : « {raw} » n'est pas un nombre.")
        if value != value or (low is not None and value < low) or (high is not None and value > high):
            bounds = f"entre {low} et {high}" if high is not None else f"supérieure ou égale à {low}"
            raise serializers.ValidationError(f"{label} : la valeur doit être {bounds} (reçu {raw}).")
        return round(value, 2)

    def validate_skill_scores(self, value):
        if not isinstance(value, dict):
            raise serializers.ValidationError("Les notes de compétences doivent être un objet {compétence: note}.")
        owner = self._owner()
        ids = {}
        for key in value:
            try:
                ids[int(key)] = key
            except (TypeError, ValueError):
                raise serializers.ValidationError(f"Compétence « {key} » inconnue.")
        items = {i.id: i for i in SkillItem.objects.filter(id__in=ids, matrix__company_id=owner.company_id)}
        cleaned = {}
        for item_id, key in ids.items():
            item = items.get(item_id)
            if item is None:
                raise serializers.ValidationError(f"La compétence n°{item_id} n'appartient pas aux référentiels de votre entreprise.")
            raw = value[key]
            if raw in (None, ""):
                continue
            cleaned[str(item_id)] = self._number(raw, f"« {item.name} »", 1, 5)
        return cleaned

    def validate_objective_scores(self, value):
        if not isinstance(value, dict):
            raise serializers.ValidationError("Les réalisés estimés doivent être un objet {objectif: valeur}.")
        return value  # contrôlé dans validate(), qui connaît la campagne

    def _percent(self, value, label):
        if value is None:
            return None
        if value < 0 or value > 200:
            raise serializers.ValidationError(f"{label} : le taux doit être compris entre 0 et 200 % (reçu {value}).")
        return value

    def validate_business_score(self, value):
        return self._percent(value, "Objectifs business")

    def validate_people_score(self, value):
        return self._percent(value, "Objectifs people")

    def validate_comment(self, value):
        if len(value) > 4000:
            raise serializers.ValidationError(f"Le commentaire dépasse 4 000 caractères ({len(value)}).")
        return value

    def validate(self, attrs):
        if self.instance and self.instance.submitted_at:
            raise serializers.ValidationError("Votre auto-évaluation a déjà été soumise à votre manager : elle n'est plus modifiable.")
        campaign = attrs.get("campaign") or (self.instance.campaign if self.instance else None)
        if campaign is None:
            raise serializers.ValidationError({"campaign": "Choisissez la campagne de l'auto-évaluation."})
        if self.instance and campaign.is_closed:
            raise serializers.ValidationError(f"La campagne « {campaign.name} » est clôturée : l'auto-évaluation n'est plus modifiable.")
        raw = attrs.get("objective_scores")
        if raw is not None:
            owner = self._owner()
            objectives = {o.id: o for o in PerformanceObjective.objects.filter(evaluation__user=owner, evaluation__campaign=campaign)}
            cleaned = {}
            for key, val in raw.items():
                try:
                    obj = objectives.get(int(key))
                except (TypeError, ValueError):
                    obj = None
                if obj is None:
                    raise serializers.ValidationError({"objective_scores": f"L'objectif n°{key} ne fait pas partie de vos objectifs pour « {campaign.name} »."})
                if val in (None, ""):
                    continue
                try:
                    cleaned[str(obj.id)] = self._number(val, f"Objectif « {obj.label or obj.indicator or obj.id} »", 0, None)
                except serializers.ValidationError as exc:
                    raise serializers.ValidationError({"objective_scores": exc.detail})
            attrs["objective_scores"] = cleaned
        return attrs
