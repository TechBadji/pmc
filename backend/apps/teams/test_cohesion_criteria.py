"""Critères de cohésion réécrits par entreprise, rapprochés par leur numéro."""
from types import SimpleNamespace

from django.test import TestCase
from rest_framework.test import APIClient

from apps.core.models import Company, User
from apps.teams.aggregation import aggregate_responses
from apps.teams.cohesion_report import CRITERIA, criterion_of


class CompanyCohesionCriteriaTests(TestCase):
    def setUp(self):
        self.company = Company.objects.create(name="Crit Co", slug="crit-co")
        self.admin = User.objects.create_user(email="sa@c.co", password="x", role=User.Role.SUPER_ADMIN, generated_login="SACRIT")
        self.ceo = User.objects.create_user(email="ceo@c.co", password="x", role=User.Role.COMPANY_ADMIN, company=self.company, generated_login="CEOCRIT")
        self.client = APIClient()

    def patch(self, user, value):
        self.client.force_authenticate(user)
        return self.client.patch(f"/api/companies/{self.company.id}/", {"cohesion_criteria": value}, format="json")

    def test_super_admin_rewrites_some_criteria(self):
        value = [""] * 10
        value[2] = "  Chacun   porte les valeurs de {{company}} au quotidien "
        r = self.patch(self.admin, value)
        self.assertEqual(r.status_code, 200, r.data)
        self.company.refresh_from_db()
        self.assertEqual(self.company.cohesion_criteria[2], "Chacun porte les valeurs de {{company}} au quotidien")
        self.client.force_authenticate(self.ceo)
        me = self.client.get("/api/auth/me/").data
        self.assertEqual(me["company_cohesion_criteria"][2], "Chacun porte les valeurs de {{company}} au quotidien")

    def test_all_empty_means_default(self):
        self.assertEqual(self.patch(self.admin, [""] * 10).status_code, 200)
        self.company.refresh_from_db()
        self.assertEqual(self.company.cohesion_criteria, [])

    def test_validation(self):
        self.assertIn("10 critères", str(self.patch(self.admin, ["Un critère assez long"]).data))
        short = [""] * 10
        short[0] = "Court"
        self.assertIn("trop court", str(self.patch(self.admin, short).data))
        dup = [""] * 10
        dup[0] = dup[1] = "Le même critère deux fois"
        self.assertIn("même libellé", str(self.patch(self.admin, dup).data))
        self.assertEqual(self.patch(self.ceo, [""] * 10).status_code, 403)


class IndexMatchingTests(TestCase):
    def test_old_and_rewritten_labels_are_aggregated_together(self):
        before = SimpleNamespace(scores=[{"index": 1, "criterion": "Ancien libellé", "score": 2}])
        after = SimpleNamespace(scores=[{"index": 1, "criterion": "Nouveau libellé", "score": 4}])
        agg = aggregate_responses([before, after], min_respondents=2)
        self.assertEqual(len(agg["criteria"]), 1)
        self.assertEqual(agg["criteria"][0]["index"], 1)
        self.assertEqual(agg["criteria"][0]["score"], 3)

    def test_report_finds_rewritten_criterion_by_number(self):
        self.assertEqual(criterion_of({"index": 9, "criterion": "Texte réécrit sans repère"}), CRITERIA[8])
        self.assertIsNone(criterion_of({"criterion": "Texte réécrit sans repère"}))
