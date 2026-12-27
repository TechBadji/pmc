import re
import unicodedata


def norm_skill_name(name: str) -> str:
    """Nom de compétence comparable : sans numérotation « 3. », accents, casse ni espaces doublés."""
    name = re.sub(r"^\s*\d+\s*[.)-]\s*", "", name or "")
    name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    name = name.replace("&", "et")
    return re.sub(r"\s+", " ", name).strip().lower()
