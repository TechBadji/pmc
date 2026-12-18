import os
import random
from datetime import date

from django.test import TestCase
from rest_framework.test import APIClient

from apps.core.models import Company, Department, User
from apps.evaluations import feedback360_framework as fw
from apps.evaluations.models import EvaluationCampaign, Feedback360


def answers(seed, base=4):
    rnd = random.Random(seed)
    ratings = {k: max(0, min(5, base + rnd.choice([-1, 0, 0, 1]))) for k in fw.ITEM_KEYS}
    ratings[fw.ITEM_KEYS[seed % len(fw.ITEM_KEYS)]] = 0
    keys = rnd.sample(fw.ITEM_KEYS, 6)
    return {"ratings": ratings, "overall": base, "strengths": keys[:3], "improvements": keys[3:]}


class Feedback360Tests(TestCase):
    def setUp(self):
        self.company = Company.objects.create(name="Feedback Co", slug="fb-co")
        self.dept = Department.objects.create(company=self.company, code="OPS", name="Opérations")
        self.ceo = User.objects.create_user(email="ceo@f.co", password="x", role=User.Role.COMPANY_ADMIN, company=self.company,
                                            generated_login="FCEO", first_name="Awa", last_name="Diop")
        self.manager = User.objects.create_user(email="m@f.co", password="x", role=User.Role.MANAGER, company=self.company,
                                                department=self.dept, generated_login="FM", first_name="Bira", last_name="Ndiaye")
        self.dept.manager = self.manager
        self.dept.save()
        self.members = [
            User.objects.create_user(email=f"e{n}@f.co", password="x", role=User.Role.MEMBER, company=self.company, department=self.dept,
                                     manager=self.manager, generated_login=f"FE{n}", first_name=f"Coumba{n}", last_name="Sarr", position="Chargée de clientèle")
            for n in range(5)
        ]
        self.campaign = EvaluationCampaign.objects.create(company=self.company, name="Semestre 2 2026", start_date=date(2026, 7, 1), end_date=date(2026, 12, 31))
        self.subject = self.members[0]

    def give(self, author, body):
        client = APIClient()
        client.force_authenticate(author)
        return client.post("/api/feedback-360/", {"campaign": self.campaign.id, "subject": self.subject.id, "kind": "FEEDBACK",
                                                  "text_a": "Très structurée.", "text_b": "Plus de recul.", "text_c": "", "answers": body}, format="json")

    def test_framework_served(self):
        client = APIClient()
        client.force_authenticate(self.subject)
        data = client.get("/api/feedback-360/framework/").json()
        self.assertEqual(len(data["groups"]), 7)
        self.assertEqual(sum(len(g["items"]) for g in data["groups"]), 42)

    def test_validation(self):
        body = answers(1)
        body["strengths"] = body["strengths"][:2]
        r = self.give(self.members[1], body)
        self.assertEqual(r.status_code, 400)
        self.assertIn("exactement 3", str(r.json()))
        body = answers(1)
        del body["ratings"][fw.ITEM_KEYS[5]]
        self.assertIn("sans réponse", str(self.give(self.members[1], body).json()))
        body = answers(1)
        body["improvements"][0] = body["strengths"][0]
        self.assertEqual(self.give(self.members[1], body).status_code, 400)

    def test_received_and_report(self):
        self.assertEqual(self.give(self.subject, answers(1, 4)).status_code, 201)
        self.assertEqual(self.give(self.manager, answers(2, 4)).status_code, 201)
        self.assertEqual(self.give(self.members[1], answers(3, 5)).status_code, 201)
        client = APIClient()
        client.force_authenticate(self.subject)
        groups = client.get("/api/feedback-360/received/", {"campaign": self.campaign.id, "kind": "FEEDBACK"}).json()["groups"]
        peer = next(g for g in groups if g["relation"] == "PEER")
        self.assertFalse(peer["published"])
        self.assertNotIn("items", peer)
        self.give(self.members[2], answers(4, 3))
        self.give(self.members[3], answers(5, 4))
        groups = client.get("/api/feedback-360/received/", {"campaign": self.campaign.id, "kind": "FEEDBACK"}).json()["groups"]
        peer = next(g for g in groups if g["relation"] == "PEER")
        self.assertTrue(peer["published"])
        self.assertEqual(peer["count"], 3)
        r = client.get("/api/feedback-360/feedback-report/", {"campaign": self.campaign.id})
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.content.startswith(b"%PDF"))
        out = os.environ.get("FEEDBACK360_PDF")
        if out:
            with open(out, "wb") as f:
                f.write(r.content)
        # Un collègue ne lit pas le rapport d'un autre.
        other = APIClient()
        other.force_authenticate(self.members[4])
        self.assertEqual(other.get("/api/feedback-360/feedback-report/", {"campaign": self.campaign.id, "subject": self.subject.id}).status_code, 403)


def sunu_answers(seed, base=4):
    rnd = random.Random(seed)
    keys = fw.SUNU.item_keys
    ratings = {k: max(1, min(5, base + rnd.choice([-1, 0, 0, 1]))) for k in keys}
    picks = rnd.sample(keys, 6)
    return {"ratings": ratings, "overall": base, "strengths": picks[:3], "improvements": picks[3:]}


class Feedback360SunuTests(Feedback360Tests):
    """Référentiel « maison SUNU » : principes CAP et cinq valeurs."""

    def setUp(self):
        super().setUp()
        self.company.feedback360_framework = fw.SUNU_KEY
        self.company.save()

    def test_framework_served(self):
        client = APIClient()
        client.force_authenticate(self.subject)
        data = client.get("/api/feedback-360/framework/").json()
        self.assertEqual(data["key"], "sunu")
        self.assertEqual([g["key"] for g in data["groups"]], ["collaboration", "autonomy", "performance", "values"])
        self.assertEqual(data["count"], 16)

    def test_validation(self):
        # Le questionnaire général est refusé : ce n'est pas celui de l'entreprise.
        self.assertIn("questionnaire a changé", str(self.give(self.members[1], answers(1)).json()))
        body = sunu_answers(1)
        del body["ratings"]["impact"]
        self.assertIn("sans réponse", str(self.give(self.members[1], body).json()))

    def test_received_and_report(self):
        for author, seed, base in ((self.subject, 1, 4), (self.manager, 2, 4), (self.members[1], 3, 5), (self.members[2], 4, 3)):
            self.assertEqual(self.give(author, sunu_answers(seed, base)).status_code, 201)
        saved = Feedback360.objects.filter(subject=self.subject).first()
        self.assertEqual(saved.answers["framework"], "sunu")
        client = APIClient()
        client.force_authenticate(self.subject)
        data = client.get("/api/feedback-360/received/", {"campaign": self.campaign.id, "kind": "FEEDBACK"}).json()
        self.assertEqual(data["framework"], "sunu")
        peer = next(g for g in data["groups"] if g["relation"] == "PEER")
        self.assertTrue(peer["published"])
        self.assertIn("collaboration", peer["groups"])
        r = client.get("/api/feedback-360/feedback-report/", {"campaign": self.campaign.id})
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.content.startswith(b"%PDF"))
        out = os.environ.get("FEEDBACK360_SUNU_PDF")
        if out:
            with open(out, "wb") as f:
                f.write(r.content)

    def test_attitude_grid(self):
        from apps.evaluations.feedback360_sunu_report import np707_level, to_pct
        self.assertEqual([to_pct(v) for v in (1, 2, 3, 3.8, 4, 5)], [80, 90, 100, 108, 110, 120])
        self.assertEqual([np707_level(p) for p in (85, 95, 100, 108, 115)],
                         ["Faible", "À renforcer", "Alignée aux attentes", "Au-delà des attentes", "Excellent"])

    def test_standard_feedback_ignored(self):
        """Les avis saisis avec l'autre référentiel restent en base mais ne sont pas agrégés."""
        Feedback360.objects.create(company=self.company, campaign=self.campaign, subject=self.subject, author=self.manager,
                                   kind="FEEDBACK", relation="MANAGER", answers=answers(9), scores=[])
        client = APIClient()
        client.force_authenticate(self.subject)
        self.assertEqual(client.get("/api/feedback-360/received/", {"campaign": self.campaign.id, "kind": "FEEDBACK"}).json()["groups"], [])
