from rest_framework import status
from rest_framework.exceptions import APIException, Throttled


class AccountBlocked(APIException):
    """Connexion refusée parce que le compte a été bloqué par un
    administrateur — distinct d'un mot de passe erroné, pour que l'écran de
    connexion puisse le dire au lieu d'inviter à réinitialiser le mot de passe."""

    status_code = status.HTTP_403_FORBIDDEN
    default_detail = "Votre compte a été bloqué par votre administrateur."
    default_code = "account_blocked"


class LoginLocked(Throttled):
    """Identifiant verrouillé après trop de mots de passe erronés : distinct
    du throttle par IP, pour que l'écran de connexion dise que c'est le
    compte qui est verrouillé (et pour combien de temps)."""

    default_code = "login_locked"

    def __init__(self, wait):
        super().__init__(wait=wait)
        minutes = max(1, -(-int(wait) // 60))
        self.message = (
            f"Trop de mots de passe erronés pour ce compte : il est verrouillé pendant encore "
            f"{minutes} minute{'s' if minutes > 1 else ''}. Réessayez ensuite, ou utilisez « Mot de passe oublié »."
        )
