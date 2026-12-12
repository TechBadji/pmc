import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from "@mui/material";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiClient, endSession, tokenStorage } from "@/api/client";
import type { UnsavedGuard } from "@/app/unsavedChanges";
import { getDeadlines, nextDeadline, subscribeDeadlines, warnBefore } from "@/utils/sessionClock";

const PASSIVE = { silent: true, headers: { "X-Session-Passive": "1" } };

export const ENDED_IDLE = "i18n:sessionExpiry.endedIdle";
export const ENDED_ABSOLUTE = "i18n:sessionExpiry.endedAbsolute";

export function formatCountdown(ms: number) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** Avertit avant la fin de la session web et laisse le temps d'agir :
 * rester connecté (fin d'inactivité), enregistrer la saisie en cours, ou se
 * déconnecter. À l'échéance, la page de connexion explique ce qui s'est passé ;
 * la saisie non enregistrée reste en brouillon dans l'onglet. */
export default function SessionExpiryWatcher({
  getGuard,
  onLogout,
}: {
  getGuard: () => UnsavedGuard | null;
  onLogout: () => void;
}) {
  const { t } = useTranslation();
  const [deadlines, setDeadlines] = useState(getDeadlines);
  const [now, setNow] = useState(Date.now);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [busy, setBusy] = useState<"stay" | "save" | null>(null);
  const [failed, setFailed] = useState(false);
  const checking = useRef<number | null>(null);
  const legacy = Boolean(tokenStorage.access);

  useEffect(() => subscribeDeadlines(setDeadlines), []);

  // Premier relevé, sans prolonger la session.
  useEffect(() => {
    if (!legacy) void apiClient.get("/auth/session/", PASSIVE).catch(() => undefined);
  }, [legacy]);

  useEffect(() => {
    if (!deadlines) return;
    const tick = () => setNow(Date.now());
    const id = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [deadlines]);

  const next = deadlines ? nextDeadline(deadlines) : null;
  const remaining = next ? next.at - now : Infinity;
  const inWarning = next !== null && remaining <= warnBefore();

  // Avant d'avertir, le serveur confirme l'échéance : une activité qu'il a vue
  // (autre onglet, autre requête) peut l'avoir repoussée.
  useEffect(() => {
    if (!next || !inWarning || remaining <= 0 || checking.current === next.at) return;
    checking.current = next.at;
    const at = next.at;
    apiClient
      .get("/auth/session/", PASSIVE)
      .catch(() => undefined)
      .finally(() => {
        const d = getDeadlines();
        setCheckedAt(d ? nextDeadline(d).at : at);
      });
  }, [next, inWarning, remaining]);

  const ended = useRef(false);
  useEffect(() => {
    if (!next || remaining > 0 || ended.current) return;
    ended.current = true;
    endSession(next.kind === "idle" ? ENDED_IDLE : ENDED_ABSOLUTE);
  }, [next, remaining]);

  if (legacy || !next || !inWarning || checkedAt !== next.at || dismissedAt === next.at || remaining <= 0) return null;

  const guard = getGuard();
  const canSave = Boolean(guard?.dirty && guard.save);
  const idle = next.kind === "idle";

  async function stay() {
    setBusy("stay");
    setFailed(false);
    try {
      await apiClient.post("/auth/session/refresh/", null, { silent: true });
    } catch {
      setFailed(true);
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    setBusy("save");
    setFailed(false);
    try {
      await getGuard()?.save?.();
    } catch {
      setFailed(true);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog open maxWidth="xs" fullWidth aria-labelledby="session-expiry-title">
      <DialogTitle id="session-expiry-title">
        {idle ? t("sessionExpiry.idleTitle") : t("sessionExpiry.absoluteTitle")}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={1.5}>
          <Typography>
            {t(idle ? "sessionExpiry.idleBody" : "sessionExpiry.absoluteBody", { time: formatCountdown(remaining) })}
          </Typography>
          {guard?.dirty && (
            <Typography variant="body2" color="text.secondary">
              {t("sessionExpiry.unsaved")}
            </Typography>
          )}
          {failed && <Alert severity="error">{t("sessionExpiry.failed")}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ flexWrap: "wrap", gap: 1 }}>
        {idle ? (
          <Button onClick={onLogout} disabled={busy !== null} color="inherit">
            {t("sessionExpiry.logout")}
          </Button>
        ) : (
          <Button onClick={() => setDismissedAt(next.at)} disabled={busy !== null} color="inherit">
            {t("sessionExpiry.understood")}
          </Button>
        )}
        {canSave && (
          <Button onClick={save} disabled={busy !== null} variant={idle ? "outlined" : "contained"}>
            {t("sessionExpiry.saveNow")}
          </Button>
        )}
        {idle && (
          <Button onClick={stay} disabled={busy !== null} variant="contained" autoFocus>
            {t("sessionExpiry.stay")}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
