from rest_framework.throttling import ScopedRateThrottle

from .middleware import client_ip


class ClientIPScopedRateThrottle(ScopedRateThrottle):
    """Limite par scope (connexion, mot de passe oublié) comptée sur l'IP
    réelle du client (`client_ip`), et non sur la première adresse de
    `X-Forwarded-For`, que le client peut écrire lui-même pour changer de
    compteur à chaque tentative."""

    def get_ident(self, request):
        return client_ip(request) or super().get_ident(request)
