import axios from "axios";
import { getPeerDirection } from "@/app/peerState";
import { describeApiError } from "@/utils/apiError";
import { feedbackBus } from "@/utils/feedbackBus";
import { broadcast } from "@/utils/sessionChannel";
import { applyServerInfo, clearDeadlines, isSessionInfo, noteActivity } from "@/utils/sessionClock";
import { allowLeave } from "@/utils/unloadGuard";

declare module "axios" {
  interface AxiosRequestConfig {
    /** L'appelant affiche lui-même l'erreur (message propre à son écran) :
     * l'intercepteur ne publie alors aucune notification. */
    silent?: boolean;
    /** Titre de la notification, quand la route seule ne dit pas ce que l'utilisateur tentait. */
    errorTitle?: string;
  }
}

/** Posé avant la redirection vers /login quand la session prend fin : "1"
 * pour une simple expiration, sinon le motif donné par le serveur (compte
 * bloqué, entreprise suspendue, mot de passe réinitialisé, inactivité…). */
export const SESSION_EXPIRED_KEY = "idpmc_session_expired";

/** Motifs de fin de session que le serveur explique lui-même. */
const SERVER_CLOSE_CODES = new Set([
  "session_revoked",
  "account_blocked",
  "company_suspended",
  "session_expired_idle",
  "session_expired_absolute",
]);

export const LAST_EMAIL_KEY = "idpmc_last_email";

/** Jetons JWT laissés par une version antérieure (avant les sessions par
 * cookie) : plus lus ni envoyés, effacés au chargement. */
try {
  for (const key of ["idpmc_access", "idpmc_refresh"]) {
    localStorage.removeItem(key);
    sessionStorage.removeItem(key);
  }
} catch {
  /* stockage indisponible : rien à effacer */
}

/* ------------------------------------------------------------------ CSRF */
/** Jeton CSRF, gardé en mémoire : remis par GET /api/auth/csrf/ (le cookie
 * lui-même est HttpOnly), renouvelé à chaque connexion. */
let csrfToken: string | null = null;
let csrfLoading: Promise<string | null> | null = null;

export function setCsrfToken(token: string | null | undefined) {
  csrfToken = token ?? null;
}

export function ensureCsrf(force = false): Promise<string | null> {
  if (csrfToken && !force) return Promise.resolve(csrfToken);
  csrfLoading =
    csrfLoading ??
    axios
      .get("/api/auth/csrf/", { withCredentials: true })
      .then(({ data }) => {
        csrfToken = (data?.csrf_token as string) ?? null;
        return csrfToken;
      })
      .catch(() => null)
      .finally(() => {
        csrfLoading = null;
      });
  return csrfLoading;
}

/* --------------------------------------------------------------- session */
/** Vrai une fois connecté dans cet onglet : un 401 signifie alors que la
 * session a pris fin (et non qu'un visiteur n'est pas encore connecté). */
let signedIn = false;
export function markSignedIn(value: boolean) {
  signedIn = value;
}
export function isSignedIn() {
  return signedIn;
}

/** Déconnexion côté serveur. Sans attente ; un échec réseau est sans
 * conséquence (la session expirera d'elle-même). */
export function notifyServerLogout() {
  signedIn = false;
  clearDeadlines();
  broadcast({ type: "logout" });
  axios.post("/api/auth/logout/", {}, { withCredentials: true, headers: csrfToken ? { "X-CSRFToken": csrfToken } : {} }).catch(() => undefined);
}

/** Requête automatique (rafraîchissement en boucle, pastille) : elle ne compte
 * pas comme une activité, sinon un onglet laissé ouvert garderait la session
 * ouverte indéfiniment. */
export const PASSIVE_HEADERS = { "X-Session-Passive": "1" };

const UNSAFE = new Set(["post", "put", "patch", "delete"]);

export const apiClient = axios.create({ baseURL: "/api", withCredentials: true });

apiClient.interceptors.request.use(async (config) => {
  if (UNSAFE.has((config.method ?? "get").toLowerCase())) {
    const csrf = await ensureCsrf();
    if (csrf) config.headers["X-CSRFToken"] = csrf;
  }
  // Un directeur qui consulte la direction d'un pair : lecture seule, côté serveur aussi.
  const peer = getPeerDirection();
  if (peer !== null && (config.method ?? "get").toLowerCase() === "get" && !config.url?.includes("/auth/")) {
    config.params = { ...config.params, peer_direction: peer };
  }
  return config;
});

function serverReason(body: Record<string, unknown> | undefined): string | null {
  return body && typeof body.code === "string" && SERVER_CLOSE_CODES.has(body.code) && typeof body.detail === "string"
    ? body.detail
    : null;
}

/** Fin de session constatée : message posé pour la page de connexion, puis
 * redirection. Les autres onglets, qui partagent le cookie, sont prévenus —
 * sauf quand l'avis vient justement d'eux (`fromOtherTab`). */
export function endSession(reason: string | null, fromOtherTab = false) {
  if (!fromOtherTab) broadcast({ type: "ended", reason });
  signedIn = false;
  csrfToken = null;
  clearDeadlines();
  allowLeave();
  sessionStorage.setItem(SESSION_EXPIRED_KEY, reason ?? "1");
  window.location.assign("/login");
}

/** Requête qui compte comme activité : pas un signal passif (présence,
 * lecture de l'état, rafraîchissement automatique). */
function isActiveRequest(config: { headers?: unknown; url?: string }): boolean {
  const headers = config.headers as Record<string, unknown> | undefined;
  const passive = headers && (headers["X-Session-Passive"] ?? (headers as { get?: (k: string) => unknown }).get?.("X-Session-Passive"));
  return !passive && !(config.url ?? "").includes("/auth/logout/");
}

apiClient.interceptors.response.use(
  (response) => {
    if (signedIn) {
      if (isSessionInfo(response.data)) applyServerInfo(response.data);
      else if (isActiveRequest(response.config)) noteActivity();
    }
    return response;
  },
  async (error) => {
    const original = error.config;
    // Un 401 sur /auth/login/ n'est pas une session expirée mais un refus
    // d'identifiants : rediriger vers /login rechargerait la page et
    // effacerait le message d'erreur avant que l'utilisateur le lise. On
    // laisse donc l'appelant le traiter lui-même.
    const url: string = original?.url ?? "";
    const isAuthEntryPoint = url.includes("/auth/login/");
    const status = error.response?.status;
    const body = (error.response?.data ?? undefined) as Record<string, unknown> | undefined;

    // Jeton CSRF périmé (session rouverte dans un autre onglet…) : un nouveau
    // jeton, puis un seul nouvel essai.
    if (status === 403 && body?.code === "csrf_failed" && original && !original._csrfRetry) {
      original._csrfRetry = true;
      const csrf = await ensureCsrf(true);
      if (csrf) original.headers["X-CSRFToken"] = csrf;
      return apiClient(original);
    }

    if (status === 401 && original && !original._retry && !isAuthEntryPoint) {
      original._retry = true;
      // Session : fermée par le serveur (motif précis), ou expirée
      // dans un onglet qui était connecté. Un visiteur jamais connecté, lui,
      // est simplement renvoyé vers /login par la route protégée.
      const reason = serverReason(body);
      if (reason || signedIn) endSession(reason);
      return Promise.reject(error);
    }
    // Toute erreur qui remonte ici est expliquée à l'utilisateur, sauf si
    // l'écran appelant l'a annoncé (`silent`), pour le refus d'identifiants —
    // traité dans la page de connexion — et une requête annulée exprès.
    const isAuthRoute = url.includes("/auth/login/") || url.includes("/auth/forgot-password/");
    if (!original?.silent && !isAuthRoute && !axios.isCancel(error) && status !== 401) {
      feedbackBus.publishApiError(describeApiError(error, original?.errorTitle));
    }
    return Promise.reject(error);
  }
);
