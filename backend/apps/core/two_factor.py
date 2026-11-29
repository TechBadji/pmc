"""Double authentification par e-mail : après un mot de passe correct, un code
à 6 chiffres est envoyé à l'adresse du compte ; la connexion n'est accordée
qu'à la saisie de ce code."""
import hashlib
import hmac
import logging
import secrets
from datetime import timedelta

from django.conf import settings
from email.mime.image import MIMEImage
from html import escape

from django.core.mail import EmailMultiAlternatives
from django.utils import timezone

from .models import LoginChallenge, has_real_email

logger = logging.getLogger(__name__)


def two_factor_applies(user) -> bool:
    company = getattr(user, "company", None)
    return company is not None and company.two_factor_enabled


def email_sending_ready() -> bool:
    """Il faut un serveur SMTP configuré, sinon personne ne recevrait son code.
    En local seulement, TWO_FACTOR_CONSOLE_EMAIL=1 accepte l'affichage des
    e-mails dans les logs (jamais déduit de DEBUG, qui vaut 1 par défaut)."""
    return bool(settings.EMAIL_HOST) or settings.TWO_FACTOR_CONSOLE_EMAIL


def mask_email(email: str) -> str:
    local, _, domain = email.partition("@")
    visible = local[:2] if len(local) > 3 else local[:1]
    return f"{visible}{'•' * max(3, len(local) - len(visible))}@{domain}"


def _hash(code: str) -> str:
    return hmac.new(settings.SECRET_KEY.encode(), code.encode(), hashlib.sha256).hexdigest()


def _send(user, code: str) -> None:
    """Version texte, et version HTML qui porte le logo de l'entreprise quand
    elle en a un et l'a voulu ici (`branding.email`). Le logo voyage dans le
    message lui-même (pièce jointe en ligne, `cid:`) : il s'affiche sans
    adresse publique et sans que la messagerie ait à télécharger une image."""
    from .branding import logo_bytes

    minutes = LoginChallenge.LIFETIME_MINUTES
    name = user.first_name or user.get_full_name() or ""
    company = getattr(user, "company", None)
    text = (
        f"Bonjour {name},\n\n"
        f"Voici votre code de connexion à la plateforme ID-PMC : {code}\n\n"
        f"Il est valable {minutes} minutes et ne peut servir qu'une fois.\n"
        "Si vous n'êtes pas à l'origine de cette connexion, ignorez ce message "
        "et prévenez votre administrateur : quelqu'un connaît votre mot de passe.\n"
    )
    logo = logo_bytes(company, "email")
    logo_html = (
        f'<tr><td style="padding:24px 32px 8px"><img src="cid:company-logo" alt="{escape(company.name)}" '
        'style="display:block;max-height:56px;max-width:220px;height:auto;width:auto;border:0"></td></tr>'
        if logo else ""
    )
    html = f"""<!doctype html><html lang="fr"><body style="margin:0;padding:24px;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#1f2a44">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;border:1px solid #e5e7eb">
{logo_html}
<tr><td style="padding:{'8px' if logo else '28px'} 32px 4px;font-size:15px;line-height:1.5">Bonjour {escape(name)},</td></tr>
<tr><td style="padding:4px 32px;font-size:15px;line-height:1.5">Voici votre code de connexion à la plateforme ID-PMC :</td></tr>
<tr><td style="padding:16px 32px"><div style="font-size:32px;font-weight:bold;letter-spacing:8px;color:#14213d;background:#f0f6fc;border-radius:8px;padding:14px 0;text-align:center">{code}</div></td></tr>
<tr><td style="padding:4px 32px;font-size:14px;line-height:1.5;color:#4b5563">Il est valable {minutes} minutes et ne peut servir qu'une fois.</td></tr>
<tr><td style="padding:12px 32px 28px;font-size:13px;line-height:1.5;color:#6b7280">Si vous n'êtes pas à l'origine de cette connexion, ignorez ce message et prévenez votre administrateur : quelqu'un connaît votre mot de passe.</td></tr>
</table></body></html>"""
    message = EmailMultiAlternatives(
        subject=f"Votre code de connexion : {code}",
        body=text,
        from_email=settings.DEFAULT_FROM_EMAIL,
        to=[user.email],
    )
    message.attach_alternative(html, "text/html")
    if logo:
        message.mixed_subtype = "related"
        image = MIMEImage(logo, _subtype="png")
        image.add_header("Content-ID", "<company-logo>")
        image.add_header("Content-Disposition", "inline", filename="logo.png")
        message.attach(image)
    message.send(fail_silently=False)


def _new_code() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def start_challenge(user) -> LoginChallenge:
    """Crée un code, l'envoie, et invalide les codes précédents du compte.
    Lève une exception si l'envoi échoue (l'appelant explique l'échec)."""
    now = timezone.now()
    LoginChallenge.objects.filter(user=user, used=False).update(used=True)
    code = _new_code()
    challenge = LoginChallenge.objects.create(
        user=user,
        token=secrets.token_urlsafe(32),
        code_hash=_hash(code),
        expires_at=now + timedelta(minutes=LoginChallenge.LIFETIME_MINUTES),
        sent_at=now,
    )
    _send(user, code)
    return challenge


def resend(challenge: LoginChallenge) -> None:
    now = timezone.now()
    code = _new_code()
    challenge.code_hash = _hash(code)
    challenge.attempts = 0
    challenge.sent_at = now
    challenge.expires_at = now + timedelta(minutes=LoginChallenge.LIFETIME_MINUTES)
    challenge.save(update_fields=["code_hash", "attempts", "sent_at", "expires_at"])
    _send(challenge.user, code)


def dev_code() -> str:
    """Code de développement accepté pour tous (vide hors phase de développement)."""
    code = getattr(settings, "TWO_FACTOR_DEV_CODE", "")
    return code if len(code) == 6 and code.isdigit() else ""


def code_matches(challenge: LoginChallenge, code: str) -> bool:
    dev = dev_code()
    if dev and hmac.compare_digest(dev, code):
        return True
    return hmac.compare_digest(challenge.code_hash, _hash(code))


def pending_response(challenge: LoginChallenge) -> dict:
    return {
        "two_factor_required": True,
        "challenge": challenge.token,
        "email_hint": mask_email(challenge.user.email),
        "expires_in": LoginChallenge.LIFETIME_MINUTES * 60,
        "resend_after": LoginChallenge.RESEND_COOLDOWN_SECONDS,
        # Affiché dans la fenêtre de saisie tant que la phase de développement dure.
        "dev_code": dev_code() or None,
    }


def user_has_deliverable_email(user) -> bool:
    return has_real_email(user)
