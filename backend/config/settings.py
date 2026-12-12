"""
Configuration Django pour ID-PMC.
Django settings for the ID-PMC (People Management Canvas) SaaS backend.
"""
import os
from datetime import timedelta
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent.parent

_DEV_SECRET_KEY = "insecure-dev-key-change-me"
SECRET_KEY = os.getenv("DJANGO_SECRET_KEY", _DEV_SECRET_KEY)
DEBUG = os.getenv("DJANGO_DEBUG", "1") == "1"
# Hors développement, aucune valeur par défaut permissive : `*` n'est accepté
# que si DEBUG est actif, et une clé secrète absente ou trop courte bloque le
# démarrage plutôt que de signer les jetons avec une clé connue de tous.
ALLOWED_HOSTS = [
    h for h in os.getenv(
        "DJANGO_ALLOWED_HOSTS", "*" if DEBUG else "localhost,127.0.0.1"
    ).split(",") if h
]
if not DEBUG:
    from django.core.exceptions import ImproperlyConfigured

    if SECRET_KEY == _DEV_SECRET_KEY or len(SECRET_KEY) < 50:
        raise ImproperlyConfigured(
            "DJANGO_SECRET_KEY absente ou trop courte (50 caractères minimum) : "
            "définissez-la dans l'environnement de production."
        )
    if "*" in ALLOWED_HOSTS:
        raise ImproperlyConfigured(
            "DJANGO_ALLOWED_HOSTS ne doit pas contenir « * » en production."
        )

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "rest_framework_simplejwt",
    "rest_framework_simplejwt.token_blacklist",
    "django_filters",
    "corsheaders",
    # Applications ID-PMC
    "apps.core",
    "apps.skills",
    "apps.evaluations",
    "apps.teams",
    "apps.actionplans",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "apps.core.session_middleware.SessionTimeoutMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "apps.core.middleware.CurrentRequestMiddleware",
]

# Base MaxMind GeoLite2 (facultative) utilisée pour situer l'IP d'un
# événement du journal — voir apps/core/geoip.py.
GEOIP_COUNTRY_DB = os.environ.get("GEOIP_COUNTRY_DB", "/app/geoip/GeoLite2-Country.mmdb")

ROOT_URLCONF = "config.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.debug",
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": os.getenv("POSTGRES_DB", "idpmc"),
        "USER": os.getenv("POSTGRES_USER", "idpmc"),
        "PASSWORD": os.getenv("POSTGRES_PASSWORD", "idpmc"),
        "HOST": os.getenv("POSTGRES_HOST", "db"),
        "PORT": os.getenv("POSTGRES_PORT", "5432"),
    }
}

AUTH_USER_MODEL = "core.User"

# Autorise la connexion soit par email, soit par l'identifiant court généré
# (ex. "ebadji") — voir apps/core/auth_backends.py.
AUTHENTICATION_BACKENDS = [
    "apps.core.auth_backends.EmailOrLoginBackend",
]

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "fr-fr"
TIME_ZONE = "Africa/Dakar"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"

STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage"},
}

MEDIA_URL = "/media/"
MEDIA_ROOT = BASE_DIR / "media"

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

REST_FRAMEWORK = {
    # Cohabitation (phase 1) : le JWT d'abord, pour qu'une requête sans
    # identification reçoive 401 (en-tête WWW-Authenticate) et non 403 ; il
    # ne répond que si un en-tête Authorization est présent, sinon la session
    # (cookie HttpOnly, CSRF exigé sur les écritures) prend le relais.
    "DEFAULT_AUTHENTICATION_CLASSES": (
        "apps.core.authentication.PMCJWTAuthentication",
        "apps.core.authentication.PMCSessionAuthentication",
    ),
    "DEFAULT_PERMISSION_CLASSES": (
        "rest_framework.permissions.IsAuthenticated",
    ),
    "DEFAULT_FILTER_BACKENDS": (
        "django_filters.rest_framework.DjangoFilterBackend",
    ),
    "EXCEPTION_HANDLER": "apps.core.exception_handler.custom_exception_handler",
    "DEFAULT_PAGINATION_CLASS": "config.pagination.PMCPageNumberPagination",
    "PAGE_SIZE": 50,
    "DEFAULT_THROTTLE_CLASSES": (
        "apps.core.throttling.ClientIPScopedRateThrottle",
    ),
    # Le scope par défaut (aucune classe de throttle appliquée) laisse le
    # reste de l'API non limité — seules les vues qui déclarent explicitement
    # `throttle_scope` (login, mot de passe oublié) sont concernées, pour ne
    # pas casser l'usage normal (rafales de requêtes légitimes) du reste de
    # l'app.
    "DEFAULT_THROTTLE_RATES": {
        # Valeur de l'environnement (LOGIN_RATE), 10/min par défaut : à relever
        # le temps d'une démo où toute une salle se connecte derrière une IP.
        "login": os.getenv("LOGIN_RATE", "10/min"),
        "forgot_password": "5/min",
    },
}

# Envoi d'e-mails (codes de double authentification). En prod : SMTP Brevo
# (smtp-relay.brevo.com:587, identifiant et clé SMTP du compte Brevo). Sans
# EMAIL_HOST, les e-mails sont affichés dans les logs (développement).
EMAIL_HOST = os.getenv("EMAIL_HOST", "")
EMAIL_PORT = int(os.getenv("EMAIL_PORT", "587"))
EMAIL_HOST_USER = os.getenv("EMAIL_HOST_USER", "")
EMAIL_HOST_PASSWORD = os.getenv("EMAIL_HOST_PASSWORD", "")
EMAIL_USE_TLS = os.getenv("EMAIL_USE_TLS", "1") == "1"
EMAIL_TIMEOUT = 15
EMAIL_BACKEND = (
    "django.core.mail.backends.smtp.EmailBackend"
    if EMAIL_HOST
    else "django.core.mail.backends.console.EmailBackend"
)
# Phase de développement seulement : code de connexion accepté pour tous les
# comptes et affiché dans la fenêtre de saisie. À retirer de l'environnement
# avant la mise en production réelle (vide = désactivé).
TWO_FACTOR_DEV_CODE = os.getenv("TWO_FACTOR_DEV_CODE", "").strip()
TWO_FACTOR_CONSOLE_EMAIL = os.getenv("TWO_FACTOR_CONSOLE_EMAIL", "0") == "1"
DEFAULT_FROM_EMAIL = os.getenv("DEFAULT_FROM_EMAIL", "ID-PMC <no-reply@id-pmc.com>")

# Jeton d'accès court (15 min par défaut) rafraîchi en silence par le front ;
# jeton de rafraîchissement de 7 jours, sans rotation : la rotation avec mise
# en liste noire ferait tomber les onglets qui partagent le même jeton (le
# premier qui rafraîchit invalide celui des autres). La révocation passe par
# `User.sessions_revoked_at` (tous les jetons émis avant sont refusés, y
# compris ceux d'avant l'installation de la liste noire) et par la liste
# noire pour une déconnexion d'un seul appareil.
SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(minutes=int(os.getenv("ACCESS_TOKEN_MINUTES", "15"))),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=int(os.getenv("REFRESH_TOKEN_DAYS", "7"))),
    "ROTATE_REFRESH_TOKENS": False,
    "BLACKLIST_AFTER_ROTATION": False,
    "SIGNING_KEY": os.getenv("JWT_SIGNING_KEY") or SECRET_KEY,
    "TOKEN_REFRESH_SERIALIZER": "apps.core.auth_tokens.PMCTokenRefreshSerializer",
}

# Verrouillage d'un identifiant après plusieurs mots de passe erronés,
# indépendamment de l'adresse IP (le throttle ci-dessus, lui, est par IP).
LOGIN_LOCKOUT_ATTEMPTS = int(os.getenv("LOGIN_LOCKOUT_ATTEMPTS", "5"))
LOGIN_LOCKOUT_MINUTES = int(os.getenv("LOGIN_LOCKOUT_MINUTES", "15"))

CORS_ALLOWED_ORIGINS = os.getenv(
    "CORS_ALLOWED_ORIGINS", "http://localhost:3000,http://localhost:5173"
).split(",")

# Déploiement derrière un reverse proxy (Traefik/nginx) qui termine le TLS :
# Django doit faire confiance à l'en-tête transmis pour détecter le HTTPS
# (redirections, cookies "secure", admin login) et connaître les origines
# autorisées à poster des formulaires (CSRF, ex. l'admin Django).
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
# Proxies dont on accepte l'en-tête X-Forwarded-For (Traefik puis le nginx du
# projet, sur les réseaux Docker privés). L'IP du client est la première
# adresse non fiable en partant de la droite : une valeur ajoutée par le
# client lui-même, à gauche, est ignorée.
TRUSTED_PROXY_CIDRS = [
    c.strip() for c in os.getenv(
        "TRUSTED_PROXY_CIDRS", "127.0.0.0/8,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,::1/128,fc00::/7"
    ).split(",") if c.strip()
]
CSRF_TRUSTED_ORIGINS = [
    o for o in os.getenv(
        "CSRF_TRUSTED_ORIGINS",
        # Développement : le serveur Vite relaie /api vers Django.
        "http://localhost:3000,http://localhost:5173" if DEBUG else "",
    ).split(",") if o
]

# Durcissement hors développement (vérifié par `manage.py check --deploy`).
# La redirection HTTP → HTTPS est faite par Traefik : la refaire ici casserait
# le contrôle de santé interne du conteneur (http://localhost:8000/health/).
if not DEBUG:
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_HSTS_SECONDS = int(os.getenv("SECURE_HSTS_SECONDS", "31536000"))
    # Pas de sous-domaines ni de preload : d'autres services peuvent vivre
    # sous le même domaine parent.
    SECURE_HSTS_INCLUDE_SUBDOMAINS = False
    SECURE_HSTS_PRELOAD = False
    SECURE_CONTENT_TYPE_NOSNIFF = True
    SECURE_REFERRER_POLICY = "strict-origin-when-cross-origin"
    X_FRAME_OPTIONS = "DENY"  # aucune réponse de l'API ni de l'admin n'est affichée dans un cadre
    SILENCED_SYSTEM_CHECKS = [
        "security.W008",  # SECURE_SSL_REDIRECT : assuré par Traefik
        "security.W005",  # HSTS sans sous-domaines : voulu
        "security.W021",  # HSTS sans preload : voulu
    ]

# --- Cache et sessions ------------------------------------------------------
# Redis partagé entre les processus du serveur (limites de tentatives exactes,
# sessions). Sans REDIS_URL (tests, poste sans Docker) : cache en mémoire.
REDIS_URL = os.getenv("REDIS_URL", "")
if REDIS_URL:
    CACHES = {
        "default": {
            "BACKEND": "django_redis.cache.RedisCache",
            "LOCATION": REDIS_URL,
            "KEY_PREFIX": "pmc",
            "OPTIONS": {
                "CLIENT_CLASS": "django_redis.client.DefaultClient",
                # Redis indisponible : le cache se comporte comme vide au lieu
                # de faire tomber chaque requête ; les sessions sont alors
                # relues en base (moteur cached_db).
                "IGNORE_EXCEPTIONS": True,
                "SOCKET_CONNECT_TIMEOUT": 2,
                "SOCKET_TIMEOUT": 2,
            },
        }
    }
    DJANGO_REDIS_IGNORE_EXCEPTIONS = True
    DJANGO_REDIS_LOG_IGNORED_EXCEPTIONS = True
else:
    CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}

# cached_db plutôt que cache pur : un redémarrage ou une purge de Redis ne
# déconnecte personne, au prix d'une écriture en base à chaque sauvegarde de
# la session — limitée à une par minute et par session active (voir
# apps/core/session_middleware.py).
SESSION_ENGINE = "django.contrib.sessions.backends.cached_db"
SESSION_SAVE_EVERY_REQUEST = False
SESSION_IDLE_TIMEOUT = int(os.getenv("SESSION_IDLE_TIMEOUT", "1800"))         # 30 min
SESSION_ABSOLUTE_TIMEOUT = int(os.getenv("SESSION_ABSOLUTE_TIMEOUT", "36000"))  # 10 h
SESSION_ACTIVITY_WRITE_INTERVAL = 60  # au plus une écriture par minute
# Délai d'avertissement avant la fin d'une session (fenêtre « Rester connecté »).
SESSION_WARNING_SECONDS = int(os.environ.get("SESSION_WARNING_SECONDS", "120"))
# Sessions web simultanées par compte (0 : sans limite), surchargé par
# entreprise (Company.max_sessions_per_user). Au-delà, les plus anciennes
# sont fermées.
SESSION_MAX_CONCURRENT = int(os.getenv("SESSION_MAX_CONCURRENT", "3"))
# Conservation des événements de connexion du journal (loi 2008-12 : pas
# plus que nécessaire). Purgés par `manage.py cleanup_sessions`.
AUTH_LOG_RETENTION_DAYS = int(os.getenv("AUTH_LOG_RETENTION_DAYS", "365"))
# Durée de conservation côté serveur d'une session sans « se souvenir de moi »
# (cookie effacé à la fermeture du navigateur) : jamais plus que la durée absolue.
SESSION_COOKIE_AGE = SESSION_ABSOLUTE_TIMEOUT
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SAMESITE = "Lax"
# Le jeton CSRF est remis au front par GET /api/auth/csrf/ (corps JSON) : le
# cookie n'a pas besoin d'être lisible en JavaScript.
CSRF_COOKIE_HTTPONLY = True
# Préfixe __Host- en production (cookie lié à l'hôte exact, Secure, Path=/,
# sans Domain) ; noms simples en développement HTTP, où ce préfixe est refusé.
SESSION_COOKIE_NAME = os.getenv("SESSION_COOKIE_NAME", "sessionid" if DEBUG else "__Host-sessionid")
CSRF_COOKIE_NAME = os.getenv("CSRF_COOKIE_NAME", "csrftoken" if DEBUG else "__Host-csrftoken")
