from django.contrib.auth.password_validation import validate_password
from django.db.models import Q
from rest_framework import serializers
from rest_framework.validators import UniqueValidator

from . import branding as company_branding
from . import two_factor

from .audit import log_event
from .constants import DEFAULT_DEPARTMENTS, PLAN_FEATURES, DEFAULT_PASSWORD
from .exceptions import AccountBlocked
from .models import AuditLog, Company, Department, GuessSheet, PasswordResetRequest, PerformanceProfile, User
from .text_utils import make_login, slugify_company


def _unique_company_slug(name: str) -> str:
    base = slugify_company(name)
    slug = base
    suffix = 2
    while Company.objects.filter(slug=slug).exists():
        slug = f"{base}-{suffix}"
        suffix += 1
    return slug


def unique_login_email(login: str, domain: str) -> tuple[str, str]:
    """Retourne (login, email) en garantissant l'unicité du login généré ET
    de l'email technique — le login sert désormais directement d'identifiant
    de connexion, il doit donc être unique globalement (pas seulement au
    sein d'une entreprise, contrairement à l'email qui inclut déjà le slug)."""
    base_login = login
    candidate = login
    suffix = 2
    while (
        User.objects.filter(generated_login=candidate).exists()
        or User.objects.filter(email=f"{candidate}@{domain}").exists()
    ):
        candidate = f"{base_login}{suffix}"
        suffix += 1
    return candidate, f"{candidate}@{domain}"



def normalize_position(name):
    """Clé d'une fonction : sans casse ni espaces superflus, pour que
    « Chef de service » et « chef de  service » désignent la même."""
    return " ".join(str(name).split()).lower()


def display_scope_for(user):
    """Périmètre affiché résolu pour une personne. Le réglage le plus précis
    l'emporte : le sien, sinon celui de sa fonction, sinon celui de son rôle.
    Seul le résultat est servi — personne ne reçoit les réglages des autres."""
    company = getattr(user, "company", None)
    scope = dict(company.display_scope or {}) if company else {}
    by_user, by_position = scope.pop("by_user", {}), scope.pop("by_position", {})
    override = by_user.get(str(user.id)) or by_position.get(normalize_position(user.position or ""))
    if not override:
        return scope
    role = str(user.role)
    nav = {r: v for r, v in scope.get("nav", {}).items() if r != role}
    if "nav" in override:
        nav[role] = override["nav"]
    hidden = override.get("hidden_views") or []
    resolved = {"nav": nav, "hidden_views_by_role": {role: hidden} if hidden else {}}
    return {k: v for k, v in resolved.items() if v}

class CompanySerializer(serializers.ModelSerializer):
    user_count = serializers.IntegerField(source="users.count", read_only=True)
    department_count = serializers.IntegerField(source="departments.count", read_only=True)
    plan_features = serializers.SerializerMethodField()
    is_compliant = serializers.SerializerMethodField()
    admin_email = serializers.CharField(source="admin_user.email", read_only=True, default=None)
    admin_login = serializers.CharField(
        source="admin_user.generated_login", read_only=True, default=None
    )
    admin_is_active = serializers.BooleanField(
        source="admin_user.is_active", read_only=True, default=None
    )
    admin_must_change_password = serializers.BooleanField(
        source="admin_user.must_change_password", read_only=True, default=None
    )

    class Meta:
        model = Company
        fields = [
            "id", "name", "slug", "sector", "employee_count", "plan", "plan_features",
            "is_active", "is_compliant", "admin_first_name", "admin_last_name", "admin_user",
            "admin_email", "admin_login", "admin_is_active", "admin_must_change_password",
            "user_count", "department_count", "created_at", "updated_at", "display_scope",
            "two_factor_enabled", "cohesion_criteria", "logo", "branding", "feedback360_framework",
        ]
        read_only_fields = ["id", "slug", "admin_user", "created_at", "updated_at", "two_factor_enabled", "logo"]

    SCOPED_ROLES = ("COMPANY_ADMIN", "MANAGER", "MEMBER")
    COHESION_CRITERIA_COUNT = 10

    def to_representation(self, instance):
        data = super().to_representation(instance)
        # Le logo se dépose par `/companies/<id>/logo/` ; ici, son adresse
        # relative (servie par /media/) et les réglages complétés des défauts.
        data["logo"] = instance.logo.url if instance.logo else None
        data["branding"] = company_branding.settings_for(instance)
        return data

    def validate_branding(self, value):
        return company_branding.validate_settings(value)

    def validate_cohesion_criteria(self, value):
        """Dix libellés, une chaîne vide gardant le libellé par défaut. Une
        liste entièrement vide revient aux dix libellés par défaut."""
        if not isinstance(value, list):
            raise serializers.ValidationError("Les critères de cohésion doivent être envoyés sous forme de liste : rechargez la page puis réessayez.")
        if not value:
            return []
        if len(value) != self.COHESION_CRITERIA_COUNT:
            raise serializers.ValidationError(f"La fiche de cohésion compte {self.COHESION_CRITERIA_COUNT} critères : {len(value)} reçus.")
        clean = []
        for position, text in enumerate(value, start=1):
            if not isinstance(text, str):
                raise serializers.ValidationError(f"Le critère n°{position} doit être un texte.")
            text = " ".join(text.split())
            if len(text) > 500:
                raise serializers.ValidationError(f"Le critère n°{position} dépasse 500 caractères ({len(text)}) : raccourcissez-le.")
            if text and len(text) < 10:
                raise serializers.ValidationError(f"Le critère n°{position} est trop court pour être compris ({len(text)} caractères, 10 au minimum) : complétez-le ou videz-le pour garder le texte par défaut.")
            clean.append(text)
        lowered = [t.lower() for t in clean if t]
        if len(set(lowered)) != len(lowered):
            raise serializers.ValidationError("Deux critères ont le même libellé : chaque critère doit être distinct.")
        return clean if any(clean) else []

    def validate_display_scope(self, value):
        """Périmètre affiché : rubriques du menu montrées et vues masquées, par
        rôle, puis — plus précis — par fonction (`by_position`) et par
        collaborateur (`by_user`). La forme est contrôlée ici ; les rubriques
        et vues elles-mêmes sont celles du catalogue de l'application
        (`utils/displayCatalog.ts`)."""
        import re

        allowed_keys = {"nav", "hidden_views", "hidden_views_by_role", "by_position", "by_user"}
        if not isinstance(value, dict) or set(value) - allowed_keys:
            raise serializers.ValidationError("Le périmètre affiché n'a pas la forme attendue : rechargez la page puis réessayez.")
        path, view = re.compile(r"^/[a-z0-9\-/]{0,60}$"), re.compile(r"^[a-z0-9]{1,30}\.[a-z0-9]{1,30}$")

        def strings(items, pattern, what):
            if not isinstance(items, list) or len(items) > 60 or any(not isinstance(i, str) or not pattern.match(i) for i in items):
                raise serializers.ValidationError(f"La liste des {what} contient une valeur inattendue : rechargez la page puis réessayez.")
            return sorted(set(items))

        def by_role(block, pattern, what):
            if not isinstance(block, dict) or set(block) - set(self.SCOPED_ROLES):
                raise serializers.ValidationError(f"Les {what} se règlent par rôle (dirigeant, manager, collaborateur) : rôle inconnu reçu.")
            return {role: strings(items, pattern, what) for role, items in block.items()}

        def profile(block, who):
            """Réglage propre à une fonction ou à une personne : il remplace
            celui de son rôle. Sans `nav`, tout le menu du rôle est montré."""
            if not isinstance(block, dict) or set(block) - {"nav", "hidden_views"}:
                raise serializers.ValidationError(f"Le réglage de {who} n'a pas la forme attendue : rechargez la page puis réessayez.")
            clean = {"hidden_views": strings(block.get("hidden_views", []), view, "vues masquées")}
            if "nav" in block:
                clean["nav"] = strings(block["nav"], path, "rubriques")
            return clean

        clean = {}
        if "nav" in value:
            clean["nav"] = by_role(value["nav"], path, "rubriques")
        if value.get("hidden_views"):
            clean["hidden_views"] = strings(value["hidden_views"], view, "vues masquées")
        if "hidden_views_by_role" in value:
            clean["hidden_views_by_role"] = {r: v for r, v in by_role(value["hidden_views_by_role"], view, "vues masquées").items() if v}

        if "by_position" in value:
            block = value["by_position"]
            if not isinstance(block, dict) or len(block) > 300:
                raise serializers.ValidationError("Les réglages par fonction n'ont pas la forme attendue : rechargez la page puis réessayez.")
            clean["by_position"] = {}
            for name, settings in block.items():
                key = normalize_position(name) if isinstance(name, str) else ""
                if not key or len(key) > 255:
                    raise serializers.ValidationError("Une fonction réglée est vide ou trop longue (255 caractères au plus).")
                clean["by_position"][key] = profile(settings, f"la fonction « {name} »")

        if "by_user" in value:
            block = value["by_user"]
            if not isinstance(block, dict) or len(block) > 2000:
                raise serializers.ValidationError("Les réglages par collaborateur n'ont pas la forme attendue : rechargez la page puis réessayez.")
            ids = {k for k in block if isinstance(k, str) and k.isdigit()}
            if len(ids) != len(block):
                raise serializers.ValidationError("Un collaborateur réglé n'est pas reconnu : rechargez la page puis réessayez.")
            company_id = self.instance.id if self.instance else None
            known = {str(i) for i in User.objects.filter(company_id=company_id, id__in=[int(i) for i in ids]).values_list("id", flat=True)}
            if ids - known:
                raise serializers.ValidationError("Un collaborateur réglé n'appartient pas (ou plus) à cette entreprise : rechargez la page puis réessayez.")
            clean["by_user"] = {uid: profile(settings, "ce collaborateur") for uid, settings in block.items()}

        return {k: v for k, v in clean.items() if v}

    def get_plan_features(self, obj):
        return PLAN_FEATURES.get(obj.plan, {})

    def get_is_compliant(self, obj):
        """Vrai si l'entreprise est active et respecte les limites de sa
        formule (nombre d'utilisateurs / de départements). Sert à colorer
        le bouton de blocage côté Super Admin (vert = en règle, rouge =
        bloquée ou hors-limites, à faire upgrader)."""
        if not obj.is_active:
            return False
        features = PLAN_FEATURES.get(obj.plan, {})
        max_users = features.get("max_users")
        max_departments = features.get("max_departments")
        if max_users is not None and obj.users.count() > max_users:
            return False
        if max_departments is not None and obj.departments.count() > max_departments:
            return False
        return True

    def create(self, validated_data):
        admin_first_name = validated_data.pop("admin_first_name", "")
        admin_last_name = validated_data.pop("admin_last_name", "")

        company = Company.objects.create(
            slug=_unique_company_slug(validated_data["name"]), **validated_data
        )

        for order, (code, name) in enumerate(DEFAULT_DEPARTMENTS):
            Department.objects.create(company=company, code=code, name=name)

        if admin_first_name or admin_last_name:
            login, email = unique_login_email(
                make_login(admin_first_name, admin_last_name), f"{company.slug}.pmc.local"
            )
            ceo = User(
                email=email,
                first_name=admin_first_name,
                last_name=admin_last_name,
                role=User.Role.COMPANY_ADMIN,
                position="CEO / Administrateur",
                company=company,
                generated_login=login,
                must_change_password=True,
            )
            ceo.set_password(DEFAULT_PASSWORD)
            ceo.save()
            company.admin_user = ceo
            company.admin_first_name = admin_first_name
            company.admin_last_name = admin_last_name
            company.save(update_fields=["admin_user", "admin_first_name", "admin_last_name"])

            dg = company.departments.filter(code="DG").first()
            if dg:
                dg.manager = ceo
                dg.save(update_fields=["manager"])
                ceo.department = dg
                ceo.save(update_fields=["department"])

        return company


class DepartmentSerializer(serializers.ModelSerializer):
    manager_name = serializers.CharField(
        source="manager.get_full_name", read_only=True, default=None
    )
    member_count = serializers.IntegerField(source="members.count", read_only=True)
    parent_name = serializers.CharField(source="parent.name", read_only=True, default=None)
    service_count = serializers.IntegerField(source="services.count", read_only=True)

    class Meta:
        model = Department
        fields = [
            "id", "company", "name", "code", "manager", "manager_name",
            "member_count", "parent", "parent_name", "service_count", "created_at",
        ]
        # `company` est toujours injecté par DepartmentViewSet.perform_create
        # (jamais par le payload client, sauf pour le Super Admin qui le lit
        # directement dans request.data en contournant le serializer) — sans
        # ce read_only, le champ FK requis fait échouer toute création.
        read_only_fields = ["id", "company", "created_at"]

    def validate_code(self, value):
        return value.strip().upper()

    def _company_id(self):
        """Entreprise du département : la sienne en modification ; à la création,
        celle de l'utilisateur, ou celle indiquée par le super admin seul."""
        if self.instance is not None:
            return self.instance.company_id
        user = self.context["request"].user
        if user.role == user.Role.SUPER_ADMIN and self.initial_data.get("company"):
            return int(self.initial_data.get("company"))
        return getattr(user, "company_id", None)

    def validate(self, attrs):
        """Garde-fous de la hiérarchie : le département de rattachement doit
        appartenir à la même entreprise et ne pas créer de boucle (un département
        ne peut dépendre ni de lui-même ni de l'un de ceux qui dépendent de lui).
        La profondeur n'est pas limitée : service, sous-service, etc."""
        request_user = self.context["request"].user
        scope_company = self._company_id()
        if scope_company is not None:
            siblings = Department.objects.filter(company_id=scope_company)
            if self.instance is not None:
                siblings = siblings.exclude(pk=self.instance.pk)
            name = (attrs.get("name") or "").strip()
            code = attrs.get("code")
            if name and siblings.filter(name__iexact=name).exists():
                raise serializers.ValidationError({"name": f"Une direction ou un service nommé « {name} » existe déjà dans votre entreprise. Choisissez un autre nom."})
            if code and siblings.filter(code=code).exists():
                raise serializers.ValidationError({"code": f"Le code « {code} » est déjà utilisé par un autre département. Choisissez un code unique (par exemple {code}2)."})
        manager = attrs.get("manager")
        if manager is not None and scope_company is not None and manager.company_id != int(scope_company):
            raise serializers.ValidationError({"manager": "Le chef choisi n'appartient pas à l'entreprise de ce département."})
        parent = attrs.get("parent", getattr(self.instance, "parent", None))
        if parent is None:
            return attrs
        # L'entreprise vient de l'objet modifié, sinon du payload — c'est le
        # Super Admin qui la fournit ainsi, n'étant lui-même rattaché à
        # aucune entreprise (son `company_id` est nul).
        company_id = self._company_id()
        if company_id is not None and parent.company_id != int(company_id):
            raise serializers.ValidationError({"parent": "Le département de rattachement choisi n'appartient pas à cette entreprise."})
        if self.instance is not None:
            if parent.id == self.instance.id:
                raise serializers.ValidationError(
                    {"parent": "Un département ne peut pas dépendre de lui-même."}
                )
            from apps.core.scoping import descendant_ids

            if parent.id in descendant_ids([self.instance.id], self.instance.company_id):
                raise serializers.ValidationError(
                    {"parent": f"« {parent.name} » dépend déjà de « {self.instance.name} » : le rattacher en dessous créerait une boucle. Choisissez un département situé au-dessus ou à côté."}
                )
        return attrs


class UserSerializer(serializers.ModelSerializer):
    full_name = serializers.CharField(source="get_full_name", read_only=True)
    role_display = serializers.CharField(source="get_role_display", read_only=True)
    department_name = serializers.CharField(
        source="department.name", read_only=True, default=None
    )
    avatar = serializers.SerializerMethodField()
    avatar_full_body = serializers.SerializerMethodField()

    def get_avatar(self, obj):
        # URL relative volontairement (jamais construite via
        # request.build_absolute_uri) : en dev, le frontend accède à l'API
        # via le proxy Vite qui réécrit le Host vers le nom interne Docker
        # du backend ("backend:8000"), injoignable depuis le navigateur. Une
        # URL relative (/media/...) est résolue par le navigateur sur son
        # propre origin et re-proxyée correctement par Vite.
        return obj.avatar.url if obj.avatar else None

    def get_avatar_full_body(self, obj):
        return obj.avatar_full_body.url if obj.avatar_full_body else None

    age = serializers.IntegerField(read_only=True)
    total_experience_years = serializers.IntegerField(read_only=True)
    years_in_company = serializers.IntegerField(read_only=True)
    years_in_current_role = serializers.IntegerField(read_only=True)

    class Meta:
        model = User
        fields = [
            "id", "email", "first_name", "last_name", "full_name",
            "role", "role_display", "position", "company", "department",
            "department_name", "manager", "is_active", "generated_login",
            "must_change_password", "avatar", "avatar_full_body", "phone",
            "birth_date", "age", "career_start_date", "total_experience_years",
            "hire_date", "years_in_company", "role_start_date", "years_in_current_role",
            "theme_preference", "language", "date_joined", "leadership_rank", "leadership_stats",
        ]
        read_only_fields = ["id", "date_joined", "company", "generated_login", "leadership_rank", "leadership_stats"]

    def validate(self, attrs):
        """Dates de carrière cohérentes entre elles : la naissance précède le
        début de carrière, qui précède l'embauche, qui précède la prise de poste."""
        get = lambda name: attrs.get(name, getattr(self.instance, name, None))
        birth, career, hire, role_start = get("birth_date"), get("career_start_date"), get("hire_date"), get("role_start_date")
        from datetime import date
        errors = {}
        if birth and birth >= date.today():
            errors["birth_date"] = "La date de naissance doit être dans le passé."
        if birth and career and career <= birth:
            errors["career_start_date"] = "Le début de carrière doit être postérieur à la date de naissance."
        if career and hire and hire < career:
            errors["hire_date"] = "La date d'embauche ne peut pas précéder le début de carrière."
        elif birth and hire and hire <= birth:
            errors["hire_date"] = "La date d'embauche doit être postérieure à la date de naissance."
        if hire and role_start and role_start < hire:
            errors["role_start_date"] = "La prise de poste ne peut pas précéder la date d'embauche."
        if errors:
            raise serializers.ValidationError(errors)
        return attrs


class UserCreateSerializer(serializers.ModelSerializer):
    password = serializers.CharField(
        write_only=True, min_length=8,
        error_messages={"min_length": "Le mot de passe doit contenir au moins 8 caractères.", "blank": "Saisissez un mot de passe provisoire.", "required": "Saisissez un mot de passe provisoire."},
    )
    email = serializers.EmailField(
        validators=[UniqueValidator(queryset=User.objects.all(), message="Cette adresse e-mail est déjà utilisée par un autre compte.")],
        error_messages={"invalid": "Saisissez une adresse e-mail valide (exemple : prenom.nom@entreprise.com).", "blank": "Saisissez l'adresse e-mail du collaborateur.", "required": "Saisissez l'adresse e-mail du collaborateur."},
    )

    class Meta:
        model = User
        fields = [
            "id", "email", "password", "first_name", "last_name",
            "role", "position", "department", "manager", "avatar",
        ]
        extra_kwargs = {"avatar": {"required": False, "allow_null": True, "error_messages": {
            "invalid_image": "Le fichier choisi n'est pas une image lisible (JPEG, PNG ou WebP).",
        }}}

    def validate_avatar(self, image):
        """Vignette du collaborateur : image de 5 Mo au plus."""
        if image and image.size > 5 * 1024 * 1024:
            raise serializers.ValidationError(
                f"La photo pèse {image.size / 1024 / 1024:.1f} Mo : choisissez une image de 5 Mo au plus."
            )
        return image

    def create(self, validated_data):
        password = validated_data.pop("password")
        user = User(**validated_data)
        user.set_password(password)
        user.save()
        return user


class MeSerializer(UserSerializer):
    company_name = serializers.CharField(
        source="company.name", read_only=True, default=None
    )
    company_display_scope = serializers.SerializerMethodField()
    company_cohesion_min_respondents = serializers.IntegerField(
        source="company.cohesion_min_respondents", read_only=True, default=None
    )

    company_logo = serializers.SerializerMethodField()
    company_branding = serializers.SerializerMethodField()
    company_cohesion_criteria = serializers.JSONField(
        source="company.cohesion_criteria", read_only=True, default=list
    )

    class Meta(UserSerializer.Meta):
        fields = UserSerializer.Meta.fields + ["company_name", "company_cohesion_min_respondents", "company_display_scope", "company_cohesion_criteria", "company_logo", "company_branding"]

    def get_company_logo(self, obj):
        company = obj.company
        if not company or not company.logo:
            return None
        # La date de mise à jour force le rechargement après un nouveau dépôt.
        return f"{company.logo.url}?v={int(company.updated_at.timestamp())}"

    def get_company_branding(self, obj):
        return company_branding.settings_for(obj.company) if obj.company else None

    def get_company_display_scope(self, obj):
        return display_scope_for(obj)


class MeUpdateSerializer(serializers.ModelSerializer):
    """Permet à n'importe quel utilisateur de modifier son propre profil
    (informations personnelles, photo, préférences d'environnement) — jamais
    son rôle, son entreprise ou son statut, qui restent du ressort d'un
    administrateur."""

    avatar = serializers.ImageField(required=False, allow_null=True)
    avatar_full_body = serializers.ImageField(required=False, allow_null=True)

    class Meta:
        model = User
        fields = [
            "first_name", "last_name", "position", "phone",
            "theme_preference", "language", "avatar", "avatar_full_body",
        ]


class ChangePasswordSerializer(serializers.Serializer):
    old_password = serializers.CharField(write_only=True)
    new_password = serializers.CharField(write_only=True)

    def validate_old_password(self, value):
        user = self.context["request"].user
        if not user.check_password(value):
            raise serializers.ValidationError("Mot de passe actuel incorrect.")
        return value

    def validate_new_password(self, value):
        validate_password(value, user=self.context["request"].user)
        return value

    def save(self, **kwargs):
        user = self.context["request"].user
        user.set_password(self.validated_data["new_password"])
        user.must_change_password = False
        user.save(update_fields=["password", "must_change_password"])
        log_event(
            user,
            "user.password_changed",
            "a changé son mot de passe.",
            company=user.company,
        )
        return user


class PasswordResetRequestSerializer(serializers.ModelSerializer):
    user_name = serializers.CharField(source="user.get_full_name", read_only=True)
    user_email = serializers.CharField(source="user.email", read_only=True)
    user_role = serializers.CharField(source="user.role", read_only=True)
    user_role_display = serializers.CharField(source="user.get_role_display", read_only=True)
    company_name = serializers.CharField(
        source="user.company.name", read_only=True, default=None
    )
    resolved_by_name = serializers.CharField(
        source="resolved_by.get_full_name", read_only=True, default=None
    )

    class Meta:
        model = PasswordResetRequest
        fields = [
            "id", "user", "user_name", "user_email", "user_role", "user_role_display",
            "company_name", "requested_at", "resolved", "resolved_at", "resolved_by",
            "resolved_by_name",
        ]
        read_only_fields = fields


class ForgotPasswordSerializer(serializers.Serializer):
    # CharField (pas EmailField) : accepte aussi bien l'email que l'identifiant
    # court généré (ex. "ebadji"), cohérent avec le formulaire de connexion.
    email = serializers.CharField()


class LoginSerializer(serializers.Serializer):
    """Identifiant (email ou login court) et mot de passe. Refuse la connexion
    d'un compte bloqué ou d'une entreprise suspendue, et passe à la double
    authentification quand l'entreprise l'exige. La session elle-même est
    ouverte par la vue."""

    email = serializers.CharField()
    password = serializers.CharField(trim_whitespace=False)

    def validate(self, attrs):
        self._reject_blocked_account(attrs)
        from django.contrib.auth import authenticate
        from rest_framework.exceptions import AuthenticationFailed

        user = authenticate(self.context.get("request"), email=attrs["email"], password=attrs["password"])
        if user is None or not user.is_active:
            raise AuthenticationFailed(
                "Aucun compte actif n'a été trouvé avec les identifiants fournis", code="no_active_account"
            )
        self.user = user
        data = {}
        company = self.user.company
        if company is not None and not company.is_active:
            raise serializers.ValidationError(
                "Votre entreprise a été suspendue par l'administrateur de la plateforme."
            )
        if two_factor.two_factor_applies(self.user):
            return self._start_two_factor()
        # Connexion réussie : symétrique à auth.login_failed (views.py) —
        # sans cette trace, le Super Admin ne voyait dans le journal que les
        # échecs de connexion, jamais les connexions elles-mêmes.
        log_event(
            self.user,
            "auth.login_succeeded",
            f"s'est connecté(e) ({self.user.get_role_display()}).",
        )
        return data

    def _start_two_factor(self):
        """Mot de passe correct, entreprise en double authentification : pas de
        jeton tout de suite, un code est envoyé par e-mail."""
        user = self.user
        if not two_factor.user_has_deliverable_email(user):
            log_event(user, "auth.2fa_no_email", "connexion refusée : aucune adresse e-mail réelle pour recevoir le code.")
            raise serializers.ValidationError(
                "Votre entreprise exige un code de connexion envoyé par e-mail, mais aucune "
                "adresse e-mail n'est enregistrée pour votre compte. Demandez à votre "
                "administrateur de renseigner votre adresse, puis reconnectez-vous."
            )
        if not two_factor.email_sending_ready():
            raise serializers.ValidationError(
                "L'envoi des codes de connexion par e-mail n'est pas disponible pour le moment. "
                "Réessayez plus tard ou prévenez votre administrateur."
            )
        try:
            challenge = two_factor.start_challenge(user)
        except Exception:
            two_factor.logger.exception("Envoi du code de connexion impossible (user %s)", user.pk)
            raise serializers.ValidationError(
                "Le code de connexion n'a pas pu être envoyé à votre adresse e-mail. "
                "Réessayez dans quelques instants ; si le problème persiste, prévenez votre administrateur."
            )
        log_event(user, "auth.2fa_code_sent", f"a reçu un code de connexion à {two_factor.mask_email(user.email)}.")
        return two_factor.pending_response(challenge)

    @staticmethod
    def _reject_blocked_account(attrs):
        """Un compte bloqué échouait avec « identifiant ou mot de passe
        incorrect » : l'utilisateur retapait son mot de passe puis demandait une
        réinitialisation, qui n'y changeait rien. On lui dit donc que son compte
        est bloqué — seulement après avoir vérifié le mot de passe, pour ne pas
        révéler à un inconnu quels identifiants existent."""
        identifier = str(attrs.get(User.USERNAME_FIELD) or "").strip()
        password = attrs.get("password") or ""
        if not identifier or not password:
            return
        user = User.objects.filter(
            Q(email__iexact=identifier) | Q(generated_login__iexact=identifier)
        ).first()
        if user is None or user.is_active or not user.check_password(password):
            return
        raise AccountBlocked(
            {
                "code": "account_blocked",
                "detail": (
                    "Votre compte a été temporairement bloqué par votre administrateur. "
                    "Votre mot de passe est correct : contactez votre administrateur pour "
                    "rétablir l'accès."
                ),
            }
        )

    @classmethod
    def get_token(cls, user):
        token = super().get_token(user)
        token["role"] = user.role
        token["company_id"] = user.company_id
        token["full_name"] = user.get_full_name()
        return token


class AuditLogSerializer(serializers.ModelSerializer):
    class Meta:
        model = AuditLog
        fields = [
            "id", "created_at", "actor", "actor_name", "actor_role",
            "company_name", "action", "description",
            "ip_address", "country_code", "country_name",
        ]


class PerformanceProfileSerializer(serializers.ModelSerializer):
    class Meta:
        model = PerformanceProfile
        fields = [
            "id", "user", "gender", "contract_type",
            "performance_pct", "performer_category",
            "qualifications", "previous_positions", "previous_position_dates",
            "professional_achievements",
            "personal_achievements", "vision_aspirations", "personal_projects",
            "professional_role_models", "role_models_in_life", "dislikes",
            "motivates", "personality_traits", "hobbies", "bono_hat",
            "brings_to_team", "brings_to_manager", "expects_from_team",
            "expects_from_manager", "dev_priorities",
            "dev_professional_perspectives", "dev_actions_support",
            "dev_risks_obstacles", "updated_at",
        ]
        read_only_fields = ["id", "user", "updated_at"]

    LIST_LIMITS = {
        "qualifications": 5, "previous_positions": 2, "previous_position_dates": 2,
        "professional_achievements": 5, "personal_achievements": 5,
        "professional_role_models": 4, "role_models_in_life": 4, "dislikes": 4, "motivates": 4,
        "personality_traits": 3, "hobbies": 2, "brings_to_team": 4, "brings_to_manager": 4,
        "expects_from_team": 3, "expects_from_manager": 3, "dev_priorities": 4,
        "dev_professional_perspectives": 4, "dev_actions_support": 3, "dev_risks_obstacles": 3,
    }
    LIST_LABELS = {
        "qualifications": "Qualifications", "previous_positions": "Postes précédents",
        "previous_position_dates": "Dates des postes précédents",
        "professional_achievements": "Réalisations professionnelles", "personal_achievements": "Réalisations personnelles",
        "professional_role_models": "Modèles professionnels", "role_models_in_life": "Modèles dans la vie",
        "dislikes": "Ce que vous n'aimez pas", "motivates": "Ce qui vous motive",
        "personality_traits": "Traits de personnalité", "hobbies": "Loisirs",
        "brings_to_team": "Ce que vous apportez à l'équipe", "brings_to_manager": "Ce que vous apportez à votre manager",
        "expects_from_team": "Ce que vous attendez de l'équipe", "expects_from_manager": "Ce que vous attendez de votre manager",
        "dev_priorities": "Priorités de développement", "dev_professional_perspectives": "Perspectives professionnelles",
        "dev_actions_support": "Actions de soutien à la performance", "dev_risks_obstacles": "Risques et obstacles",
    }

    def validate(self, attrs):
        for name, limit in self.LIST_LIMITS.items():
            value = attrs.get(name)
            if value is None:
                continue
            label = self.LIST_LABELS[name]
            if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
                raise serializers.ValidationError({name: f"{label} : une liste de textes est attendue."})
            if len(value) > limit:
                raise serializers.ValidationError({name: f"{label} : {limit} lignes au plus (vous en avez saisi {len(value)})."})
            if any(len(v) > 300 for v in value):
                raise serializers.ValidationError({name: f"{label} : chaque ligne est limitée à 300 caractères. Raccourcissez le texte."})
        dates = attrs.get("previous_position_dates")
        if dates:
            import re
            from datetime import date
            for raw in dates:
                raw = raw.strip()
                if not raw:
                    continue
                if not re.fullmatch(r"\d{4}(-\d{2})?", raw) or int(raw[:4]) > date.today().year or int(raw[:4]) < 1950:
                    raise serializers.ValidationError({"previous_position_dates": f"Date de prise de fonction « {raw} » invalide : indiquez une année (2019) ou un mois (2019-03) qui ne soit pas dans le futur."})
        return attrs


class GuessSheetSerializer(serializers.ModelSerializer):
    """Le contenu est un dictionnaire libre {form, extras} : on vérifie sa forme
    et sa taille plutôt que chaque champ, pour renvoyer un message clair."""

    MAX_BYTES = 200_000

    class Meta:
        model = GuessSheet
        fields = ["id", "guessed_name", "data", "created_at", "updated_at"]
        read_only_fields = ["id", "created_at", "updated_at"]
        extra_kwargs = {
            "guessed_name": {"error_messages": {
                "blank": "Saisissez le nom et prénom du collègue avant d'enregistrer.",
                "required": "Saisissez le nom et prénom du collègue avant d'enregistrer.",
                "max_length": "Le nom et prénom ne peut pas dépasser 120 caractères.",
            }},
        }

    def validate_guessed_name(self, value):
        value = " ".join((value or "").split())
        if not value:
            raise serializers.ValidationError("Saisissez le nom et prénom du collègue avant d'enregistrer.")
        return value

    def validate_data(self, value):
        import json

        if not isinstance(value, dict):
            raise serializers.ValidationError("Le contenu de la fiche est invalide.")
        if len(json.dumps(value)) > self.MAX_BYTES:
            raise serializers.ValidationError("La fiche est trop volumineuse pour être enregistrée : raccourcissez certains champs.")
        return value
