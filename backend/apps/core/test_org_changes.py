from django.test import TestCase
from rest_framework.test import APIClient

from apps.core.models import Company, Department, User


class OrgChangesTests(TestCase):
    """Nommer un chef, laisser un service vacant, changer un rattachement :
    les lignes hiérarchiques suivent, et seul le CEO peut le faire."""

    def setUp(self):
        c = self.company = Company.objects.create(name="Org Co", slug="org-co")

        def user(login, role, dept=None, manager=None, **kw):
            return User.objects.create_user(email=f"{login}@o.co", password="x", role=role, company=c,
                                            generated_login=login, first_name=login, department=dept, manager=manager, **kw)

        self.ceo = user("CEO", User.Role.COMPANY_ADMIN)
        self.vie = Department.objects.create(company=c, name="Vie", code="VIE")
        self.iard = Department.objects.create(company=c, name="IARD", code="IARD")
        self.dga = user("DGA", User.Role.MANAGER, self.vie, self.ceo)
        self.vie.manager = self.dga
        self.vie.save()
        self.svc = Department.objects.create(company=c, name="Service", code="SVC", parent=self.vie)
        self.chef = user("CHEF", User.Role.MANAGER, self.svc, self.dga)
        self.svc.manager = self.chef
        self.svc.save()
        self.m1 = user("M1", User.Role.MEMBER, self.svc, self.chef)
        self.m2 = user("M2", User.Role.MEMBER, self.svc, self.chef)
        self.sub = Department.objects.create(company=c, name="Sous", code="SUB", parent=self.svc)
        self.subchef = user("SUBC", User.Role.MANAGER, self.sub, self.chef)
        self.sub.manager = self.subchef
        self.sub.save()

    def client_for(self, u):
        cl = APIClient()
        cl.force_authenticate(u)
        return cl

    def reload(self, *objs):
        for o in objs:
            o.refresh_from_db()

    def test_appoint_member_as_head_realigns_everyone(self):
        r = self.client_for(self.ceo).post(f"/api/users/{self.m1.id}/appoint-head/", {"department": self.svc.id}, format="json", HTTP_HOST="localhost")
        self.assertEqual(r.status_code, 200, r.data)
        self.reload(self.m1, self.m2, self.chef, self.subchef, self.svc)
        self.assertEqual(self.svc.manager_id, self.m1.id)
        self.assertEqual(self.m1.role, User.Role.MANAGER)
        self.assertEqual(self.m1.manager_id, self.dga.id)
        self.assertEqual(self.m2.manager_id, self.m1.id)
        self.assertEqual(self.chef.manager_id, self.m1.id)  # l'ancien chef reste dans le service, sous le nouveau
        self.assertEqual(self.subchef.manager_id, self.m1.id)  # chef du sous-service

    def test_appoint_from_another_branch_vacates_the_old_one(self):
        r = self.client_for(self.ceo).post(f"/api/users/{self.chef.id}/appoint-head/", {"department": self.iard.id}, format="json", HTTP_HOST="localhost")
        self.assertEqual(r.status_code, 200, r.data)
        self.reload(self.chef, self.svc, self.m1, self.subchef)
        self.assertEqual(self.chef.department_id, self.iard.id)
        self.assertEqual(self.chef.manager_id, self.ceo.id)
        self.assertIsNone(self.svc.manager_id)
        self.assertEqual(self.m1.manager_id, self.dga.id)
        self.assertEqual(self.subchef.manager_id, self.dga.id)

    def test_only_the_ceo_appoints(self):
        r = self.client_for(self.dga).post(f"/api/users/{self.m1.id}/appoint-head/", {"department": self.svc.id}, format="json", HTTP_HOST="localhost")
        self.assertEqual(r.status_code, 403)
        self.reload(self.svc)
        self.assertEqual(self.svc.manager_id, self.chef.id)

    def test_blocked_account_is_refused_with_a_reason(self):
        self.m1.is_active = False
        self.m1.save()
        r = self.client_for(self.ceo).post(f"/api/users/{self.m1.id}/appoint-head/", {"department": self.svc.id}, format="json", HTTP_HOST="localhost")
        self.assertEqual(r.status_code, 400)
        self.assertIn("bloqué", str(r.data))

    def test_department_page_changes_head_and_vacates(self):
        cl = self.client_for(self.ceo)
        r = cl.patch(f"/api/departments/{self.svc.id}/", {"manager": self.m2.id}, format="json", HTTP_HOST="localhost")
        self.assertEqual(r.status_code, 200, r.data)
        self.reload(self.m1, self.m2)
        self.assertEqual(self.m2.role, User.Role.MANAGER)
        self.assertEqual(self.m1.manager_id, self.m2.id)
        r = cl.patch(f"/api/departments/{self.svc.id}/", {"manager": None}, format="json", HTTP_HOST="localhost")
        self.assertEqual(r.status_code, 200, r.data)
        self.reload(self.svc, self.m1)
        self.assertIsNone(self.svc.manager_id)
        self.assertEqual(self.m1.manager_id, self.dga.id)

    def test_moving_a_service_moves_its_head_reporting_line(self):
        r = self.client_for(self.ceo).patch(f"/api/departments/{self.svc.id}/", {"parent": self.iard.id}, format="json", HTTP_HOST="localhost")
        self.assertEqual(r.status_code, 200, r.data)
        self.reload(self.chef, self.m1)
        self.assertEqual(self.chef.manager_id, self.ceo.id)  # IARD n'a pas de chef : remonte au CEO
        self.assertEqual(self.m1.manager_id, self.chef.id)

    def test_loop_is_refused(self):
        r = self.client_for(self.ceo).patch(f"/api/departments/{self.vie.id}/", {"parent": self.sub.id}, format="json", HTTP_HOST="localhost")
        self.assertEqual(r.status_code, 400)

    def test_director_cannot_change_structure(self):
        r = self.client_for(self.dga).patch(f"/api/departments/{self.svc.id}/", {"manager": self.m1.id}, format="json", HTTP_HOST="localhost")
        self.assertEqual(r.status_code, 403)

    def _vacant_middle(self):
        """Vie (DGA) > Service vacant > Sous (SUBC) : un niveau sans chef au milieu."""
        self.svc.manager = None
        self.svc.save()
        self.subchef.manager = self.dga
        self.subchef.save()

    def test_new_head_above_a_vacant_level_reaches_the_heads_below(self):
        self._vacant_middle()
        r = self.client_for(self.ceo).post(f"/api/users/{self.m1.id}/appoint-head/", {"department": self.vie.id}, format="json", HTTP_HOST="localhost")
        self.assertEqual(r.status_code, 200, r.data)
        self.reload(self.subchef)
        self.assertEqual(self.subchef.manager_id, self.m1.id)  # plus rattaché à l'ancien DGA

    def test_vacating_above_a_vacant_level_reaches_the_heads_below(self):
        self._vacant_middle()
        r = self.client_for(self.ceo).patch(f"/api/departments/{self.vie.id}/", {"manager": None}, format="json", HTTP_HOST="localhost")
        self.assertEqual(r.status_code, 200, r.data)
        self.reload(self.subchef)
        self.assertEqual(self.subchef.manager_id, self.ceo.id)

    def test_moving_a_vacant_service_moves_the_heads_below(self):
        self._vacant_middle()
        r = self.client_for(self.ceo).patch(f"/api/departments/{self.svc.id}/", {"parent": self.iard.id}, format="json", HTTP_HOST="localhost")
        self.assertEqual(r.status_code, 200, r.data)
        self.reload(self.subchef)
        self.assertEqual(self.subchef.manager_id, self.ceo.id)  # plus sous le DGA de Vie

    def test_ceo_cannot_be_made_head_and_nothing_changes(self):
        r = self.client_for(self.ceo).patch(f"/api/departments/{self.svc.id}/", {"manager": self.ceo.id}, format="json", HTTP_HOST="localhost")
        self.assertEqual(r.status_code, 400)
        self.assertIn("chef", str(r.data))
        self.reload(self.svc, self.ceo)
        self.assertEqual(self.svc.manager_id, self.chef.id)
        self.assertIsNone(self.ceo.department_id)
