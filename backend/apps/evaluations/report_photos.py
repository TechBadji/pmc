"""Photos des collaborateurs dans les schémas des rapports PDF.

Les photos de profil déjà enregistrées dans l'application (`User.avatar`) sont
lues, recadrées au carré et réduites une seule fois par rapport, puis posées en
vignette ronde. Sans photo lisible, la vignette garde les initiales sur la
couleur du schéma : un rapport ne doit jamais échouer pour une image.
"""

from io import BytesIO

from PIL import Image, ImageOps
from reportlab.lib import colors
from reportlab.lib.utils import ImageReader
from reportlab.platypus import Flowable

from .feedforward_report import CONTENT_W, F_BOLD, F_REG, GREY, NAVY, TEXT

_cache = {}
PIXELS = 192


def photo_of(user):
    """ImageReader carré de la photo de `user`, ou None."""
    if user is None:
        return None
    key = (user.pk, getattr(user.avatar, "name", "") or "")
    if key in _cache:
        return _cache[key]
    reader = None
    try:
        if user.avatar and user.avatar.name:
            with user.avatar.open("rb") as handle:
                image = Image.open(handle)
                image = ImageOps.exif_transpose(image).convert("RGB")
                image = ImageOps.fit(image, (PIXELS, PIXELS), Image.LANCZOS, centering=(0.5, 0.35))
                buffer = BytesIO()
                image.save(buffer, "JPEG", quality=85)
                buffer.seek(0)
                reader = ImageReader(buffer)
    except Exception:  # noqa: BLE001 — fichier absent ou illisible : on garde les initiales
        reader = None
    if len(_cache) > 2000:
        _cache.clear()
    _cache[key] = reader
    return reader


def initials_of(user):
    first = (getattr(user, "first_name", "") or "").strip()
    last = (getattr(user, "last_name", "") or "").strip()
    text = (first[:1] + last[:1]).upper()
    return text or (getattr(user, "generated_login", "") or "?")[:2].upper()


def draw_photo(c, user, cx, cy, radius, ring=None, ring_width=0.9, label=None):
    """Vignette ronde centrée en (cx, cy) : photo si elle existe, sinon initiales
    sur la couleur `ring`. `ring` entoure la vignette (couleur du quadrant, de la case…)."""
    fill = ring or NAVY
    reader = photo_of(user)
    c.saveState()
    if reader is not None:
        path = c.beginPath()
        path.circle(cx, cy, radius)
        c.clipPath(path, stroke=0, fill=0)
        c.drawImage(reader, cx - radius, cy - radius, width=2 * radius, height=2 * radius, mask="auto")
        c.restoreState()
        c.saveState()
    else:
        c.setFillColor(fill)
        c.circle(cx, cy, radius, stroke=0, fill=1)
        text = label if label is not None else initials_of(user)
        c.setFillColor(colors.white)
        size = radius * (0.95 if len(text) <= 2 else 0.75)
        c.setFont(F_BOLD, size)
        c.drawCentredString(cx, cy - size * 0.35, text)
    c.setStrokeColor(fill if reader is not None else colors.white)
    c.setLineWidth(ring_width)
    c.circle(cx, cy, radius, stroke=1, fill=0)
    c.restoreState()


def _fit(text, font, size, width):
    from reportlab.pdfbase.pdfmetrics import stringWidth

    text = str(text or "")
    if stringWidth(text, font, size) <= width:
        return text
    while text and stringWidth(text + "…", font, size) > width:
        text = text[:-1]
    return text + "…"


class PeopleStrip(Flowable):
    """Rangée de portraits (photo, nom, mention) — personnes pivots, équipe, etc."""

    def __init__(self, people, ring=None, per_row=6, radius=7.5):
        super().__init__()
        from reportlab.lib.units import mm

        self.people, self.ring, self.per_row = people, ring, per_row
        self.radius = radius * mm
        self.cell_h = 2 * self.radius + 9 * mm
        rows = max(1, -(-len(people) // per_row))
        self.width, self.height = CONTENT_W, rows * self.cell_h

    def wrap(self, *_args):
        return self.width, self.height

    def draw(self):
        c = self.canv
        cw = self.width / self.per_row
        for i, (user, name, caption, ring) in enumerate(self.people):
            row, col = divmod(i, self.per_row)
            cx = cw * col + cw / 2
            top = self.height - row * self.cell_h
            cy = top - self.radius - 0.5
            draw_photo(c, user, cx, cy, self.radius, ring=ring or self.ring)
            c.setFillColor(TEXT)
            c.setFont(F_BOLD, 6.6)
            c.drawCentredString(cx, cy - self.radius - 3.2 * 2.83, _fit(name, F_BOLD, 6.6, cw - 4))
            if caption:
                c.setFillColor(GREY)
                c.setFont(F_REG, 6)
                c.drawCentredString(cx, cy - self.radius - 6.2 * 2.83, _fit(caption, F_REG, 6, cw - 4))


def team_gallery(b, team, note="Les réponses sont anonymes : ces portraits présentent l'équipe, pas les répondants.", company=None):
    """Galerie « L'équipe » d'un rapport d'enquête anonyme : l'encadrant puis les
    membres, sans aucun lien avec les réponses."""
    from reportlab.lib.units import mm

    from apps.core.models import User

    from .feedforward_report import BLUE, name_of

    if team is None:
        # Périmètre organisation : tous les comptes actifs de l'entreprise (comme l'effectif), hors super admin.
        if company is None:
            return
        people = [(u, name_of(u), u.position or "", BLUE if u.role == "COMPANY_ADMIN" else None)
                  for u in User.objects.filter(company=company, is_active=True).exclude(role=User.Role.SUPER_ADMIN)
                  .order_by("last_name", "first_name")]
        title = "L'organisation"
    else:
        head = team.manager
        members = [u for u in User.objects.filter(department=team).order_by("last_name", "first_name") if not head or u.id != head.id]
        people = ([(head, name_of(head), "Encadrant", BLUE)] if head else []) + [(u, name_of(u), u.position or "", None) for u in members]
        title = "L'équipe"
    if not people:
        return
    # Tout le périmètre, en grand ; une rangée par bloc pour s'écouler d'une page à l'autre.
    b.h2(f"{title} ({len(people)} personne{'s' if len(people) > 1 else ''})", room=60 * mm)
    for i in range(0, len(people), 6):
        b.add(PeopleStrip(people[i:i + 6], per_row=6, radius=8.5))
    b.p(f"<i>{note}</i>")


class Portrait(Flowable):
    """Grand portrait centré d'une personne (rapport individuel) : photo,
    nom, puis une ou deux lignes de mention."""

    def __init__(self, user, name, lines=(), ring=None, radius_mm=24):
        super().__init__()
        from reportlab.lib.units import mm

        self.user, self.name, self.lines, self.ring = user, name, [l for l in lines if l], ring
        self.radius = radius_mm * mm
        self.width = CONTENT_W
        self.height = 2 * self.radius + 12 * mm + len(self.lines) * 5 * mm

    def wrap(self, *_args):
        return self.width, self.height

    def draw(self):
        from reportlab.lib.units import mm

        c = self.canv
        cx, cy = self.width / 2, self.height - self.radius - 1.5 * mm
        draw_photo(c, self.user, cx, cy, self.radius, ring=self.ring, ring_width=2.4)
        y = cy - self.radius - 7 * mm
        c.setFillColor(NAVY)
        c.setFont(F_BOLD, 15)
        c.drawCentredString(cx, y, self.name)
        c.setFillColor(GREY)
        c.setFont(F_REG, 10)
        for line in self.lines:
            y -= 5 * mm
            c.drawCentredString(cx, y, line)


_full_cache = {}


def _clear_white_backdrop(image):
    """Rend transparent le fond blanc (ou presque) relié aux bords d'un portrait en pied, pour que la silhouette
    épouse le fond du graphe. Seul le blanc touchant le bord ou le vide part : les blancs du vêtement restent.
    Renvoie True si une part notable du fond est devenue transparente (le portrait se pose alors sans cadre)."""
    from PIL import ImageDraw, ImageFilter

    w, h = image.size
    px = image.load()
    cand = Image.new("L", (w, h), 0)
    cp = cand.load()
    for yy in range(h):
        for xx in range(w):
            r, g, b, a = px[xx, yy]
            if a < 20 or (min(r, g, b) >= 222 and max(r, g, b) - min(r, g, b) <= 24):
                cp[xx, yy] = 255
    seeds = [(xx, 0) for xx in range(w)] + [(xx, h - 1) for xx in range(w)] + [(0, yy) for yy in range(h)] + [(w - 1, yy) for yy in range(h)]
    # Le fond blanc peut aussi border une zone déjà transparente : on part des pixels transparents.
    seeds += [(xx, yy) for yy in range(0, h, 4) for xx in range(0, w, 4) if px[xx, yy][3] < 20]
    for seed in seeds:
        if cp[seed] == 255:
            ImageDraw.floodfill(cand, seed, 128)
    bg = cand.point(lambda v: 255 if v == 128 else 0)
    removed = sum(1 for v in bg.getdata() if v) - sum(1 for v in image.getchannel("A").getdata() if v < 20)
    if removed < 0.08 * w * h:
        return False
    keep = Image.eval(bg, lambda v: 255 - v).filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(0.7))
    alpha = Image.eval(image.getchannel("A"), lambda v: v)
    from PIL import ImageChops

    image.putalpha(ImageChops.multiply(alpha, keep))
    return True


def full_body_of(user):
    """Portrait en pied de `user` (`User.avatar_full_body`) : (ImageReader, largeur / hauteur, détouré ?), ou None.
    Un portrait détouré (PNG transparent) se pose sur le plateau sans fond ; une photo de studio garde le sien."""
    if user is None:
        return None
    field = getattr(user, "avatar_full_body", None)
    key = (user.pk, getattr(field, "name", "") or "")
    if key in _full_cache:
        return _full_cache[key]
    out = None
    try:
        if field and field.name:
            with field.open("rb") as handle:
                image = ImageOps.exif_transpose(Image.open(handle))
                alpha = image.mode in ("RGBA", "LA") or (image.mode == "P" and "transparency" in image.info)
                image = image.convert("RGBA")
                image.thumbnail((360, 720), Image.LANCZOS)
                cleared = _clear_white_backdrop(image)
                alpha = alpha or cleared
                if not alpha:
                    image = image.convert("RGB")
                bbox = image.getchannel("A").getbbox() if alpha else None
                if bbox:  # le vide autour de la silhouette fausserait sa taille et la position de ses pieds
                    image = image.crop(bbox)
                buffer = BytesIO()
                image.save(buffer, "PNG" if alpha else "JPEG", **({} if alpha else {"quality": 85}))
                buffer.seek(0)
                out = (ImageReader(buffer), image.width / image.height, alpha)
    except Exception:  # noqa: BLE001 — fichier absent ou illisible : la vignette ronde prend le relais
        out = None
    if len(_full_cache) > 500:
        _full_cache.clear()
    _full_cache[key] = out
    return out
