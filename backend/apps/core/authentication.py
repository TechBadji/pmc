from rest_framework_simplejwt.authentication import JWTAuthentication

from .auth_tokens import check_user_token


class PMCJWTAuthentication(JWTAuthentication):
    """Identique à JWTAuthentication, mais rejette aussi un jeton par
    ailleurs valide si son titulaire a été bloqué, si son entreprise a été
    suspendue, ou si ses sessions ont été fermées depuis l'émission du jeton
    (mot de passe changé ou réinitialisé). Sans ces vérifications, un JWT
    déjà émis resterait utilisable jusqu'à son expiration."""

    def authenticate(self, request):
        result = super().authenticate(request)
        if result is None:
            return None
        user, token = result
        check_user_token(user, token.payload.get("iat"))
        return user, token

    def get_user(self, validated_token):
        # Le message « compte bloqué » vient de check_user_token, plus précis
        # que celui de simplejwt : on laisse passer un compte inactif ici.
        from rest_framework_simplejwt.exceptions import AuthenticationFailed, InvalidToken
        from rest_framework_simplejwt.settings import api_settings

        from .models import User

        try:
            user_id = validated_token[api_settings.USER_ID_CLAIM]
        except KeyError:
            raise InvalidToken("Le jeton ne désigne aucun compte.")
        user = User.objects.select_related("company").filter(**{api_settings.USER_ID_FIELD: user_id}).first()
        if user is None:
            raise AuthenticationFailed("Compte introuvable. Reconnectez-vous.", code="user_not_found")
        return user
