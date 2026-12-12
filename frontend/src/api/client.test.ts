import axios, { type AxiosAdapter, type InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient, notifyServerLogout, SESSION_EXPIRED_KEY, tokenStorage } from "./client";

type Call = { url: string; method: string; auth?: string; body?: unknown };

/** Transport factice : chaque requête est notée, la réponse vient de `route`. */
function fakeTransport(route: (call: Call) => { status: number; data?: unknown }) {
  const calls: Call[] = [];
  const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
    const call: Call = {
      url: `${config.baseURL ?? ""}${config.url ?? ""}`,
      method: (config.method ?? "get").toLowerCase(),
      auth: config.headers?.Authorization as string | undefined,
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
  Object.defineProperty(window, "location", { value: { ...window.location, assign }, writable: true });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("client HTTP — fin de session", () => {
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
    const calls = fakeTransport(() => ({ status: 401, data: { code: "no_active_account" } }));

    await expect(apiClient.post("/auth/login/", { email: "a", password: "b" })).rejects.toBeTruthy();

    expect(calls).toHaveLength(1);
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
