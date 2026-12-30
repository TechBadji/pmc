from datetime import date

from django.test import TestCase
from rest_framework.test import APIClient

from apps.core.models import Company, Department, User
from apps.evaluations.models import EvaluationCampaign
from apps.teams.models import CohesionResponse, EnpsResponse, PsychologicalSafetyResponse

PSI = [4] * 12


class DirectorOutsideTeamTests(TestCase):
    """Le directeur n'est pas compté dans l'équipe qu'il dirige : ni sa réponse,
    ni sa place dans l'effectif. Pour le PSI et l'eNPS, il compte dans l'équipe
    du niveau au-dessus."""

    def setUp(self):
        c = self.company = Company.objects.create(name="Dir Co", slug="dir-co", cohesion_min_respondents=1)
        mk = lambda login, role, dept=None: User.objects.create_user(  # noqa: E731
            email=f"{login}@d.co", password="x", role=role, company=c, department=dept, generated_login=login)
        self.ceo = mk("DCEO", User.Role.COMPANY_ADMIN)
        self.top = Department.objects.create(company=c, code="TOP", name="Direction")
        self.svc = Department.objects.create(company=c, code="SVC", name="Service", parent=self.top)
        self.dga = mk("DGA", User.Role.MANAGER, self.top)
        self.top.manager = self.dga
        self.top.save()
        self.chef = mk("CHEF", User.Role.MANAGER, self.svc)
        self.svc.manager = self.chef
        self.svc.save()
        self.m1 = mk("DM1", User.Role.MEMBER, self.svc)
        self.m2 = mk("DM2", User.Role.MEMBER, self.svc)
        self.campaign = EvaluationCampaign.objects.create(company=c, name="2026", start_date=date(2026, 1, 1), end_date=date(2026, 12, 31))

    def results(self, url):
        cl = APIClient()
        cl.force_authenticate(self.ceo)
        r = cl.get(url, {"campaign": self.campaign.id}, HTTP_HOST="localhost")
        self.assertEqual(r.status_code, 200, r.data)
        return {t["team"]: t for t in r.data["teams"]}

    def test_psi_head_counts_in_the_team_above(self):
        for u in (self.chef, self.m1, self.m2):
            PsychologicalSafetyResponse.objects.create(company=self.company, campaign=self.campaign, respondent=u, team=u.department, scores=PSI)
        teams = self.results("/api/psychological-safety-responses/results/")
        self.assertEqual((teams[self.svc.id]["respondents"], teams[self.svc.id]["headcount"]), (2, 2))
        self.assertEqual((teams[self.top.id]["respondents"], teams[self.top.id]["headcount"]), (1, 1))  # le chef de service

    def test_enps_head_counts_in_the_team_above(self):
        for u in (self.chef, self.m1):
            EnpsResponse.objects.create(company=self.company, campaign=self.campaign, respondent=u, team=u.department, score=9, keep_text="a", leave_text="b")
        teams = self.results("/api/enps-responses/results/")
        self.assertEqual((teams[self.svc.id]["respondents"], teams[self.svc.id]["headcount"]), (1, 2))
        self.assertEqual(teams[self.top.id]["respondents"], 1)

    def test_cohesion_ignores_the_head_on_his_own_team(self):
        for u in (self.chef, self.m1):
            CohesionResponse.objects.create(company=self.company, respondent=u, team=self.svc, scope="TEAM", date=date(2026, 6, 1), scores=[{"criterion": f"Critère {i}", "score": 4, "index": i} for i in range(1, 11)])
        cl = APIClient()
        cl.force_authenticate(self.ceo)
        r = cl.get("/api/cohesion-responses/aggregate/", {"campaign": self.campaign.id}, HTTP_HOST="localhost")
        self.assertEqual(r.status_code, 200, getattr(r, "data", r))
        row = next(d for d in r.data["directions"] if d["team"] == self.svc.id)
        self.assertEqual((row["respondents"], row["headcount"]), (1, 2))

    def test_enps_global_withheld_when_the_remainder_could_be_isolated(self):
        self.company.cohesion_min_respondents = 2
        self.company.save()
        for u in (self.dga, self.m1, self.m2):
            EnpsResponse.objects.create(company=self.company, campaign=self.campaign, respondent=u, team=u.department, score=9, reason="r")
        cl = APIClient()
        cl.force_authenticate(self.ceo)
        r = cl.get("/api/enps-responses/results/", {"campaign": self.campaign.id}, HTTP_HOST="localhost")
        # Service publié (2), le DGA seul hors équipe : le global le trahirait.
        self.assertTrue(r.data["company"].get("withheld"), r.data["company"])
        self.assertNotIn("distribution", r.data["company"])
        from apps.teams.enps_report import build_enps_report
        from apps.evaluations.feedforward_report import ReportError
        with self.assertRaises(ReportError):
            build_enps_report(self.company, self.campaign, None, "x")

    def test_counted_team_is_frozen_at_answer_time(self):
        for u in (self.chef, self.m1, self.m2):
            PsychologicalSafetyResponse.objects.create(company=self.company, campaign=self.campaign, respondent=u, team=u.department, scores=PSI)
            EnpsResponse.objects.create(company=self.company, campaign=self.campaign, respondent=u, team=u.department, score=9, reason="r")
        CohesionResponse.objects.create(company=self.company, respondent=self.chef, team=self.svc, scope="TEAM", date=date(2026, 6, 1),
                                        scores=[{"criterion": "c", "score": 4, "index": 1}])
        # Le chef change après coup : M1 devient chef, CHEF redevient membre.
        self.svc.manager = self.m1
        self.svc.save()
        for url in ("/api/psychological-safety-responses/results/", "/api/enps-responses/results/"):
            teams = self.results(url)
            self.assertEqual(teams[self.svc.id]["respondents"], 2, url)
            self.assertEqual(teams[self.top.id]["respondents"], 1, url)
        from apps.core.scoping import responses_of_team, without_head
        self.assertEqual(len(responses_of_team(EnpsResponse.objects.filter(campaign=self.campaign), self.svc)), 2)
        self.assertFalse(without_head(CohesionResponse.objects.filter(team=self.svc), self.svc).exists())
