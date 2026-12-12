"""Rend la requête HTTP en cours accessible au journal d'activité.

`log_event` est appelé depuis des dizaines d'endroits (vues, serializers,
signaux) qui n'ont pas tous la requête sous la main : plutôt que de la faire
circuler partout, on la dépose ici pour la durée du traitement."""
import ipaddress
from functools import lru_cache
from threading import local

from django.conf import settings

_state = local()


def current_request():
    return getattr(_state, "request", None)


def _parse_ip(value):
    try:
        return ipaddress.ip_address((value or "").strip())
    except ValueError:
        return None


@lru_cache(maxsize=1)
def _trusted_networks(cidrs):
    networks = []
    for cidr in cidrs:
        try:
            networks.append(ipaddress.ip_network(cidr, strict=False))
        except ValueError:
            continue
    return tuple(networks)


def _is_trusted(ip):
    networks = _trusted_networks(tuple(getattr(settings, "TRUSTED_PROXY_CIDRS", ())))
    return ip is not None and any(ip in net for net in networks)


def client_ip(request):
    """IP réelle de l'appelant, derrière Traefik puis le nginx du projet.

    `X-Forwarded-For` n'est lu que si la connexion vient d'un proxy de
    confiance (`TRUSTED_PROXY_CIDRS`), et il est parcouru de droite à gauche :
    chaque proxy ajoute l'adresse de son pair à droite, donc la première
    adresse non fiable rencontrée est celle du client. Prendre la première à
    gauche, comme avant, laissait n'importe qui choisir l'IP inscrite au
    journal et contourner la limite de tentatives de connexion."""
    if request is None:
        return None
    remote = _parse_ip(request.META.get("REMOTE_ADDR"))
    if remote is None:
        return None
    if not _is_trusted(remote):
        return str(remote)
    hops = [_parse_ip(part) for part in request.META.get("HTTP_X_FORWARDED_FOR", "").split(",")]
    hops = [ip for ip in hops if ip is not None]
    for ip in reversed(hops):
        if not _is_trusted(ip):
            return str(ip)
    # Toute la chaîne est privée (développement, réseau interne) : l'adresse
    # la plus lointaine connue.
    return str(hops[0]) if hops else str(remote)


class CurrentRequestMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        _state.request = request
        try:
            return self.get_response(request)
        finally:
            _state.request = None
