import DevicesOutlinedIcon from "@mui/icons-material/DevicesOutlined";
import { Alert, Box, Button, Chip, Paper, Stack, Typography } from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiClient } from "@/api/client";
import InlineApiError from "@/components/feedback/InlineApiError";
import { describeApiError, type ApiErrorInfo } from "@/utils/apiError";
import ConfirmActionDialog from "./ConfirmActionDialog";
import { formatAgo, formatWhen, formatWhere, type DeviceSession } from "./sessionFormat";

type Pending = { kind: "one"; session: DeviceSession } | { kind: "others"; count: number };

/** Profil : les navigateurs où le compte est ouvert, avec fermeture à distance. */
export default function MyDevicesCard() {
  const { t, i18n } = useTranslation();
  const [sessions, setSessions] = useState<DeviceSession[] | null>(null);
  const [limit, setLimit] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiErrorInfo | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(() => {
    apiClient
      .get<{ sessions: DeviceSession[]; limit: number }>("/auth/sessions/", { silent: true })
      .then(({ data }) => {
        setSessions(data.sessions);
        setLimit(data.limit);
        setLoadFailed(false);
      })
      .catch(() => setLoadFailed(true));
  }, []);

  useEffect(load, [load]);

  const others = (sessions ?? []).filter((s) => !s.current);
  const hasCurrent = (sessions ?? []).some((s) => s.current);

  async function confirm() {
    if (!pending) return;
    setBusy(true);
    setError(null);
    try {
      if (pending.kind === "one") {
        await apiClient.delete(`/auth/sessions/${pending.session.id}/`, { silent: true });
        setNotice(t("sessions.mine.closed"));
      } else {
        const { data } = await apiClient.post<{ closed: number }>("/auth/sessions/revoke-others/", null, { silent: true });
        setNotice(t("sessions.mine.closedOthers", { count: data.closed }));
      }
      setPending(null);
      load();
    } catch (err) {
      setPending(null);
      setError(describeApiError(err, t("sessions.actionFailed")));
      load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 } }}>
      <Stack spacing={2}>
        <Stack direction="row" spacing={1.5} alignItems="flex-start">
          <DevicesOutlinedIcon color="primary" sx={{ mt: 0.25 }} />
          <Box>
            <Typography variant="subtitle1" fontWeight={700}>
              {t("sessions.mine.title")}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {t("sessions.mine.subtitle")}
            </Typography>
            {limit > 0 && (
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                {t("sessions.mine.limit", { count: limit })}
              </Typography>
            )}
          </Box>
        </Stack>

        {loadFailed && <Alert severity="error">{t("sessions.mine.loadFailed")}</Alert>}
        {sessions && !hasCurrent && <Alert severity="info">{t("sessions.mine.legacy")}</Alert>}
        {error && <InlineApiError info={error} onClose={() => setError(null)} />}
        {notice && (
          <Alert severity="success" onClose={() => setNotice(null)}>
            {notice}
          </Alert>
        )}

        <Stack spacing={1}>
          {(sessions ?? []).map((s) => (
            <Stack
              key={s.id}
              direction={{ xs: "column", sm: "row" }}
              spacing={{ xs: 1, sm: 2 }}
              alignItems={{ xs: "stretch", sm: "center" }}
              sx={{
                p: 1.5,
                borderRadius: 1.5,
                border: "1px solid",
                borderColor: s.current ? "primary.main" : "divider",
                bgcolor: s.current ? "action.selected" : "transparent",
              }}
            >
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Typography variant="body2" fontWeight={700}>
                    {s.device}
                  </Typography>
                  {s.current && <Chip size="small" color="primary" label={t("sessions.mine.thisDevice")} />}
                </Stack>
                <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
                  {formatWhere(s)} · {t("sessions.cols.opened")} {formatWhen(s.created_at, i18n.language)} ·{" "}
                  {t("sessions.cols.lastSeen")} : {formatAgo(t, s.last_seen)}
                </Typography>
              </Box>
              {!s.current && (
                <Button size="small" color="error" variant="outlined" onClick={() => setPending({ kind: "one", session: s })}>
                  {t("sessions.mine.close")}
                </Button>
              )}
            </Stack>
          ))}
          {sessions && others.length === 0 && hasCurrent && (
            <Typography variant="body2" color="text.secondary">
              {t("sessions.mine.none")}
            </Typography>
          )}
        </Stack>

        {others.length > 0 && (
          <Box>
            <Button color="error" onClick={() => setPending({ kind: "others", count: others.length })}>
              {t("sessions.mine.closeOthers")}
            </Button>
          </Box>
        )}
      </Stack>

      <ConfirmActionDialog
        message={
          pending === null
            ? null
            : pending.kind === "one"
              ? t("sessions.mine.confirmOne", { device: pending.session.device })
              : t("sessions.mine.confirmOthers", { count: pending.count })
        }
        busy={busy}
        onConfirm={confirm}
        onCancel={() => setPending(null)}
      />
    </Paper>
  );
}
