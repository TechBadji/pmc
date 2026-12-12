from datetime import timedelta

from django.conf import settings
from django.core.cache import cache
from django.core.management import call_command
from django.test import Client, TestCase, override_settings
from django.utils import timezone

from apps.core.models import AuditLog, Company, LoginFailure, User, UserSession

H = {"HTTP_HOST": "localhost"}
UA_PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) AppleWebKit/605 Safari/604.1"
UA_PC = "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36"


class UserSessionTests(TestCase):
    """Phase 2 : sessions visibles et révocables, limite de sessions simultanées."""

    def setUp(self):
        cache.clear()
        self.company = Company.objects.create(name="Reg Co", slug="reg-co")
        self.member = User.objects.create_user(
            email="m@r.co", password="Member-pass-123", role=User.Role.MEMBER,
            company=self.company, generated_login="RM1", first_name="Awa",
        )
        self.admin = User.objects.create_user(
            email="sa@r.co", password="Admin-pass-123", role=User.Role.SUPER_ADMIN, generated_login="RSA",
        )

    def sign_in(self, email="m@r.co", password="Member-pass-123", agent=UA_PC):
        client = Client(enforce_csrf_checks=True, HTTP_USER_AGENT=agent)
        client.csrf = client.get("/api/auth/csrf/", **H).json()["csrf_token"]
        res = client.post(
            "/api/auth/login/", {"email": email, "password": password}, content_type="application/json",
            HTTP_X_CSRFTOKEN=client.csrf, HTTP_X_AUTH_MODE="session", **H,
        )
        self.assertEqual(res.status_code, 200, res.content)
        client.csrf = res.json()["csrf_token"]
        return client

    def post(self, client, url, data=None):
        return client.post(url, data or {}, content_type="application/json", HTTP_X_CSRFTOKEN=client.csrf, **H)

    def delete(self, client, url, data=None):
        return client.delete(url, data or {}, content_type="application/json", HTTP_X_CSRFTOKEN=client.csrf, **H)

    def me(self, client):
        return client.get("/api/auth/me/", **H)

    # ------------------------------------------------------------ registre
    def test_login_registers_device_and_logout_removes_it(self):
        client = self.sign_in(agent=UA_PHONE)
        row = UserSession.objects.get(user=self.member)
        self.assertEqual(row.device, "Safari sur iPhone")
        self.assertEqual(row.company_name, "Reg Co")
        self.post(client, "/api/auth/logout/")
        self.assertFalse(UserSession.objects.filter(user=self.member).exists())

    def test_my_devices_list_flags_current(self):
        phone = self.sign_in(agent=UA_PHONE)
        self.sign_in(agent=UA_PC)
        data = phone.get("/api/auth/sessions/", **H).json()
        self.assertEqual(len(data["sessions"]), 2)
        self.assertTrue(data["sessions"][0]["current"])
        self.assertEqual(data["sessions"][0]["device"], "Safari sur iPhone")
        self.assertFalse(data["sessions"][1]["current"])

    def test_revoke_one_of_my_devices(self):
        phone = self.sign_in(agent=UA_PHONE)
        pc = self.sign_in(agent=UA_PC)
        other = next(s for s in phone.get("/api/auth/sessions/", **H).json()["sessions"] if not s["current"])
        self.assertEqual(self.delete(phone, f"/api/auth/sessions/{other['id']}/").status_code, 204)
        res = self.me(pc)
        self.assertEqual(res.status_code, 401)
        self.assertEqual(res.json()["code"], "session_revoked")
        self.assertIn("autre de vos appareils", res.json()["detail"])
        # Motif annoncé une seule fois : le cookie mort a été effacé.
        again = self.me(pc)
        self.assertEqual(again.status_code, 401)
        self.assertNotEqual(again.json().get("code"), "session_revoked")
        self.assertEqual(self.me(phone).status_code, 200)

    def test_cannot_close_current_device_here(self):
        phone = self.sign_in()
        current = phone.get("/api/auth/sessions/", **H).json()["sessions"][0]
        res = self.delete(phone, f"/api/auth/sessions/{current['id']}/")
        self.assertEqual(res.status_code, 400)
        self.assertIn("Se déconnecter", res.json()["detail"])

    def test_cannot_close_someone_elses_session(self):
        self.sign_in()
        row = UserSession.objects.get(user=self.member)
        other = User.objects.create_user(email="o@r.co", password="Other-pass-123", company=self.company, generated_login="RO")
        client = self.sign_in("o@r.co", "Other-pass-123")
        self.assertEqual(self.delete(client, f"/api/auth/sessions/{row.id}/").status_code, 404)
        self.assertTrue(other.is_active)

    def test_revoke_others(self):
        a = self.sign_in(agent=UA_PHONE)
        b = self.sign_in(agent=UA_PC)
        c = self.sign_in(agent=UA_PC)
        res = self.post(a, "/api/auth/sessions/revoke-others/")
        self.assertEqual(res.json()["closed"], 2)
        self.assertEqual(self.me(a).status_code, 200)
        self.assertEqual(self.me(b).status_code, 401)
        self.assertEqual(self.me(c).status_code, 401)

    def test_change_password_keeps_current_device_listed(self):
        here = self.sign_in(agent=UA_PHONE)
        other = self.sign_in(agent=UA_PC)
        res = self.post(here, "/api/auth/change-password/", {"old_password": "Member-pass-123", "new_password": "Nouveau-mdp-2026"})
        self.assertEqual(res.status_code, 200, res.content)
        sessions = here.get("/api/auth/sessions/", **H).json()["sessions"]
        self.assertEqual([s["current"] for s in sessions], [True])
        res = self.me(other)
        self.assertEqual(res.status_code, 401)
        self.assertIn("autre de vos appareils", res.json()["detail"])

    # --------------------------------------------------------------- limite
    def test_limit_closes_oldest(self):
        self.company.max_sessions_per_user = 2
        self.company.save()
        first = self.sign_in()
        second = self.sign_in()
        third = self.sign_in()
        res = self.me(first)
        self.assertEqual(res.status_code, 401)
        self.assertIn("la plus ancienne", res.json()["detail"])
        self.assertEqual(self.me(second).status_code, 200)
        self.assertEqual(self.me(third).status_code, 200)

    def test_zero_means_unlimited(self):
        self.company.max_sessions_per_user = 0
        self.company.save()
        clients = [self.sign_in() for _ in range(5)]
        self.assertTrue(all(self.me(c).status_code == 200 for c in clients))

    @override_settings(SESSION_MAX_CONCURRENT=1)
    def test_platform_default_applies_when_company_has_none(self):
        self.company.max_sessions_per_user = None
        self.company.save()
        first = self.sign_in()
        self.sign_in()
        self.assertEqual(self.me(first).status_code, 401)

    # ---------------------------------------------------------- super admin
    def test_admin_lists_and_closes_a_session(self):
        member = self.sign_in(agent=UA_PHONE)
        admin = self.sign_in("sa@r.co", "Admin-pass-123")
        data = admin.get("/api/admin/sessions/", {"company": self.company.id}, **H).json()
        self.assertEqual([s["login"] for s in data["sessions"]], ["RM1"])
        self.assertEqual(data["sessions"][0]["company"], "Reg Co")
        sid = data["sessions"][0]["id"]
        self.assertEqual(self.delete(admin, f"/api/admin/sessions/{sid}/").status_code, 204)
        res = self.me(member)
        self.assertEqual(res.status_code, 401)
        self.assertIn("administrateur", res.json()["detail"])

    def test_admin_disconnects_a_company_but_not_himself(self):
        member = self.sign_in()
        admin = self.sign_in("sa@r.co", "Admin-pass-123")
        import time
        time.sleep(1.1)
        res = self.post(admin, "/api/admin/sessions/revoke/", {"company": self.company.id})
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(self.me(member).status_code, 401)
        self.assertEqual(self.post(admin, "/api/admin/sessions/revoke/", {"company": "all"}).status_code, 200)
        self.assertEqual(self.me(admin).status_code, 200)

    def test_admin_sets_company_limit_with_validation(self):
        admin = self.sign_in("sa@r.co", "Admin-pass-123")
        for bad in (-1, 21, "3", True):
            res = self.post(admin, "/api/admin/sessions/limit/", {"company": self.company.id, "max_sessions_per_user": bad})
            self.assertEqual(res.status_code, 400, bad)
            self.assertIn("nombre entier", str(res.json()["max_sessions_per_user"]))
        a, b = self.sign_in(), self.sign_in()
        res = self.post(admin, "/api/admin/sessions/limit/", {"company": self.company.id, "max_sessions_per_user": 1})
        self.assertEqual(res.json()["closed"], 1)  # appliquée tout de suite
        self.assertEqual(self.me(a).status_code, 401)
        self.assertEqual(self.me(b).status_code, 200)
        self.post(admin, "/api/admin/sessions/limit/", {"company": self.company.id, "max_sessions_per_user": None})
        self.company.refresh_from_db()
        self.assertIsNone(self.company.max_sessions_per_user)

    def test_admin_endpoints_reserved_to_super_admin(self):
        member = self.sign_in()
        self.assertEqual(member.get("/api/admin/sessions/", **H).status_code, 403)
        self.assertEqual(self.post(member, "/api/admin/sessions/revoke/", {"company": "all"}).status_code, 403)
        self.assertEqual(member.get("/api/admin/login-lockouts/", **H).status_code, 403)

    @override_settings(LOGIN_LOCKOUT_ATTEMPTS=3)
    def test_admin_sees_and_unlocks_lockouts(self):
        for _ in range(3):
            LoginFailure.objects.create(identifier="verrou@r.co", ip_address="41.82.1.2")
        admin = self.sign_in("sa@r.co", "Admin-pass-123")
        items = admin.get("/api/admin/login-lockouts/", **H).json()["lockouts"]
        self.assertEqual([(i["identifier"], i["failures"], i["ip"]) for i in items], [("verrou@r.co", 3, "41.82.1.2")])
        self.assertEqual(self.delete(admin, "/api/admin/login-lockouts/", {"identifier": "Verrou@r.co"}).status_code, 204)
        self.assertEqual(admin.get("/api/admin/login-lockouts/", **H).json()["lockouts"], [])
        self.assertEqual(self.delete(admin, "/api/admin/login-lockouts/", {"identifier": "verrou@r.co"}).status_code, 404)

    # ------------------------------------------------------------ nettoyage
    def test_cleanup(self):
        self.sign_in()
        UserSession.objects.update(last_seen=timezone.now() - timedelta(seconds=settings.SESSION_IDLE_TIMEOUT + 60))
        AuditLog.objects.create(actor_name="x", action="auth.login_succeeded", description="ancien")
        AuditLog.objects.filter(description="ancien").update(created_at=timezone.now() - timedelta(days=400))
        AuditLog.objects.create(actor_name="x", action="company.created", description="ancien métier")
        AuditLog.objects.filter(description="ancien métier").update(created_at=timezone.now() - timedelta(days=400))
        call_command("cleanup_sessions", stdout=open("/dev/null", "w"))
        self.assertFalse(UserSession.objects.exists())
        self.assertFalse(AuditLog.objects.filter(description="ancien").exists())
        self.assertTrue(AuditLog.objects.filter(description="ancien métier").exists())  # hors connexion : gardé
