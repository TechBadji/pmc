"""Logo de l'entreprise : dépôt, contrôles, réglages d'affichage, rapports."""
import io
import shutil
import tempfile

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from PIL import Image
from rest_framework.test import APIClient

from apps.core import branding
from apps.core.models import Company, User

MEDIA = tempfile.mkdtemp()


def png(w=600, h=200, margin=50):
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    im.paste((10, 90, 170, 255), (margin, margin, w - margin, h - margin))
    out = io.BytesIO()
    im.save(out, format="PNG")
    return SimpleUploadedFile("logo.png", out.getvalue(), content_type="image/png")


@override_settings(MEDIA_ROOT=MEDIA)
class BrandingTests(TestCase):
    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        shutil.rmtree(MEDIA, ignore_errors=True)

    def setUp(self):
        self.company = Company.objects.create(name="Logo Co", slug="logo-co")
        self.admin = User.objects.create_user(email="sa@l.co", password="x", role=User.Role.SUPER_ADMIN, generated_login="SALOGO")
        self.ceo = User.objects.create_user(email="ceo@l.co", password="x", role=User.Role.COMPANY_ADMIN, company=self.company, generated_login="CEOLOGO")
        self.client = APIClient()
        self.client.force_authenticate(self.admin)
        self.url = f"/api/companies/{self.company.id}/logo/"

    def test_upload_trims_and_exposes_logo(self):
        r = self.client.post(self.url, {"logo": png()}, format="multipart")
        self.assertEqual(r.status_code, 200, r.data)
        self.company.refresh_from_db()
        with Image.open(self.company.logo.path) as im:
            self.assertEqual(im.size, (500, 100))  # marges transparentes rognées
        self.client.force_authenticate(self.ceo)
        me = self.client.get("/api/auth/me/").data
        self.assertTrue(me["company_logo"].startswith("/media/company_logos/"))
        self.assertTrue(me["company_branding"]["header"])

    def test_rejections(self):
        bad = SimpleUploadedFile("x.png", b"pas une image", content_type="image/png")
        self.assertIn("pas une image lisible", str(self.client.post(self.url, {"logo": bad}, format="multipart").data))
        self.assertIn("trop petite", str(self.client.post(self.url, {"logo": png(20, 20, 0)}, format="multipart").data))
        self.assertIn("Choisissez", str(self.client.post(self.url, {}, format="multipart").data))
        self.client.force_authenticate(self.ceo)
        self.assertEqual(self.client.post(self.url, {"logo": png()}, format="multipart").status_code, 403)

    def test_settings_and_report_reader(self):
        self.client.post(self.url, {"logo": png()}, format="multipart")
        r = self.client.patch(f"/api/companies/{self.company.id}/", {"branding": {"report_pages": False, "header_size": "large"}}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.company.refresh_from_db()
        self.assertIsNotNone(branding.logo_reader(self.company, "report_cover"))
        self.assertIsNone(branding.logo_reader(self.company, "report_pages"))
        bad = self.client.patch(f"/api/companies/{self.company.id}/", {"branding": {"header_size": "huge"}}, format="json")
        self.assertEqual(bad.status_code, 400)
        self.assertEqual(self.client.delete(self.url).status_code, 200)
        self.company.refresh_from_db()
        self.assertFalse(self.company.logo)


@override_settings(MEDIA_ROOT=MEDIA, EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
class TwoFactorEmailLogoTests(TestCase):
    def setUp(self):
        self.company = Company.objects.create(name="Mail Co", slug="mail-co")
        self.user = User.objects.create_user(email="awa@mail.co", password="x", role=User.Role.MEMBER, company=self.company, first_name="Awa", generated_login="MAIL1")

    def _send(self):
        from django.core import mail
        from apps.core import two_factor

        mail.outbox.clear()
        two_factor._send(self.user, "123456")
        return mail.outbox[0]

    def test_logo_embedded_inline_and_switchable(self):
        plain = self._send()
        self.assertIn("123456", plain.body)
        self.assertNotIn("cid:company-logo", plain.alternatives[0][0])
        self.company.logo.save("mail.png", branding.normalized_logo(png()), save=True)
        self.user.refresh_from_db()
        message = self._send()
        self.assertIn("cid:company-logo", message.alternatives[0][0])
        raw = message.message().as_string()
        self.assertIn("multipart/related", raw)
        self.assertIn("Content-ID: <company-logo>", raw)
        self.company.branding = {"email": False}
        self.company.save()
        self.user.refresh_from_db()
        self.assertNotIn("cid:company-logo", self._send().alternatives[0][0])
