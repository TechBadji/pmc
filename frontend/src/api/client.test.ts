import axios, { type AxiosAdapter, type InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient, markSignedIn, notifyServerLogout, SESSION_EXPIRED_KEY, setCsrfToken, tokenStorage } from "./client";

type Call = { url: string; method: string; auth?: string; csrf?: string; body?: unknown };

/** Transport factice : chaque requête est notée, la réponse vient de `route`. */
function fakeTransport(route: (call: Call) => { status: number; data?: unknown }) {
  const calls: Call[] = [];
  const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
    const call: Call = {
      url: `${config.baseURL ?? ""}${config.url ?? ""}`,
      method: (config.method ?? "get").toLowerCase(),
      auth: config.headers?.Authorization as string | undefined,
      csrf: config.headers?.["X-CSRFToken"] as string | undefined,
      body: typeof config.data === "string" ? JSON.parse(config.data) : config.data,
    };
    calls.push(call);
    const { status, data } = route(call);
    const response = { data, status, statusText: String(status), headers: {}, config };
    if (status >= 400) {
      throw new axios.AxiosError(`HTTP ${status}`, String(status), config, null, response);
    }
    return response;
  };
  apiClient.defaults.adapter = adapter;
  axios.defaults.adapter = adapter;
  return calls;
}

const assign = vi.fn();

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  assign.mockReset();
  markSignedIn(false);
  setCsrfToken(null);
  Object.defineProperty(window, "location", { value: { ...window.location, assign }, writable: true });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("client HTTP — session par cookie", () => {
  it("joint le jeton CSRF aux écritures, après l'avoir demandé une fois", async () => {
    const calls = fakeTransport(({ url }) =>
      url === "/api/auth/csrf/" ? { status: 200, data: { csrf_token: "tok-1" } } : { status: 200, data: {} }
    );

    await apiClient.post("/teams/", { name: "A" });
    await apiClient.patch("/teams/1/", { name: "B" });
    await apiClient.get("/teams/");

    expect(calls.map((c) => c.url)).toEqual(["/api/auth/csrf/", "/api/teams/", "/api/teams/1/", "/api/teams/"]);
    expect(calls[1].csrf).toBe("tok-1");
    expect(calls[2].csrf).toBe("tok-1");
    expect(calls[3].csrf).toBeUndefined();
  });

  it("jeton CSRF refusé : nouveau jeton puis un seul nouvel essai", async () => {
    setCsrfToken("perime");
    let issued = 0;
    const calls = fakeTransport(({ url, csrf }) => {
      if (url === "/api/auth/csrf/") return { status: 200, data: { csrf_token: `neuf-${++issued}` } };
      return csrf === "perime" || csrf === "neuf-2"
        ? { status: 403, data: { code: "csrf_failed" } }
        : { status: 200, data: { ok: true } };
    });

    const res = await apiClient.post("/teams/", {});

    expect(res.data).toEqual({ ok: true });
    expect(calls.map((c) => c.csrf)).toEqual(["perime", undefined, "neuf-1"]);
  });

  it("session fermée par le serveur : motif conservé, retour à la connexion", async () => {
    markSignedIn(true);
    const motif = "Votre session a expiré après une période d'inactivité. Reconnectez-vous pour continuer.";
    const calls = fakeTransport(() => ({ status: 401, data: { code: "session_expired_idle", detail: motif } }));

    await expect(apiClient.get("/teams/")).rejects.toBeTruthy();

    expect(calls).toHaveLength(1); // aucun rafraîchissement JWT tenté
    expect(sessionStorage.getItem(SESSION_EXPIRED_KEY)).toBe(motif);
    expect(assign).toHaveBeenCalledWith("/login");
  });

  it("visiteur jamais connecté : pas de message d'expiration ni de redirection forcée", async () => {
    fakeTransport(() => ({ status: 401, data: { code: "not_authenticated", detail: "Informations d'authentification non fournies." } }));

    await expect(apiClient.get("/auth/me/")).rejects.toBeTruthy();

    expect(sessionStorage.getItem(SESSION_EXPIRED_KEY)).toBeNull();
    expect(assign).not.toHaveBeenCalled();
  });

  it("onglet connecté qui perd sa session sans motif : message générique", async () => {
    markSignedIn(true);
    fakeTransport(() => ({ status: 401, data: { code: "not_authenticated" } }));

    await expect(apiClient.get("/teams/")).rejects.toBeTruthy();

    expect(sessionStorage.getItem(SESSION_EXPIRED_KEY)).toBe("1");
  });
});

describe("client HTTP — anciens onglets (JWT, cohabitation)", () => {
  it("rafraîchit le jeton d'accès expiré puis rejoue la requête", async () => {
    tokenStorage.set("old-access", "refresh-1", false);
    const calls = fakeTransport(({ url, auth }) => {
      if (url === "/api/auth/refresh/") return { status: 200, data: { access: "new-access" } };
      if (url === "/api/teams/" && auth === "Bearer old-access") return { status: 401, data: { code: "token_not_valid" } };
      return { status: 200, data: { ok: true } };
    });

    const res = await apiClient.get("/teams/");

    expect(res.data).toEqual({ ok: true });
    expect(calls.map((c) => c.url)).toEqual(["/api/teams/", "/api/auth/refresh/", "/api/teams/"]);
    expect(calls[2].auth).toBe("Bearer new-access");
    // Pas de rotation : le jeton de rafraîchissement est conservé.
    expect(tokenStorage.refresh).toBe("refresh-1");
    expect(assign).not.toHaveBeenCalled();
  });

  it("session fermée par le serveur : jetons effacés, motif conservé, retour à la connexion", async () => {
    tokenStorage.set("old-access", "refresh-1", true);
    const motif = "Votre compte a été bloqué par votre administrateur.";
    fakeTransport(({ url }) => {
      if (url === "/api/auth/refresh/") return { status: 401, data: { code: "account_blocked", detail: motif } };
      return { status: 401, data: { code: "account_blocked", detail: motif } };
    });

    await expect(apiClient.get("/teams/")).rejects.toBeTruthy();

    expect(tokenStorage.access).toBeNull();
    expect(tokenStorage.refresh).toBeNull();
    expect(sessionStorage.getItem(SESSION_EXPIRED_KEY)).toBe(motif);
    expect(assign).toHaveBeenCalledWith("/login");
  });

  it("simple expiration : marqueur générique", async () => {
    tokenStorage.set("old-access", "refresh-1", false);
    fakeTransport(({ url }) =>
      url === "/api/auth/refresh/"
        ? { status: 401, data: { code: "token_not_valid", detail: "Token is invalid or expired" } }
        : { status: 401, data: {} }
    );

    await expect(apiClient.get("/teams/")).rejects.toBeTruthy();

    expect(sessionStorage.getItem(SESSION_EXPIRED_KEY)).toBe("1");
  });

  it("un refus d'identifiants à la connexion ne déclenche ni rafraîchissement ni redirection", async () => {
    const calls = fakeTransport(({ url }) =>
      url === "/api/auth/csrf/" ? { status: 200, data: { csrf_token: "t" } } : { status: 401, data: { code: "no_active_account" } }
    );

    await expect(apiClient.post("/auth/login/", { email: "a", password: "b" })).rejects.toBeTruthy();

    expect(calls.filter((c) => c.url !== "/api/auth/csrf/")).toHaveLength(1);
    expect(assign).not.toHaveBeenCalled();
  });

  it("la déconnexion prévient le serveur avec le jeton de cet appareil", async () => {
    tokenStorage.set("access", "refresh-xyz", false);
    const calls = fakeTransport(() => ({ status: 204 }));

    notifyServerLogout();
    await new Promise((r) => setTimeout(r, 0));

    expect(calls).toEqual([expect.objectContaining({ url: "/api/auth/logout/", method: "post", body: { refresh: "refresh-xyz" } })]);
  });
});
