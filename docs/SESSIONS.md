# Gestion des sessions — ID-PMC

État : phases 0 à 4 en production (2026-12-12). Sessions web par cookie
HttpOnly uniquement — le JWT a été retiré en phase 4. Les sections ci-dessous
gardent l'historique de chaque phase.

## Architecture

```
Navigateur ──HTTPS──▶ Traefik (Coolify, TLS) ──HTTP──▶ nginx (projet) ──▶ Django (gunicorn)
                                                         │                 │
                                                         └─ SPA (serve)    ├─ PostgreSQL (sessions : source de vérité)
                                                                           └─ Redis (cache, sessions en lecture rapide)
```

- **Client web** : session Django dans un cookie `__Host-sessionid` (HttpOnly,
  Secure, SameSite=Lax). Aucun jeton n'est lisible en JavaScript. Le jeton
  CSRF est remis par `GET /api/auth/csrf/` dans le corps de la réponse,
  gardé en mémoire et joint à chaque écriture (`X-CSRFToken`) ; son cookie
  `__Host-csrftoken` est lui aussi HttpOnly.
- **Moteur** : `cached_db`. Redis sert les lectures ; la base garde chaque
  session, si bien qu'un redémarrage ou une purge de Redis ne déconnecte
  personne. Redis indisponible : le cache est ignoré, les sessions sont lues
  en base.
- **Connexion** : ouvre toujours une session (aucun jeton remis). La
  cohabitation avec le JWT des phases 1 à 3 a pris fin en phase 4.

## Flux de connexion

```mermaid
sequenceDiagram
    participant N as Navigateur (SPA)
    participant D as Django
    participant R as Redis / base
    N->>D: GET /api/auth/csrf/
    D-->>N: {csrf_token} + cookie csrftoken (HttpOnly)
    N->>D: POST /api/auth/login/ (X-Auth-Mode: session, X-CSRFToken)
    alt double authentification active
        D-->>N: {two_factor_required, challenge}
        N->>D: POST /api/auth/login/code/ (code, X-CSRFToken)
    end
    D->>R: nouvelle session (clé renouvelée)
    D-->>N: {authenticated, expires_at, idle_expires_at, csrf_token} + cookie sessionid
    loop chaque requête
        N->>D: requête + cookie (+ X-CSRFToken si écriture)
        D->>D: SessionTimeoutMiddleware : inactivité, durée absolue, révocation
        alt session valable
            D->>R: activité notée (au plus 1 fois par minute, sauf X-Session-Passive)
            D-->>N: réponse
        else session terminée
            D-->>N: 401 {code, detail}
            N->>N: message, retour à /login
        end
    end
```

## Règles

| Règle | Valeur | Où |
|---|---|---|
| Inactivité | 30 min (`SESSION_IDLE_TIMEOUT`) | middleware |
| Durée absolue | 10 h (`SESSION_ABSOLUTE_TIMEOUT`) | middleware |
| Écriture d'activité | au plus 1 par minute et par session | `web_sessions.touch` |
| Requêtes passives | `X-Session-Passive: 1` ne prolonge pas (présence, état de session) | middleware |
| Activité réelle | le front envoie `POST /api/auth/session/refresh/` au plus toutes les 5 min pendant que l'utilisateur tape ou clique, onglet visible | `useSessionActivity` |
| « Se souvenir de moi » | cookie conservé à la fermeture du navigateur ; refusé aux super administrateurs et administrateurs d'entreprise | `start_session` |
| Révocation | `User.sessions_revoked_at` : toute session ouverte et tout jeton émis avant sont refusés | blocage, réinitialisation, suspension, changement de mot de passe |
| Verrouillage | 5 mots de passe erronés en 15 min par identifiant | `LoginFailure` |
| Limite par IP | `LOGIN_RATE` (10/min) | throttle DRF, compteur dans Redis |

Codes renvoyés avec un 401 (le front affiche `detail`) : `session_expired_idle`,
`session_expired_absolute`, `session_revoked`, `account_blocked`,
`company_suspended`. Refus CSRF : 403 `csrf_failed` (le front redemande un
jeton et rejoue la requête une fois).

## Points d'entrée

| Méthode | Chemin | Rôle |
|---|---|---|
| GET | `/api/auth/csrf/` | jeton CSRF |
| POST | `/api/auth/login/` | connexion (session si `X-Auth-Mode: session`, sinon JWT) ; CSRF exigé en mode session |
| POST | `/api/auth/login/code/` | code de double authentification |
| POST | `/api/auth/logout/` | ferme la session ; met en liste noire le jeton de rafraîchissement fourni |
| GET | `/api/auth/session/` | état : utilisateur, `expires_at`, `idle_expires_at`, délais (à appeler en passif) |
| POST | `/api/auth/session/refresh/` | note l'activité tout de suite (« Rester connecté ») |
| POST | `/api/auth/refresh/` | jetons JWT (anciens onglets seulement) |

## Paramètres d'environnement

Voir `backend/.env.example`. En production (Coolify) : `REDIS_PASSWORD`
(hexadécimal) ; `REDIS_URL` est composé par `docker-compose.prod.yml`. Les
noms de cookies prennent le préfixe `__Host-` dès que `DJANGO_DEBUG=0`.

## Déploiement

1. Créer la variable Coolify `REDIS_PASSWORD` (runtime) avant le premier
   déploiement : sans elle, la composition refuse de démarrer.
2. Déployer (le backend applique ses migrations au démarrage).
3. Vérifier :
   - `curl -sI https://pmc.digitalmatis.com/api/auth/csrf/` → 200, cookie `__Host-csrftoken; HttpOnly; Secure`
   - connexion par le formulaire, puis `document.cookie` vide dans la console du navigateur ;
   - `docker exec <redis> redis-cli -a "$REDIS_PASSWORD" --no-auth-warning dbsize` > 0 après quelques connexions ;
   - journaux du backend sans erreur de connexion à Redis.

Effet de bord attendu : le changement de nom du cookie de session déconnecte
une fois les sessions de l'admin Django. Les onglets ouverts avec un JWT
continuent de fonctionner jusqu'à l'expiration de leur jeton (7 jours au plus).

## Retour arrière

- **Front seul** : redéployer le commit précédent. Le backend répond toujours
  par des JWT aux connexions sans `X-Auth-Mode`, donc l'ancien front
  fonctionne tel quel.
- **Backend** : la migration de la phase 0 (`0025_session_revocation`) est
  réversible (`migrate core 0024`). Redis peut rester en place sans effet.

## Déconnecter tout le monde

```bash
python manage.py revoke_sessions --company <id>   # une entreprise
python manage.py revoke_sessions --all            # toute la plateforme
```

Les comptes, mots de passe et données ne changent pas : chacun doit
seulement se reconnecter. L'opération est inscrite au journal.

## Phase 2 : appareils et administration

Chaque session web ouverte est inscrite dans `UserSession` (appareil, adresse,
ouverture, dernière activité). Une session fermée garde sa ligne, avec la raison
(`USER`, `ADMIN`, `LIMIT`, `SECURITY`) : l'appareil fermé lit un message qui la dit.

- Profil → « Mes appareils connectés » : fermer un appareil ou tous les autres
  (`/api/auth/sessions/`, `/api/auth/sessions/revoke-others/`).
- Super admin → « Sessions ouvertes » (`/sessions`) : liste, fermeture unitaire,
  par entreprise ou de toute la plateforme (sauf soi), limite de sessions
  simultanées par entreprise (0 = illimité, vide = `SESSION_MAX_CONCURRENT`),
  identifiants verrouillés à débloquer.
- Au-delà de la limite, la plus ancienne session est fermée (raison `LIMIT`).
  Les entreprises existantes ont été mises en illimité par la migration 0026.
- Changer son mot de passe ferme les autres appareils et garde celui-ci.
- `cleanup_sessions` (lancé à chaque démarrage) purge les sessions expirées,
  les lignes anciennes, les échecs de connexion de plus d'un jour et les
  journaux `auth.*` au-delà de `AUTH_LOG_RETENTION_DAYS`.

## Phase 3 : avertissement, onglets, brouillons

- `GET /api/auth/session/` donne aussi `warn_before` (`SESSION_WARNING_SECONDS`,
  120 s) et `activity_write_interval`. Le front (`utils/sessionClock.ts`) tient
  les échéances sur l'horloge du poste (écart serveur retiré) et ouvre, à
  l'approche de la fin, la fenêtre « Votre session va expirer » : rester
  connecté, enregistrer maintenant (si la page a des modifications), se
  déconnecter. Pour la durée maximale, pas de prolongation possible.
- L'échéance est relue sur le serveur (requête passive) avant d'avertir.
- Onglets (`BroadcastChannel`, `utils/sessionChannel.ts`) : prolongation,
  déconnexion, fin de session et connexion se propagent aux autres onglets.
- Brouillons (`utils/drafts.ts`, sessionStorage, clé par compte) : fiche
  Performance ID (saisie et vue manager), PSI, eNPS. Proposés à la réouverture,
  effacés après enregistrement et à la déconnexion volontaire.
- Les rafraîchissements automatiques (pastille des demandes de mot de passe,
  pages Connexions, Sessions, Logs, Archives) sont passifs (`PASSIVE_HEADERS`) :
  auparavant, ils gardaient ouverte indéfiniment la session d'un onglet admin
  laissé sans surveillance.

## Phase 4 : politique par entreprise, fin du JWT

- **Politique de session** (super admin → « Sessions ouvertes », entreprise
  choisie) : inactivité tolérée (5 à 240 min) et durée maximale (1 à 24 h),
  pour toute l'entreprise et par rôle (Admin Entreprise, Manager,
  Collaborateur). Le plus précis l'emporte : rôle, puis entreprise, puis
  plateforme (`SESSION_IDLE_TIMEOUT`, `SESSION_ABSOLUTE_TIMEOUT`). Le super
  admin suit la plateforme. API : `GET/POST /api/admin/sessions/policy/`.
- La politique est relue à chaque requête (cache de 5 min par entreprise,
  vidé à chaque enregistrement) : un changement s'applique aux sessions
  ouvertes, qui se ferment si elles dépassent déjà la nouvelle limite.
- **Plus de JWT** : `djangorestframework-simplejwt` retiré, ainsi que
  `/api/auth/refresh/`, le jeton dans la réponse de connexion et les tables de
  la liste noire (migration 0027). `X-Auth-Mode` n'a plus d'effet ; un en-tête
  `Authorization` n'authentifie rien. Le front efface au chargement les
  anciens jetons restés dans le navigateur.

## Points restants

- Avant la production réelle : retirer `TWO_FACTOR_DEV_CODE`, revoir `LOGIN_RATE`.
- Supervision de Redis (mémoire, redémarrages) ; changement du mot de passe PostgreSQL, visible dans l'historique public du dépôt.
