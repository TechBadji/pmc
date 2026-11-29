"""Logo de l'entreprise et les endroits où il apparaît.

Le logo est déposé par le super admin, normalisé en PNG (transparence
conservée, 1200 px au plus sur le grand côté) pour que l'application et les
rapports PDF lisent toujours le même fichier. Les réglages disent où il
s'affiche ; une clé absente prend sa valeur par défaut, si bien qu'un réglage
ajouté plus tard s'applique aux entreprises existantes sans reprise.
"""
import io

from django.core.files.base import ContentFile
from rest_framework import serializers

# Endroits où le logo peut apparaître, et leur valeur par défaut.
DEFAULTS = {
    "header": True,        # barre du haut de l'application, sur tous les écrans
    "sidebar": False,      # sous le logo ID-PMC, en tête du menu
    "print": True,         # en-tête des fiches imprimées depuis l'application
    "report_cover": True,  # page de garde des rapports PDF
    "report_pages": True,  # en-tête de chaque page des rapports PDF
    "email": True,         # en tête de l'e-mail du code de connexion (2FA)
    "header_size": "medium",
}
SIZES = ("small", "medium", "large")
FLAGS = [k for k, v in DEFAULTS.items() if isinstance(v, bool)]

MAX_BYTES = 2 * 1024 * 1024
MAX_SIDE = 1200
MIN_SIDE = 32
FORMATS = {"PNG", "JPEG", "WEBP", "GIF"}


def settings_for(company):
    """Réglages complets d'une entreprise : les siens, complétés des défauts."""
    stored = (company.branding or {}) if company else {}
    return {**DEFAULTS, **{k: v for k, v in stored.items() if k in DEFAULTS}}


def validate_settings(value):
    if not isinstance(value, dict) or set(value) - set(DEFAULTS):
        raise serializers.ValidationError("Les réglages du logo n'ont pas la forme attendue : rechargez la page puis réessayez.")
    clean = {}
    for key, v in value.items():
        if key == "header_size":
            if v not in SIZES:
                raise serializers.ValidationError("La taille du logo dans la barre du haut doit être petite, moyenne ou grande.")
        elif not isinstance(v, bool):
            raise serializers.ValidationError(f"Le réglage « {key} » doit être activé ou désactivé.")
        clean[key] = v
    return clean


def normalized_logo(upload):
    """Contrôle le fichier envoyé et le renvoie en PNG prêt à enregistrer.
    Chaque refus dit précisément ce qui ne va pas."""
    from PIL import Image, UnidentifiedImageError

    if upload is None:
        raise serializers.ValidationError({"logo": "Choisissez un fichier image à envoyer."})
    if upload.size > MAX_BYTES:
        raise serializers.ValidationError({"logo": f"Le fichier fait {upload.size / 1024 / 1024:.1f} Mo : 2 Mo au maximum. Réduisez l'image puis réessayez."})
    try:
        image = Image.open(upload)
        image.load()
    except (UnidentifiedImageError, OSError):
        raise serializers.ValidationError({"logo": "Ce fichier n'est pas une image lisible. Formats acceptés : PNG, JPEG, WebP ou GIF (le SVG n'est pas pris en charge : exportez-le en PNG)."})
    if image.format not in FORMATS:
        raise serializers.ValidationError({"logo": f"Format {image.format} non pris en charge. Formats acceptés : PNG, JPEG, WebP ou GIF."})
    w, h = image.size
    if min(w, h) < MIN_SIDE:
        raise serializers.ValidationError({"logo": f"L'image est trop petite ({w} × {h} px) : {MIN_SIDE} px au minimum de côté, et idéalement 400 px de large ou plus pour une impression nette."})
    image = image.convert("RGBA")
    # Les marges transparentes ou blanches autour du logo le feraient paraître
    # minuscule une fois posé dans un bandeau : on les rogne.
    bbox = image.getchannel("A").getbbox()
    if bbox:
        image = image.crop(bbox)
    image.thumbnail((MAX_SIDE, MAX_SIDE))
    out = io.BytesIO()
    image.save(out, format="PNG", optimize=True)
    return ContentFile(out.getvalue(), name="logo.png")


def logo_bytes(company, place):
    """Contenu PNG du logo, ou `None` si absent ou désactivé à cet endroit."""
    if not company or not getattr(company, "logo", None) or not settings_for(company).get(place):
        return None
    try:
        with company.logo.open("rb") as f:
            return f.read()
    except (OSError, ValueError):
        return None


def logo_reader(company, place):
    """Image du logo pour un rapport PDF, ou `None` si l'entreprise n'en a pas
    ou ne veut pas l'afficher à cet endroit (`report_cover`, `report_pages`)."""
    if not company or not getattr(company, "logo", None) or not settings_for(company).get(place):
        return None
    from reportlab.lib.utils import ImageReader

    try:
        with company.logo.open("rb") as f:
            return ImageReader(io.BytesIO(f.read()))
    except (OSError, ValueError):
        return None
