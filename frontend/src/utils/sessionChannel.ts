/** Canal entre les onglets d'un même navigateur : ils partagent le même cookie
 * de session, donc le même sort. Un onglet qui prolonge la session, se
 * déconnecte, constate la fin de session ou se connecte le dit aux autres. */
export type SessionMessage =
  | { type: "clock"; idleAt: number; absAt: number }
  | { type: "logout" }
  | { type: "ended"; reason: string | null }
  | { type: "login" };

const NAME = "idpmc-session";
let channel: BroadcastChannel | null = null;

function open(): BroadcastChannel | null {
  if (channel) return channel;
  if (typeof BroadcastChannel === "undefined") return null;
  channel = new BroadcastChannel(NAME);
  return channel;
}

export function broadcast(message: SessionMessage) {
  try {
    open()?.postMessage(message);
  } catch {
    /* canal indisponible : chaque onglet reste autonome */
  }
}

export function onSessionMessage(handler: (message: SessionMessage) => void): () => void {
  const ch = open();
  if (!ch) return () => undefined;
  const listener = (event: MessageEvent<SessionMessage>) => handler(event.data);
  ch.addEventListener("message", listener);
  return () => ch.removeEventListener("message", listener);
}
