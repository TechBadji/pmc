import RefreshOutlinedIcon from "@mui/icons-material/RefreshOutlined";
import {
  Alert,
  Box,
  Button,
  Chip,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiClient, PASSIVE_HEADERS } from "@/api/client";
import { useAppSelector } from "@/app/hooks";
import InlineApiError from "@/components/feedback/InlineApiError";
import PageHeader from "@/components/layout/PageHeader";
import ConfirmActionDialog from "@/components/sessions/ConfirmActionDialog";
import SessionPolicyCard from "@/components/sessions/SessionPolicyCard";
import { formatAgo, formatWhen, formatWhere, type DeviceSession } from "@/components/sessions/sessionFormat";
import StatCard from "@/components/StatCard";
import { describeApiError, type ApiErrorInfo } from "@/utils/apiError";

type AdminSession = DeviceSession & { user_id: number; login: string; name: string; role: string; company: string };
type CompanyLimit = { id: number; name: string; max_sessions_per_user: number | null };
type Data = { sessions: AdminSession[]; people: number; companies: CompanyLimit[]; platform_limit: number };
type Lockout = { identifier: string; failures: number; last: string; unlocks_at: string; ip: string };
type Lockouts = { lockouts: Lockout[]; attempts: number; minutes: number };
type Pending =
  | { kind: "close"; session: AdminSession }
  | { kind: "company"; company: CompanyLimit }
  | { kind: "all" };

const REFRESH_MS = 30_000;

/** Super administrateur : sessions ouvertes, déconnexions, limite par entreprise, identifiants verrouillés. */
export default function SessionsAdminPage() {
  const { t, i18n } = useTranslation();
  const { user } = useAppSelector((s) => s.auth);
  const [company, setCompany] = useState("");
  const [data, setData] = useState<Data | null>(null);
  const [lockouts, setLockouts] = useState<Lockouts | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiErrorInfo | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [limitInput, setLimitInput] = useState("");
  const [limitError, setLimitError] = useState<string | null>(null);

  const load = useCallback(() => {
    Promise.all([
      apiClient.get<Data>("/admin/sessions/", { params: company ? { company } : {}, silent: true, headers: PASSIVE_HEADERS }),
      apiClient.get<Lockouts>("/admin/login-lockouts/", { silent: true, headers: PASSIVE_HEADERS }),
    ])
      .then(([s, l]) => {
        setData(s.data);
        setLockouts(l.data);
        setLoadFailed(false);
      })
      .catch(() => setLoadFailed(true));
  }, [company]);

  useEffect(() => {
    if (user?.role !== "SUPER_ADMIN") return;
    load();
    const interval = setInterval(load, REFRESH_MS);
    return () => clearInterval(interval);
  }, [load, user?.role]);

  const selected = data?.companies.find((c) => String(c.id) === company) ?? null;

  useEffect(() => {
    setLimitInput(selected?.max_sessions_per_user == null ? "" : String(selected.max_sessions_per_user));
    setLimitError(null);
  }, [selected?.id, selected?.max_sessions_per_user]);

  if (user?.role !== "SUPER_ADMIN") return <Alert severity="info">{t("sessions.admin.adminOnly")}</Alert>;

  async function run(action: () => Promise<string>) {
    setBusy(true);
    setError(null);
    try {
      setNotice(await action());
    } catch (err) {
      setError(describeApiError(err, t("sessions.actionFailed")));
    } finally {
      setBusy(false);
      setPending(null);
      load();
    }
  }

  function confirm() {
    if (!pending) return;
    if (pending.kind === "close") {
      void run(async () => {
        await apiClient.delete(`/admin/sessions/${pending.session.id}/`, { silent: true });
        return t("sessions.mine.closed");
      });
    } else {
      const scope = pending.kind === "company" ? pending.company.id : "all";
      void run(async () => {
        const { data: r } = await apiClient.post<{ accounts: number }>("/admin/sessions/revoke/", { company: scope }, { silent: true });
        return t("sessions.admin.disconnected", { count: r.accounts });
      });
    }
  }

  function saveLimit() {
    if (!selected) return;
    const raw = limitInput.trim();
    const value = raw === "" ? null : Number(raw);
    if (value !== null && (!Number.isInteger(value) || value < 0 || value > 20)) {
      setLimitError(t("sessions.admin.limitInvalid"));
      return;
    }
    setLimitError(null);
    void run(async () => {
      const { data: r } = await apiClient.post<{ closed: number }>(
        "/admin/sessions/limit/",
        { company: selected.id, max_sessions_per_user: value },
        { silent: true },
      );
      return r.closed ? t("sessions.admin.limitSavedClosed", { count: r.closed }) : t("sessions.admin.limitSaved");
    });
  }

  function unlock(identifier: string) {
    void run(async () => {
      await apiClient.delete("/admin/login-lockouts/", { data: { identifier }, silent: true });
      return t("sessions.admin.unlocked", { identifier });
    });
  }

  const limitLabel = (c: CompanyLimit) =>
    c.max_sessions_per_user == null
      ? t("sessions.admin.limitPlatform", { count: data?.platform_limit ?? 0 })
      : c.max_sessions_per_user === 0
        ? t("sessions.admin.limitUnlimited")
        : String(c.max_sessions_per_user);

  return (
    <Stack spacing={2.5}>
      <PageHeader
        title={t("sessions.admin.title")}
        subtitle={t("sessions.admin.subtitle")}
        actions={
          <Button variant="outlined" startIcon={<RefreshOutlinedIcon />} onClick={load}>
            {t("sessions.admin.refresh")}
          </Button>
        }
      />
      {loadFailed && <Alert severity="error">{t("sessions.admin.loadFailed")}</Alert>}
      {error && <InlineApiError info={error} onClose={() => setError(null)} />}
      {notice && (
        <Alert severity="success" onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}

      <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
        <StatCard label={t("sessions.admin.people")} value={data?.people ?? "—"} />
        <StatCard label={t("sessions.admin.sessions")} value={data?.sessions.length ?? "—"} />
      </Stack>

      <Stack direction={{ xs: "column", md: "row" }} spacing={2} alignItems={{ xs: "stretch", md: "center" }}>
        <TextField
          select
          size="small"
          label={t("sessions.cols.company")}
          value={company}
          onChange={(e) => setCompany(e.target.value)}
          sx={{ minWidth: 280 }}
          SelectProps={{ displayEmpty: true }}
          InputLabelProps={{ shrink: true }}
        >
          <MenuItem value="">{t("sessions.admin.allCompanies")}</MenuItem>
          {(data?.companies ?? []).map((c) => (
            <MenuItem key={c.id} value={String(c.id)}>
              {c.name}
            </MenuItem>
          ))}
        </TextField>
        <Box sx={{ flex: 1 }} />
        {selected ? (
          <Button color="error" variant="outlined" onClick={() => setPending({ kind: "company", company: selected })}>
            {t("sessions.admin.disconnectCompany")}
          </Button>
        ) : (
          <Button color="error" variant="outlined" onClick={() => setPending({ kind: "all" })}>
            {t("sessions.admin.disconnectAll")}
          </Button>
        )}
      </Stack>

      {selected && (
        <Paper variant="outlined" sx={{ p: 2 }}>
          <Typography variant="subtitle2" fontWeight={700}>
            {t("sessions.admin.limitTitle")} — {selected.name} : {limitLabel(selected)}
          </Typography>
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
            {t("sessions.admin.limitHelp", { count: data?.platform_limit ?? 0 })}
          </Typography>
          <Stack direction="row" spacing={1.5} alignItems="flex-start">
            <TextField
              size="small"
              label={t("sessions.admin.limitLabel")}
              value={limitInput}
              onChange={(e) => {
                setLimitInput(e.target.value);
                setLimitError(null);
              }}
              placeholder={String(data?.platform_limit ?? "")}
              inputProps={{ inputMode: "numeric" }}
              error={Boolean(limitError)}
              helperText={limitError ?? " "}
              sx={{ width: 180 }}
            />
            <Button variant="contained" onClick={saveLimit} disabled={busy}>
              {t("sessions.admin.limitSave")}
            </Button>
          </Stack>
        </Paper>
      )}

      {selected && <SessionPolicyCard companyId={selected.id} companyName={selected.name} />}

      {data && data.sessions.length === 0 ? (
        <Alert severity="info">{t("sessions.admin.none")}</Alert>
      ) : (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow sx={{ bgcolor: "primary.main" }}>
                {["account", "company", "device", "where", "opened", "lastSeen", "actions"].map((k) => (
                  <TableCell key={k} sx={{ color: "#fff", fontWeight: 700 }}>
                    {t(`sessions.cols.${k}`)}
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {(data?.sessions ?? []).map((s) => (
                <TableRow key={s.id} hover>
                  <TableCell>
                    <Typography variant="body2" fontWeight={700}>
                      {s.login}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {s.name}
                    </Typography>
                  </TableCell>
                  <TableCell>{s.company || "—"}</TableCell>
                  <TableCell>
                    {s.device}
                    {s.current && <Chip size="small" color="primary" label={t("sessions.mine.thisDevice")} sx={{ ml: 1 }} />}
                  </TableCell>
                  <TableCell>{formatWhere(s)}</TableCell>
                  <TableCell>{formatWhen(s.created_at, i18n.language)}</TableCell>
                  <TableCell>{formatAgo(t, s.last_seen)}</TableCell>
                  <TableCell>
                    {!s.current && (
                      <Button size="small" color="error" onClick={() => setPending({ kind: "close", session: s })}>
                        {t("sessions.mine.close")}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      <Paper variant="outlined" sx={{ p: 2 }}>
        <Typography variant="subtitle2" fontWeight={700}>
          {t("sessions.admin.lockTitle")}
        </Typography>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
          {t("sessions.admin.lockHelp", { attempts: lockouts?.attempts ?? 5, minutes: lockouts?.minutes ?? 15 })}
        </Typography>
        {lockouts && lockouts.lockouts.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {t("sessions.admin.lockNone")}
          </Typography>
        ) : (
          <Stack spacing={1}>
            {(lockouts?.lockouts ?? []).map((l) => (
              <Stack key={l.identifier} direction={{ xs: "column", sm: "row" }} spacing={1.5} alignItems={{ sm: "center" }}>
                <Typography variant="body2" fontWeight={700} sx={{ minWidth: 200, overflowWrap: "anywhere" }}>
                  {l.identifier}
                </Typography>
                <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>
                  {t("sessions.admin.lockFailures")} : {l.failures} · {l.ip || "—"} · {t("sessions.admin.lockUntil")}{" "}
                  {formatWhen(l.unlocks_at, i18n.language)}
                </Typography>
                <Button size="small" variant="outlined" onClick={() => unlock(l.identifier)} disabled={busy}>
                  {t("sessions.admin.unlock")}
                </Button>
              </Stack>
            ))}
          </Stack>
        )}
      </Paper>

      <ConfirmActionDialog
        message={
          pending === null
            ? null
            : pending.kind === "close"
              ? t("sessions.admin.confirmClose", { device: pending.session.device, account: pending.session.login })
              : pending.kind === "company"
                ? t("sessions.admin.confirmCompany", { name: pending.company.name })
                : t("sessions.admin.confirmAll")
        }
        busy={busy}
        onConfirm={confirm}
        onCancel={() => setPending(null)}
      />
    </Stack>
  );
}
