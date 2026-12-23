import BlockOutlinedIcon from "@mui/icons-material/BlockOutlined";
import ContentCopyOutlinedIcon from "@mui/icons-material/ContentCopyOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import LockOpenOutlinedIcon from "@mui/icons-material/LockOpenOutlined";
import LockResetOutlinedIcon from "@mui/icons-material/LockResetOutlined";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Avatar,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  IconButton,
  LinearProgress,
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
  Tooltip,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiClient } from "@/api/client";
import { describeApiError } from "@/utils/apiError";
import { useAppSelector } from "@/app/hooks";

interface Row {
  id: number;
  login: string;
  full_name: string;
  email: string;
  role: string;
  role_display: string;
  position: string;
  company: number | null;
  company_name: string | null;
  department_name: string | null;
  is_active: boolean;
  must_change_password: boolean;
  last_login: string | null;
  avatar: string | null;
}
interface CompanyRef {
  id: number;
  name: string;
}
type Profile = Record<string, any>;
type Bulk = "block" | "unblock" | "reset";

const ROLE_ORDER: Record<string, number> = { COMPANY_ADMIN: 0, MANAGER: 1, MEMBER: 2 };

function fmtDate(v: string | null | undefined, withTime = false) {
  if (!v) return null;
  const d = new Date(v);
  return withTime ? d.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }) : d.toLocaleDateString("fr-FR");
}

/** Super Admin : tous les comptes de la plateforme, regroupés par entreprise,
 *  avec leur identifiant et leur fiche ; blocage et réinitialisation en masse. */
export default function PlatformUsersPage() {
  const { t } = useTranslation();
  const role = useAppSelector((s) => s.auth.user?.role);
  const [users, setUsers] = useState<Row[] | null>(null);
  const [companies, setCompanies] = useState<CompanyRef[]>([]);
  const [error, setError] = useState(false);
  const [companyFilter, setCompanyFilter] = useState<number | "all">("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "blocked">("all");
  const [query, setQuery] = useState("");
  const [bulk, setBulk] = useState<Bulk | null>(null);
  const [replace, setReplace] = useState(false);
  const [password, setPassword] = useState("123456");
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<{ severity: "success" | "error"; text: string } | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileBusy, setProfileBusy] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  // Action sur un compte : remise du mot de passe par défaut ou suppression, après confirmation.
  const [rowAction, setRowAction] = useState<{ kind: "reset" | "delete"; user: Row } | null>(null);
  const [rowBusy, setRowBusy] = useState(false);
  const [rowError, setRowError] = useState<string | null>(null);

  const load = useCallback(() => {
    apiClient
      .get<{ users: Row[]; companies: CompanyRef[] }>("/platform-users/")
      .then((r) => {
        setUsers(r.data.users);
        setCompanies(r.data.companies);
        setError(false);
      })
      .catch(() => setError(true));
  }, []);
  useEffect(load, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (users ?? []).filter(
      (u) =>
        (companyFilter === "all" || u.company === companyFilter) &&
        (statusFilter === "all" || (statusFilter === "active") === u.is_active) &&
        (!q || [u.full_name, u.login, u.email, u.position, u.department_name].some((v) => (v ?? "").toLowerCase().includes(q)))
    );
  }, [users, companyFilter, statusFilter, query]);

  const groups = useMemo(() => {
    const map = new Map<string, Row[]>();
    filtered.forEach((u) => {
      const key = u.company_name ?? "—";
      map.set(key, [...(map.get(key) ?? []), u]);
    });
    return [...map.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], "fr"))
      .map(([name, rows]) => [
        name,
        rows.sort((a, b) => (ROLE_ORDER[a.role] ?? 9) - (ROLE_ORDER[b.role] ?? 9) || a.login.localeCompare(b.login, "fr", { numeric: true })),
      ] as const);
  }, [filtered]);

  // Les gestes en masse portent sur l'entreprise filtrée (ou toute la plateforme), pas sur la recherche.
  const scopeUsers = (users ?? []).filter((u) => companyFilter === "all" || u.company === companyFilter);
  const scopeName =
    companyFilter === "all"
      ? t("platformUsers.scopeAll")
      : t("platformUsers.scopeCompany", { company: companies.find((c) => c.id === companyFilter)?.name ?? "" });
  const bulkCount = bulk === "block" ? scopeUsers.filter((u) => u.is_active).length : bulk === "unblock" ? scopeUsers.filter((u) => !u.is_active).length : scopeUsers.length;
  const passwordInvalid = replace && (password.length < 6 || /\s/.test(password));

  async function runBulk() {
    if (!bulk || passwordInvalid) return;
    setRunning(true);
    const company = companyFilter === "all" ? null : companyFilter;
    try {
      if (bulk === "reset") {
        const r = await apiClient.post("/platform-users/force-reset/", { company, replace_password: replace, password: replace ? password : undefined });
        setNotice({
          severity: "success",
          text: r.data.replaced
            ? t("platformUsers.doneResetReplaced", { n: r.data.updated, password: r.data.password })
            : t("platformUsers.doneReset", { n: r.data.updated }),
        });
      } else {
        const r = await apiClient.post("/platform-users/set-active/", { company, is_active: bulk === "unblock" });
        setNotice({ severity: "success", text: t(bulk === "block" ? "platformUsers.doneBlock" : "platformUsers.doneUnblock", { n: r.data.updated }) });
      }
      setBulk(null);
      load();
    } catch (err: any) {
      const d = err?.response?.data;
      const detail = d && typeof d === "object" ? Object.values(d).flat().join(" ") : String(err?.message ?? "");
      setNotice({ severity: "error", text: t("platformUsers.failed", { detail }) });
      setBulk(null);
    } finally {
      setRunning(false);
    }
  }

  function openProfile(id: number) {
    setProfile({ id, loading: true });
    apiClient
      .get<Profile>(`/platform-users/${id}/`)
      .then((r) => setProfile(r.data))
      .catch(() => setProfile(null));
  }

  async function toggleProfile() {
    if (!profile) return;
    setProfileBusy(true);
    try {
      const r = await apiClient.post<Row>(`/platform-users/${profile.id}/toggle-active/`);
      setProfile((p) => (p ? { ...p, is_active: r.data.is_active } : p));
      setUsers((prev) => prev?.map((u) => (u.id === r.data.id ? r.data : u)) ?? prev);
    } finally {
      setProfileBusy(false);
    }
  }

  async function runRowAction() {
    if (!rowAction) return;
    const { kind, user } = rowAction;
    const who = user.full_name || user.login;
    setRowBusy(true);
    setRowError(null);
    try {
      if (kind === "reset") {
        const r = await apiClient.post<Row>(`/platform-users/${user.id}/reset-password/`, undefined, { silent: true });
        setUsers((prev) => prev?.map((u) => (u.id === r.data.id ? r.data : u)) ?? prev);
        setNotice({ severity: "success", text: t("platformUsers.resetDone", { name: who, login: user.login }) });
      } else {
        await apiClient.delete(`/platform-users/${user.id}/`, { silent: true });
        setUsers((prev) => prev?.filter((u) => u.id !== user.id) ?? prev);
        setNotice({ severity: "success", text: t("platformUsers.deleteDone", { name: who }) });
      }
      setRowAction(null);
    } catch (err) {
      { const e = describeApiError(err); setRowError([e.title, ...e.reasons].join(" — ")); }
    } finally {
      setRowBusy(false);
    }
  }

  function copyLogin(u: Row) {
    void navigator.clipboard?.writeText(u.login);
    setCopied(u.id);
    setTimeout(() => setCopied((c) => (c === u.id ? null : c)), 1500);
  }

  if (role !== "SUPER_ADMIN") return null;

  const statusChip = (active: boolean) => (
    <Chip size="small" label={t(active ? "platformUsers.active" : "platformUsers.blocked")} color={active ? "success" : "error"} variant={active ? "outlined" : "filled"} />
  );

  return (
    <Stack spacing={2.5} sx={{ width: "100%", maxWidth: { xs: "calc(100vw - 48px)", md: "min(1180px, calc(100vw - 260px - 48px))" }, minWidth: 0 }}>
      <Box>
        <Typography variant="h5" fontWeight={700}>
          {t("platformUsers.title")}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {t("platformUsers.subtitle")}
        </Typography>
      </Box>

      <Paper elevation={0} sx={{ p: 2, border: "1px solid", borderColor: "divider" }}>
        <Stack direction={{ xs: "column", md: "row" }} spacing={2} alignItems={{ md: "center" }}>
          <TextField select size="small" label={t("platformUsers.company")} value={companyFilter} onChange={(e) => setCompanyFilter(e.target.value === "all" ? "all" : Number(e.target.value))} sx={{ minWidth: 260 }}>
            <MenuItem value="all">{t("platformUsers.allCompanies")}</MenuItem>
            {companies.map((c) => (
              <MenuItem key={c.id} value={c.id}>
                {c.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField select size="small" label={t("platformUsers.status")} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)} sx={{ minWidth: 150 }}>
            <MenuItem value="all">{t("platformUsers.statusAll")}</MenuItem>
            <MenuItem value="active">{t("platformUsers.statusActive")}</MenuItem>
            <MenuItem value="blocked">{t("platformUsers.statusBlocked")}</MenuItem>
          </TextField>
          <TextField size="small" label={t("platformUsers.search")} value={query} onChange={(e) => setQuery(e.target.value)} sx={{ flex: 1, minWidth: 200 }} />
          <Typography variant="body2" color="text.secondary" fontWeight={700} sx={{ whiteSpace: "nowrap" }}>
            {t("platformUsers.count", { n: filtered.length })}
          </Typography>
        </Stack>

        <Box sx={{ mt: 2, p: 1.5, borderRadius: 1, bgcolor: "action.hover" }}>
          <Typography fontWeight={700} sx={{ mb: 0.5 }}>
            {t("platformUsers.bulkTitle", { scope: scopeName })}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.25 }}>
            {t("platformUsers.bulkHint")}
          </Typography>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Button variant="contained" color="error" startIcon={<BlockOutlinedIcon />} disabled={!users} onClick={() => setBulk("block")}>
              {t("platformUsers.blockAll")}
            </Button>
            <Button variant="outlined" color="success" startIcon={<LockOpenOutlinedIcon />} disabled={!users} onClick={() => setBulk("unblock")}>
              {t("platformUsers.unblockAll")}
            </Button>
            <Button variant="contained" color="warning" startIcon={<LockResetOutlinedIcon />} disabled={!users} onClick={() => { setReplace(false); setPassword("123456"); setBulk("reset"); }}>
              {t("platformUsers.forceReset")}
            </Button>
          </Stack>
        </Box>
      </Paper>

      {notice && (
        <Alert severity={notice.severity} onClose={() => setNotice(null)}>
          {notice.text}
        </Alert>
      )}
      {error && <Alert severity="error">{t("platformUsers.loadFailed")}</Alert>}
      {!users && !error && <LinearProgress />}
      {users && filtered.length === 0 && <Alert severity="info">{t("platformUsers.none")}</Alert>}

      {groups.map(([name, rows]) => {
        const blocked = rows.filter((u) => !u.is_active).length;
        return (
          <Accordion key={name} defaultExpanded={companyFilter !== "all" || groups.length === 1 || query.trim() !== ""} disableGutters elevation={0} sx={{ border: "1px solid", borderColor: "divider", "&:before": { display: "none" } }}>
            <AccordionSummary expandIcon={<ExpandMoreIcon />}>
              <Stack direction="row" spacing={2} alignItems="center" sx={{ width: "100%", pr: 1 }}>
                <Typography fontWeight={800}>{name}</Typography>
                <Chip size="small" label={t("platformUsers.count", { n: rows.length })} />
                <Typography variant="body2" color={blocked ? "error.main" : "text.secondary"}>
                  {t("platformUsers.countIn", { active: rows.length - blocked, blocked })}
                </Typography>
              </Stack>
            </AccordionSummary>
            <AccordionDetails sx={{ p: 0 }}>
              <TableContainer sx={{ overflowX: "auto" }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>{t("platformUsers.colPerson")}</TableCell>
                      <TableCell>{t("platformUsers.colLogin")}</TableCell>
                      <TableCell>{t("platformUsers.colRole")}</TableCell>
                      <TableCell>{t("platformUsers.colDepartment")}</TableCell>
                      <TableCell>{t("platformUsers.colEmail")}</TableCell>
                      <TableCell>{t("platformUsers.colStatus")}</TableCell>
                      <TableCell>{t("platformUsers.colLastLogin")}</TableCell>
                      <TableCell />
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {rows.map((u) => (
                      <TableRow key={u.id} hover onClick={() => openProfile(u.id)} sx={{ opacity: u.is_active ? 1 : 0.6, cursor: "pointer" }}>
                        <TableCell>
                          <Stack direction="row" spacing={1.25} alignItems="center">
                            <Avatar src={u.avatar ?? undefined} sx={{ width: 30, height: 30, fontSize: 13 }}>
                              {(u.full_name || u.login).slice(0, 1)}
                            </Avatar>
                            <Box sx={{ minWidth: 0 }}>
                              <Typography fontSize={14} fontWeight={700} noWrap>
                                {u.full_name || u.login}
                              </Typography>
                              <Typography variant="caption" color="text.secondary" noWrap component="div">
                                {u.position}
                              </Typography>
                            </Box>
                          </Stack>
                        </TableCell>
                        <TableCell>
                          <Stack direction="row" spacing={0.5} alignItems="center">
                            <Typography fontFamily="monospace" fontWeight={700} fontSize={14}>
                              {u.login || "—"}
                            </Typography>
                            {u.login && (
                              <Tooltip title={t(copied === u.id ? "platformUsers.copied" : "platformUsers.copy")}>
                                <IconButton size="small" onClick={(e) => { e.stopPropagation(); copyLogin(u); }}>
                                  <ContentCopyOutlinedIcon sx={{ fontSize: 15 }} />
                                </IconButton>
                              </Tooltip>
                            )}
                          </Stack>
                        </TableCell>
                        <TableCell>{u.role_display}</TableCell>
                        <TableCell>{u.department_name ?? "—"}</TableCell>
                        <TableCell sx={{ maxWidth: 200, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={u.email}>{u.email}</TableCell>
                        <TableCell>
                          <Stack direction="row" spacing={0.5} alignItems="center">
                            {statusChip(u.is_active)}
                            {u.must_change_password && (
                              <Tooltip title={t("platformUsers.mustChange")}>
                                <LockResetOutlinedIcon fontSize="small" color="warning" />
                              </Tooltip>
                            )}
                          </Stack>
                        </TableCell>
                        <TableCell sx={{ whiteSpace: "nowrap" }}>{fmtDate(u.last_login, true) ?? t("platformUsers.never")}</TableCell>
                        <TableCell align="right">
                          <Tooltip title={t("platformUsers.viewProfile")}>
                            <IconButton size="small" color="primary" onClick={(e) => { e.stopPropagation(); openProfile(u.id); }}>
                              <VisibilityOutlinedIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          <Tooltip title={t("platformUsers.resetOne")}>
                            <IconButton size="small" color="warning" onClick={(e) => { e.stopPropagation(); setRowError(null); setRowAction({ kind: "reset", user: u }); }}>
                              <LockResetOutlinedIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          <Tooltip title={t("platformUsers.deleteOne")}>
                            <IconButton size="small" color="error" onClick={(e) => { e.stopPropagation(); setRowError(null); setRowAction({ kind: "delete", user: u }); }}>
                              <DeleteOutlineIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </AccordionDetails>
          </Accordion>
        );
      })}

      <Dialog open={rowAction !== null} onClose={() => !rowBusy && setRowAction(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{t(rowAction?.kind === "delete" ? "platformUsers.deleteOne" : "platformUsers.resetOne")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2}>
            <Typography>
              {t(rowAction?.kind === "delete" ? "platformUsers.deleteConfirm" : "platformUsers.resetConfirm", {
                name: rowAction?.user.full_name || rowAction?.user.login,
                login: rowAction?.user.login,
                company: rowAction?.user.company_name ?? "—",
              })}
            </Typography>
            {rowAction?.kind === "delete" && <Alert severity="warning">{t("platformUsers.deleteWarning")}</Alert>}
            {rowError && <Alert severity="error">{rowError}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRowAction(null)} disabled={rowBusy}>{t("common.cancel")}</Button>
          <Button variant="contained" color={rowAction?.kind === "delete" ? "error" : "warning"} onClick={runRowAction} disabled={rowBusy}>
            {t(rowAction?.kind === "delete" ? "platformUsers.deleteOne" : "platformUsers.resetOne")}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={bulk !== null} onClose={() => !running && setBulk(null)} maxWidth="sm" fullWidth>
        <DialogTitle>
          {bulk === "block"
            ? t("platformUsers.confirmBlockTitle", { n: bulkCount })
            : bulk === "unblock"
              ? t("platformUsers.confirmUnblockTitle", { n: bulkCount })
              : t("platformUsers.confirmResetTitle", { n: bulkCount })}
        </DialogTitle>
        <DialogContent>
          <DialogContentText>
            {t(bulk === "block" ? "platformUsers.confirmBlock" : bulk === "unblock" ? "platformUsers.confirmUnblock" : "platformUsers.confirmReset", { scope: scopeName })}
          </DialogContentText>
          {bulk === "reset" && (
            <Stack spacing={1.5} sx={{ mt: 2 }}>
              <FormControlLabel control={<Checkbox checked={replace} onChange={(e) => setReplace(e.target.checked)} />} label={t("platformUsers.replacePassword")} />
              {replace && (
                <TextField
                  size="small"
                  label={t("platformUsers.newPassword")}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  error={passwordInvalid}
                  helperText={passwordInvalid ? t("platformUsers.passwordTooShort") : " "}
                  sx={{ maxWidth: 280 }}
                />
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setBulk(null)} disabled={running}>
            {t("platformUsers.cancel")}
          </Button>
          <Button variant="contained" color={bulk === "unblock" ? "success" : bulk === "reset" ? "warning" : "error"} onClick={runBulk} disabled={running || bulkCount === 0 || passwordInvalid}>
            {t("platformUsers.confirm")}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={profile !== null} onClose={() => setProfile(null)} maxWidth="sm" fullWidth>
        {profile?.loading ? (
          <DialogContent>
            <LinearProgress />
          </DialogContent>
        ) : (
          profile && (
            <>
              <DialogTitle>
                <Stack direction="row" spacing={2} alignItems="center">
                  <Avatar src={profile.avatar ?? undefined} sx={{ width: 64, height: 64, fontSize: 26 }}>
                    {(profile.full_name || profile.generated_login || "?").slice(0, 1)}
                  </Avatar>
                  <Box>
                    <Typography variant="h6" fontWeight={800}>
                      {profile.full_name || profile.generated_login}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {profile.position}
                    </Typography>
                    <Box sx={{ mt: 0.5 }}>{statusChip(profile.is_active)}</Box>
                  </Box>
                </Stack>
              </DialogTitle>
              <DialogContent dividers>
                <Box sx={{ display: "grid", gridTemplateColumns: "180px 1fr", rowGap: 1, columnGap: 2 }}>
                  {(
                    [
                      ["fieldCompany", profile.company_name],
                      ["fieldLogin", profile.generated_login],
                      ["fieldEmail", profile.email],
                      ["fieldRole", profile.role_display],
                      ["fieldPosition", profile.position],
                      ["fieldDepartment", profile.department_name],
                      ["fieldManager", profile.manager_name ? `${profile.manager_name}${profile.manager_login ? ` (${profile.manager_login})` : ""}` : null],
                      ["fieldPhone", profile.phone],
                      ["fieldBirth", fmtDate(profile.birth_date)],
                      ["fieldCareer", fmtDate(profile.career_start_date)],
                      ["fieldHire", fmtDate(profile.hire_date)],
                      ["fieldRoleStart", fmtDate(profile.role_start_date)],
                      ["fieldJoined", fmtDate(profile.date_joined)],
                      ["fieldLastLogin", fmtDate(profile.last_login, true) ?? t("platformUsers.never")],
                      ["fieldPassword", t(profile.must_change_password ? "platformUsers.passwordMustChange" : "platformUsers.passwordOk")],
                    ] as [string, string | null][]
                  ).map(([k, v]) => (
                    <Box key={k} sx={{ display: "contents" }}>
                      <Typography variant="body2" color="text.secondary">
                        {t(`platformUsers.${k}`)}
                      </Typography>
                      <Typography variant="body2" fontWeight={600} fontFamily={k === "fieldLogin" ? "monospace" : undefined} sx={{ wordBreak: "break-word" }}>
                        {v || "—"}
                      </Typography>
                    </Box>
                  ))}
                </Box>
              </DialogContent>
              <DialogActions>
                <Button color={profile.is_active ? "error" : "success"} onClick={toggleProfile} disabled={profileBusy}>
                  {t(profile.is_active ? "platformUsers.block" : "platformUsers.unblock")}
                </Button>
                <Button variant="contained" onClick={() => setProfile(null)}>
                  {t("platformUsers.close")}
                </Button>
              </DialogActions>
            </>
          )
        )}
      </Dialog>
    </Stack>
  );
}
