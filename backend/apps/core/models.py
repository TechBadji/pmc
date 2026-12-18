"""
Modèles fondamentaux : Entreprise (tenant), Utilisateur, Département.
Core models: Company (tenant), User, Department.
"""
from django.contrib.auth.models import AbstractUser
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import Q
from django.db.models.functions import Lower

from .constants import SubscriptionPlan
from .managers import UserManager


class Company(models.Model):
    """Une entreprise cliente (tenant). Isole les données de chaque client."""

    name = models.CharField("Nom", max_length=255)
    slug = models.SlugField("Identifiant technique", max_length=100, unique=True)
    sector = models.CharField("Secteur d'activité", max_length=255, blank=True)
    employee_count = models.PositiveIntegerField("Nombre d'employés", default=0)
    plan = models.CharField(
        "Formule d'abonnement",
        max_length=20,
        choices=SubscriptionPlan.CHOICES,
        default=SubscriptionPlan.DEMO,
    )
    is_active = models.BooleanField("Actif", default=True)
    # Périmètre montré à l'entreprise, quand il est restreint (démonstration sur
    # quelques rubriques) : {"nav": {"<ROLE>": ["/", "/cohesion", …]}} borne le
    # menu d'un rôle aux entrées citées ; {"hidden_views": ["cohesion.psi", …]}
    # retire des vues à l'intérieur d'une rubrique. Vide : tout est montré.
    # C'est un réglage d'affichage, pas un contrôle d'accès : les droits restent
    # ceux du rôle.
    display_scope = models.JSONField("Périmètre affiché", default=dict, blank=True)
    cohesion_min_respondents = models.PositiveSmallIntegerField(
        "Seuil de publication de la cohésion",
        default=2,
        validators=[MinValueValidator(1), MaxValueValidator(20)],
        help_text="Nombre minimal de collaborateurs ayant répondu pour publier les indices de cohésion d'une direction.",
    )
    # Critères de cohésion réécrits pour cette entreprise : dix libellés, une
    # chaîne vide gardant le libellé par défaut (`cohesion.criteria` du front).
    # Liste vide : les dix libellés par défaut. Réglé par le super admin.
    cohesion_criteria = models.JSONField("Critères de cohésion personnalisés", default=list, blank=True)
    # Logo de l'entreprise (PNG normalisé, voir `core/branding.py`) et les
    # endroits où il s'affiche. Réglés par le super admin.
    logo = models.ImageField("Logo", upload_to="company_logos/", null=True, blank=True)
    branding = models.JSONField("Réglages du logo", default=dict, blank=True)
    # Double authentification : après le mot de passe, un code à usage unique
    # est envoyé à l'adresse e-mail du compte. Réglée par le super admin ;
    # ne s'applique jamais au super admin lui-même (sans entreprise).
    two_factor_enabled = models.BooleanField("Double authentification par e-mail", default=False)
    # Référentiel du 360° Feedback (voir `evaluations/feedback360_framework.py`) :
    # général v2 (par défaut), général v1 (42 comportements) ou maison SUNU (principes CAP et cinq valeurs).
    # Réglé par le super admin.
    feedback360_framework = models.CharField(
        "Référentiel du 360° Feedback",
        max_length=20,
        default="v2",
        choices=[
            ("v2", "Référentiel général v2 (tronc commun + modules Manager et Dirigeant)"),
            ("standard", "Référentiel général v1 (42 comportements)"),
            ("sunu", "Maison SUNU : principes CAP et cinq valeurs"),
        ],
    )
    # Sessions web ouvertes en même temps par un même compte. Vide : valeur
    # de la plateforme (SESSION_MAX_CONCURRENT) ; 0 : sans limite (comptes
    # de démonstration partagés par plusieurs personnes).
    max_sessions_per_user = models.PositiveSmallIntegerField(
        "Sessions simultanées par compte", null=True, blank=True
    )
    # Politique de session (phase 4). Vide : valeur de la plateforme
    # (SESSION_IDLE_TIMEOUT / SESSION_ABSOLUTE_TIMEOUT). `session_role_policy`
    # précise par rôle : {"MANAGER": {"idle_minutes": 20, "absolute_hours": 8}}.
    # Le plus précis l'emporte : rôle, puis entreprise, puis plateforme.
    session_idle_minutes = models.PositiveSmallIntegerField("Inactivité tolérée (minutes)", null=True, blank=True)
    session_absolute_hours = models.PositiveSmallIntegerField("Durée maximale de session (heures)", null=True, blank=True)
    session_role_policy = models.JSONField("Politique de session par rôle", default=dict, blank=True)
    admin_first_name = models.CharField("Prénom du CEO", max_length=150, blank=True)
    admin_last_name = models.CharField("Nom du CEO", max_length=150, blank=True)
    admin_user = models.OneToOneField(
        "core.User",
        verbose_name="Administrateur principal",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="administered_company",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Entreprise"
        verbose_name_plural = "Entreprises"
        ordering = ["name"]

    def __str__(self):
        return self.name


class User(AbstractUser):
    """Utilisateur de la plateforme. `username` est désactivé au profit de `email`."""

    class Role(models.TextChoices):
        SUPER_ADMIN = "SUPER_ADMIN", "Super Admin"
        COMPANY_ADMIN = "COMPANY_ADMIN", "Admin Entreprise"
        MANAGER = "MANAGER", "Manager"
        MEMBER = "MEMBER", "Membre d'équipe"

    username = None
    email = models.EmailField("Adresse email", unique=True)
    role = models.CharField(
        "Rôle", max_length=20, choices=Role.choices, default=Role.MEMBER
    )
    position = models.CharField("Poste", max_length=255, blank=True)
    company = models.ForeignKey(
        "core.Company",
        verbose_name="Entreprise",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="users",
    )
    department = models.ForeignKey(
        "core.Department",
        verbose_name="Département",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="members",
    )
    manager = models.ForeignKey(
        "self",
        verbose_name="Manager",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="direct_reports",
    )
    # Place dans l'« Aperçu de l'Équipe Dirigeante » du tableau de bord du
    # dirigeant, quand l'entreprise la fixe elle-même : 0 = au côté du
    # dirigeant, sur la ligne du haut (un co-fondateur) ; 1, 2, 3… = rang dans
    # la ligne du dessous. Vide partout : l'aperçu montre tous les managers.
    leadership_rank = models.PositiveSmallIntegerField("Rang dans l'équipe dirigeante", null=True, blank=True)
    # Chiffres de l'« Aperçu de l'Équipe Dirigeante » saisis à la main par le
    # dirigeant (saisie rapide) : age, years_in_role, years_in_company,
    # total_experience, team_managers. Une clé présente l'emporte sur la valeur
    # calculée depuis les dates de carrière ou l'effectif de l'équipe.
    leadership_stats = models.JSONField("Chiffres saisis de l'équipe dirigeante", default=dict, blank=True)
    generated_login = models.CharField(
        "Login généré",
        max_length=150,
        blank=True,
        help_text="Identifiant communiqué au collaborateur (ex: ebadji).",
    )
    must_change_password = models.BooleanField(
        "Doit changer son mot de passe",
        default=False,
        help_text="Vrai après une création en masse ou une réinitialisation par un administrateur.",
    )
    # Tout jeton émis avant cette date est refusé (appel d'API comme
    # rafraîchissement) : blocage, réinitialisation, changement de mot de
    # passe, suspension de l'entreprise. Voir apps/core/auth_tokens.py.
    sessions_revoked_at = models.DateTimeField(
        "Sessions fermées le", null=True, blank=True
    )
    avatar = models.ImageField(
        "Photo de profil", upload_to="avatars/", null=True, blank=True
    )
    avatar_full_body = models.ImageField(
        "Photo pleine hauteur",
        upload_to="avatars_full/",
        null=True,
        blank=True,
        help_text="Portrait debout, affiché sur la fiche d'évaluation des managers.",
    )
    phone = models.CharField("Téléphone", max_length=30, blank=True)
    birth_date = models.DateField("Date de naissance", null=True, blank=True)
    career_start_date = models.DateField(
        "Début de carrière", null=True, blank=True,
        help_text="Utilisé pour calculer l'expérience totale.",
    )
    hire_date = models.DateField(
        "Date d'entrée dans l'entreprise", null=True, blank=True,
        help_text="Utilisé pour calculer l'ancienneté dans l'entreprise.",
    )
    role_start_date = models.DateField(
        "Date de prise de poste actuel", null=True, blank=True,
        help_text="Utilisé pour calculer l'ancienneté dans le poste actuel.",
    )

    class ThemePreference(models.TextChoices):
        LIGHT = "LIGHT", "Clair"
        DARK = "DARK", "Sombre"
        SYSTEM = "SYSTEM", "Système"

    theme_preference = models.CharField(
        "Thème",
        max_length=10,
        choices=ThemePreference.choices,
        default=ThemePreference.SYSTEM,
    )

    class Language(models.TextChoices):
        FR = "fr", "Français"
        EN = "en", "English"

    language = models.CharField(
        "Langue", max_length=5, choices=Language.choices, default=Language.FR
    )

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = []

    objects = UserManager()

    class Meta:
        verbose_name = "Utilisateur"
        verbose_name_plural = "Utilisateurs"
        ordering = ["last_name", "first_name"]
        constraints = [
            # `generated_login` sert d'identifiant de connexion (voir
            # EmailOrLoginBackend) : deux comptes avec le même login rendent
            # les deux injoignables (MultipleObjectsReturned silencieusement
            # avalé à l'authentification). La génération applicative
            # (unique_login/unique_login_email) n'est qu'un check-then-insert
            # non atomique — ce constraint est le vrai garde-fou. Exclut les
            # chaînes vides (comptes sans login généré, ex. créés par un
            # manager avec un email saisi à la main).
            models.UniqueConstraint(
                Lower("generated_login"),
                condition=~Q(generated_login=""),
                name="unique_generated_login_ci",
            ),
        ]

    def __str__(self):
        return f"{self.get_full_name() or self.email} ({self.get_role_display()})"

    @property
    def is_super_admin(self):
        return self.role == self.Role.SUPER_ADMIN

    @staticmethod
    def _years_since(start_date):
        if not start_date:
            return None
        from datetime import date

        today = date.today()
        years = today.year - start_date.year
        if (today.month, today.day) < (start_date.month, start_date.day):
            years -= 1
        return years

    @property
    def age(self):
        return self._years_since(self.birth_date)

    @property
    def total_experience_years(self):
        return self._years_since(self.career_start_date)

    @property
    def years_in_company(self):
        return self._years_since(self.hire_date)

    @property
    def years_in_current_role(self):
        return self._years_since(self.role_start_date)


class Department(models.Model):
    """Un département / une équipe au sein d'une entreprise (ex: Direction Finances)."""

    company = models.ForeignKey(
        "core.Company",
        verbose_name="Entreprise",
        on_delete=models.CASCADE,
        related_name="departments",
    )
    name = models.CharField("Nom", max_length=255)
    code = models.CharField(
        "Code", max_length=4, help_text="Code court, ex: DSI, DAF, DRH."
    )
    manager = models.ForeignKey(
        "core.User",
        verbose_name="Manager",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="managed_departments",
    )
    # Une direction est composée de services : le service est un département à
    # part entière (son chef en est le manager, ses membres y sont rattachés),
    # relié à sa direction par ce champ. Nul pour une direction. La profondeur
    # s'arrête volontairement à un niveau — un service ne peut pas contenir de
    # sous-service — pour interdire les cycles et les portées imprévisibles.
    parent = models.ForeignKey(
        "self",
        verbose_name="Direction de rattachement",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="services",
        help_text="Renseigné pour un service : la direction dont il dépend. Vide pour une direction.",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Département"
        verbose_name_plural = "Départements"
        ordering = ["name"]
        unique_together = [("company", "name"), ("company", "code")]

    def __str__(self):
        return f"{self.code} — {self.name} ({self.company.name})"

    @property
    def is_service(self) -> bool:
        return self.parent_id is not None


class PasswordResetRequest(models.Model):
    """Demande de réinitialisation ('mot de passe oublié') déclenchée depuis
    l'écran de connexion. Adressée à l'Admin Entreprise (pour un Manager/
    Membre) ou au Super Admin (pour un Admin Entreprise), qui la traite en
    réinitialisant le mot de passe à la valeur par défaut (123456)."""

    user = models.ForeignKey(
        "core.User",
        verbose_name="Utilisateur concerné",
        on_delete=models.CASCADE,
        related_name="reset_requests",
    )
    requested_at = models.DateTimeField(auto_now_add=True)
    resolved = models.BooleanField("Traitée", default=False)
    resolved_at = models.DateTimeField(null=True, blank=True)
    resolved_by = models.ForeignKey(
        "core.User",
        verbose_name="Traitée par",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="resolved_reset_requests",
    )

    class Meta:
        verbose_name = "Demande de réinitialisation"
        verbose_name_plural = "Demandes de réinitialisation"
        ordering = ["resolved", "-requested_at"]

    def __str__(self):
        return f"Réinitialisation pour {self.user} ({'traitée' if self.resolved else 'en attente'})"


TECHNICAL_EMAIL_SUFFIX = ".pmc.local"
# Extensions qui ne reçoivent jamais d'e-mail : `.local` (comptes générés) et
# `.pmc` (anciens comptes de démo, ex. `@elias-demo.pmc`).
TECHNICAL_EMAIL_TLDS = ("local", "pmc")


def has_real_email(user) -> bool:
    """Les comptes créés automatiquement reçoivent une adresse technique
    (`<login>@<slug>.pmc.local`) qui ne reçoit rien : seule une adresse
    renseignée à la main peut servir à envoyer un code."""
    email = (user.email or "").strip().lower()
    if not email or "@" not in email:
        return False
    return email.rsplit(".", 1)[-1] not in TECHNICAL_EMAIL_TLDS


class LoginChallenge(models.Model):
    """Code de connexion envoyé par e-mail (double authentification). Le code
    n'est jamais stocké en clair ; `token` identifie la tentative côté
    navigateur entre l'étape mot de passe et l'étape code."""

    MAX_ATTEMPTS = 5
    LIFETIME_MINUTES = 10
    RESEND_COOLDOWN_SECONDS = 30

    user = models.ForeignKey("core.User", on_delete=models.CASCADE, related_name="login_challenges")
    token = models.CharField(max_length=64, unique=True)
    code_hash = models.CharField(max_length=128)
    attempts = models.PositiveSmallIntegerField(default=0)
    used = models.BooleanField(default=False)
    expires_at = models.DateTimeField()
    sent_at = models.DateTimeField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "Code de connexion"
        verbose_name_plural = "Codes de connexion"


class Presence(models.Model):
    """Une instance de l'application ouverte (un onglet de navigateur) et
    l'utilisateur qui y est connecté. L'application signale sa présence à
    intervalle régulier ; une instance silencieuse depuis quelques minutes est
    considérée comme fermée. Sert au super administrateur à voir qui est
    connecté, et sur combien d'onglets ou d'appareils."""

    user = models.ForeignKey("core.User", on_delete=models.CASCADE, related_name="presences")
    instance = models.CharField("Instance", max_length=64)
    last_seen = models.DateTimeField("Dernier signal", db_index=True)
    ip_address = models.CharField("Adresse IP", max_length=64, blank=True)
    user_agent = models.CharField("Navigateur", max_length=300, blank=True)
    started_at = models.DateTimeField("Ouverture", auto_now_add=True)

    class Meta:
        verbose_name = "Présence"
        verbose_name_plural = "Présences"
        constraints = [models.UniqueConstraint(fields=["user", "instance"], name="unique_presence_per_instance")]

    def __str__(self):
        return f"{self.user} — {self.instance}"


class UserSession(models.Model):
    """Une session web ouverte (un appareil ou un navigateur connecté).
    Créée à la connexion, supprimée à la déconnexion ; une session fermée par
    un tiers (autre appareil, administrateur, limite de sessions) garde sa
    ligne un temps, pour expliquer à son titulaire pourquoi il est déconnecté."""

    class Reason(models.TextChoices):
        USER = "user", "Fermée depuis un autre appareil"
        ADMIN = "admin", "Fermée par un administrateur"
        LIMIT = "limit", "Limite de sessions simultanées"
        SECURITY = "security", "Mot de passe changé ou accès retiré"

    user = models.ForeignKey("core.User", on_delete=models.CASCADE, related_name="web_sessions")
    company_name = models.CharField("Entreprise", max_length=255, blank=True)
    session_key = models.CharField("Clé de session", max_length=64, unique=True)
    ip_address = models.GenericIPAddressField("Adresse IP", null=True, blank=True)
    user_agent = models.CharField("Navigateur", max_length=300, blank=True)
    device = models.CharField("Appareil", max_length=120, blank=True)
    created_at = models.DateTimeField("Ouverte le", auto_now_add=True)
    last_seen = models.DateTimeField("Dernière activité", db_index=True)
    idle_timeout = models.PositiveIntegerField("Inactivité tolérée (s)", default=1800)
    absolute_timeout = models.PositiveIntegerField("Durée maximale (s)", default=36000)
    revoked_at = models.DateTimeField("Fermée le", null=True, blank=True)
    revoke_reason = models.CharField("Motif", max_length=20, choices=Reason.choices, blank=True)
    revoked_by = models.ForeignKey(
        "core.User", on_delete=models.SET_NULL, null=True, blank=True, related_name="+", verbose_name="Fermée par"
    )

    class Meta:
        verbose_name = "Session web"
        verbose_name_plural = "Sessions web"
        ordering = ["-last_seen"]

    def __str__(self):
        return f"{self.user} — {self.device}"


class LoginFailure(models.Model):
    """Mot de passe erroné pour un identifiant : au-delà de
    `LOGIN_LOCKOUT_ATTEMPTS` échecs en `LOGIN_LOCKOUT_MINUTES`, l'identifiant
    est verrouillé, quelle que soit l'adresse IP. En base plutôt qu'en cache
    mémoire : les processus du serveur partagent ainsi le même compteur."""

    identifier = models.CharField("Identifiant saisi", max_length=255, db_index=True)
    ip_address = models.GenericIPAddressField("Adresse IP", null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        verbose_name = "Échec de connexion"
        verbose_name_plural = "Échecs de connexion"
        ordering = ["-created_at"]


class AuditLog(models.Model):
    """Journal des événements administratifs importants de la plateforme
    (entreprises, comptes, campagnes) — consulté par le Super Admin.
    `actor`/`company` restent en SET_NULL/CASCADE→snapshot texte : un
    utilisateur ou une entreprise supprimée ne doit jamais faire disparaître
    la trace de ce qu'il/elle a fait."""

    created_at = models.DateTimeField(auto_now_add=True)
    actor = models.ForeignKey(
        "core.User",
        verbose_name="Auteur",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="audit_logs",
    )
    actor_name = models.CharField("Nom de l'auteur", max_length=255)
    actor_role = models.CharField("Rôle de l'auteur", max_length=20, blank=True)
    company_name = models.CharField("Entreprise concernée", max_length=255, blank=True)
    action = models.CharField("Type d'événement", max_length=50)
    description = models.TextField("Description")
    # Origine de la requête, figée à l'écriture comme le reste : elle répond
    # à « d'où » un événement a été déclenché, ce que ni l'auteur ni la date
    # ne disent. Vide pour un événement sans requête HTTP (commande de
    # management, tâche planifiée).
    ip_address = models.GenericIPAddressField("Adresse IP", null=True, blank=True)
    country_code = models.CharField("Code pays", max_length=2, blank=True)
    country_name = models.CharField("Pays", max_length=80, blank=True)

    class Meta:
        verbose_name = "Événement du journal"
        verbose_name_plural = "Journal d'activité"
        ordering = ["-created_at"]

    def __str__(self):
        return f"[{self.created_at:%Y-%m-%d %H:%M}] {self.actor_name}: {self.description}"


class PerformanceProfile(models.Model):
    """Fiche "Performances" 360° d'un collaborateur — complète les données
    déjà calculées ailleurs (HSI/SSI/Altitude via Evaluation, Forces &
    Faiblesses via SkillNote) avec des informations qualitatives saisies
    librement (parcours, réalisations, dynamique d'équipe, plan de
    développement personnel). Une seule fiche vivante par utilisateur, mise
    à jour au fil de l'eau — pas d'historique par campagne, à la différence
    des fiches d'évaluation."""

    user = models.OneToOneField(
        "core.User",
        verbose_name="Collaborateur",
        on_delete=models.CASCADE,
        related_name="performance_profile",
    )
    class PerformerCategory(models.TextChoices):
        OUTSTANDING = "OUTSTANDING", "Outstanding performer"
        GOOD = "GOOD", "Good performer"
        AVERAGE = "AVERAGE", "Average performer"
        LOW = "LOW", "Low performer"
        VERY_LOW = "VERY_LOW", "Very low performer"

    gender = models.CharField("Genre", max_length=20, blank=True)
    contract_type = models.CharField("Type de contrat", max_length=50, blank=True)
    # % de performance et catégorie repris tels quels de la feuille ID-PMC :
    # saisis à la main, ils ne remplacent pas l'Altitude calculée par
    # l'évaluation (qui reste la seule source de la matrice et des tableaux de
    # bord) — l'interface pré-remplit d'ailleurs la valeur calculée.
    performance_pct = models.CharField("% de performance (saisi)", max_length=20, blank=True)
    performer_category = models.CharField(
        "Catégorie de performance (saisie)",
        max_length=20,
        choices=PerformerCategory.choices,
        blank=True,
    )
    qualifications = models.JSONField("Qualifications", default=list, blank=True)
    previous_positions = models.JSONField("Postes précédents", default=list, blank=True)
    # Dates de prise de fonction des postes précédents, alignées par index sur
    # `previous_positions` : une liste parallèle évite de changer le format des
    # postes déjà saisis (de simples chaînes) et reste vide tant qu'aucune date
    # n'est renseignée.
    previous_position_dates = models.JSONField("Dates de début des postes précédents", default=list, blank=True)
    professional_achievements = models.JSONField("Réalisations professionnelles", default=list, blank=True)
    personal_achievements = models.JSONField("Réalisations personnelles", default=list, blank=True)
    vision_aspirations = models.TextField("Vision / Aspirations", blank=True)
    personal_projects = models.TextField("Projets personnels", blank=True)
    professional_role_models = models.JSONField("Modèles professionnels", default=list, blank=True)
    role_models_in_life = models.JSONField("Modèles dans la vie", default=list, blank=True)
    dislikes = models.JSONField("Ce qu'il/elle n'aime pas", default=list, blank=True)
    motivates = models.JSONField("Ce qui le/la motive", default=list, blank=True)
    personality_traits = models.JSONField("Traits de personnalité", default=list, blank=True)
    hobbies = models.JSONField("Loisirs", default=list, blank=True)
    bono_hat = models.CharField("Chapeau de Bono", max_length=100, blank=True)
    brings_to_team = models.JSONField("Apporte à l'équipe", default=list, blank=True)
    brings_to_manager = models.JSONField("Apporte au manager", default=list, blank=True)
    expects_from_team = models.JSONField("Attend de l'équipe", default=list, blank=True)
    expects_from_manager = models.JSONField("Attend du manager", default=list, blank=True)
    dev_priorities = models.JSONField("Priorités de développement", default=list, blank=True)
    dev_professional_perspectives = models.JSONField("Perspectives professionnelles", default=list, blank=True)
    dev_actions_support = models.JSONField("Actions de soutien à la performance", default=list, blank=True)
    dev_risks_obstacles = models.JSONField("Risques / Obstacles / Incertitudes", default=list, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Fiche de performance 360°"
        verbose_name_plural = "Fiches de performance 360°"
        ordering = ["id"]

    def __str__(self):
        return f"Fiche performance — {self.user}"


class GuessSheet(models.Model):
    """Fiche « Ma fiche ID-PMC » remplie pour le jeu de démo : un collaborateur
    saisit ce qu'il croit savoir d'un collègue (nom et prénom libres). Elle
    n'est jamais rattachée au profil réel du collègue, qu'elle ne modifie pas ;
    seul son auteur la voit."""

    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name="guess_sheets")
    author = models.ForeignKey(User, on_delete=models.CASCADE, related_name="guess_sheets")
    guessed_name = models.CharField("Nom et prénom du collègue", max_length=120)
    data = models.JSONField("Contenu de la fiche", default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Fiche jeu"
        verbose_name_plural = "Fiches jeu"
        ordering = ["-updated_at"]

    def __str__(self):
        return f"Fiche jeu — {self.guessed_name} (par {self.author})"


class PeerAccess(models.Model):
    """Autorisation, donnée par le CEO, pour un directeur (`viewer`) de consulter
    en lecture seule une autre direction (`department`), rubrique par rubrique.

    Sans ligne, un directeur ne voit que sa propre direction : l'accès aux autres
    est toujours explicite."""

    RUBRICS = ("COHESION", "ID3A", "EVALUATIONS")

    company = models.ForeignKey("core.Company", verbose_name="Entreprise", on_delete=models.CASCADE, related_name="peer_accesses")
    viewer = models.ForeignKey("core.User", verbose_name="Directeur lecteur", on_delete=models.CASCADE, related_name="peer_accesses")
    department = models.ForeignKey("core.Department", verbose_name="Direction consultée", on_delete=models.CASCADE, related_name="peer_viewers")
    rubrics = models.JSONField("Rubriques autorisées", default=list)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        unique_together = ("viewer", "department")
        verbose_name = "Accès entre directions"
        verbose_name_plural = "Accès entre directions"

    def __str__(self):
        return f"{self.viewer} → {self.department} ({', '.join(self.rubrics)})"
