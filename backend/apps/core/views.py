import csv
import io

import django_filters
from django.db import transaction
from django.db.models import Q
from django.http import HttpResponse
from django.utils import timezone
from rest_framework import filters, permissions, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import APIException, PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView
from django_filters.rest_framework import DjangoFilterBackend

from datetime import timedelta

from django.conf import settings
from rest_framework.exceptions import AuthenticationFailed as CredentialsRejected

from django.contrib.auth import SESSION_KEY, logout as django_logout, update_session_auth_hash
from django.middleware.csrf import get_token
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import ensure_csrf_cookie

from . import web_sessions
from .audit import log_event
from .auth_tokens import revoke_sessions
from .middleware import client_ip
from .constants import DEFAULT_PASSWORD
from .exceptions import AccountBlocked, LoginLocked
from . import branding as company_branding
from . import two_factor
from .models import AuditLog, Company, Department, GuessSheet, LoginChallenge, LoginFailure, PasswordResetRequest, PeerAccess, PerformanceProfile, User, has_real_email
from .permissions import (
    CompanyScopedQuerySetMixin,
    IsCompanyAdminOrManager,
    IsSuperAdmin,
    IsSuperAdminOrCompanyAdminOrManager,
)
from apps.core.scoping import managed_department_ids, manages_user, peer_directions, readable_department_ids, viewing_peer

from .serializers import (
    AuditLogSerializer,
    ChangePasswordSerializer,
    CompanySerializer,
    DepartmentSerializer,
    ForgotPasswordSerializer,
    GuessSheetSerializer,
    MeSerializer,
    MeUpdateSerializer,
    PasswordResetRequestSerializer,
    PerformanceProfileSerializer,
    LoginSerializer,
    UserCreateSerializer,
    UserSerializer,
    unique_login_email,
)
from .text_utils import make_login, unique_login
from .validators import require_same_company


class LoginView(APIView):
    """Connexion : ouvre une session par cookie HttpOnly (ou passe à la
    double authentification). Aucun jeton n'est jamais remis."""

    permission_classes = [permissions.AllowAny]
    authentication_classes = []
    throttle_scope = "login"

    def get_authenticate_header(self, request):
        # Mot de passe refusé : 401 (et non 403, que DRF choisit faute de
        # classe d'authentification), comme l'attend l'écran de connexion.
        return 'Session realm="api"'

    def post(self, request, *args, **kwargs):
        identifier = str(request.data.get("email") or "").strip().lower()[:255]
        web_sessions.require_csrf(request)
        self._reject_if_locked(identifier)
        try:
            serializer = LoginSerializer(data=request.data, context={"request": request})
            serializer.is_valid(raise_exception=True)
            data = serializer.validated_data
            if not data.get("two_factor_required"):
                data = {"authenticated": True, **web_sessions.start_session(
                    request, serializer.user, remember=request.data.get("remember_me") is True
                )}
            response = Response(data)
        except APIException as exc:
            # Seul un mot de passe erroné compte pour le verrouillage : pas un
            # compte bloqué ni une entreprise suspendue.
            if identifier and isinstance(exc, CredentialsRejected) and not isinstance(exc, AccountBlocked):
                LoginFailure.objects.create(identifier=identifier, ip_address=client_ip(request))
                LoginFailure.objects.filter(created_at__lt=timezone.now() - timedelta(days=1)).delete()
            self._log_failure(exc, request)
            raise
        if identifier:
            LoginFailure.objects.filter(identifier=identifier).delete()
        return response

    @staticmethod
    def _reject_if_locked(identifier):
        if not identifier:
            return
        window = timedelta(minutes=settings.LOGIN_LOCKOUT_MINUTES)
        since = timezone.now() - window
        failures = LoginFailure.objects.filter(identifier=identifier, created_at__gte=since)
        if failures.count() < settings.LOGIN_LOCKOUT_ATTEMPTS:
            return
        oldest_kept = failures.order_by("-created_at")[settings.LOGIN_LOCKOUT_ATTEMPTS - 1].created_at
        wait = max(1, int((oldest_kept + window - timezone.now()).total_seconds()))
        log_event(None, "auth.login_locked", f"Connexion refusée : identifiant « {identifier} » verrouillé après trop d'échecs.")
        raise LoginLocked(wait)

    @staticmethod
    def _log_failure(exc, request):
        # Identifiants invalides, compte bloqué, entreprise suspendue… tout
        # échec d'authentification est visible dans le journal — utile pour
        # repérer un bourrage de tentatives malgré le throttling.
        identifier = str(request.data.get("email") or "")[:255]
        if isinstance(exc, AccountBlocked):
            message = f"Connexion refusée : le compte « {identifier} » est bloqué."
        elif identifier:
            message = f"Échec de connexion pour « {identifier} »."
        else:
            message = "Échec de connexion (identifiant manquant)."
        log_event(None, "auth.login_failed", message)


class LoginCodeView(APIView):
    """Deuxième étape de la double authentification : le code reçu par e-mail
    contre l'ouverture de la session. `action == "resend"` renvoie un nouveau code."""

    permission_classes = [permissions.AllowAny]
    authentication_classes = []
    throttle_scope = "login"

    INVALID = "Ce code de connexion n'est plus valable. Reconnectez-vous avec votre mot de passe pour en recevoir un nouveau."

    def _challenge(self, token):
        challenge = (
            LoginChallenge.objects.select_related("user__company")
            .filter(token=str(token or "")[:64], used=False)
            .first()
        )
        if challenge is None or challenge.expires_at <= timezone.now():
            raise ValidationError({"code": "challenge_expired", "detail": self.INVALID})
        user = challenge.user
        if not user.is_active or (user.company is not None and not user.company.is_active):
            challenge.used = True
            challenge.save(update_fields=["used"])
            raise ValidationError({"code": "challenge_expired", "detail": self.INVALID})
        return challenge

    def post(self, request):
        web_sessions.require_csrf(request)
        challenge = self._challenge(request.data.get("challenge"))
        if request.data.get("action") == "resend":
            return self._resend(challenge)
        code = "".join(ch for ch in str(request.data.get("code") or "") if ch.isdigit())
        if len(code) != 6:
            raise ValidationError({"code": "code_format", "detail": "Saisissez les 6 chiffres du code reçu par e-mail."})
        if not two_factor.code_matches(challenge, code):
            challenge.attempts += 1
            left = LoginChallenge.MAX_ATTEMPTS - challenge.attempts
            if left <= 0:
                challenge.used = True
            challenge.save(update_fields=["attempts", "used"])
            log_event(challenge.user, "auth.2fa_failed", "a saisi un code de connexion erroné.")
            if left <= 0:
                raise ValidationError({
                    "code": "challenge_expired",
                    "detail": "Trop de codes erronés : ce code est annulé. Reconnectez-vous avec votre mot de passe pour en recevoir un nouveau.",
                })
            raise ValidationError({
                "code": "code_invalid",
                "detail": f"Code incorrect. Il vous reste {left} essai{'s' if left > 1 else ''}.",
            })
        challenge.used = True
        challenge.save(update_fields=["used"])
        user = challenge.user
        User.objects.filter(pk=user.pk).update(last_login=timezone.now())
        log_event(user, "auth.login_succeeded", f"s'est connecté(e) ({user.get_role_display()}) avec un code reçu par e-mail.")
        return Response({"authenticated": True, **web_sessions.start_session(
            request, user, remember=request.data.get("remember_me") is True
        )})

    def _resend(self, challenge):
        elapsed = (timezone.now() - challenge.sent_at).total_seconds()
        wait = int(LoginChallenge.RESEND_COOLDOWN_SECONDS - elapsed)
        if wait > 0:
            raise ValidationError({"code": "resend_wait", "detail": f"Patientez {wait} s avant de demander un nouveau code.", "retry_after": wait})
        try:
            two_factor.resend(challenge)
        except Exception:
            two_factor.logger.exception("Renvoi du code de connexion impossible (user %s)", challenge.user_id)
            raise ValidationError({"code": "send_failed", "detail": "Le code n'a pas pu être renvoyé. Réessayez dans quelques instants."})
        return Response(two_factor.pending_response(challenge))


class MeView(APIView):
    """Profil du compte connecté : consultation et auto-modification
    (informations personnelles, photo, préférences d'environnement)."""

    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get(self, request):
        return Response(MeSerializer(request.user, context={"request": request}).data)

    def patch(self, request):
        serializer = MeUpdateSerializer(request.user, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(MeSerializer(request.user, context={"request": request}).data)


class ChangePasswordView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        serializer = ChangePasswordSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)
        serializer.save()
        # Toutes les sessions sont fermées (autres appareils compris) ; celle-ci
        # reste ouverte, re-signée avec le nouveau mot de passe.
        user = request.user
        from .models import UserSession

        current_key = request.session.session_key
        revoke_sessions([user], reason=UserSession.Reason.USER, keep_session_key=current_key)
        log_event(user, "auth.sessions_revoked", "a fermé ses autres sessions en changeant son mot de passe.")
        user.refresh_from_db(fields=["sessions_revoked_at"])
        update_session_auth_hash(request._request, user)
        # La clé de session vient d'être renouvelée : la ligne « Mes
        # appareils » de cet appareil la suit.
        UserSession.objects.filter(session_key=current_key).update(session_key=request.session.session_key)
        request.session[web_sessions.AUTH_AT] = user.sessions_revoked_at.timestamp()
        return Response({"detail": "Mot de passe mis à jour."})


class LogoutView(APIView):
    """Déconnexion de cet appareil (les autres restent connectés)."""

    permission_classes = [permissions.AllowAny]
    authentication_classes = []

    def post(self, request):
        user = None
        # Session web : lue directement (DRF a déjà remplacé request.user par
        # un anonyme, cette vue n'ayant aucune classe d'authentification).
        session = request._request.session
        if SESSION_KEY in session:
            user = User.objects.filter(pk=session.get(SESSION_KEY)).first()
            django_logout(request._request)
        if user is not None:
            log_event(user, "auth.logout", "s'est déconnecté(e).")
        return Response(status=204)


@method_decorator(ensure_csrf_cookie, name="get")
class CsrfView(APIView):
    """Jeton CSRF à joindre (en-tête X-CSRFToken) aux écritures du client
    web. Remis dans le corps : le cookie lui-même reste HttpOnly."""

    permission_classes = [permissions.AllowAny]
    authentication_classes = []

    def get(self, request):
        return Response({"csrf_token": get_token(request._request)})


class SessionStateView(APIView):
    """État de la session : qui, jusqu'à quand. Lu avec `X-Session-Passive: 1`
    par le front pour ne pas prolonger la session en la consultant."""

    def get(self, request):
        user = MeSerializer(request.user, context={"request": request}).data
        return Response({**web_sessions.session_info(request._request), "user": user})


class SessionRefreshView(APIView):
    """« Rester connecté » : l'activité est notée tout de suite, sans attendre
    la minute qui limite les écritures."""

    def post(self, request):
        web_sessions.touch(request._request, force=True)
        return Response(web_sessions.session_info(request._request))


class ForgotPasswordView(APIView):
    """Déclenchée depuis l'écran de connexion ('mot de passe oublié'). Ne
    réinitialise rien elle-même : elle crée une demande à traiter par
    l'Admin Entreprise (pour un Manager/Membre) ou par le Super Admin
    (pour un Admin Entreprise), qui réinitialisera ensuite au mot de passe
    par défaut (123456)."""

    permission_classes = [permissions.AllowAny]
    throttle_scope = "forgot_password"

    def post(self, request):
        serializer = ForgotPasswordSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        identifier = serializer.validated_data["email"]

        # Réponse strictement identique dans tous les cas (compte inexistant,
        # Super Admin, ou compte normal) : révéler qu'un identifiant existe —
        # ou pire, qu'il appartient à un Super Admin — permettrait de
        # fingerprinter des comptes à haute valeur pour du credential
        # stuffing/phishing ciblé.
        generic_message = (
            "Si un compte existe avec cet identifiant, une demande de réinitialisation "
            "a été transmise à votre administrateur."
        )

        user = User.objects.filter(
            Q(email__iexact=identifier) | Q(generated_login__iexact=identifier)
        ).first()

        if user and user.role != User.Role.SUPER_ADMIN:
            PasswordResetRequest.objects.get_or_create(user=user, resolved=False)
        # Un compte Super Admin n'a personne à notifier (pas d'Admin
        # Entreprise au-dessus) : aucune demande n'est créée, mais la réponse
        # reste identique — le traitement passe par le support technique.

        return Response(
            {
                "detail": "Une demande de réinitialisation a été envoyée à "
                "l'administrateur de votre entreprise. Il/elle réinitialisera votre "
                "mot de passe au mot de passe par défaut (123456)."
            }
        )


class CompanyViewSet(viewsets.ModelViewSet):
    """Réservé au Super Admin : CRUD complet sur les entreprises clientes."""

    queryset = Company.objects.select_related("admin_user").all()
    serializer_class = CompanySerializer

    def get_permissions(self):
        if self.action in ("list", "retrieve"):
            return [permissions.IsAuthenticated()]
        return [IsSuperAdmin()]

    def get_queryset(self):
        user = self.request.user
        if user.role == User.Role.SUPER_ADMIN:
            return Company.objects.select_related("admin_user").all()
        return Company.objects.select_related("admin_user").filter(id=user.company_id)

    def perform_create(self, serializer):
        company = serializer.save()
        log_event(
            self.request.user,
            "company.created",
            f"a créé l'entreprise « {company.name} » (formule {company.plan}).",
            company=company,
        )

    def perform_update(self, serializer):
        previous_plan = serializer.instance.plan
        previous_scope = serializer.instance.display_scope
        previous_criteria = serializer.instance.cohesion_criteria
        previous_branding = serializer.instance.branding
        previous_framework = serializer.instance.feedback360_framework
        company = serializer.save()
        if company.feedback360_framework != previous_framework:
            log_event(
                self.request.user,
                "company.feedback360_framework_changed",
                f"a choisi le référentiel « {company.get_feedback360_framework_display()} » pour le 360° Feedback de « {company.name} ».",
                company=company,
            )
        if company.branding != previous_branding:
            log_event(self.request.user, "company.branding_changed", f"a modifié l'affichage du logo de « {company.name} ».", company=company)
        if company.cohesion_criteria != previous_criteria:
            log_event(
                self.request.user,
                "company.cohesion_criteria_changed",
                f"a modifié les critères de cohésion de « {company.name} ».",
                company=company,
            )
        if company.display_scope != previous_scope:
            log_event(
                self.request.user,
                "company.display_scope_changed",
                f"a modifié les rubriques affichées pour « {company.name} ».",
                company=company,
            )
        if company.plan != previous_plan:
            log_event(
                self.request.user,
                "company.plan_changed",
                f"a changé la formule de « {company.name} » : {previous_plan} → {company.plan}.",
                company=company,
            )

    @action(detail=True, methods=["get", "post"], url_path="two-factor")
    def two_factor_settings(self, request, pk=None):
        """Double authentification de l'entreprise : état, comptes sans adresse
        e-mail réelle (ils ne pourront plus se connecter), et activation."""
        company = self.get_object()
        if request.method == "POST":
            enabled = request.data.get("enabled")
            if not isinstance(enabled, bool):
                raise ValidationError({"detail": "Indiquez si la double authentification doit être activée ou non."})
            if enabled and not two_factor.email_sending_ready():
                raise ValidationError({
                    "detail": "L'envoi d'e-mails n'est pas configuré sur ce serveur (Brevo) : "
                    "personne ne recevrait son code. Configurez l'envoi avant d'activer la double authentification.",
                })
            if company.two_factor_enabled != enabled:
                company.two_factor_enabled = enabled
                company.save(update_fields=["two_factor_enabled"])
                log_event(
                    request.user,
                    "company.2fa_enabled" if enabled else "company.2fa_disabled",
                    f"a {'activé' if enabled else 'désactivé'} la double authentification par e-mail pour « {company.name} ».",
                    company=company,
                )
        accounts = [
            {
                "id": u.id,
                "full_name": u.get_full_name(),
                "login": u.generated_login,
                "email": u.email,
                "role": u.role,
                "is_active": u.is_active,
                "has_real_email": has_real_email(u),
            }
            for u in User.objects.filter(company=company).order_by("generated_login", "email")
        ]
        return Response({
            "enabled": company.two_factor_enabled,
            "sending_ready": two_factor.email_sending_ready(),
            "accounts": accounts,
        })

    @action(detail=True, methods=["post"], url_path="account-email")
    def account_email(self, request, pk=None):
        """Renseigne la vraie adresse e-mail d'un compte de l'entreprise (elle
        reçoit les codes de connexion et sert aussi d'identifiant de connexion)."""
        company = self.get_object()
        user = User.objects.filter(company=company, pk=request.data.get("user")).first()
        if user is None:
            raise ValidationError({"detail": "Ce compte n'appartient pas à cette entreprise ou n'existe plus."})
        from django.core.validators import validate_email
        from django.core.exceptions import ValidationError as DjangoValidationError
        email = str(request.data.get("email") or "").strip().lower()
        try:
            validate_email(email)
        except DjangoValidationError:
            raise ValidationError({"email": f"« {email or '(vide)'} » n'est pas une adresse e-mail valide."})
        if not has_real_email(User(email=email)):
            raise ValidationError({"email": "Saisissez une adresse e-mail réelle : les adresses en .pmc.local ou .pmc ne reçoivent rien."})
        other = User.objects.filter(Q(email__iexact=email) | Q(generated_login__iexact=email)).exclude(pk=user.pk).first()
        if other is not None:
            raise ValidationError({"email": f"L'adresse {email} est déjà utilisée par le compte {other.generated_login or other.get_full_name()}."})
        previous = user.email
        user.email = email
        user.save(update_fields=["email"])
        log_event(
            request.user,
            "user.email_changed",
            f"a remplacé l'adresse e-mail de {user.generated_login or user.get_full_name()} ({previous} → {email}).",
            company=company,
        )
        return Response({"id": user.id, "email": user.email, "has_real_email": has_real_email(user)})

    @action(detail=True, methods=["post", "delete"], url_path="logo", parser_classes=[MultiPartParser, FormParser])
    def logo(self, request, pk=None):
        """Dépose (POST, champ `logo`) ou retire (DELETE) le logo de l'entreprise."""
        company = self.get_object()
        if request.method == "DELETE":
            if company.logo:
                company.logo.delete(save=False)
            company.logo = None
            company.save(update_fields=["logo", "updated_at"])
            log_event(request.user, "company.logo_removed", f"a retiré le logo de « {company.name} ».", company=company)
        else:
            content = company_branding.normalized_logo(request.FILES.get("logo"))
            if company.logo:
                company.logo.delete(save=False)
            company.logo.save(f"{company.slug or company.pk}.png", content, save=False)
            company.save(update_fields=["logo", "updated_at"])
            log_event(request.user, "company.logo_changed", f"a déposé un nouveau logo pour « {company.name} ».", company=company)
        return Response(CompanySerializer(company, context={"request": request}).data)

    @action(detail=True, methods=["post"], url_path="toggle-active")
    def toggle_active(self, request, pk=None):
        """Bloque/débloque l'ENTREPRISE entière (tous ses utilisateurs
        perdent/retrouvent l'accès), par opposition au blocage individuel du
        CEO déjà possible via /users/{id}/toggle-active/."""
        company = self.get_object()
        company.is_active = not company.is_active
        company.save(update_fields=["is_active"])
        if not company.is_active:
            revoke_sessions(User.objects.filter(company=company))
        log_event(
            request.user,
            "company.blocked" if not company.is_active else "company.unblocked",
            f"a {'bloqué' if not company.is_active else 'débloqué'} l'entreprise « {company.name} ».",
            company=company,
        )
        return Response(CompanySerializer(company).data)

    @staticmethod
    def _account_targets(company, include_admin):
        """Comptes visés par les actions groupées du Super Admin : Managers et
        Membres, plus le CEO (Admin Entreprise) quand c'est demandé."""
        roles = [User.Role.MANAGER, User.Role.MEMBER]
        if include_admin:
            roles.append(User.Role.COMPANY_ADMIN)
        return User.objects.filter(company=company, role__in=roles)

    @staticmethod
    def _logins(users):
        """Identifiants des comptes touchés, pour que le journal dise qui a
        été concerné et pas seulement combien."""
        return ", ".join(sorted(u.generated_login or u.email for u in users))

    @staticmethod
    def _include_admin(request):
        value = request.data.get("include_admin", False)
        if not isinstance(value, bool):
            raise ValidationError({"include_admin": "Indiquez true ou false."})
        return value

    @action(detail=True, methods=["get"], url_path="accounts-summary")
    def accounts_summary(self, request, pk=None):
        """Décompte des comptes de l'entreprise, pour l'écran des actions
        groupées (réinitialisation des mots de passe, blocage)."""
        company = self.get_object()
        users = User.objects.filter(company=company)
        admins = users.filter(role=User.Role.COMPANY_ADMIN)
        return Response(
            {
                "total": users.count(),
                "active": users.filter(is_active=True).count(),
                "blocked": users.filter(is_active=False).count(),
                "admins": admins.count(),
                "admins_blocked": admins.filter(is_active=False).count(),
            }
        )

    @action(detail=True, methods=["post"], url_path="reset-passwords")
    def reset_passwords(self, request, pk=None):
        """Remet d'un seul geste le même mot de passe à tous les comptes de
        l'entreprise — typiquement avant ou après une démo. Mot de passe par
        défaut (123456) si aucun n'est fourni ; les règles de complexité
        Django ne s'appliquent pas ici, puisqu'il s'agit d'un mot de passe
        provisoire communiqué par le cabinet."""
        company = self.get_object()
        include_admin = self._include_admin(request)
        password = request.data.get("password") or DEFAULT_PASSWORD
        if not isinstance(password, str):
            raise ValidationError({"password": "Le mot de passe doit être un texte."})
        if len(password) < 6:
            raise ValidationError({"password": "Le mot de passe doit contenir au moins 6 caractères."})
        if len(password) > 128:
            raise ValidationError({"password": "Le mot de passe ne doit pas dépasser 128 caractères."})
        if password != password.strip() or any(ch.isspace() for ch in password):
            raise ValidationError({"password": "Le mot de passe ne doit pas contenir d'espace."})
        must_change = request.data.get("must_change_password", True)
        if not isinstance(must_change, bool):
            raise ValidationError({"must_change_password": "Indiquez true ou false."})

        targets = list(self._account_targets(company, include_admin))
        if not targets:
            raise ValidationError({"detail": "Aucun compte à réinitialiser dans cette entreprise."})
        # Un seul hachage pour tous : le hacher par compte coûterait plusieurs
        # secondes sur une entreprise de démo de 100 comptes.
        user = targets[0]
        user.set_password(password)
        hashed = user.password
        User.objects.filter(id__in=[u.id for u in targets]).update(
            password=hashed, must_change_password=must_change
        )
        revoke_sessions(targets)
        closed = PasswordResetRequest.objects.filter(
            user_id__in=[u.id for u in targets], resolved=False
        ).update(resolved=True, resolved_at=timezone.now(), resolved_by=request.user)
        # Le mot de passe lui-même n'est jamais écrit dans le journal : on
        # note seulement s'il s'agit de celui par défaut.
        log_event(
            request.user,
            "user.password_reset",
            f"a réinitialisé le mot de passe de {len(targets)} compte(s) de « {company.name} »"
            f"{' (CEO compris)' if include_admin else ' (CEO non compris)'}. "
            f"Mot de passe : {'par défaut' if password == DEFAULT_PASSWORD else 'personnalisé'} ; "
            f"changement imposé à la prochaine connexion : {'oui' if must_change else 'non'}"
            f"{f' ; {closed} demande(s) de réinitialisation en attente close(s)' if closed else ''}. "
            f"Comptes : {self._logins(targets)}.",
            company=company,
        )
        return Response(
            {
                "updated": len(targets),
                "password": password,
                "must_change_password": must_change,
                "include_admin": include_admin,
            }
        )

    @action(detail=True, methods=["post"], url_path="set-users-active")
    def set_users_active(self, request, pk=None):
        """Bloque (ou débloque) tous les comptes de l'entreprise sans toucher
        à l'entreprise elle-même : à la fin d'une démo, les comptes sont
        fermés, et on les rouvre tels quels pour la suivante."""
        company = self.get_object()
        include_admin = self._include_admin(request)
        active = request.data.get("is_active")
        if not isinstance(active, bool):
            raise ValidationError(
                {"is_active": "Indiquez true pour débloquer ou false pour bloquer."}
            )
        targets = list(self._account_targets(company, include_admin).exclude(is_active=active))
        count = len(targets)
        if count:
            User.objects.filter(id__in=[u.id for u in targets]).update(is_active=active)
            if not active:
                revoke_sessions(targets)
            log_event(
                request.user,
                "user.unblocked" if active else "user.blocked",
                f"a {'débloqué' if active else 'bloqué'} {count} compte(s) de « {company.name} »"
                f"{' (CEO compris)' if include_admin else ' (CEO non compris)'}. "
                f"Comptes : {self._logins(targets)}.",
                company=company,
            )
        return Response({"updated": count, "is_active": active, "include_admin": include_admin})

    def perform_destroy(self, instance):
        """Suppression d'une entreprise = suppression en cascade de toutes
        ses données (utilisateurs, départements, évaluations, référentiels de
        compétences, etc.), réservée au Super Admin.

        Evaluation.campaign est volontairement en PROTECT pour empêcher la
        suppression accidentelle d'UNE SEULE campagne encore utilisée (depuis
        l'écran Campagnes d'évaluation) — mais ce garde-fou bloquerait aussi
        la cascade automatique de Django lors de la suppression de
        l'entreprise entière (les évaluations ne sont pas supprimées avant
        leurs campagnes dans l'ordre de collecte de Django). On supprime donc
        explicitement les évaluations de l'entreprise en premier, avant de
        laisser la cascade standard s'occuper du reste.
        """
        from apps.evaluations.models import Evaluation

        company_name = instance.name
        Evaluation.objects.filter(user__company=instance).delete()
        instance.delete()
        log_event(
            self.request.user,
            "company.deleted",
            f"a supprimé l'entreprise « {company_name} » et toutes ses données.",
            company_name=company_name,
        )

    @action(detail=True, methods=["post"], url_path="bulk-upload-users", parser_classes=[MultiPartParser])
    def bulk_upload_users(self, request, pk=None):
        """Charge des utilisateurs en masse depuis un CSV :
        colonnes attendues -> prenom,nom,email,login,poste,departement_code,service_code,role
        `email`, `login`, `service_code` et `role` sont optionnels (role par
        défaut: MEMBER). `login` impose l'identifiant de connexion au lieu de
        le dériver du nom, pour un import où ils sont décidés à l'avance. `service_code` rattache la personne à un service : il doit
        désigner un service de la direction indiquée par `departement_code` —
        un décalage entre les deux colonnes est refusé ligne à ligne plutôt
        que d'affecter silencieusement la personne au mauvais endroit.
        Génère un login/mot de passe par défaut (123456, à changer à la
        première connexion) quand l'email n'est pas fourni.
        """
        company = self.get_object()
        upload = request.FILES.get("file")
        if not upload:
            raise ValidationError({"file": "Fichier CSV requis."})

        try:
            decoded = upload.read().decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise ValidationError({"file": "Encodage invalide, utilisez de l'UTF-8."}) from exc

        reader = csv.DictReader(io.StringIO(decoded))
        required_columns = {"prenom", "nom", "departement_code"}
        if not reader.fieldnames or not required_columns.issubset(
            {f.strip().lower() for f in reader.fieldnames}
        ):
            raise ValidationError(
                {"file": "Colonnes attendues: prenom,nom,email,poste,departement_code,service_code,role"}
            )

        departments_by_code = {d.code: d for d in company.departments.all()}
        created, errors = [], []

        for row_number, raw_row in enumerate(reader, start=2):
            row = {(k or "").strip().lower(): (v or "").strip() for k, v in raw_row.items()}
            first_name, last_name = row.get("prenom", ""), row.get("nom", "")
            dept_code = row.get("departement_code", "").upper()
            service_code = row.get("service_code", "").upper()
            role = (row.get("role") or User.Role.MEMBER).upper()

            if not first_name or not last_name:
                errors.append({"row": row_number, "error": "Prénom et nom requis."})
                continue
            if dept_code not in departments_by_code:
                errors.append({"row": row_number, "error": f"Département inconnu: {dept_code}"})
                continue
            if role not in (User.Role.MEMBER, User.Role.MANAGER):
                errors.append({"row": row_number, "error": f"Rôle invalide: {role}"})
                continue

            target_department = departments_by_code[dept_code]
            if service_code:
                service = departments_by_code.get(service_code)
                if service is None:
                    errors.append({"row": row_number, "error": f"Service inconnu: {service_code}"})
                    continue
                from apps.core.scoping import descendant_ids

                if service.id not in descendant_ids([target_department.id], target_department.company_id):
                    errors.append(
                        {
                            "row": row_number,
                            "error": (
                                f"Le service {service_code} ne dépend pas de la direction {dept_code} (à aucun niveau)."
                            ),
                        }
                    )
                    continue
                target_department = service

            # Colonne `login` facultative : elle permet d'imposer l'identifiant
            # de connexion au lieu de le dériver du nom. Utile pour un import
            # où les identifiants sont décidés à l'avance (EMP1, EMP2…) et
            # communiqués tels quels aux intéressés.
            wanted_login = (row.get("login") or "").strip()
            if wanted_login:
                if User.objects.filter(generated_login__iexact=wanted_login).exists():
                    errors.append({"row": row_number, "error": f"Login déjà utilisé: {wanted_login}"})
                    continue

            email = row.get("email") or ""
            if email:
                if User.objects.filter(email=email).exists():
                    errors.append({"row": row_number, "error": f"Email déjà utilisé: {email}"})
                    continue
                # Le login sert d'identifiant de connexion : unique
                # globalement, même quand un email réel est fourni.
                existing_logins = set(User.objects.values_list("generated_login", flat=True))
                login = wanted_login or unique_login(
                    make_login(first_name, last_name), existing_logins
                )
            elif wanted_login:
                login = wanted_login
                email = f"{wanted_login.lower()}@{company.slug}.pmc.local"
                if User.objects.filter(email=email).exists():
                    errors.append({"row": row_number, "error": f"Email déjà utilisé: {email}"})
                    continue
            else:
                login, email = unique_login_email(
                    make_login(first_name, last_name), f"{company.slug}.pmc.local"
                )

            user = User(
                email=email,
                first_name=first_name,
                last_name=last_name,
                position=row.get("poste", ""),
                role=role,
                company=company,
                department=target_department,
                generated_login=login,
                must_change_password=True,
            )
            user.set_password(DEFAULT_PASSWORD)
            user.save()
            created.append(
                {
                    "row": row_number,
                    "full_name": f"{first_name} {last_name}",
                    "email": email,
                    "login": login,
                    "department": target_department.name,
                    "role": role,
                    "password": DEFAULT_PASSWORD,
                }
            )

        if created:
            log_event(
                self.request.user,
                "user.bulk_created",
                f"a chargé {len(created)} collaborateur(s) par CSV dans « {company.name} ».",
                company=company,
            )

        return Response({"created": created, "errors": errors, "created_count": len(created)})


class DepartmentViewSet(CompanyScopedQuerySetMixin, viewsets.ModelViewSet):
    # `members` préchargé : le serializer expose l'effectif, et `count()` sur un
    # manager préchargé lit le cache au lieu de refaire un COUNT par département.
    queryset = Department.objects.select_related("manager", "company").prefetch_related("members")
    serializer_class = DepartmentSerializer
    company_lookup = "company_id"
    filterset_fields = ["company"]
    permission_classes = [permissions.IsAuthenticated]

    def get_permissions(self):
        if self.action in ("create", "update", "partial_update", "destroy"):
            return [IsSuperAdminOrCompanyAdminOrManager()]
        return [permissions.IsAuthenticated()]

    def get_queryset(self):
        qs = super().get_queryset()
        user = self.request.user
        if user.role == User.Role.MANAGER:
            # Un manager voit son/ses département(s) — et, s'il dirige une
            # direction, les services qui en dépendent.
            qs = qs.filter(id__in=readable_department_ids(self.request))
        return qs

    @action(detail=False, methods=["get"], url_path="reassign-targets")
    def reassign_targets(self, request):
        """Départements de l'entreprise vers lesquels un encadrant peut
        réaffecter un de ses collaborateurs (autre direction, autre service) :
        nom, rattachement et chef seulement, rien de leurs données."""
        user = request.user
        if user.role not in (User.Role.MANAGER, User.Role.COMPANY_ADMIN, User.Role.SUPER_ADMIN) or not user.company_id:
            raise PermissionDenied("Réservé à l'encadrement.")
        rows = Department.objects.filter(company_id=user.company_id).select_related("manager").order_by("name")
        return Response([
            {"id": d.id, "name": d.name, "parent": d.parent_id, "manager": d.manager_id,
             "manager_name": d.manager.get_full_name() if d.manager else None}
            for d in rows
        ])

    @action(detail=False, methods=["get"], url_path="peers")
    def peers(self, request):
        """Autres directions que le CEO autorise ce directeur à consulter en
        lecture seule, avec les rubriques accordées (sélecteur « Voir les autres
        directions »). Vide pour les autres rôles."""
        user = request.user
        if user.role != User.Role.MANAGER:
            return Response([])
        rubrics = {a.department_id: a.rubrics for a in PeerAccess.objects.filter(viewer=user)}
        return Response(
            [
                {
                    "id": d.id,
                    "name": d.name,
                    "manager_name": d.manager.get_full_name() if d.manager else "",
                    "manager_position": d.manager.position if d.manager else "",
                    "rubrics": rubrics.get(d.id, []),
                }
                for d in peer_directions(user).order_by("name")
            ]
        )

    def perform_create(self, serializer):
        user = self.request.user
        if user.role == User.Role.SUPER_ADMIN:
            company_id = self.request.data.get("company")
            if not company_id:
                raise ValidationError({"company": "Champ requis pour le Super Admin."})
            department = serializer.save(company_id=company_id)
        else:
            if user.role == User.Role.MANAGER:
                # Un directeur ne crée un service qu'à l'intérieur de sa direction.
                parent = serializer.validated_data.get("parent")
                if parent is None or parent.id not in managed_department_ids(user):
                    raise PermissionDenied("Vous ne pouvez créer un service qu'à l'intérieur de votre direction.")
                head = serializer.validated_data.get("manager")
                if head is not None and head.id != user.id and head.department_id not in managed_department_ids(user):
                    raise PermissionDenied("Choisissez comme chef du service vous-même ou une personne de votre direction.")
            department = serializer.save(company=user.company)
        log_event(
            user,
            "department.created",
            f"a créé le département « {department.name} » ({department.code}).",
            company=department.company,
        )

    @transaction.atomic
    def perform_update(self, serializer):
        before = {"name": serializer.instance.name, "code": serializer.instance.code, "manager_id": serializer.instance.manager_id}
        # Structure (chef, rattachement) réservée au CEO : un directeur qui la
        # changerait pourrait faire sortir un service, et ses membres, de sa
        # direction tout en gardant des accès à leurs comptes.
        if self.request.user.role == User.Role.MANAGER:
            data, inst = serializer.validated_data, serializer.instance
            if ("parent" in data and data["parent"] != inst.parent) or ("manager" in data and data["manager"] != inst.manager):
                raise PermissionDenied("Seul le CEO peut changer le chef ou le rattachement d'un département.")
        from apps.core.org_changes import appoint_head, realign_after_move, vacate_head

        # Le chef est posé par appoint_head/vacate_head, qui réalignent aussi les
        # responsables (membres, chefs des services rattachés).
        missing = object()
        new_head = serializer.validated_data.pop("manager", missing)
        old_parent = serializer.instance.parent_id
        if new_head is not missing and new_head is not None and not new_head.is_active:
            raise ValidationError({"manager": f"{new_head.get_full_name()} a un compte bloqué : débloquez-le avant d'en faire le chef du service."})
        department = serializer.save()
        if new_head is not missing and new_head != department.manager:
            if new_head is None:
                vacate_head(department)
            else:
                appoint_head(department, new_head)
            department.refresh_from_db()
        if department.parent_id != old_parent:
            realign_after_move(department)
        changed = [field for field, old in before.items() if old != getattr(department, field)]
        if changed:
            log_event(
                self.request.user,
                "department.updated",
                f"a modifié le département « {department.name} » ({', '.join(changed)}).",
                company=department.company,
            )

    def perform_destroy(self, instance):
        if instance.members.exists():
            raise ValidationError(
                {"detail": "Impossible de supprimer un département qui a des membres."}
            )
        name, code, company = instance.name, instance.code, instance.company
        instance.delete()
        log_event(
            self.request.user,
            "department.deleted",
            f"a supprimé le département « {name} » ({code}).",
            company=company,
        )


class UserViewSet(CompanyScopedQuerySetMixin, viewsets.ModelViewSet):
    queryset = User.objects.select_related("company", "department", "manager")
    company_lookup = "company_id"
    filterset_fields = ["company", "role", "department"]
    permission_classes = [permissions.IsAuthenticated]

    def get_permissions(self):
        # La lecture reste bornée par get_queryset() (tenant + équipe pour un
        # manager) ; l'écriture (création/modification/suppression de comptes)
        # est réservée aux rôles d'administration — jamais à un simple membre,
        # y compris sur son propre compte (l'auto-édition passe par /auth/me/).
        if self.action in ("create", "update", "partial_update", "destroy"):
            return [permissions.IsAuthenticated(), IsSuperAdminOrCompanyAdminOrManager()]
        return [permissions.IsAuthenticated()]

    def get_serializer_class(self):
        if self.action == "create":
            return UserCreateSerializer
        return UserSerializer

    def get_queryset(self):
        qs = super().get_queryset()
        user = self.request.user
        if user.role == User.Role.MANAGER:
            # Un encadrant ne voit que les membres qu'il encadre : sa ou ses
            # équipes, services compris pour un directeur.
            visible = qs.filter(department_id__in=readable_department_ids(self.request))
            if not viewing_peer(self.request):
                visible = visible | qs.filter(id=user.id)
            # Les directeurs se voient entre eux : sur demande explicite
            # (?leadership=1), la liste s'étend à l'équipe dirigeante de
            # l'entreprise. Le défaut reste borné à l'équipe — les écrans qui
            # listent « mes collaborateurs » ne doivent pas y trouver un pair.
            if self.request.query_params.get("leadership"):
                visible = visible | qs.filter(role__in=[User.Role.MANAGER, User.Role.COMPANY_ADMIN])
            qs = visible
        return qs.distinct()

    @action(detail=False, methods=["get"], url_path="colleagues")
    def colleagues(self, request):
        """Annuaire de l'entreprise, pour désigner un collègue (le destinataire
        d'un 360° Feedforward) : tous les comptes actifs, par ordre alphabétique,
        réduits à ce qu'il faut pour les reconnaître. Ouvert à tous les rôles —
        un manager y trouve aussi ceux qu'il n'encadre pas, que la liste des
        utilisateurs lui masque."""
        people = User.objects.filter(company_id=request.user.company_id, is_active=True).exclude(company__isnull=True)
        rows = [
            {"id": u.id, "full_name": u.get_full_name() or u.email, "position": u.position, "avatar": u.avatar.url if u.avatar else None}
            for u in people
        ]
        rows.sort(key=lambda r: r["full_name"].casefold())
        return Response(rows)

    # Chiffres de l'aperçu de l'équipe dirigeante : libellé pour les messages, bornes admises.
    LEADERSHIP_STATS = {
        "age": ("l'âge", 18, 80),
        "years_in_role": ("l'expérience dans le poste", 0, 60),
        "years_in_company": ("l'ancienneté dans l'entreprise", 0, 60),
        "total_experience": ("l'expérience totale", 0, 60),
        "team_managers": ("le nombre de managers dans l'équipe", 0, 500),
    }

    @action(detail=False, methods=["post"], url_path="leadership-stats")
    def leadership_stats(self, request):
        """Saisie rapide, par le dirigeant, des chiffres affichés sous chaque
        membre de son équipe dirigeante. Tout est contrôlé avant d'écrire : une
        seule ligne en erreur et rien n'est enregistré. Une case vidée rend la
        main à la valeur calculée."""
        actor = request.user
        if actor.role != User.Role.COMPANY_ADMIN:
            raise PermissionDenied("Cette saisie est réservée au dirigeant de l'entreprise.")
        rows = request.data.get("rows")
        if not isinstance(rows, list) or not rows:
            raise ValidationError({"rows": "Aucune ligne à enregistrer."})
        people = {u.id: u for u in User.objects.filter(company_id=actor.company_id)}
        errors, updates = [], []
        for row in rows:
            person = people.get(row.get("user")) if isinstance(row, dict) else None
            if person is None:
                errors.append("Une ligne désigne une personne qui n'appartient pas à votre entreprise : rechargez la page.")
                continue
            name, stats = person.get_full_name(), {}
            for key, (label, low, high) in self.LEADERSHIP_STATS.items():
                value = row.get(key)
                if value is None or value == "":
                    continue
                if isinstance(value, bool) or not isinstance(value, int) or not (low <= value <= high):
                    errors.append(f"{name} : {label} doit être un nombre entier entre {low} et {high} (vous avez saisi {value!r}).")
                    continue
                stats[key] = value
            role, company, total, age = (stats.get(k) for k in ("years_in_role", "years_in_company", "total_experience", "age"))
            if role is not None and company is not None and role > company:
                errors.append(f"{name} : l'expérience dans le poste ({role}) ne peut pas dépasser l'ancienneté dans l'entreprise ({company}).")
            if company is not None and total is not None and company > total:
                errors.append(f"{name} : l'ancienneté dans l'entreprise ({company}) ne peut pas dépasser l'expérience totale ({total}).")
            if total is not None and age is not None and total > age - 15:
                errors.append(f"{name} : une expérience totale de {total} ans n'est pas compatible avec un âge de {age} ans.")
            updates.append((person, stats))
        if errors:
            raise ValidationError({"rows": errors})
        for person, stats in updates:
            person.leadership_stats = stats
            person.save(update_fields=["leadership_stats"])
        log_event(actor, "leadership.stats_updated", f"a mis à jour les chiffres de l'équipe dirigeante ({len(updates)} personne(s)).", company=actor.company)
        return Response({"updated": len(updates)})

    @action(detail=True, methods=["post"], url_path="appoint-head")
    def appoint_head(self, request, pk=None):
        """Le CEO place une personne à la tête d'un service, en une fois : elle
        y est affectée, devient manager si besoin, rend compte au chef du niveau
        au-dessus, et les membres de l'ancien chef passent sous elle."""
        from apps.core.org_changes import appoint_head

        actor = request.user
        if actor.role != User.Role.COMPANY_ADMIN:
            raise PermissionDenied("Seul le CEO peut nommer le chef d'un service.")
        person = self.get_object()
        if person.company_id != actor.company_id or person.role == User.Role.COMPANY_ADMIN:
            raise PermissionDenied("Cette personne ne peut pas être nommée chef d'un service.")
        if not person.is_active:
            raise ValidationError({"department": f"{person.get_full_name()} a un compte bloqué : débloquez-le avant d'en faire le chef d'un service."})
        dept_id = request.data.get("department")
        department = Department.objects.filter(pk=dept_id, company_id=actor.company_id).first() if dept_id else None
        if department is None:
            raise ValidationError({"department": "Choisissez le service dont cette personne devient le chef."})
        previous = department.manager
        appoint_head(department, person)
        log_event(
            actor,
            "department.head_appointed",
            f"a nommé {person.get_full_name()} chef de « {department.name} »"
            + (f" (à la place de {previous.get_full_name()})." if previous and previous.id != person.id else "."),
            company=actor.company,
        )
        person.refresh_from_db()
        return Response(self.get_serializer(person).data)

    @staticmethod
    def _assignable_roles(actor):
        """Rôles qu'un acteur a le droit d'attribuer à un compte (création ou
        changement de rôle) — jamais un rôle égal ou supérieur au sien, sauf
        pour le Super Admin."""
        if actor.role == User.Role.SUPER_ADMIN:
            return {User.Role.SUPER_ADMIN, User.Role.COMPANY_ADMIN, User.Role.MANAGER, User.Role.MEMBER}
        if actor.role == User.Role.COMPANY_ADMIN:
            return {User.Role.MANAGER, User.Role.MEMBER}
        if actor.role == User.Role.MANAGER:
            return {User.Role.MEMBER}
        return set()

    def perform_create(self, serializer):
        actor = self.request.user
        requested_role = serializer.validated_data.get("role")
        if requested_role not in self._assignable_roles(actor):
            raise PermissionDenied("Vous ne pouvez pas attribuer ce rôle.")
        department = serializer.validated_data.get("department")
        if actor.role == User.Role.MANAGER:
            # Un encadrant crée un collaborateur dans son département ou dans
            # n'importe quel service ou sous-service qui en dépend.
            if not department or department.id not in managed_department_ids(actor):
                raise PermissionDenied(
                    "Vous ne pouvez créer un collaborateur que dans votre direction ou dans l'un des services qui en dépendent, à tout niveau."
                )
        manager = self._checked_manager(actor, serializer.validated_data.get("manager"), department)
        new_user = serializer.save(company=actor.company, manager=manager)
        log_event(
            actor,
            "user.created",
            f"a créé le compte {new_user.get_full_name()} ({new_user.get_role_display()}).",
            company=new_user.company,
        )

    def perform_update(self, serializer):
        actor = self.request.user
        target = serializer.instance
        if not self._can_manage(actor, target):
            raise PermissionDenied("Vous ne pouvez pas modifier ce compte.")
        previous_role = target.role
        new_role = serializer.validated_data.get("role", target.role)
        if new_role != target.role and new_role not in self._assignable_roles(actor):
            raise PermissionDenied("Vous ne pouvez pas attribuer ce rôle.")
        # Un directeur réaffecte un collaborateur de son périmètre (déjà vérifié
        # par _can_manage) vers n'importe quel département de l'entreprise :
        # autre service de sa direction, autre direction, autre chef de
        # service. Le contrôle d'entreprise est fait dans _checked_manager.
        moved_from = target.department
        # L'adresse e-mail (qui reçoit les codes de connexion) n'est modifiable que par le CEO.
        if (
            actor.role == User.Role.MANAGER
            and "email" in serializer.validated_data
            and serializer.validated_data["email"] != target.email
        ):
            raise ValidationError({"email": "Seul le CEO peut modifier l'adresse e-mail d'un collaborateur."})
        extra = {}
        if "department" in serializer.validated_data or "manager" in serializer.validated_data:
            department = serializer.validated_data.get("department", target.department)
            # Changer d'affectation sans préciser de responsable : il passe sous le chef de son nouveau service.
            wanted = serializer.validated_data.get("manager") if "manager" in serializer.validated_data else (
                None if "department" in serializer.validated_data and department != target.department else target.manager
            )
            # Retrait de l'équipe : plus de responsable, quel que soit le choix envoyé.
            extra["manager"] = None if department is None else self._checked_manager(actor, wanted, department, target=target)
        updated = serializer.save(**extra)
        # Transfert par un directeur hors de son périmètre : il ne doit garder
        # aucun accès au compte (mot de passe qu'il connaîtrait, session ouverte).
        # Mot de passe aléatoire inconnu de tous ; le nouveau responsable le réinitialise.
        # Sortie du périmètre : transfert ailleurs ou retrait de l'équipe.
        if (
            actor.role == User.Role.MANAGER
            and "department" in serializer.validated_data
            and updated.department_id != (moved_from.id if moved_from else None)
            and (updated.department_id is None or updated.department_id not in managed_department_ids(actor))
        ):
            import secrets

            updated.set_password(secrets.token_urlsafe(24))
            updated.must_change_password = True
            updated.save(update_fields=["password", "must_change_password"])
            revoke_sessions([updated])
            LoginChallenge.objects.filter(user=updated).delete()
        if "department" in serializer.validated_data and updated.department_id != (moved_from.id if moved_from else None) and updated.department_id:
            log_event(
                actor,
                "user.reassigned",
                f"a réaffecté {updated.get_full_name()} de « {moved_from.name if moved_from else '—'} » à « {updated.department.name} »"
                f" (responsable : {updated.manager.get_full_name() if updated.manager else '—'}).",
                company=updated.company,
            )
        if updated.role != previous_role:
            log_event(
                actor,
                "user.role_changed",
                f"a changé le rôle de {updated.get_full_name()} : {previous_role} → {updated.role}.",
                company=updated.company,
            )

    def perform_destroy(self, instance):
        if not self._can_manage(self.request.user, instance):
            raise PermissionDenied("Vous ne pouvez pas supprimer ce compte.")
        from django.db.models.deletion import ProtectedError

        full_name, company = instance.get_full_name(), instance.company
        try:
            instance.delete()
        except ProtectedError:
            raise ValidationError({"detail": (
                f"Le compte de {full_name or instance.email} ne peut pas être supprimé : des données "
                "protégées y sont rattachées. Bloquez plutôt le compte ou retirez-le de l'équipe."
            )})
        log_event(
            self.request.user,
            "user.deleted",
            f"a supprimé le compte {full_name}.",
            company=company,
        )

    @staticmethod
    def _checked_manager(actor, manager, department, target=None):
        """Responsable direct d'un collaborateur. Sans choix explicite, c'est le
        chef du service où il est affecté — ou, si ce service n'a pas de chef,
        celui du premier niveau au-dessus qui en a un. Un choix explicite doit
        être une personne de l'entreprise, différente du collaborateur, et pour
        un encadrant, quelqu'un de son périmètre (ou lui-même)."""
        from apps.core.models import Department
        from apps.core.scoping import ancestor_ids

        if department is not None and actor.role != User.Role.SUPER_ADMIN and department.company_id != actor.company_id:
            raise ValidationError({"department": "Ce département n'appartient pas à votre entreprise."})
        if department is not None and target is not None and department.company_id != target.company_id:
            raise ValidationError({"department": "Ce département n'appartient pas à l'entreprise du collaborateur."})
        if manager is None and department is not None:
            chain = [department.id] + ancestor_ids(department)
            heads = dict(Department.objects.filter(pk__in=chain).values_list("id", "manager_id"))
            for dept_id in chain:
                head_id = heads.get(dept_id)
                if head_id and (target is None or head_id != target.id):
                    return User.objects.get(pk=head_id)
            return None
        if manager is None:
            return None
        if manager.company_id != actor.company_id and actor.role != User.Role.SUPER_ADMIN:
            raise ValidationError({"manager": "Le responsable choisi n'appartient pas à votre entreprise."})
        if target is not None and manager.id == target.id:
            raise ValidationError({"manager": "Un collaborateur ne peut pas être son propre responsable."})
        if target is not None:
            # Pas de boucle : le chef choisi ne doit pas dépendre, même de loin, du collaborateur.
            cursor, seen = manager.manager_id, set()
            while cursor and cursor not in seen:
                if cursor == target.id:
                    raise ValidationError({"manager": f"{manager.get_full_name() or manager.email} dépend déjà de {target.get_full_name() or target.email} : il ne peut pas devenir son chef direct."})
                seen.add(cursor)
                cursor = User.objects.filter(pk=cursor).values_list("manager_id", flat=True).first()
        scope = managed_department_ids(actor) if actor.role == User.Role.MANAGER else set()
        outside = actor.role == User.Role.MANAGER and department is not None and department.id not in scope
        if outside and (manager.id == actor.id or manager.department_id in scope):
            raise ValidationError({"manager": "Hors de votre direction, choisissez comme responsable le chef du service d'arrivée ou un chef au-dessus, ni vous-même ni une personne de votre équipe."})
        if outside or (actor.role == User.Role.MANAGER and manager.id != actor.id and manager.department_id not in scope):
            # Destination hors de son périmètre : ni lui ni son équipe comme responsable.
            # Hors de son périmètre, seul le chef du service d'arrivée (ou d'un
            # niveau au-dessus) ou un collègue de ce service peut être choisi.
            from apps.core.models import Department as _D
            chain = ([department.id] + ancestor_ids(department)) if department is not None else []
            heads = set(_D.objects.filter(pk__in=chain).exclude(manager=None).values_list("manager_id", flat=True))
            if manager.id not in heads and not (department is not None and manager.department_id == department.id):
                raise ValidationError({"manager": "Choisissez comme responsable le chef du service d'arrivée, un chef au-dessus, ou un collègue de ce service."})
        return manager

    @staticmethod
    def _can_manage(actor, target):
        if actor.id == target.id:
            return False
        if actor.role == User.Role.SUPER_ADMIN:
            return True
        if actor.company_id != target.company_id:
            return False
        if actor.role == User.Role.COMPANY_ADMIN:
            return target.role in (User.Role.MANAGER, User.Role.MEMBER)
        if actor.role == User.Role.MANAGER:
            return target.role == User.Role.MEMBER and manages_user(actor, target)
        return False

    @action(detail=True, methods=["post"], url_path="reset-password")
    def reset_password(self, request, pk=None):
        target = self.get_object()
        if not self._can_manage(request.user, target):
            raise PermissionDenied("Vous ne pouvez pas réinitialiser ce compte.")
        target.set_password(DEFAULT_PASSWORD)
        target.must_change_password = True
        target.save(update_fields=["password", "must_change_password"])
        revoke_sessions([target])
        log_event(
            request.user,
            "user.password_reset",
            f"a réinitialisé le mot de passe de {target.get_full_name()}.",
            company=target.company,
        )
        return Response({"detail": "Mot de passe réinitialisé.", "password": DEFAULT_PASSWORD})

    @action(detail=True, methods=["post"], url_path="toggle-active")
    def toggle_active(self, request, pk=None):
        target = self.get_object()
        if not self._can_manage(request.user, target):
            raise PermissionDenied("Vous ne pouvez pas bloquer/débloquer ce compte.")
        target.is_active = not target.is_active
        target.save(update_fields=["is_active"])
        if not target.is_active:
            revoke_sessions([target])
        log_event(
            request.user,
            "user.blocked" if not target.is_active else "user.unblocked",
            f"a {'bloqué' if not target.is_active else 'débloqué'} le compte {target.get_full_name()}.",
            company=target.company,
        )
        return Response(UserSerializer(target).data)

    @action(detail=False, methods=["post"], url_path="bulk-toggle-active")
    def bulk_toggle_active(self, request):
        """Bloque (ou débloque) d'un seul geste tous les comptes de l'entreprise.
        Réservé à l'Admin Entreprise (le « CEO ») : il agit sur ses Managers et
        Membres, jamais sur son propre compte ni sur une autre entreprise."""
        user = request.user
        if user.role != User.Role.COMPANY_ADMIN or user.company_id is None:
            raise PermissionDenied("Seul l'Admin Entreprise peut bloquer tous les comptes.")
        active = request.data.get("is_active")
        if not isinstance(active, bool):
            raise ValidationError(
                {"is_active": "Indiquez true pour débloquer ou false pour bloquer."}
            )
        targets = User.objects.filter(
            company_id=user.company_id,
            role__in=(User.Role.MANAGER, User.Role.MEMBER),
        ).exclude(id=user.id).exclude(is_active=active)
        count = targets.count()
        if count:
            ids = list(targets.values_list("id", flat=True))
            targets.update(is_active=active)
            if not active:
                revoke_sessions(ids)
            log_event(
                user,
                "user.unblocked" if active else "user.blocked",
                f"a {'débloqué' if active else 'bloqué'} {count} compte(s) de l'entreprise.",
                company=user.company,
            )
        return Response({"updated": count, "is_active": active})


class PasswordResetRequestViewSet(viewsets.ReadOnlyModelViewSet):
    """Demandes 'mot de passe oublié' à traiter. Un Admin Entreprise voit les
    demandes de ses Managers/Membres ; le Super Admin voit celles des Admin
    Entreprise (toutes entreprises confondues)."""

    serializer_class = PasswordResetRequestSerializer
    permission_classes = [permissions.IsAuthenticated]
    filterset_fields = ["resolved"]
    queryset = PasswordResetRequest.objects.select_related(
        "user", "user__company", "resolved_by"
    )

    def get_queryset(self):
        user = self.request.user
        qs = super().get_queryset()
        if user.role == User.Role.SUPER_ADMIN:
            return qs.filter(user__role=User.Role.COMPANY_ADMIN)
        if user.role == User.Role.COMPANY_ADMIN:
            return qs.filter(
                user__company_id=user.company_id,
                user__role__in=(User.Role.MANAGER, User.Role.MEMBER),
            )
        return qs.none()

    @action(detail=True, methods=["post"])
    def resolve(self, request, pk=None):
        reset_request = self.get_object()
        target = reset_request.user
        if not UserViewSet._can_manage(request.user, target):
            raise PermissionDenied("Vous ne pouvez pas traiter cette demande.")
        target.set_password(DEFAULT_PASSWORD)
        target.must_change_password = True
        target.save(update_fields=["password", "must_change_password"])
        revoke_sessions([target])
        reset_request.resolved = True
        reset_request.resolved_at = timezone.now()
        reset_request.resolved_by = request.user
        reset_request.save(update_fields=["resolved", "resolved_at", "resolved_by"])
        log_event(
            request.user,
            "user.password_reset_request_resolved",
            f"a traité la demande de réinitialisation de {target.get_full_name()}.",
            company=target.company,
        )
        return Response(PasswordResetRequestSerializer(reset_request).data)


class AuditLogFilter(django_filters.FilterSet):
    # `created_at__date` plutôt que `created_at` directement : bornes
    # inclusives sur le jour choisi, sans que l'appelant ait à composer un
    # horodatage complet pour "jusqu'au 31 inclus".
    date_from = django_filters.DateFilter(field_name="created_at", lookup_expr="date__gte")
    date_to = django_filters.DateFilter(field_name="created_at", lookup_expr="date__lte")
    # `company_name`/`actor_name` sont des instantanés texte figés à
    # l'écriture (voir AuditLog.__doc__) — pas de relation à joindre,
    # une simple recherche insensible à la casse suffit.
    company_name = django_filters.CharFilter(field_name="company_name", lookup_expr="icontains")

    class Meta:
        model = AuditLog
        fields = ["action", "date_from", "date_to", "company_name"]


class AuditLogViewSet(viewsets.ReadOnlyModelViewSet):
    """Journal d'activité de la plateforme — réservé au Super Admin."""

    # Aucun préchargement n'est utile ici : le journal fige le nom de
    # l'auteur et celui de l'entreprise à l'écriture (`actor_name`,
    # `company_name`), et n'expose de la relation que l'identifiant. Une
    # jointure n'apporterait rien — et « company » n'est même pas une
    # relation de ce modèle.
    queryset = AuditLog.objects.all()
    serializer_class = AuditLogSerializer
    permission_classes = [IsSuperAdmin]
    filter_backends = [DjangoFilterBackend, filters.SearchFilter]
    filterset_class = AuditLogFilter
    # Une seule zone de recherche libre côté écran, qui couvre à la fois
    # "qui" (auteur) et "quoi" (description) — le filtre entreprise reste
    # séparé puisqu'il a son propre champ dédié dans l'UI.
    search_fields = ["description", "actor_name", "ip_address", "country_name"]

    @action(detail=False, methods=["get"], url_path="export")
    def export(self, request):
        """Export CSV du journal filtré — mêmes filtres que la liste
        affichée à l'écran (période, entreprise, recherche, type
        d'événement), jamais l'intégralité du journal en un clic."""
        queryset = self.filter_queryset(self.get_queryset())
        response = HttpResponse(content_type="text/csv")
        response["Content-Disposition"] = 'attachment; filename="journal-activite.csv"'
        writer = csv.writer(response)
        writer.writerow(
            ["Date", "Auteur", "Rôle", "Entreprise", "Type d'événement", "Description", "Adresse IP", "Pays"]
        )
        for log in queryset.iterator():
            writer.writerow([
                timezone.localtime(log.created_at).strftime("%Y-%m-%d %H:%M:%S"),
                log.actor_name,
                log.actor_role,
                log.company_name,
                log.action,
                log.description,
                log.ip_address or "",
                log.country_name or log.country_code,
            ])
        return response


class PerformanceProfileViewSet(CompanyScopedQuerySetMixin, viewsets.ModelViewSet):
    """Fiche "Performances" 360° — même règles de visibilité que les autres
    fiches individuelles (évaluations, forces & faiblesses) : un manager ne
    voit/édite que sa propre équipe (+ lui-même), un membre ne voit que la
    sienne."""

    queryset = PerformanceProfile.objects.select_related("user")
    serializer_class = PerformanceProfileSerializer
    company_lookup = "user__company_id"
    filterset_fields = ["user"]

    # Ce que l'évaluation ou le manager attribue : un collaborateur ne le fixe pas
    # lui-même en remplissant sa propre fiche.
    ASSESSED_FIELDS = ("performance_pct", "performer_category")

    def get_permissions(self):
        # Chacun peut renseigner sa propre fiche (l'écran de saisie de l'employé) ;
        # les autres écritures restent réservées au CEO et aux managers.
        if self.action == "save_for_user":
            return [permissions.IsAuthenticated()]
        if self.action in ("create", "update", "partial_update", "destroy"):
            return [IsCompanyAdminOrManager()]
        return [permissions.IsAuthenticated()]

    def get_queryset(self):
        qs = super().get_queryset()
        user = self.request.user
        if user.role == user.Role.MANAGER:
            own = qs.filter(user=user)
            qs = qs.filter(user__department_id__in=readable_department_ids(self.request))
            if not viewing_peer(self.request):
                qs = qs | own
        elif user.role == user.Role.MEMBER:
            qs = qs.filter(user=user)
        return qs.distinct()

    @action(detail=False, methods=["put"], url_path="save-for-user")
    def save_for_user(self, request):
        target_user_id = request.data.get("user")
        try:
            target_user = User.objects.select_related("company", "department").get(pk=target_user_id)
        except (User.DoesNotExist, TypeError, ValueError):
            raise ValidationError({"user": "Collaborateur introuvable."})
        require_same_company(request.user, target_user=target_user)

        actor = request.user
        if actor.role == actor.Role.SUPER_ADMIN:
            raise PermissionDenied("Le Super Admin n'est rattaché à aucune entreprise : il ne renseigne pas de fiche.")
        data = request.data
        if actor.role == actor.Role.MEMBER:
            if target_user.id != actor.id:
                raise PermissionDenied("Vous ne pouvez renseigner que votre propre fiche.")
            data = {k: v for k, v in request.data.items() if k not in self.ASSESSED_FIELDS}
        if actor.role == actor.Role.MANAGER and target_user.id != actor.id:
            is_own_team_member = manages_user(actor, target_user)
            if not is_own_team_member:
                raise ValidationError({"user": "Ce collaborateur ne fait pas partie de votre équipe."})

        profile, _ = PerformanceProfile.objects.get_or_create(user=target_user)
        serializer = PerformanceProfileSerializer(profile, data=data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        log_event(
            actor,
            "performanceprofile.updated",
            f"a mis à jour la fiche Performances de {target_user.get_full_name()}.",
            company=target_user.company,
        )
        return Response(serializer.data)


class GuessSheetViewSet(viewsets.ModelViewSet):
    """Fiches du jeu « Ma fiche ID-PMC » : chacun ne voit, ne modifie et ne
    supprime que les siennes, quel que soit son rôle."""

    serializer_class = GuessSheetSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        return GuessSheet.objects.filter(author=self.request.user)

    def perform_create(self, serializer):
        serializer.save(author=self.request.user, company=self.request.user.company)
