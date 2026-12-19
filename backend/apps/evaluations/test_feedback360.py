import os
import random
from datetime import date

from django.test import TestCase
from rest_framework.test import APIClient

from apps.core.models import Company, Department, User
from apps.evaluations import feedback360_framework as fw
from apps.evaluations.models import EvaluationCampaign, Feedback360


class Feedback360Base(TestCase):
    """Entreprise, équipe et campagne communes aux tests du 360° Feedback."""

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


class Feedback360SunuTests(Feedback360Base):
    """Maison SUNU : le référentiel général, complété par la rubrique CAP."""

    def setUp(self):
        super().setUp()
        self.company.feedback360_framework = fw.SUNU_KEY
        self.company.save()
        self.framework = fw.SUNU.for_subject(self.subject)

    def received(self):
        client = APIClient()
        client.force_authenticate(self.subject)
        return client.get("/api/feedback-360/received/", {"campaign": self.campaign.id, "kind": "FEEDBACK"}).json()

    def test_framework_served(self):
        client = APIClient()
        client.force_authenticate(self.ceo)
        for person, count in ((self.subject, 35), (self.manager, 42), (self.ceo, 46)):
            data = client.get("/api/feedback-360/framework/", {"subject": person.id}).json()
            self.assertEqual((data["key"], data["count"]), ("sunu", count))
            self.assertEqual([g["key"] for g in data["groups"] if g["rubric"] == "cap"], ["collaboration", "autonomy", "performance"])
            self.assertEqual(len(data["values"]), 5)

    def test_values_point_to_existing_items(self):
        known = {k for g in fw.V2_GROUPS for k, _l, _q in g["items"]}
        for _key, _label, items in fw.SUNU_VALUES:
            self.assertTrue(set(items) <= known)

    def test_validation(self):
        # Sans la rubrique CAP, le questionnaire est incomplet.
        self.assertIn("sans réponse", str(self.give(self.members[1], v2_answers(fw.V2.for_subject(self.subject), 1)).json()))
        body = v2_answers(self.framework, 1)
        del body["directions"]["autonomy"]
        self.assertIn("CAP · Autonomie", str(self.give(self.members[1], body).json()))

    def test_attitude(self):
        """Principes à 5, 4 et 3, valeurs à 4 : moyenne 4, soit 110 % ; l'indice général ignore la rubrique CAP."""
        body = v2_answers(self.framework, 1)
        score = {"collaboration": 5, "autonomy": 4, "performance": 3}
        body["ratings"] = {k: score.get(self.framework.items[k][0], 4) for k in self.framework.item_keys}
        self.assertEqual(self.give(self.manager, body).status_code, 201)
        group = self.received()["groups"][0]
        self.assertEqual(group["sunu"]["attitude"], 4.0)
        self.assertEqual(group["sunu"]["pct"]["attitude"], 110)
        self.assertEqual(group["sunu"]["pct"]["collaboration"], 120)
        self.assertEqual(group["index"], 4.0)

    def test_received_and_report(self):
        f = self.framework
        self.assertEqual(self.give(self.subject, v2_answers(f, 1, 4, is_self=True)).status_code, 201)
        for author, seed, base in ((self.manager, 2, 4), (self.members[1], 3, 5), (self.members[2], 4, 3)):
            self.assertEqual(self.give(author, v2_answers(f, seed, base)).status_code, 201)
        client = APIClient()
        client.force_authenticate(self.subject)
        r = client.get("/api/feedback-360/feedback-report/", {"campaign": self.campaign.id})
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.content.startswith(b"%PDF"))
        out = os.environ.get("FEEDBACK360_SUNU_PDF")
        if out:
            with open(out, "wb") as fh:
                fh.write(r.content)

    def test_general_feedback_still_read(self):
        """Un avis donné avec le seul référentiel général reste lu : pas de note SUNU Attitude, et le rapport se génère."""
        self.company.feedback360_framework = fw.V2_KEY
        self.company.save()
        self.assertEqual(self.give(self.manager, v2_answers(fw.V2.for_subject(self.subject), 9)).status_code, 201)
        self.company.feedback360_framework = fw.SUNU_KEY
        self.company.save()
        group = self.received()["groups"][0]
        self.assertIsNotNone(group["index"])
        self.assertIsNone(group["sunu"]["attitude"])
        client = APIClient()
        client.force_authenticate(self.subject)
        self.assertEqual(client.get("/api/feedback-360/feedback-report/", {"campaign": self.campaign.id}).status_code, 200)

    def test_single_cap_answer_hidden(self):
        """Référentiel changé en cours de campagne : deux pairs, un seul a répondu à la rubrique CAP, qui reste donc masquée."""
        general = v2_answers(fw.V2.for_subject(self.subject), 3)
        self.company.feedback360_framework = fw.V2_KEY
        self.company.save()
        self.assertEqual(self.give(self.members[1], general).status_code, 201)
        self.company.feedback360_framework = fw.SUNU_KEY
        self.company.save()
        body = v2_answers(self.framework, 4)
        body["strengths"] = [k for k in self.framework.item_keys if self.framework.items[k][0] == "collaboration"][:3]
        body["improvements"] = self.framework.item_keys[:3]
        self.assertEqual(self.give(self.members[2], body).status_code, 201)
        group = self.received()["groups"][0]
        self.assertTrue(group["published"])
        self.assertIsNotNone(group["index"])
        for key in ("collaboration", "autonomy", "performance"):
            self.assertIsNone(group["groups"][key])
            self.assertIsNone(group["spread"][key])
            self.assertEqual(sum(group["directions"][key].values()), 0)
        self.assertIsNone(group["sunu"]["attitude"])
        self.assertEqual(group["strengths"], {k: general["strengths"].count(k) for k in general["strengths"]})
        self.assertEqual(sum(group["distribution"]), 2 * len(general["ratings"]))
        # Un deuxième avis complet : la rubrique est publiée.
        self.assertEqual(self.give(self.members[3], v2_answers(self.framework, 5)).status_code, 201)
        self.assertIsNotNone(self.received()["groups"][0]["sunu"]["attitude"])

    def test_attitude_grid(self):
        from apps.evaluations.feedback360_framework import to_pct
        from apps.evaluations.feedback360_sunu_report import np707_level
        self.assertEqual([to_pct(v) for v in (1, 2, 3, 3.8, 4, 5)], [80, 90, 100, 108, 110, 120])
        self.assertEqual([np707_level(p) for p in (85, 95, 100, 108, 115)],
                         ["Faible", "À renforcer", "Alignée aux attentes", "Au-delà des attentes", "Excellent"])


def v2_answers(framework, seed, base=4, is_self=False):
    rnd = random.Random(seed)
    keys = framework.item_keys
    ratings = {k: max(0, min(5, base + rnd.choice([-1, 0, 0, 1]))) for k in keys}
    picks = rnd.sample(keys, 6)
    body = {
        "ratings": ratings, "strengths": picks[:3], "improvements": picks[3:],
        "snapshot": {"trust": base, "work_with": base, "ready": max(1, base - 1), "energy": base},
        "directions": {g["key"]: rnd.choice(["more", "keep", "less"]) for g in framework.groups},
        "texts": {"horizon": "Déléguer davantage.", "example": "La clôture de juin."},
    }
    if not is_self:
        body["context"] = {"duration": "1_3y", "frequency": "weekly"}
    return body


class Feedback360V2Tests(Feedback360Base):
    """Référentiel général v2 : fréquence, instantané, feedforward, modules selon le rôle."""

    def setUp(self):
        super().setUp()
        self.company.feedback360_framework = fw.V2_KEY
        self.company.save()

    def test_default_is_v2(self):
        self.assertEqual(Company.objects.create(name="Nouvelle", slug="nouvelle").feedback360_framework, "v2")

    def test_modules_by_role(self):
        client = APIClient()
        client.force_authenticate(self.ceo)
        member = client.get("/api/feedback-360/framework/", {"subject": self.subject.id}).json()
        self.assertEqual(member["count"], 24)
        self.assertEqual(len(member["snapshot"]), 4)
        self.assertEqual(member["scale"][1]["label"], "Rarement")
        manager = client.get("/api/feedback-360/framework/", {"subject": self.manager.id}).json()
        self.assertEqual(manager["count"], 31)
        self.assertEqual(manager["groups"][-1]["key"], "manager")
        ceo = client.get("/api/feedback-360/framework/", {"subject": self.ceo.id}).json()
        self.assertEqual(ceo["count"], 35)

    def test_validation(self):
        f = fw.V2.for_subject(self.subject)
        body = v2_answers(f, 1)
        del body["snapshot"]["ready"]
        self.assertIn("Instantané", str(self.give(self.members[1], body).json()))
        body = v2_answers(f, 1)
        body["directions"].pop("results")
        self.assertIn("Résultats et impact", str(self.give(self.members[1], body).json()))
        body = v2_answers(f, 1)
        del body["context"]
        self.assertIn("depuis combien de temps", str(self.give(self.members[1], body).json()))
        # Le module Manager n'est pas demandé pour un collaborateur.
        body = v2_answers(fw.V2.for_subject(self.manager), 1)
        self.assertIn("questionnaire a changé", str(self.give(self.members[1], body).json()))
        # L'auto-évaluation se passe du contexte.
        self.assertEqual(self.give(self.subject, v2_answers(f, 2, is_self=True)).status_code, 201)

    def test_received_and_report(self):
        f = fw.V2.for_subject(self.subject)
        self.assertEqual(self.give(self.subject, v2_answers(f, 1, 4, is_self=True)).status_code, 201)
        for author, seed, base in ((self.manager, 2, 4), (self.members[1], 3, 5), (self.members[2], 4, 3), (self.members[3], 5, 4)):
            self.assertEqual(self.give(author, v2_answers(f, seed, base)).status_code, 201)
        saved = Feedback360.objects.get(subject=self.subject, author=self.manager)
        self.assertEqual(saved.answers["framework"], "v2")
        self.assertEqual(saved.answers["overall"], 4)
        client = APIClient()
        client.force_authenticate(self.subject)
        data = client.get("/api/feedback-360/received/", {"campaign": self.campaign.id, "kind": "FEEDBACK"}).json()
        self.assertEqual(data["framework_detail"]["count"], 24)
        peer = next(g for g in data["groups"] if g["relation"] == "PEER")
        self.assertEqual(peer["snapshot"]["trust"], 4.0)
        self.assertEqual(sum(peer["directions"]["results"].values()), 3)
        self.assertIsNotNone(peer["spread"]["results"])
        self.assertEqual(peer["context"]["frequency"]["weekly"], 3)
        f4 = fw.V2.for_subject(self.subject)
        self.give(self.members[4], v2_answers(f4, 6, 4))
        peer = next(g for g in client.get("/api/feedback-360/received/", {"campaign": self.campaign.id, "kind": "FEEDBACK"}).json()["groups"]
                    if g["relation"] == "PEER")
        self.assertIsNotNone(peer["spread"]["results"])
        self.assertEqual(peer["context"]["frequency"]["weekly"], 4)
        self.assertEqual(peer["comments"][0]["horizon"], "Déléguer davantage.")
        r = client.get("/api/feedback-360/feedback-report/", {"campaign": self.campaign.id})
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.content.startswith(b"%PDF"))
        out = os.environ.get("FEEDBACK360_V2_PDF")
        if out:
            with open(out, "wb") as fh:
                fh.write(r.content)

    def test_manager_report(self):
        f = fw.V2.for_subject(self.manager)
        self.subject = self.manager
        for author, seed in ((self.manager, 1), (self.ceo, 2), (self.members[0], 3), (self.members[1], 4), (self.members[2], 5)):
            self.assertEqual(self.give(author, v2_answers(f, seed, is_self=author == self.manager)).status_code, 201)
        client = APIClient()
        client.force_authenticate(self.manager)
        r = client.get("/api/feedback-360/feedback-report/", {"campaign": self.campaign.id})
        self.assertEqual(r.status_code, 200)
