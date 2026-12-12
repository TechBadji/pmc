import { useEffect } from "react";
import { endSession, isSignedIn, tokenStorage } from "@/api/client";
import { clearAllDrafts } from "@/utils/drafts";
import { onSessionMessage } from "@/utils/sessionChannel";
import { receiveDeadlines } from "@/utils/sessionClock";

export const OTHER_TAB_LOGOUT = "i18n:sessionExpiry.otherTabLogout";

/** Écoute les autres onglets : ils partagent le cookie de session, donc la
 * même session. Monté pour toute l'application, page de connexion comprise. */
export default function SessionSync() {
  useEffect(
    () =>
      onSessionMessage((message) => {
        // Un ancien onglet (JWT) a ses propres jetons : il n'est pas concerné.
        const sameSession = isSignedIn() && !tokenStorage.access;
        switch (message.type) {
          case "clock":
            receiveDeadlines(message);
            break;
          case "logout":
            if (sameSession) {
              clearAllDrafts();
              endSession(OTHER_TAB_LOGOUT, true);
            }
            break;
          case "ended":
            if (sameSession) endSession(message.reason, true);
            break;
          case "login":
            // Connexion faite dans un autre onglet : celui-ci, resté sur la
            // page de connexion, rejoint la session sans redemander le mot de passe.
            if (window.location.pathname.startsWith("/login")) window.location.assign("/");
            break;
        }
      }),
    [],
  );
  return null;
}
