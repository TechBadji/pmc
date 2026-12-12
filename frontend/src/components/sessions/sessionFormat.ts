import type { TFunction } from "i18next";

export type DeviceSession = {
  id: number;
  device: string;
  ip: string;
  country: string;
  created_at: string;
  last_seen: string;
  current: boolean;
};

export function formatWhen(iso: string, language: string) {
  return new Date(iso).toLocaleString(language, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function formatAgo(t: TFunction, iso: string) {
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  return minutes < 1 ? t("presence.ago.now") : t("presence.ago.min", { n: minutes });
}

export function formatWhere(s: Pick<DeviceSession, "ip" | "country">) {
  return [s.ip || "—", s.country].filter(Boolean).join(" · ");
}
