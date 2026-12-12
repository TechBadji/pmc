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

const ACCESS_KEY = "idpmc_access";
const REFRESH_KEY = "idpmc_refresh";
export const LAST_EMAIL_KEY = "idpmc_last_email";

/** Jetons JWT hérités (avant les sessions par cookie). Plus jamais créés par
 * ce front : seulement relus pendant la cohabitation, pour un onglet ouvert
 * avant la mise à jour, puis effacés à la connexion suivante. */
function activeStorage(): Storage {
  return localStorage.getItem(ACCESS_KEY) ? localStorage : sessionStorage;
}

export const tokenStorage = {
  get access() {
    return localStorage.getItem(ACCESS_KEY) ?? sessionStorage.getItem(ACCESS_KEY);
  },
  get refresh() {
    return localStorage.getItem(REFRESH_KEY) ?? sessionStorage.getItem(REFRESH_KEY);
  },
  set(access: string, refresh?: string, rememberMe?: boolean) {
    const backend =
      rememberMe === undefined ? activeStorage() : rememberMe ? localStorage : sessionStorage;
    const other = backend === localStorage ? sessionStorage : localStorage;
    other.removeItem(ACCESS_KEY);
    other.removeItem(REFRESH_KEY);
    backend.setItem(ACCESS_KEY, access);
    if (refresh) backend.setItem(REFRESH_KEY, refresh);
  },
  clear() {
    localStorage.removeItem(ACCESS_KEY);
    localStorage.removeItem(REFRESH_KEY);
    sessionStorage.removeItem(ACCESS_KEY);
    sessionStorage.removeItem(REFRESH_KEY);
  },
};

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

/** Déconnexion côté serveur : session fermée et, pour un ancien onglet, jeton
 * de rafraîchissement mis en liste noire. Sans attente ; un échec réseau est
 * sans conséquence (la session expirera d'elle-même). */
export function notifyServerLogout() {
  const refresh = tokenStorage.refresh;
  signedIn = false;
  clearDeadlines();
  broadcast({ type: "logout" });
  axios.post("/api/auth/logout/", refresh ? { refresh } : {}, { withCredentials: true }).catch(() => undefined);
}

/** Requête automatique (rafraîchissement en boucle, pastille) : elle ne compte
 * pas comme une activité, sinon un onglet laissé ouvert garderait la session
 * ouverte indéfiniment. */
export const PASSIVE_HEADERS = { "X-Session-Passive": "1" };

const UNSAFE = new Set(["post", "put", "patch", "delete"]);

export const apiClient = axios.create({ baseURL: "/api", withCredentials: true });

apiClient.interceptors.request.use(async (config) => {
  const token = tokenStorage.access;
  if (token) config.headers.Authorization = `Bearer ${token}`;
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

let refreshing: Promise<string | null> | null = null;
let closeReason: string | null = null;

function serverReason(body: Record<string, unknown> | undefined): string | null {
  return body && typeof body.code === "string" && SERVER_CLOSE_CODES.has(body.code) && typeof body.detail === "string"
    ? body.detail
    : null;
}

/** Ancien onglet (JWT) : jeton d'accès renouvelé par le jeton de rafraîchissement. */
async function refreshAccessToken(): Promise<string | null> {
  const refresh = tokenStorage.refresh;
  if (!refresh) return null;
  try {
    const { data } = await axios.post("/api/auth/refresh/", { refresh });
    tokenStorage.set(data.access, data.refresh);
    return data.access as string;
  } catch (err) {
    const body = axios.isAxiosError(err) ? (err.response?.data as Record<string, unknown> | undefined) : undefined;
    closeReason = serverReason(body);
    tokenStorage.clear();
    return null;
  }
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

/** Requête qui compte comme activité : ni signal passif (présence, lecture de
 * l'état), ni ancien onglet JWT. */
function isActiveRequest(config: { headers?: unknown; url?: string }): boolean {
  if (tokenStorage.access) return false;
  const headers = config.headers as Record<string, unknown> | undefined;
  const passive = headers && (headers["X-Session-Passive"] ?? (headers as { get?: (k: string) => unknown }).get?.("X-Session-Passive"));
  return !passive && !(config.url ?? "").includes("/auth/logout/");
}

apiClient.interceptors.response.use(
  (response) => {
    if (signedIn && !tokenStorage.access) {
      if (isSessionInfo(response.data)) applyServerInfo(response.data);
      else if (isActiveRequest(response.config)) noteActivity();
    }
    return response;
  },
  async (error) => {
    const original = error.config;
    // Un 401 sur /auth/login/ n'est pas une session expirée mais un refus
    // d'identifiants : le rafraîchir puis rediriger vers /login rechargerait la
    // page et effacerait le message d'erreur avant que l'utilisateur le lise.
    // On laisse donc l'appelant traiter ces deux routes lui-même.
    const url: string = original?.url ?? "";
    const isAuthEntryPoint = url.includes("/auth/login/") || url.includes("/auth/refresh/");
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
      if (tokenStorage.refresh) {
        refreshing = refreshing ?? refreshAccessToken();
        const newToken = await refreshing;
        refreshing = null;
        if (newToken) {
          original.headers.Authorization = `Bearer ${newToken}`;
          return apiClient(original);
        }
        endSession(closeReason);
        return Promise.reject(error);
      }
      // Session par cookie : fermée par le serveur (motif précis), ou expirée
      // dans un onglet qui était connecté. Un visiteur jamais connecté, lui,
      // est simplement renvoyé vers /login par la route protégée.
      const reason = serverReason(body);
      if (reason || signedIn) endSession(reason);
      return Promise.reject(error);
    }
    // Toute erreur qui remonte ici est expliquée à l'utilisateur, sauf si
    // l'écran appelant l'a annoncé (`silent`), pour le refus d'identifiants —
    // traité dans la page de connexion — et une requête annulée exprès.
    const isAuthRoute = url.includes("/auth/login/") || url.includes("/auth/refresh/") || url.includes("/auth/forgot-password/");
    if (!original?.silent && !isAuthRoute && !axios.isCancel(error) && status !== 401) {
      feedbackBus.publishApiError(describeApiError(error, original?.errorTitle));
    }
    return Promise.reject(error);
  }
);
