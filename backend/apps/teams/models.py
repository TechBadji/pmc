"""
Module 1 : Analyse de Cohésion d'Équipe (ICE / OCE) et dynamique relationnelle.
Team Cohesion Analysis (ICE score) & Relationship Dynamic (Nourishers/Toxins,
Catalysts/Inhibitors).
"""
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models


class TeamCohesionAnalysis(models.Model):
    """Une campagne d'analyse de cohésion pour un département, à une date donnée."""

    team = models.ForeignKey(
        "core.Department",
        verbose_name="Équipe",
        on_delete=models.CASCADE,
        related_name="cohesion_analyses",
    )
    date = models.DateField("Date de l'analyse")
    ice_score = models.DecimalField(
        "ICE — Indice de Cohésion d'Équipe", max_digits=3, decimal_places=1, default=0
    )
    oce_score = models.DecimalField(
        "OCE — Objectif de Cohésion d'Équipe (moyenne)",
        max_digits=3,
        decimal_places=1,
        default=0,
        help_text="Moyenne des objectifs par critère — recalculée automatiquement.",
    )
    notes = models.TextField("Notes", blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Analyse de cohésion d'équipe"
        verbose_name_plural = "Analyses de cohésion d'équipe"
        ordering = ["-date"]

    def __str__(self):
        return f"Cohésion {self.team.name} — {self.date}"


class CohesionCriterionScore(models.Model):
    """Une des 10 questions de la fiche de cohésion, notée de 1 (très faible) à 5 (très élevé)."""

    analysis = models.ForeignKey(
        "teams.TeamCohesionAnalysis",
        on_delete=models.CASCADE,
        related_name="criterion_scores",
    )
    criterion = models.CharField("Critère", max_length=500)
    # Numéro du critère dans la fiche (1 à 10) : la clé de rapprochement, le
    # libellé pouvant être réécrit par entreprise. Vide pour les fiches
    # anciennes dont le libellé n'a pas été reconnu.
    criterion_index = models.PositiveSmallIntegerField(
        "N° du critère", null=True, blank=True,
        validators=[MinValueValidator(1), MaxValueValidator(10)],
    )
    score = models.PositiveSmallIntegerField(
        "Note (1-5)", validators=[MinValueValidator(1), MaxValueValidator(5)]
    )
    objective_score = models.DecimalField(
        "OCE — Objectif pour ce critère (1-5)",
        max_digits=3,
        decimal_places=1,
        null=True,
        blank=True,
        validators=[MinValueValidator(1), MaxValueValidator(5)],
    )
    achieved_score = models.DecimalField(
        "Réalisé pour ce critère (1-5)",
        max_digits=3,
        decimal_places=1,
        null=True,
        blank=True,
        validators=[MinValueValidator(1), MaxValueValidator(5)],
    )

    class Meta:
        verbose_name = "Note de critère de cohésion"
        verbose_name_plural = "Notes de critères de cohésion"

    def __str__(self):
        return f"{self.criterion[:40]}: {self.score}"


class TeamRelationship(models.Model):
    """Une relation entre deux membres d'une équipe, utilisée pour la cartographie
    Catalysts/Inhibitors et Nourishers/Toxins (ID-PMC Relationship Dynamic)."""

    class Quality(models.TextChoices):
        EXCELLENT = "EXCELLENT", "Excellente"
        CORRECT = "CORRECT", "Correcte"
        DIFFICULT = "DIFFICULT", "Difficile"
        TOXIC = "TOXIC", "Toxique"

    team = models.ForeignKey(
        "core.Department",
        verbose_name="Équipe",
        on_delete=models.CASCADE,
        related_name="relationships",
    )
    from_user = models.ForeignKey(
        "core.User", on_delete=models.CASCADE, related_name="relationships_from"
    )
    to_user = models.ForeignKey(
        "core.User", on_delete=models.CASCADE, related_name="relationships_to"
    )
    quality = models.CharField("Qualité", max_length=10, choices=Quality.choices)

    class Meta:
        verbose_name = "Relation d'équipe"
        verbose_name_plural = "Relations d'équipe"
        # L'unicité porte sur l'équipe autant que sur le binôme. Sans elle,
        # deux personnes qui siègent dans deux collectifs — sa direction et le
        # comité, par exemple — ne pouvaient voir leur relation qualifiée que
        # dans un seul, le second enregistrement étant refusé. Or la relation
        # de travail entre un directeur général adjoint et son CEO ne se lit
        # pas de la même façon selon qu'on l'observe dans la direction ou au
        # comité.
        unique_together = ("team", "from_user", "to_user")
        # Sans ordre par défaut, la pagination DRF avertit — et surtout, deux
        # appels sur la même page peuvent renvoyer des lignes différentes, le
        # SGBD étant libre de changer l'ordre de restitution.
        ordering = ["id"]

    def __str__(self):
        return f"{self.from_user} → {self.to_user}: {self.get_quality_display()}"


class TeamBoard(models.Model):
    """Carte d'identité d'une équipe à une date donnée — le pendant collectif de
    `PerformanceProfile`.

    Une seule table pour les trois planches ID-PMC qui décrivent l'équipe et non
    ses membres : « Team Performance ID », « Team Strengths & Weaknesses » et
    « Relationship Dynamic ». Elles partagent le même couple (équipe, période),
    se remplissent au même moment et se lisent ensemble : les séparer aurait
    imposé trois saisies de période et trois jointures pour une seule photo de
    l'équipe.

    Chaque saisie est datée : l'historique se conserve, comme pour les analyses
    de cohésion, et une nouvelle entrée se crée quand l'équipe refait le point.
    """

    team = models.ForeignKey(
        "core.Department",
        verbose_name="Équipe",
        on_delete=models.CASCADE,
        related_name="boards",
    )
    date = models.DateField("Date de la saisie")

    # --- Forces & faiblesses de l'équipe (People / Business) ---
    people_strengths = models.JSONField("Forces — People", default=list, blank=True)
    people_weaknesses = models.JSONField("Faiblesses — People", default=list, blank=True)
    business_strengths = models.JSONField("Forces — Business", default=list, blank=True)
    business_weaknesses = models.JSONField("Faiblesses — Business", default=list, blank=True)

    # --- Relationship Dynamic : ce qui nourrit ou abîme la relation ---
    catalysts = models.JSONField("Catalyseurs", default=list, blank=True)
    nourishers = models.JSONField("Nourrisseurs", default=list, blank=True)
    inhibitors = models.JSONField("Inhibiteurs", default=list, blank=True)
    toxins = models.JSONField("Toxines", default=list, blank=True)

    # --- Team Performance ID ---
    vision_missions = models.TextField("Vision / Missions de l'équipe", blank=True)
    values = models.JSONField("Valeurs", default=list, blank=True)
    counter_values = models.JSONField("Contre-valeurs", default=list, blank=True)
    achievements = models.JSONField("Grandes réalisations", default=list, blank=True)
    failures_lessons = models.JSONField("Échecs / leçons", default=list, blank=True)
    objectives = models.JSONField("Objectifs", default=list, blank=True)
    priorities_cohesion = models.JSONField("Priorités — cohésion", default=list, blank=True)
    priorities_business = models.JSONField("Priorités — business", default=list, blank=True)
    # Réalisations vs objectifs : une ligne par année {"year", "target", "actual"}.
    targets_vs_actuals = models.JSONField("Réalisations vs objectifs", default=list, blank=True)
    # Objectifs des années à venir, même forme : l'équipe compare ce qu'elle
    # vise à ce qu'elle a déjà tenu.
    objectives_plan = models.JSONField("Objectifs par année", default=list, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Carte d'équipe"
        verbose_name_plural = "Cartes d'équipe"
        ordering = ["-date"]
        unique_together = ("team", "date")

    def __str__(self):
        return f"Carte {self.team.name} — {self.date}"


def freeze_counted_team(response):
    """Fige, à la réponse, l'équipe dans laquelle elle compte : le chef de
    l'équipe notée n'y est pas compté (cohésion : réponse écartée ; PSI et
    eNPS : comptée dans l'équipe du dessus). Un changement de chef ou de
    rattachement plus tard ne modifie pas les campagnes déjà répondues."""
    team = response.team
    response.from_head = bool(team is not None and team.manager_id == response.respondent_id)
    response.team_frozen = True
    if hasattr(response, "counted_team_id"):
        response.counted_team_id = team.parent_id if response.from_head else (team.id if team else None)




class CohesionResponse(models.Model):
    """L'avis d'un collaborateur, pour un tour donné.

    La fiche de cohésion existante (`TeamCohesionAnalysis`) est celle de
    l'encadrant : une par équipe et par date. Celle-ci est individuelle — une
    par personne et par tour — et c'est leur agrégation qui donne la lecture du
    CEO. Les deux coexistent volontairement : l'écart entre ce que le directeur
    dit de sa direction et ce que ses équipes en disent est le signal le plus
    riche de l'exercice, et il disparaîtrait si l'on fondait les deux notes.

    Deux portées coexistent, et le même questionnaire sert aux deux : l'avis
    sur sa direction, et l'avis sur l'entreprise entière. Un collaborateur peut
    juger sa direction soudée et l'organisation cloisonnée — ce sont deux
    lectures distinctes, qui ne se déduisent pas l'une de l'autre.

    Les notes sont stockées en JSON plutôt qu'en table dédiée : un tour compte
    une poignée de réponses par équipe, jamais interrogées autrement que toutes
    ensemble pour être moyennées.
    """

    class Scope(models.TextChoices):
        TEAM = "TEAM", "Sa direction"
        ORGANISATION = "ORGANISATION", "L'organisation"

    scope = models.CharField(
        "Portée", max_length=15, choices=Scope.choices, default=Scope.TEAM
    )
    company = models.ForeignKey(
        "core.Company",
        verbose_name="Entreprise",
        on_delete=models.CASCADE,
        related_name="cohesion_responses",
        null=True,
        blank=True,
    )
    team = models.ForeignKey(
        "core.Department",
        verbose_name="Direction notée",
        on_delete=models.CASCADE,
        related_name="cohesion_responses",
        null=True,
        blank=True,
        help_text="Vide pour un avis portant sur l'organisation.",
    )
    respondent = models.ForeignKey(
        "core.User",
        verbose_name="Répondant",
        on_delete=models.CASCADE,
        related_name="cohesion_responses",
    )
    date = models.DateField("Date du tour")
    scores = models.JSONField(
        "Notes par critère",
        default=list,
        blank=True,
        help_text="Liste de {index, criterion, score} — index de 1 à 10, score de 1 à 5.",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    # Figé à la réponse (voir freeze_counted_team).
    from_head = models.BooleanField("Réponse du chef de l'équipe", default=False, editable=False)
    # Faux pour une réponse créée en masse (bulk_create) : elle est alors lue
    # d'après l'organigramme du jour.
    team_frozen = models.BooleanField(default=False, editable=False)

    def save(self, *args, **kwargs):
        if self._state.adding or type(self).objects.filter(pk=self.pk).values_list("team_id", flat=True).first() != self.team_id:
            freeze_counted_team(self)
            if kwargs.get("update_fields") is not None:
                kwargs["update_fields"] = {*kwargs["update_fields"], "from_head", "team_frozen",
                                           *(["counted_team"] if hasattr(self, "counted_team_id") else [])}
        super().save(*args, **kwargs)

    class Meta:
        verbose_name = "Avis de cohésion"
        verbose_name_plural = "Avis de cohésion"
        ordering = ["-date"]
        # Un avis par personne, par tour et par portée : répondre deux fois
        # reviendrait à peser double dans la moyenne. La contrainte se pose
        # séparément sur chaque portée, l'une portant sur la direction et
        # l'autre sur l'entreprise — une contrainte unique mêlant les deux
        # laisserait passer les doublons, `team` étant vide côté organisation
        # et deux valeurs nulles n'étant jamais réputées égales.
        constraints = [
            models.UniqueConstraint(
                fields=["team", "respondent", "date"],
                condition=models.Q(scope="TEAM"),
                name="unique_team_cohesion_response",
            ),
            models.UniqueConstraint(
                fields=["company", "respondent", "date"],
                condition=models.Q(scope="ORGANISATION"),
                name="unique_org_cohesion_response",
            ),
        ]

    def __str__(self):
        cible = self.team if self.scope == self.Scope.TEAM else self.company
        return f"Avis {self.respondent} — {cible} — {self.date}"


class PsychologicalSafetyResponse(models.Model):
    """Réponse d'un collaborateur au questionnaire ID-PMC Psychological Safety
    Index (PSI) pour une campagne : 12 affirmations notées de 1 à 5, rangées par
    dimension de trois — Belonging (1-3), Learning (4-6), Contributing (7-9),
    Challenging (10-12). Par campagne, une personne peut répondre deux fois : sur
    sa propre direction (portée TEAM) et sur l'organisation entière (portée
    ORGANISATION, sans direction — la seule ouverte à qui n'est rattaché à
    aucune direction). L'entreprise n'en lit que les moyennes ; seul
    le super administrateur (le consultant ID-PMC) consulte les réponses
    individuelles et porte son appréciation — jamais montrée à l'entreprise ni
    au répondant."""

    class Verdict(models.TextChoices):
        SAFE = "SAFE", "Safe"
        WATCH = "WATCH", "À surveiller"
        UNSAFE = "UNSAFE", "Non safe"

    class Scope(models.TextChoices):
        TEAM = "TEAM", "Mon équipe"
        ORGANISATION = "ORGANISATION", "Mon organisation"

    company = models.ForeignKey("core.Company", on_delete=models.CASCADE, related_name="psi_responses")
    scope = models.CharField("Portée", max_length=12, choices=Scope.choices, default=Scope.TEAM)
    # Nul pour un avis sur l'organisation.
    team = models.ForeignKey("core.Department", null=True, blank=True, on_delete=models.CASCADE, related_name="psi_responses")
    campaign = models.ForeignKey("evaluations.EvaluationCampaign", on_delete=models.CASCADE, related_name="psi_responses")
    respondent = models.ForeignKey("core.User", on_delete=models.CASCADE, related_name="psi_responses")
    scores = models.JSONField("Notes (12 affirmations)", default=list)
    verdict = models.CharField("Appréciation du consultant", max_length=10, choices=Verdict.choices, blank=True, default="")
    verdict_comment = models.TextField("Commentaire du consultant", blank=True, default="")
    verdict_by = models.ForeignKey(
        "core.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="psi_verdicts_given"
    )
    verdict_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    # Figé à la réponse (voir freeze_counted_team).
    from_head = models.BooleanField("Réponse du chef de l'équipe", default=False, editable=False)
    # Faux pour une réponse créée en masse (bulk_create) : elle est alors lue
    # d'après l'organigramme du jour.
    team_frozen = models.BooleanField(default=False, editable=False)
    counted_team = models.ForeignKey("core.Department", null=True, blank=True, on_delete=models.SET_NULL, related_name="+", editable=False)

    def save(self, *args, **kwargs):
        if self._state.adding or type(self).objects.filter(pk=self.pk).values_list("team_id", flat=True).first() != self.team_id:
            freeze_counted_team(self)
            if kwargs.get("update_fields") is not None:
                kwargs["update_fields"] = {*kwargs["update_fields"], "from_head", "team_frozen",
                                           *(["counted_team"] if hasattr(self, "counted_team_id") else [])}
        super().save(*args, **kwargs)

    class Meta:
        verbose_name = "Réponse Psychological Safety"
        verbose_name_plural = "Réponses Psychological Safety"
        constraints = [
            models.UniqueConstraint(fields=["respondent", "campaign", "scope"], name="unique_psi_per_respondent_campaign_scope")
        ]

    def __str__(self):
        return f"PSI — {self.respondent} ({self.campaign})"


class GeneratedReport(models.Model):
    """Rapport PDF produit en arrière-plan à la demande d'un utilisateur.

    La rédaction stratégique par Claude prend une à deux minutes : bien plus
    que le délai d'une requête web. L'écran lance donc la production, suit son
    avancement, puis télécharge le fichier. Le PDF est gardé en base et ne sort
    que par l'API, pour son seul demandeur : il peut nommer des personnes."""

    class Status(models.TextChoices):
        PENDING = "PENDING", "En cours"
        READY = "READY", "Prêt"
        FAILED = "FAILED", "Échec"

    company = models.ForeignKey("core.Company", on_delete=models.CASCADE, related_name="generated_reports")
    requested_by = models.ForeignKey("core.User", on_delete=models.CASCADE, related_name="generated_reports")
    kind = models.CharField("Type", max_length=20)
    label = models.CharField("Rapport", max_length=120)
    target_name = models.CharField("Périmètre", max_length=255, blank=True)
    status = models.CharField("Statut", max_length=10, choices=Status.choices, default=Status.PENDING)
    filename = models.CharField("Nom du fichier", max_length=255, blank=True)
    content = models.BinaryField("PDF", null=True, blank=True, editable=False)
    ai_written = models.BooleanField("Synthèse rédigée par Claude", default=False)
    error = models.TextField("Motif d'échec", blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    finished_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        verbose_name = "Rapport généré"
        verbose_name_plural = "Rapports générés"
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.label} — {self.target_name} ({self.get_status_display()})"


class EnpsResponse(models.Model):
    """Réponse d'un collaborateur à l'eNPS (employee Net Promoter Score) pour une
    campagne : une note de 0 à 10 (« recommanderiez-vous votre organisation
    comme un endroit où il fait bon travailler ? ») et la raison de la note avec
    l'amélioration qui l'inciterait à recommander davantage. Anonyme :
    l'encadrement ne lit que les répartitions et les commentaires sans nom,
    et seulement à partir du seuil de répondants de l'entreprise."""

    company = models.ForeignKey("core.Company", on_delete=models.CASCADE, related_name="enps_responses")
    campaign = models.ForeignKey("evaluations.EvaluationCampaign", on_delete=models.CASCADE, related_name="enps_responses")
    respondent = models.ForeignKey("core.User", on_delete=models.CASCADE, related_name="enps_responses")
    # Direction du répondant au moment de la réponse (nulle s'il n'en a pas).
    team = models.ForeignKey("core.Department", null=True, blank=True, on_delete=models.SET_NULL, related_name="enps_responses")
    score = models.PositiveSmallIntegerField("Note (0 à 10)")
    reason = models.TextField("Raison et amélioration souhaitée")
    # Q3 et Q4 : ce que la personne emporterait si elle partait, et ce
    # qu'elle laisserait derrière elle. Vides pour les réponses antérieures.
    keep_text = models.TextField("Ce que j'emporterais avec moi", blank=True, default="")
    leave_text = models.TextField("Ce que je laisserais derrière moi", blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    # Figé à la réponse (voir freeze_counted_team).
    from_head = models.BooleanField("Réponse du chef de l'équipe", default=False, editable=False)
    # Faux pour une réponse créée en masse (bulk_create) : elle est alors lue
    # d'après l'organigramme du jour.
    team_frozen = models.BooleanField(default=False, editable=False)
    counted_team = models.ForeignKey("core.Department", null=True, blank=True, on_delete=models.SET_NULL, related_name="+", editable=False)

    def save(self, *args, **kwargs):
        if self._state.adding or type(self).objects.filter(pk=self.pk).values_list("team_id", flat=True).first() != self.team_id:
            freeze_counted_team(self)
            if kwargs.get("update_fields") is not None:
                kwargs["update_fields"] = {*kwargs["update_fields"], "from_head", "team_frozen",
                                           *(["counted_team"] if hasattr(self, "counted_team_id") else [])}
        super().save(*args, **kwargs)

    class Meta:
        verbose_name = "Réponse eNPS"
        verbose_name_plural = "Réponses eNPS"
        constraints = [
            models.UniqueConstraint(fields=["respondent", "campaign"], name="unique_enps_per_respondent_campaign")
        ]

    @staticmethod
    def category(score: int) -> str:
        return "detractor" if score <= 6 else "passive" if score <= 8 else "promoter"

    def __str__(self):
        return f"eNPS — {self.respondent} ({self.campaign})"


class LeadershipRelationship(models.Model):
    """Dynamique relationnelle du comité de direction : le regard d'un
    dirigeant (directeur ou CEO) sur sa relation avec un autre membre du
    comité. À la différence de `TeamRelationship`, saisie par le responsable
    pour tous les binômes de son équipe, chacun ne qualifie ici que ses
    propres relations — et chaque binôme porte donc deux regards, que la
    synthèse du CEO confronte."""

    company = models.ForeignKey("core.Company", on_delete=models.CASCADE, related_name="leadership_relationships")
    rater = models.ForeignKey("core.User", on_delete=models.CASCADE, related_name="leadership_ratings_given")
    to_user = models.ForeignKey("core.User", on_delete=models.CASCADE, related_name="leadership_ratings_received")
    quality = models.CharField("Qualité", max_length=10, choices=TeamRelationship.Quality.choices)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Relation au comité de direction"
        verbose_name_plural = "Relations au comité de direction"
        unique_together = ("rater", "to_user")
        ordering = ["id"]
