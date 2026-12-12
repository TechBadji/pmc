import time
from datetime import timedelta
from unittest import mock

from django.core.cache import cache
from django.test import Client, RequestFactory, TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.core.middleware import client_ip
from apps.core.models import Company, LoginFailure, PasswordResetRequest, User

LOGIN = "/api/auth/login/"
ME = "/api/auth/me/"
LOGOUT = "/api/auth/logout/"
H = {"HTTP_HOST": "localhost"}


class SessionSecurityTests(TestCase):
    """Sessions révocables, verrouillage des identifiants, IP fiable."""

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

    def device(self, user, password):
        """Un navigateur connecté (session par cookie)."""
        client = Client()
        res = client.post(LOGIN, {"email": user.email, "password": password}, content_type="application/json", **H)
        self.assertEqual(res.status_code, 200, res.content)
        self.assertNotIn("access", res.json())
        return client

    def as_user(self, user):
        client = APIClient()
        client.force_authenticate(user)
        return client

    def assert_cut(self, client, code):
        res = client.get(ME, **H)
        self.assertEqual(res.status_code, 401)
        self.assertEqual(res.json()["code"], code)

    def backdate(self):
        """La session de test est ouverte dans la même seconde que la
        révocation : on avance l'horloge pour que la révocation soit postérieure."""
        return mock.patch("django.utils.timezone.now", return_value=timezone.now() + timedelta(seconds=2))

    # ------------------------------------------------------------- révocation
    def test_session_works_and_no_token_endpoint(self):
        client = self.device(self.member, "Member-pass-123")
        self.assertEqual(client.get(ME, **H).status_code, 200)
        self.assertEqual(Client().post("/api/auth/refresh/", {"refresh": "x"}, content_type="application/json", **H).status_code, 404)
        # Un en-tête Bearer n'authentifie plus rien.
        self.assertEqual(Client().get(ME, HTTP_AUTHORIZATION="Bearer abc", **H).status_code, 401)
        # Visiteur non connecté : 401, pas 403.
        self.assertEqual(Client().get(ME, **H).status_code, 401)

    def test_block_user_cuts_sessions(self):
        client = self.device(self.member, "Member-pass-123")
        with self.backdate():
            self.as_user(self.ceo).post(f"/api/users/{self.member.id}/toggle-active/", **H)
        self.member.refresh_from_db()
        self.assertFalse(self.member.is_active)
        self.assert_cut(client, "account_blocked")

    def test_reset_password_cuts_sessions(self):
        client = self.device(self.member, "Member-pass-123")
        with self.backdate():
            res = self.as_user(self.ceo).post(f"/api/users/{self.member.id}/reset-password/", **H)
        self.assertEqual(res.status_code, 200)
        self.assert_cut(client, "session_revoked")

    def test_resolve_reset_request_cuts_sessions(self):
        client = self.device(self.member, "Member-pass-123")
        req = PasswordResetRequest.objects.create(user=self.member)
        with self.backdate():
            res = self.as_user(self.ceo).post(f"/api/password-reset-requests/{req.id}/resolve/", **H)
        self.assertEqual(res.status_code, 200, res.data)
        self.assert_cut(client, "session_revoked")

    def test_platform_force_reset_cuts_sessions(self):
        client = self.device(self.member, "Member-pass-123")
        with self.backdate():
            res = self.as_user(self.admin).post(
                "/api/platform-users/force-reset/", {"company": self.company.id}, format="json", **H
            )
        self.assertEqual(res.status_code, 200, res.data)
        self.assert_cut(client, "session_revoked")

    def test_company_suspension_cuts_sessions(self):
        client = self.device(self.member, "Member-pass-123")
        self.as_user(self.admin).post(f"/api/companies/{self.company.id}/toggle-active/", **H)
        self.assert_cut(client, "company_suspended")

    def test_change_password_keeps_current_session_only(self):
        here = self.device(self.member, "Member-pass-123")
        other = self.device(self.member, "Member-pass-123")
        time.sleep(1.1)
        res = here.post(
            "/api/auth/change-password/",
            {"old_password": "Member-pass-123", "new_password": "Nouveau-mdp-2026"},
            content_type="application/json", **H,
        )
        self.assertEqual(res.status_code, 200, res.content)
        self.assertNotIn("access", res.json())
        self.assertEqual(here.get(ME, **H).status_code, 200)
        self.assertEqual(other.get(ME, **H).status_code, 401)

    def test_logout_closes_this_device_only(self):
        a = self.device(self.member, "Member-pass-123")
        b = self.device(self.member, "Member-pass-123")
        self.assertEqual(a.post(LOGOUT, **H).status_code, 204)
        self.assertEqual(a.get(ME, **H).status_code, 401)
        self.assertEqual(b.get(ME, **H).status_code, 200)
        # Sans session : la déconnexion réussit quand même.
        self.assertEqual(Client().post(LOGOUT, **H).status_code, 204)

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
