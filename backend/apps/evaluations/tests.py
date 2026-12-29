from datetime import date, timedelta

from django.test import TestCase

from apps.core.models import Company
from apps.evaluations.models import EvaluationCampaign


class EffectiveEndDateTests(TestCase):
    def setUp(self):
        self.company = Company.objects.create(name="Test Co", slug="test-co")
        self.today = date.today()

    def campaign(self, name, start, end, closed=False):
        return EvaluationCampaign.objects.create(
            company=self.company, name=name, start_date=start, end_date=end, is_closed=closed
        )

    def test_closed_campaign_stops_at_its_end_date(self):
        c = self.campaign("2020", date(2020, 1, 1), date(2020, 12, 31), closed=True)
        self.assertEqual(c.effective_end_date, date(2020, 12, 31))

    def test_open_campaign_keeps_receiving_entries_after_its_end_date(self):
        c = self.campaign("S1", self.today - timedelta(days=400), self.today - timedelta(days=200))
        self.assertEqual(c.effective_end_date, self.today)

    def test_open_campaign_never_reaches_the_next_campaign(self):
        first = self.campaign("A", self.today - timedelta(days=400), self.today - timedelta(days=200))
        self.campaign("B", self.today - timedelta(days=100), self.today + timedelta(days=100))
        self.assertEqual(first.effective_end_date, self.today - timedelta(days=101))

    def test_open_campaign_in_the_future_keeps_its_end_date(self):
        c = self.campaign("F", self.today, self.today + timedelta(days=90))
        self.assertEqual(c.effective_end_date, self.today + timedelta(days=90))

    def test_closing_freezes_the_window_so_late_entries_stay_in_the_campaign(self):
        c = self.campaign("S1", self.today - timedelta(days=400), self.today - timedelta(days=200))
        c.is_closed, c.closed_on = True, self.today - timedelta(days=30)
        c.save()
        self.assertEqual(c.effective_end_date, self.today - timedelta(days=30))

    def test_closed_campaign_without_a_closing_day_keeps_its_end_date(self):
        c = self.campaign("Old", date(2020, 1, 1), date(2020, 6, 30), closed=True)
        self.assertEqual(c.effective_end_date, date(2020, 6, 30))


class CloseCampaignApiTests(TestCase):
    def test_close_records_the_day_and_reopen_clears_it(self):
        from rest_framework.test import APIClient

        from apps.core.models import User

        company = Company.objects.create(name="Api Co", slug="api-co")
        ceo = User.objects.create_user(
            email="ceo@api.co", password="x", role=User.Role.COMPANY_ADMIN, company=company, generated_login="APICEO"
        )
        camp = EvaluationCampaign.objects.create(
            company=company, name="S1", start_date=date(2020, 1, 1), end_date=date(2020, 6, 30)
        )
        client = APIClient()
        client.force_authenticate(ceo)
        client.post(f"/api/evaluation-campaigns/{camp.pk}/close/", HTTP_HOST="localhost")
        camp.refresh_from_db()
        self.assertTrue(camp.is_closed)
        self.assertEqual(camp.closed_on, date.today())
        self.assertEqual(camp.effective_end_date, date.today())
        client.post(f"/api/evaluation-campaigns/{camp.pk}/reopen/", HTTP_HOST="localhost")
        camp.refresh_from_db()
        self.assertFalse(camp.is_closed)
        self.assertIsNone(camp.closed_on)


class DeleteEvaluationPermissionTests(TestCase):
    """Un manager ne supprime que les évaluations des personnes qu'il encadre, jamais la sienne ; le CEO, toutes."""

    def setUp(self):
        from rest_framework.test import APIClient

        from apps.core.models import Department, User
        from apps.evaluations.models import Evaluation

        self.Evaluation = Evaluation
        co = Company.objects.create(name="Del Co", slug="del-co")
        mk = lambda login, role, dept=None: User.objects.create_user(  # noqa: E731
            email=f"{login}@del.co", password="x", role=role, company=co, generated_login=login, department=dept
        )
        self.ceo = mk("DCEO", User.Role.COMPANY_ADMIN)
        self.manager = mk("DMAN", User.Role.MANAGER)
        other_manager = mk("DMAN2", User.Role.MANAGER)
        mine = Department.objects.create(company=co, name="Mine", code="MIN", manager=self.manager)
        theirs = Department.objects.create(company=co, name="Theirs", code="THR", manager=other_manager)
        self.member = mk("DMEM", User.Role.MEMBER, mine)
        self.stranger = mk("DSTR", User.Role.MEMBER, theirs)
        camp = EvaluationCampaign.objects.create(company=co, name="S1", start_date=date(2020, 1, 1), end_date=date(2020, 6, 30))
        self.ev = {u: Evaluation.objects.create(user=u, campaign=camp, evaluator=self.ceo) for u in (self.manager, self.member, self.stranger)}
        self.client = APIClient()

    def delete(self, actor, target):
        self.client.force_authenticate(actor)
        return self.client.delete(f"/api/evaluations/{self.ev[target].pk}/", HTTP_HOST="localhost")

    def test_manager_cannot_delete_own_evaluation(self):
        self.assertEqual(self.delete(self.manager, self.manager).status_code, 403)
        self.assertTrue(self.Evaluation.objects.filter(pk=self.ev[self.manager].pk).exists())

    def test_manager_cannot_delete_outside_their_team(self):
        self.assertIn(self.delete(self.manager, self.stranger).status_code, (403, 404))
        self.assertTrue(self.Evaluation.objects.filter(pk=self.ev[self.stranger].pk).exists())

    def test_manager_deletes_a_team_member_evaluation(self):
        self.assertEqual(self.delete(self.manager, self.member).status_code, 204)

    def test_member_cannot_delete(self):
        self.assertEqual(self.delete(self.member, self.member).status_code, 403)

    def test_ceo_deletes_any_evaluation(self):
        self.assertEqual(self.delete(self.ceo, self.manager).status_code, 204)

    def test_manager_cannot_delete_in_closed_campaign(self):
        camp = self.ev[self.member].campaign
        camp.is_closed = True
        camp.save()
        self.assertEqual(self.delete(self.manager, self.member).status_code, 403)
        self.assertEqual(self.delete(self.ceo, self.member).status_code, 204)

    def test_patch_cannot_move_an_evaluation_to_bypass_delete_rules(self):
        self.client.force_authenticate(self.manager)
        r = self.client.patch(f"/api/evaluations/{self.ev[self.member].pk}/", {"user": self.manager.pk}, format="json", HTTP_HOST="localhost")
        self.assertEqual(r.status_code, 400)
        self.ev[self.member].refresh_from_db()
        self.assertEqual(self.ev[self.member].user_id, self.member.pk)

    def test_manager_edit_follows_the_same_rules(self):
        self.client.force_authenticate(self.manager)
        url = lambda u: f"/api/evaluations/{self.ev[u].pk}/"  # noqa: E731
        self.assertEqual(self.client.patch(url(self.manager), {"notes": "x"}, format="json", HTTP_HOST="localhost").status_code, 403)
        self.assertIn(self.client.patch(url(self.stranger), {"notes": "x"}, format="json", HTTP_HOST="localhost").status_code, (403, 404))
        self.assertEqual(self.client.patch(url(self.member), {"notes": "x"}, format="json", HTTP_HOST="localhost").status_code, 200)

    def test_objective_lines_follow_the_same_rules(self):
        self.client.force_authenticate(self.manager)
        camp = self.ev[self.manager].campaign
        line = lambda u: {"evaluation": self.ev[u].pk, "campaign": camp.pk, "category": "BUSINESS", "order": 1, "label": "CA"}  # noqa: E731
        post = lambda u: self.client.post("/api/performance-objectives/", line(u), format="json", HTTP_HOST="localhost")  # noqa: E731
        self.assertEqual(post(self.manager).status_code, 403)
        self.assertEqual(post(self.member).status_code, 201)
