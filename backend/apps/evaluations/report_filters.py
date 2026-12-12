"""Filtres de la page courante appliqués aux rapports PDF.

Au-delà du périmètre et de la campagne, une page peut restreindre ce qu'elle
affiche : paliers de performance retenus, campagne de comparaison, point de
départ d'une trajectoire, planche d'équipe consultée. Ces filtres sont validés
par `report_views.resolve`, posés ici le temps de la production d'un rapport,
puis lus par les constructeurs : un rapport montre ce que montrait la page.
"""

import contextvars
from contextlib import contextmanager

_current = contextvars.ContextVar("report_filters", default={})

RATING_LABELS = {
    "VERY_LOW": "Très faible", "LOW": "Faible", "AVERAGE": "Moyen", "GOOD": "Bon", "OUTSTANDING": "Exceptionnel",
}


def current():
    return _current.get()


def get(key, default=None):
    return _current.get().get(key, default)


@contextmanager
def applied(filters):
    token = _current.set(dict(filters or {}))
    try:
        yield
    finally:
        _current.reset(token)


def with_filters(build, filters):
    """Constructeur qui produit le rapport sous ces filtres (aussi dans un fil à part)."""

    def run(*args):
        with applied(filters):
            return build(*args)

    run.__name__ = getattr(build, "__name__", "build")
    return run


def extra_rows():
    """Lignes à ajouter au tableau « Filtres sélectionnés » du rapport."""
    from .feedforward_report import fr_date

    f = _current.get()
    rows = []
    if f.get("ratings"):
        rows.append(("Paliers de performance retenus", ", ".join(RATING_LABELS.get(r, r) for r in f["ratings"])))
    if f.get("compare"):
        rows.append(("Comparaison avec", f["compare"].name))
    if f.get("since"):
        rows.append(("Trajectoire depuis", f["since"].name))
    if f.get("board"):
        rows.append(("Planche consultée", f"du {fr_date(f['board'].date)}"))
    return rows
