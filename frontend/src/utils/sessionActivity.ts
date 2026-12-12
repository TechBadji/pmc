import { useEffect } from "react";
import { apiClient } from "@/api/client";

/** Au plus un signal toutes les 5 minutes : largement sous les 30 minutes
 * d'inactivité tolérées par le serveur, sans requête à chaque frappe. */
export const ACTIVITY_REFRESH_MS = 5 * 60_000;
const EVENTS = ["keydown", "pointerdown", "wheel", "touchstart"] as const;

/** Une saisie longue (fiche Performance ID, Feedforward…) n'envoie aucune
 * requête tant qu'elle n'est pas enregistrée : sans ce signal, la session
 * expirerait pendant que l'utilisateur écrit. Seule une vraie interaction,
 * onglet visible, prolonge la session ; un onglet laissé ouvert, non. */
export function useSessionActivity(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let last = Date.now();
    const onActivity = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - last < ACTIVITY_REFRESH_MS) return;
      last = now;
      void apiClient.post("/auth/session/refresh/", null, { silent: true }).catch(() => undefined);
    };
    EVENTS.forEach((name) => window.addEventListener(name, onActivity, { passive: true }));
    return () => EVENTS.forEach((name) => window.removeEventListener(name, onActivity));
  }, [enabled]);
}
