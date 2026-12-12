import time
from datetime import timedelta
from unittest import mock

from django.conf import settings
from django.core.cache import cache
from django.test import Client, TestCase, override_settings
from django.utils import timezone

from apps.core import web_sessions
from apps.core.models import Company, LoginChallenge, User

H = {"HTTP_HOST": "localhost"}
SESSION = {"HTTP_X_AUTH_MODE": "session", **H}


class WebSessionTests(TestCase):
    """Phase 1 : sessions par cookie HttpOnly, en cohabitation avec le JWT."""

    def setUp(self):
        cache.clear()
        self.company = Company.objects.create(name="Web Co", slug="web-co")
        self.ceo = User.objects.create_user(
            email="ceo@w.co", password="Ceo-pass-123", role=User.Role.COMPANY_ADMIN,
            company=self.company, generated_login="WCEO",
        )
        self.member = User.objects.create_user(
            email="m@w.co", password="Member-pass-123", role=User.Role.MEMBER,
            company=self.company, generated_login="WM1", first_name="Awa",
        )
        self.admin = User.objects.create_user(
            email="sa@w.co", password="Admin-pass-123", role=User.Role.SUPER_ADMIN, generated_login="WSA",
        )

    # ------------------------------------------------------------------ outils
    def browser(self):
        client = Client(enforce_csrf_checks=True)
        token = client.get("/api/auth/csrf/", **H).json()["csrf_token"]
        client.csrf = token
        return client

    def sign_in(self, email, password, remember=False):
        client = self.browser()
        res = client.post(
            "/api/auth/login/", {"email": email, "password": password, "remember_me": remember},
            content_type="application/json", HTTP_X_CSRFTOKEN=client.csrf, **SESSION,
        )
        self.assertEqual(res.status_code, 200, res.content)
        client.csrf = res.json()["csrf_token"]  # jeton renouvelé à la connexion
        return client, res

    def me(self, client, passive=False):
        extra = {"HTTP_X_SESSION_PASSIVE": "1"} if passive else {}
        return client.get("/api/auth/me/", **H, **extra)

    def session_of(self, client):
        return client.session

    def shift(self, seconds):
        return mock.patch("time.time", return_value=time.time() + seconds)

    # ------------------------------------------------------------ connexion
    def test_login_opens_session_without_jwt(self):
        client = self.browser()
        before = client.cookies.get(settings.SESSION_COOKIE_NAME)
        res = client.post(
            "/api/auth/login/", {"email": "m@w.co", "password": "Member-pass-123"},
            content_type="application/json", HTTP_X_CSRFTOKEN=client.csrf, **SESSION,
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertTrue(body["authenticated"])
        self.assertNotIn("access", body)
        self.assertNotIn("refresh", body)
        cookie = client.cookies[settings.SESSION_COOKIE_NAME]
        self.assertTrue(cookie["httponly"])
        self.assertNotEqual(before and before.value, cookie.value)
        self.assertEqual(self.me(client).status_code, 200)
        self.assertEqual(body["idle_timeout"], settings.SESSION_IDLE_TIMEOUT)

    def test_login_requires_csrf_in_session_mode(self):
        client = Client(enforce_csrf_checks=True)
        res = client.post(
            "/api/auth/login/", {"email": "m@w.co", "password": "Member-pass-123"},
            content_type="application/json", **SESSION,
        )
        self.assertEqual(res.status_code, 403)
        self.assertEqual(res.json()["code"], "csrf_failed")

    def test_login_without_mode_header_also_opens_session(self):
        # Phase 4 : plus de JWT, l'en-tête X-Auth-Mode n'a plus d'effet.
        client = Client()
        res = client.post(
            "/api/auth/login/", {"email": "m@w.co", "password": "Member-pass-123"},
            content_type="application/json", **H,
        )
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.json()["authenticated"])
        self.assertNotIn("access", res.json())
        self.assertEqual(self.me(client).status_code, 200)

    def test_unauthenticated_gets_401(self):
        self.assertEqual(Client().get("/api/auth/me/", **H).status_code, 401)

    def test_writes_require_csrf(self):
        client, _ = self.sign_in("m@w.co", "Member-pass-123")
        url = "/api/auth/session/refresh/"
        res = client.post(url, **H)
        self.assertEqual(res.status_code, 403)
        self.assertEqual(res.json()["code"], "csrf_failed")
        self.assertEqual(client.post(url, HTTP_X_CSRFTOKEN=client.csrf, **H).status_code, 200)

    def test_remember_me_refused_for_company_admin(self):
        _, res = self.sign_in("ceo@w.co", "Ceo-pass-123", remember=True)
        self.assertFalse(res.json()["remember_me"])
        client, res = self.sign_in("m@w.co", "Member-pass-123", remember=True)
        self.assertTrue(res.json()["remember_me"])
        self.assertTrue(client.cookies[settings.SESSION_COOKIE_NAME]["max-age"])

    def test_two_factor_then_session(self):
        self.company.two_factor_enabled = True
        self.company.save()
        self.member.email = "awa.real@example.org"
        self.member.save()
        client = self.browser()
        with override_settings(TWO_FACTOR_DEV_CODE="121212", TWO_FACTOR_CONSOLE_EMAIL=True):
            res = client.post(
                "/api/auth/login/", {"email": "awa.real@example.org", "password": "Member-pass-123"},
                content_type="application/json", HTTP_X_CSRFTOKEN=client.csrf, **SESSION,
            )
            self.assertTrue(res.json().get("two_factor_required"), res.content)
            self.assertEqual(self.me(client).status_code, 401)  # pas encore connecté
            res = client.post(
                "/api/auth/login/code/", {"challenge": res.json()["challenge"], "code": "121212"},
                content_type="application/json", HTTP_X_CSRFTOKEN=client.csrf, **SESSION,
            )
        self.assertEqual(res.status_code, 200, res.content)
        self.assertNotIn("access", res.json())
        self.assertEqual(self.me(client).status_code, 200)
        self.assertTrue(LoginChallenge.objects.filter(used=True).exists())

    # ------------------------------------------------------------ expiration
    def test_idle_expiry(self):
        client, _ = self.sign_in("m@w.co", "Member-pass-123")
        with self.shift(settings.SESSION_IDLE_TIMEOUT + 5):
            res = self.me(client)
        self.assertEqual(res.status_code, 401)
        self.assertEqual(res.json()["code"], "session_expired_idle")
        self.assertEqual(self.me(client).status_code, 401)  # session bien fermée

    def test_activity_keeps_session_until_absolute_limit(self):
        client, _ = self.sign_in("m@w.co", "Member-pass-123")
        step = settings.SESSION_IDLE_TIMEOUT - 60
        elapsed = 0
        while elapsed + step < settings.SESSION_ABSOLUTE_TIMEOUT:
            elapsed += step
            with self.shift(elapsed):
                self.assertEqual(self.me(client).status_code, 200, elapsed)
        with self.shift(settings.SESSION_ABSOLUTE_TIMEOUT + 1):
            res = self.me(client)
        self.assertEqual(res.status_code, 401)
        self.assertEqual(res.json()["code"], "session_expired_absolute")

    def test_passive_requests_do_not_extend(self):
        client, _ = self.sign_in("m@w.co", "Member-pass-123")
        start = self.session_of(client)[web_sessions.LAST_ACTIVITY]
        with self.shift(600):
            self.assertEqual(self.me(client, passive=True).status_code, 200)
        self.assertEqual(self.session_of(client)[web_sessions.LAST_ACTIVITY], start)
        with self.shift(settings.SESSION_IDLE_TIMEOUT + 5):
            self.assertEqual(self.me(client, passive=True).status_code, 401)

    def test_activity_written_at_most_once_per_minute(self):
        client, _ = self.sign_in("m@w.co", "Member-pass-123")
        start = self.session_of(client)[web_sessions.LAST_ACTIVITY]
        with self.shift(30):
            self.me(client)
        self.assertEqual(self.session_of(client)[web_sessions.LAST_ACTIVITY], start)
        with self.shift(61):
            self.me(client)
        self.assertGreater(self.session_of(client)[web_sessions.LAST_ACTIVITY], start + 60)

    def test_explicit_refresh_forces_activity(self):
        client, _ = self.sign_in("m@w.co", "Member-pass-123")
        start = self.session_of(client)[web_sessions.LAST_ACTIVITY]
        with self.shift(10):
            res = client.post("/api/auth/session/refresh/", HTTP_X_CSRFTOKEN=client.csrf, **H)
        self.assertEqual(res.status_code, 200)
        self.assertGreater(self.session_of(client)[web_sessions.LAST_ACTIVITY], start + 5)

    def test_session_state_endpoint(self):
        client, _ = self.sign_in("m@w.co", "Member-pass-123")
        res = client.get("/api/auth/session/", HTTP_X_SESSION_PASSIVE="1", **H)
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["auth_mode"], "session")
        self.assertEqual(body["user"]["email"], "m@w.co")
        self.assertGreater(body["expires_at"], body["server_time"])

    # ------------------------------------------------------------ révocation
    def assert_closed(self, client, code):
        res = self.me(client)
        self.assertEqual(res.status_code, 401, res.content)
        self.assertEqual(res.json()["code"], code)

    def ceo_api(self):
        c = Client()
        c.force_login(self.ceo)
        return c

    def test_block_user_closes_session(self):
        client, _ = self.sign_in("m@w.co", "Member-pass-123")
        self.member.is_active = False
        self.member.save()
        self.assert_closed(client, "account_blocked")

    def test_reset_password_closes_session(self):
        client, _ = self.sign_in("m@w.co", "Member-pass-123")
        with self.shift(2):
            res = self.ceo_api().post(f"/api/users/{self.member.id}/reset-password/", **H)
            self.assertEqual(res.status_code, 200, res.content)
            self.assert_closed(client, "session_revoked")

    def test_revocation_without_password_change(self):
        from apps.core.auth_tokens import revoke_sessions

        client, _ = self.sign_in("m@w.co", "Member-pass-123")
        with mock.patch("django.utils.timezone.now", return_value=timezone.now() + timedelta(seconds=2)):
            revoke_sessions([self.member])
        self.assert_closed(client, "session_revoked")

    def test_company_suspension_closes_session(self):
        client, _ = self.sign_in("m@w.co", "Member-pass-123")
        self.company.is_active = False
        self.company.save()
        self.assert_closed(client, "company_suspended")

    def test_change_password_keeps_this_session_only(self):
        here, _ = self.sign_in("m@w.co", "Member-pass-123")
        other, _ = self.sign_in("m@w.co", "Member-pass-123")
        res = here.post(
            "/api/auth/change-password/",
            {"old_password": "Member-pass-123", "new_password": "Nouveau-mdp-2026"},
            content_type="application/json", HTTP_X_CSRFTOKEN=here.csrf, **H,
        )
        self.assertEqual(res.status_code, 200, res.content)
        self.assertNotIn("access", res.json())
        self.assertEqual(self.me(here).status_code, 200)
        self.assert_closed(other, "session_revoked")

    def test_logout_closes_session(self):
        client, _ = self.sign_in("m@w.co", "Member-pass-123")
        self.assertEqual(client.post("/api/auth/logout/", content_type="application/json", **H).status_code, 204)
        self.assertEqual(self.me(client).status_code, 401)

    def test_admin_site_session_adopted(self):
        client = Client()
        client.force_login(self.admin)
        self.assertEqual(client.get("/api/auth/me/", **H).status_code, 200)
        self.assertIn(web_sessions.AUTH_AT, client.session)

    def test_foreign_authorization_header_does_not_skip_checks(self):
        client, _ = self.sign_in("m@w.co", "Member-pass-123")
        with self.shift(settings.SESSION_IDLE_TIMEOUT + 5):
            res = client.get("/api/auth/me/", HTTP_AUTHORIZATION="Basic Zm9vOmJhcg==", **H)
        self.assertEqual(res.status_code, 401)
        self.assertEqual(self.me(client).status_code, 401)  # session fermée

    def test_authorization_header_neither_grants_nor_skips(self):
        client, _ = self.sign_in("m@w.co", "Member-pass-123")
        # Un en-tête Authorization n'a plus de sens : la session décide seule…
        self.assertEqual(client.get("/api/auth/me/", HTTP_AUTHORIZATION="Bearer invalide", **H).status_code, 200)
        self.assertEqual(Client().get("/api/auth/me/", HTTP_AUTHORIZATION="Bearer invalide", **H).status_code, 401)
        # …avec ses contrôles d'expiration.
        with self.shift(settings.SESSION_IDLE_TIMEOUT + 5):
            res = client.get("/api/auth/me/", HTTP_AUTHORIZATION="Basic Zm9vOmJhcg==", **H)
        self.assertEqual(res.status_code, 401)
        self.assertEqual(res.json()["code"], "session_expired_idle")

    def test_bearer_header_does_not_skip_checks_outside_api(self):
        client = Client()
        client.force_login(self.admin)
        client.get("/api/auth/me/", **H)  # politique appliquée à la session
        with self.shift(settings.SESSION_IDLE_TIMEOUT + 5):
            res = client.get("/admin/", HTTP_AUTHORIZATION="Bearer x", **H)
        self.assertEqual(res.status_code, 302)  # renvoyé vers la connexion de l'admin
        # Le cookie seul, sans l'en-tête, subit bien les contrôles : expiré.
        with self.shift(settings.SESSION_IDLE_TIMEOUT + 5):
            self.assertEqual(client.get("/admin/", **H).status_code, 302)
        self.assertNotIn("_auth_user_id", client.session)

    # ------------------------------------------------- phase 3 : avertissement
    @override_settings(SESSION_WARNING_SECONDS=90)
    def test_state_gives_warning_delay_without_extending(self):
        client, _ = self.sign_in("m@w.co", "Member-pass-123")
        last = client.session[web_sessions.LAST_ACTIVITY]
        with self.shift(300):
            body = client.get("/api/auth/session/", HTTP_X_SESSION_PASSIVE="1", **H).json()
        self.assertEqual(body["warn_before"], 90)
        self.assertEqual(body["activity_write_interval"], settings.SESSION_ACTIVITY_WRITE_INTERVAL)
        self.assertEqual(body["idle_expires_at"], int(last + settings.SESSION_IDLE_TIMEOUT))
        self.assertEqual(client.session[web_sessions.LAST_ACTIVITY], last)

    def test_refresh_pushes_idle_deadline(self):
        client, _ = self.sign_in("m@w.co", "Member-pass-123")
        with self.shift(600):
            body = client.post("/api/auth/session/refresh/", HTTP_X_CSRFTOKEN=client.csrf, **H).json()
            self.assertGreaterEqual(body["idle_expires_at"], int(time.time()) + settings.SESSION_IDLE_TIMEOUT - 1)
        self.assertLessEqual(body["idle_expires_at"], body["expires_at"])

    # ------------------------------------------------- phase 4 : politique
    def admin_api(self):
        from rest_framework.test import APIClient

        api = APIClient()
        api.force_authenticate(self.admin)
        return api

    def test_policy_by_company_then_role(self):
        self.company.session_idle_minutes = 10
        self.company.session_absolute_hours = 4
        self.company.session_role_policy = {"COMPANY_ADMIN": {"idle_minutes": 5}}
        self.company.save()
        member = web_sessions.policy_for(self.member)
        ceo = web_sessions.policy_for(self.ceo)
        self.assertEqual(member, {"idle": 600, "absolute": 4 * 3600})
        self.assertEqual(ceo, {"idle": 300, "absolute": 4 * 3600})
        self.assertEqual(web_sessions.policy_for(self.admin)["idle"], settings.SESSION_IDLE_TIMEOUT)

    def test_policy_change_applies_to_open_sessions(self):
        client, _ = self.sign_in("m@w.co", "Member-pass-123")
        self.assertEqual(client.session[web_sessions.IDLE], settings.SESSION_IDLE_TIMEOUT)
        res = self.admin_api().post(
            "/api/admin/sessions/policy/",
            {"company": self.company.id, "roles": {"MEMBER": {"idle_minutes": 5}}},
            format="json", **H,
        )
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(res.json()["roles"]["MEMBER"]["effective_idle_minutes"], 5)
        state = client.get("/api/auth/session/", HTTP_X_SESSION_PASSIVE="1", **H).json()
        self.assertEqual(state["idle_timeout"], 300)
        with self.shift(6 * 60):
            res = client.get("/api/auth/me/", **H)
        self.assertEqual(res.status_code, 401)
        self.assertEqual(res.json()["code"], "session_expired_idle")

    def test_policy_validation_explains_every_problem(self):
        res = self.admin_api().post(
            "/api/admin/sessions/policy/",
            {"company": self.company.id, "idle_minutes": 2, "absolute_hours": 30,
             "roles": {"MANAGER": {"idle_minutes": "x"}, "BOSS": {}}},
            format="json", **H,
        )
        self.assertEqual(res.status_code, 400)
        errors = res.json()["errors"]
        self.assertEqual(len(errors), 4, errors)
        res = self.admin_api().post(
            "/api/admin/sessions/policy/",
            {"company": self.company.id, "absolute_hours": 1, "roles": {"MEMBER": {"idle_minutes": 90}}},
            format="json", **H,
        )
        self.assertEqual(res.status_code, 400)
        self.assertIn("dépasse", res.json()["detail"])
        self.company.refresh_from_db()
        self.assertIsNone(self.company.session_absolute_hours)

    def test_policy_reserved_to_super_admin(self):
        from rest_framework.test import APIClient

        api = APIClient()
        api.force_authenticate(self.ceo)
        self.assertEqual(api.get(f"/api/admin/sessions/policy/?company={self.company.id}", **H).status_code, 403)
