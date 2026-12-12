import { broadcast } from "@/utils/sessionChannel";

/** Échéances de la session web, en millisecondes sur l'horloge de ce poste.
 *
 * Le serveur donne les échéances en secondes sur son horloge, avec l'heure
 * serveur : l'écart est retiré pour ne pas dépendre d'un poste mal réglé. Entre
 * deux relevés, chaque requête active repousse l'inactivité ; comme le serveur
 * n'écrit l'activité qu'une fois par minute, l'estimation retire cette minute
 * (prudente : au pire, un avertissement qu'une relecture du serveur annule). */
export interface SessionDeadlines {
  idleAt: number;
  absAt: number;
}

export interface ServerSessionInfo {
  idle_expires_at: number;
  expires_at: number;
  idle_timeout: number;
  server_time: number;
  warn_before?: number;
  activity_write_interval?: number;
}

const JITTER_MS = 1500;
let deadlines: SessionDeadlines | null = null;
let idleMs = 0;
let writeIntervalMs = 60_000;
let warnBeforeMs = 120_000;
const listeners = new Set<(d: SessionDeadlines | null) => void>();

function emit() {
  listeners.forEach((listener) => listener(deadlines));
}

export function isSessionInfo(data: unknown): data is ServerSessionInfo {
  const d = data as Record<string, unknown> | null;
  return !!d && typeof d.idle_expires_at === "number" && typeof d.expires_at === "number" && typeof d.server_time === "number";
}

/** Relevé exact du serveur (état ou prolongation) : il fait foi, même s'il
 * avance l'échéance. Partagé avec les autres onglets. */
export function applyServerInfo(info: ServerSessionInfo, now = Date.now()) {
  const offset = now - info.server_time * 1000;
  idleMs = info.idle_timeout * 1000;
  if (typeof info.warn_before === "number") warnBeforeMs = info.warn_before * 1000;
  if (typeof info.activity_write_interval === "number") writeIntervalMs = info.activity_write_interval * 1000;
  const next = { idleAt: info.idle_expires_at * 1000 + offset, absAt: info.expires_at * 1000 + offset };
  // L'heure serveur est arrondie à la seconde : un écart de cet ordre n'est
  // pas un changement (sinon l'échéance bougerait à chaque relevé).
  if (deadlines && Math.abs(next.idleAt - deadlines.idleAt) < JITTER_MS && Math.abs(next.absAt - deadlines.absAt) < JITTER_MS) return;
  deadlines = next;
  emit();
  broadcast({ type: "clock", ...deadlines });
}

/** Une requête active vient d'aboutir : l'inactivité recommence. */
export function noteActivity(now = Date.now()) {
  if (!deadlines || !idleMs) return;
  const idleAt = Math.min(deadlines.absAt, now + idleMs - writeIntervalMs);
  if (idleAt <= deadlines.idleAt) return;
  deadlines = { ...deadlines, idleAt };
  emit();
  broadcast({ type: "clock", ...deadlines });
}

/** Échéances reçues d'un autre onglet : seule une prolongation est retenue. */
export function receiveDeadlines(next: SessionDeadlines) {
  if (deadlines && next.idleAt <= deadlines.idleAt && next.absAt <= deadlines.absAt) return;
  deadlines = deadlines
    ? { idleAt: Math.max(deadlines.idleAt, next.idleAt), absAt: Math.max(deadlines.absAt, next.absAt) }
    : next;
  emit();
}

export function clearDeadlines() {
  deadlines = null;
  emit();
}

export function getDeadlines() {
  return deadlines;
}

export function warnBefore() {
  return warnBeforeMs;
}

/** Échéance la plus proche, et sa nature : l'inactivité se repousse, la durée
 * maximale non. */
export function nextDeadline(d: SessionDeadlines): { at: number; kind: "idle" | "absolute" } {
  return d.idleAt < d.absAt ? { at: d.idleAt, kind: "idle" } : { at: d.absAt, kind: "absolute" };
}

export function subscribeDeadlines(listener: (d: SessionDeadlines | null) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
