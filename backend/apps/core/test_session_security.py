import time
from datetime import timedelta
from unittest import mock

from django.core.cache import cache
from django.test import RequestFactory, TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.core.middleware import client_ip
from apps.core.models import Company, LoginFailure, PasswordResetRequest, User

LOGIN = "/api/auth/login/"
REFRESH = "/api/auth/refresh/"
ME = "/api/auth/me/"
LOGOUT = "/api/auth/logout/"
H = {"HTTP_HOST": "localhost"}


class SessionSecurityTests(TestCase):
    """Phase 0 : jetons révocables, verrouillage des identifiants, IP fiable."""

    def setUp(self):
        cache.clear()
        self.company = Company.objects.create(name="Sec Co", slug="sec-co")
        self.ceo = User.objects.create_user(
            email="ceo@s.co", password="Ceo-pass-123", role=User.Role.COMPANY_ADMIN,
            company=self.company, generated_login="SCEO",
        )
        self.member = User.objects.create_user(
            email="m@s.co", password="Member-pass-123", role=User.Role.MEMBER,
            company=self.company, generated_login="SM1", first_name="Awa",
        )
        self.admin = User.objects.create_user(
            email="sa@s.co", password="Admin-pass-123", role=User.Role.SUPER_ADMIN, generated_login="SSA",
        )

    # ------------------------------------------------------------------ outils
    def login(self, email, password):
        return APIClient().post(LOGIN, {"email": email, "password": password}, format="json", **H)

    def tokens(self, user, password):
        res = self.login(user.email, password)
        self.assertEqual(res.status_code, 200, res.data)
        return res.data["access"], res.data["refresh"]

    def bearer(self, access):
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {access}")
        return client

    def as_user(self, user):
        client = APIClient()
        client.force_authenticate(user)
        return client

    def assert_cut(self, access, refresh, code):
        res = self.bearer(access).get(ME, **H)
        self.assertEqual(res.status_code, 401)
        self.assertEqual(res.data["code"] if "code" in res.data else res.data["detail"].code, code)
        self.assertEqual(APIClient().post(REFRESH, {"refresh": refresh}, format="json", **H).status_code, 401)

    def backdate(self):
        """Les jetons de test sont émis dans la même seconde que la révocation :
        on avance l'horloge pour que la révocation soit postérieure."""
        return mock.patch("django.utils.timezone.now", return_value=timezone.now() + timedelta(seconds=2))

    # ------------------------------------------------------------- révocation
    def test_access_and_refresh_work_normally(self):
        access, refresh = self.tokens(self.member, "Member-pass-123")
        self.assertEqual(self.bearer(access).get(ME, **H).status_code, 200)
        res = APIClient().post(REFRESH, {"refresh": refresh}, format="json", **H)
        self.assertEqual(res.status_code, 200)
        self.assertNotIn("refresh", res.data)  # pas de rotation : les onglets partagent le même jeton

    def test_block_user_cuts_tokens(self):
        access, refresh = self.tokens(self.member, "Member-pass-123")
        with self.backdate():
            self.as_user(self.ceo).post(f"/api/users/{self.member.id}/toggle-active/", **H)
        self.member.refresh_from_db()
        self.assertFalse(self.member.is_active)
        self.assert_cut(access, refresh, "account_blocked")

    def test_reset_password_cuts_tokens(self):
        access, refresh = self.tokens(self.member, "Member-pass-123")
        with self.backdate():
            res = self.as_user(self.ceo).post(f"/api/users/{self.member.id}/reset-password/", **H)
        self.assertEqual(res.status_code, 200)
        self.assert_cut(access, refresh, "session_revoked")

    def test_resolve_reset_request_cuts_tokens(self):
        access, refresh = self.tokens(self.member, "Member-pass-123")
        req = PasswordResetRequest.objects.create(user=self.member)
        with self.backdate():
            res = self.as_user(self.ceo).post(f"/api/password-reset-requests/{req.id}/resolve/", **H)
        self.assertEqual(res.status_code, 200, res.data)
        self.assert_cut(access, refresh, "session_revoked")

    def test_platform_force_reset_cuts_tokens(self):
        access, refresh = self.tokens(self.member, "Member-pass-123")
        with self.backdate():
            res = self.as_user(self.admin).post(
                "/api/platform-users/force-reset/", {"company": self.company.id}, format="json", **H
            )
        self.assertEqual(res.status_code, 200, res.data)
        self.assert_cut(access, refresh, "session_revoked")

    def test_company_suspension_cuts_tokens(self):
        access, refresh = self.tokens(self.member, "Member-pass-123")
        self.as_user(self.admin).post(f"/api/companies/{self.company.id}/toggle-active/", **H)
        self.assert_cut(access, refresh, "company_suspended")

    def test_change_password_keeps_current_session_only(self):
        old_access, old_refresh = self.tokens(self.member, "Member-pass-123")
        # Ici la nouvelle paire est émise à l'heure réelle : on attend que la
        # seconde change plutôt que de décaler l'horloge.
        time.sleep(1.1)
        res = self.bearer(old_access).post(
            "/api/auth/change-password/",
            {"old_password": "Member-pass-123", "new_password": "Nouveau-mdp-2026"},
            format="json", **H,
        )
        self.assertEqual(res.status_code, 200, res.data)
        # La nouvelle paire remise par la réponse fonctionne…
        self.assertEqual(self.bearer(res.data["access"]).get(ME, **H).status_code, 200)
        # …l'ancienne (et donc celle des autres appareils) est refusée.
        self.assert_cut(old_access, old_refresh, "session_revoked")

    def test_logout_blacklists_this_device_only(self):
        _, refresh_a = self.tokens(self.member, "Member-pass-123")
        _, refresh_b = self.tokens(self.member, "Member-pass-123")
        self.assertEqual(APIClient().post(LOGOUT, {"refresh": refresh_a}, format="json", **H).status_code, 204)
        self.assertEqual(APIClient().post(REFRESH, {"refresh": refresh_a}, format="json", **H).status_code, 401)
        self.assertEqual(APIClient().post(REFRESH, {"refresh": refresh_b}, format="json", **H).status_code, 200)
        # Jeton absent ou illisible : la déconnexion réussit quand même.
        self.assertEqual(APIClient().post(LOGOUT, {"refresh": "abc"}, format="json", **H).status_code, 204)

    # ------------------------------------------------------------ verrouillage
    @override_settings(LOGIN_LOCKOUT_ATTEMPTS=3, LOGIN_LOCKOUT_MINUTES=15)
    def test_lockout_after_wrong_passwords(self):
        with mock.patch("apps.core.throttling.ClientIPScopedRateThrottle.allow_request", return_value=True):
            for _ in range(3):
                self.assertEqual(self.login("m@s.co", "mauvais").status_code, 401)
            res = self.login("M@s.co", "Member-pass-123")  # même avec le bon mot de passe
            self.assertEqual(res.status_code, 429)
            self.assertEqual(res.data["code"], "login_locked")
            self.assertIn("verrouillé", res.data["detail"])
            # Un autre compte n'est pas touché.
            self.assertEqual(self.login("ceo@s.co", "Ceo-pass-123").status_code, 200)

    @override_settings(LOGIN_LOCKOUT_ATTEMPTS=3, LOGIN_LOCKOUT_MINUTES=15)
    def test_success_clears_failures_and_lock_expires(self):
        with mock.patch("apps.core.throttling.ClientIPScopedRateThrottle.allow_request", return_value=True):
            self.login("m@s.co", "mauvais")
            self.login("m@s.co", "mauvais")
            self.assertEqual(self.login("m@s.co", "Member-pass-123").status_code, 200)
            self.assertFalse(LoginFailure.objects.filter(identifier="m@s.co").exists())
            for _ in range(3):
                self.login("m@s.co", "mauvais")
            LoginFailure.objects.update(created_at=timezone.now() - timedelta(minutes=16))
            self.assertEqual(self.login("m@s.co", "Member-pass-123").status_code, 200)

    def test_blocked_account_does_not_count_as_failure(self):
        self.member.is_active = False
        self.member.save()
        self.login("m@s.co", "Member-pass-123")
        self.assertFalse(LoginFailure.objects.exists())

    # ---------------------------------------------------------------- IP
    @override_settings(TRUSTED_PROXY_CIDRS=["10.0.0.0/8", "172.16.0.0/12"])
    def test_client_ip_ignores_forged_forwarded_for(self):
        rf = RequestFactory()
        # Client 41.82.1.2 qui envoie lui-même un faux X-Forwarded-For ; Traefik
        # (10.0.1.5) ajoute l'IP réelle, nginx (172.18.0.3) celle de Traefik.
        req = rf.get("/", REMOTE_ADDR="172.18.0.3", HTTP_X_FORWARDED_FOR="1.2.3.4, 41.82.1.2, 10.0.1.5")
        self.assertEqual(client_ip(req), "41.82.1.2")
        # Connexion directe d'un pair non fiable : son en-tête est ignoré.
        req = rf.get("/", REMOTE_ADDR="41.82.1.2", HTTP_X_FORWARDED_FOR="1.2.3.4")
        self.assertEqual(client_ip(req), "41.82.1.2")
        # Chaîne entièrement privée (développement).
        req = rf.get("/", REMOTE_ADDR="172.18.0.3", HTTP_X_FORWARDED_FOR="192.168.1.20")
        self.assertEqual(client_ip(req), "192.168.1.20")
