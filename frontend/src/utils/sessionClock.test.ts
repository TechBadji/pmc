import { beforeEach, describe, expect, it } from "vitest";
import {
  applyServerInfo,
  clearDeadlines,
  getDeadlines,
  nextDeadline,
  noteActivity,
  receiveDeadlines,
  warnBefore,
} from "@/utils/sessionClock";

const NOW = 1_800_000_000_000;
// Horloge du serveur en retard de 10 s sur ce poste.
const info = {
  server_time: NOW / 1000 - 10,
  idle_expires_at: NOW / 1000 - 10 + 1800,
  expires_at: NOW / 1000 - 10 + 36000,
  idle_timeout: 1800,
  warn_before: 90,
  activity_write_interval: 60,
};

describe("sessionClock", () => {
  beforeEach(() => clearDeadlines());

  it("ramène les échéances du serveur sur l'horloge locale", () => {
    applyServerInfo(info, NOW);
    expect(getDeadlines()).toEqual({ idleAt: NOW + 1800_000, absAt: NOW + 36000_000 });
    expect(warnBefore()).toBe(90_000);
    expect(nextDeadline(getDeadlines()!).kind).toBe("idle");
  });

  it("une activité repousse l'inactivité, moins la minute d'écriture, sans dépasser la durée maximale", () => {
    applyServerInfo(info, NOW);
    noteActivity(NOW + 600_000);
    expect(getDeadlines()!.idleAt).toBe(NOW + 600_000 + 1800_000 - 60_000);
    noteActivity(NOW + 35_000_000);
    expect(getDeadlines()!.idleAt).toBe(NOW + 36000_000);
    expect(nextDeadline(getDeadlines()!).kind).toBe("absolute");
  });

  it("une activité sans relevé préalable ne crée rien", () => {
    noteActivity(NOW);
    expect(getDeadlines()).toBeNull();
  });

  it("un autre onglet ne peut que prolonger", () => {
    applyServerInfo(info, NOW);
    receiveDeadlines({ idleAt: NOW + 1000, absAt: NOW + 2000 });
    expect(getDeadlines()!.idleAt).toBe(NOW + 1800_000);
    receiveDeadlines({ idleAt: NOW + 2000_000, absAt: NOW + 36000_000 });
    expect(getDeadlines()!.idleAt).toBe(NOW + 2000_000);
  });
});

describe("sessionClock, arrondi", () => {
  beforeEach(() => clearDeadlines());
  it("un relevé qui ne diffère que de l'arrondi à la seconde ne change rien", () => {
    applyServerInfo(info, NOW);
    const before = getDeadlines();
    applyServerInfo(info, NOW + 900);
    expect(getDeadlines()).toBe(before);
  });
});
