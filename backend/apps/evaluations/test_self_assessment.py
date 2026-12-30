from datetime import date

from django.test import TestCase
from rest_framework.test import APIClient

from apps.core.models import Company, Department, User
from apps.evaluations.models import Evaluation, EvaluationCampaign, PerformanceObjective
from apps.skills.models import SkillItem, SkillMatrix


class EmployeeSelfAssessmentApiTests(TestCase):
    def setUp(self):
        co = Company.objects.create(name="Auto Co", slug="auto-co")
        other = Company.objects.create(name="Other Co", slug="other-co")
        mk = lambda login, role, dept=None, company=co: User.objects.create_user(  # noqa: E731
            email=f"{login}@auto.co", password="x", role=role, company=company, generated_login=login, department=dept
        )
        self.ceo = mk("ACEO", User.Role.COMPANY_ADMIN)
        self.manager = mk("AMAN", User.Role.MANAGER)
        other_manager = mk("AMAN2", User.Role.MANAGER)
        mine = Department.objects.create(company=co, name="Mine", code="MIN", manager=self.manager)
        theirs = Department.objects.create(company=co, name="Theirs", code="THR", manager=other_manager)
        self.member = mk("AMEM", User.Role.MEMBER, mine)
        self.stranger = mk("ASTR", User.Role.MEMBER, theirs)
        self.camp = EvaluationCampaign.objects.create(company=co, name="S1", start_date=date(2020, 1, 1), end_date=date(2020, 6, 30))
        self.closed = EvaluationCampaign.objects.create(company=co, name="S0", start_date=date(2019, 1, 1), end_date=date(2019, 6, 30), is_closed=True)
        matrix = SkillMatrix.objects.create(company=co, name="Analyste", type="HARD", department=mine)
        self.item = SkillItem.objects.create(matrix=matrix, name="Excel", weight=1)
        self.item2 = SkillItem.objects.create(matrix=matrix, name="Reporting", weight=1)
        foreign = SkillMatrix.objects.create(company=other, name="X", type="HARD")
        self.foreign_item = SkillItem.objects.create(matrix=foreign, name="Y", weight=1)
        ev = Evaluation.objects.create(user=self.member, campaign=self.camp, evaluator=self.manager)
        self.obj = PerformanceObjective.objects.create(evaluation=ev, category="BUSINESS", label="CA", target_value=100, weight=1)
        self.client = APIClient()

    def post(self, actor, data):
        self.client.force_authenticate(actor)
        return self.client.post("/api/self-assessments/", data, format="json", HTTP_HOST="localhost")

    def test_member_fills_and_submits_then_it_is_locked(self):
        r = self.post(self.member, {"campaign": self.camp.id, "skill_scores": {str(self.item.id): "3,5"}, "objective_scores": {str(self.obj.id): 80}})
        self.assertEqual(r.status_code, 201, r.data)
        r2 = self.client.post(f"/api/self-assessments/{r.data['id']}/submit/", HTTP_HOST="localhost")
        self.assertEqual(r2.status_code, 400)
        self.assertIn("Reporting", str(r2.data))
        self.client.patch(f"/api/self-assessments/{r.data['id']}/", {"skill_scores": {str(self.item.id): "3,5", str(self.item2.id): 4}, "business_score": "85,5", "people_score": 90}, format="json", HTTP_HOST="localhost")
        self.assertEqual(r.data["user"], self.member.id)
        self.assertEqual(r.data["skill_scores"], {str(self.item.id): 3.5})
        pk = r.data["id"]
        r = self.client.post(f"/api/self-assessments/{pk}/submit/", HTTP_HOST="localhost")
        self.assertEqual(r.status_code, 200)
        self.assertIsNotNone(r.data["submitted_at"])
        r = self.client.patch(f"/api/self-assessments/{pk}/", {"comment": "x"}, format="json", HTTP_HOST="localhost")
        self.assertEqual(r.status_code, 400)
        self.assertIn("soumise", str(r.data))
        # Le manager ne peut pas la rouvrir ; le collaborateur, oui.
        self.client.force_authenticate(self.manager)
        self.assertEqual(self.client.post(f"/api/self-assessments/{pk}/reopen/", HTTP_HOST="localhost").status_code, 404)
        self.client.force_authenticate(self.member)
        r = self.client.post(f"/api/self-assessments/{pk}/reopen/", HTTP_HOST="localhost")
        self.assertEqual(r.status_code, 200)
        self.assertIsNone(r.data["submitted_at"])
        r = self.client.patch(f"/api/self-assessments/{pk}/", {"comment": "x"}, format="json", HTTP_HOST="localhost")
        self.assertEqual(r.status_code, 200)

    def test_invalid_inputs_are_explained(self):
        r = self.post(self.member, {"campaign": self.camp.id, "skill_scores": {str(self.item.id): 7}})
        self.assertEqual(r.status_code, 400)
        self.assertIn("entre 1 et 5", str(r.data))
        r = self.post(self.member, {"campaign": self.camp.id, "skill_scores": {str(self.foreign_item.id): 3}})
        self.assertIn("n'appartient pas", str(r.data))
        r = self.post(self.member, {"campaign": self.camp.id, "business_score": 250})
        self.assertIn("entre 0 et 200", str(r.data))
        r = self.post(self.member, {"campaign": self.closed.id, "skill_scores": {}})
        self.assertIn("clôturée", str(r.data))
        r = self.post(self.stranger, {"campaign": self.camp.id, "objective_scores": {str(self.obj.id): 50}})
        self.assertIn("ne fait pas partie", str(r.data))

    def test_submit_requires_a_score_and_duplicates_are_refused(self):
        r = self.post(self.member, {"campaign": self.camp.id})
        r2 = self.client.post(f"/api/self-assessments/{r.data['id']}/submit/", HTTP_HOST="localhost")
        self.assertEqual(r2.status_code, 400)
        self.assertEqual(self.post(self.member, {"campaign": self.camp.id}).status_code, 400)

    def test_visibility(self):
        mine = self.post(self.member, {"campaign": self.camp.id, "skill_scores": {str(self.item.id): 3, str(self.item2.id): 3}, "business_score": 80, "people_score": 80}).data["id"]
        theirs = self.post(self.stranger, {"campaign": self.camp.id, "skill_scores": {str(self.item.id): 3, str(self.item2.id): 3}, "business_score": 80, "people_score": 80}).data["id"]
        # Brouillons : invisibles pour le manager et le CEO.
        for actor in (self.manager, self.ceo):
            self.client.force_authenticate(actor)
            self.assertEqual(self.client.get("/api/self-assessments/", HTTP_HOST="localhost").data["results"], [])
        for actor, pk in ((self.member, mine), (self.stranger, theirs)):
            self.client.force_authenticate(actor)
            self.client.post(f"/api/self-assessments/{pk}/submit/", HTTP_HOST="localhost")
        for actor, expected in ((self.manager, {self.member.id}), (self.ceo, {self.member.id, self.stranger.id}), (self.stranger, {self.stranger.id})):
            self.client.force_authenticate(actor)
            r = self.client.get("/api/self-assessments/", HTTP_HOST="localhost")
            self.assertEqual({x["user"] for x in r.data["results"]}, expected, actor)
        # Le manager lit, mais ne modifie pas.
        self.client.force_authenticate(self.manager)
        r = self.client.patch(f"/api/self-assessments/{mine}/", {"comment": "x"}, format="json", HTTP_HOST="localhost")
        self.assertEqual(r.status_code, 404)
