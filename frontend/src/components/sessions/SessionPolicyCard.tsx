import {
  Alert,
  Button,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiClient } from "@/api/client";

type Role = "COMPANY_ADMIN" | "MANAGER" | "MEMBER";
const ROLES: Role[] = ["COMPANY_ADMIN", "MANAGER", "MEMBER"];

interface Policy {
  platform: { idle_minutes: number; absolute_hours: number };
  idle_minutes: number | null;
  absolute_hours: number | null;
  roles: Record<Role, { idle_minutes: number | null; absolute_hours: number | null; effective_idle_minutes: number; effective_absolute_hours: number }>;
  limits: { idle_minutes: [number, number]; absolute_hours: [number, number] };
}

type Row = { idle: string; absolute: string };
type Form = { company: Row; roles: Record<Role, Row> };

const str = (v: number | null | undefined) => (v == null ? "" : String(v));

function toForm(p: Policy): Form {
  return {
    company: { idle: str(p.idle_minutes), absolute: str(p.absolute_hours) },
    roles: Object.fromEntries(ROLES.map((r) => [r, { idle: str(p.roles[r].idle_minutes), absolute: str(p.roles[r].absolute_hours) }])) as Record<Role, Row>,
  };
}

/** Politique de session d'une entreprise : inactivité tolérée et durée
 * maximale, pour toute l'entreprise et par rôle (le plus précis l'emporte).
 * Appliquée tout de suite, sessions ouvertes comprises. */
export default function SessionPolicyCard({ companyId, companyName }: { companyId: number; companyName: string }) {
  const { t } = useTranslation();
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [serverErrors, setServerErrors] = useState<string[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setPolicy(null);
    setForm(null);
    setFieldErrors({});
    setServerErrors([]);
    setSaved(false);
    setLoadFailed(false);
    apiClient
      .get<Policy>("/admin/sessions/policy/", { params: { company: companyId }, silent: true })
      .then((r) => {
        setPolicy(r.data);
        setForm(toForm(r.data));
      })
      .catch(() => setLoadFailed(true));
  }, [companyId]);

  if (loadFailed) return <Alert severity="error">{t("sessions.policy.loadFailed")}</Alert>;
  if (!policy || !form) return null;

  const [iLo, iHi] = policy.limits.idle_minutes;
  const [aLo, aHi] = policy.limits.absolute_hours;

  function edit(path: string, _value: string, apply: (f: Form) => Form) {
    setForm((f) => (f ? apply(f) : f));
    setFieldErrors((e) => {
      const next = { ...e };
      delete next[path];
      return next;
    });
    setServerErrors([]);
    setSaved(false);
  }

  /** Contrôle local : entiers dans les bornes, et inactivité ≤ durée maximale
   * sur les valeurs effectives (rôle, sinon entreprise, sinon plateforme). */
  function validate(f: Form) {
    const errors: Record<string, string> = {};
    const parse = (raw: string, lo: number, hi: number, key: string, unit: "minutes" | "hours") => {
      const v = raw.trim();
      if (v === "") return null;
      const n = Number(v);
      if (!Number.isInteger(n) || n < lo || n > hi) {
        errors[key] = t(unit === "minutes" ? "sessions.policy.idleRange" : "sessions.policy.absoluteRange", { min: lo, max: hi });
        return null;
      }
      return n;
    };
    const cIdle = parse(f.company.idle, iLo, iHi, "company.idle", "minutes");
    const cAbs = parse(f.company.absolute, aLo, aHi, "company.absolute", "hours");
    const roles: Partial<Record<Role, { idle_minutes: number | null; absolute_hours: number | null }>> = {};
    for (const r of ROLES) {
      const idle = parse(f.roles[r].idle, iLo, iHi, `${r}.idle`, "minutes");
      const abs = parse(f.roles[r].absolute, aLo, aHi, `${r}.absolute`, "hours");
      roles[r] = { idle_minutes: idle, absolute_hours: abs };
      const effIdle = idle ?? cIdle ?? policy!.platform.idle_minutes;
      const effAbs = abs ?? cAbs ?? policy!.platform.absolute_hours;
      if (!errors[`${r}.idle`] && !errors[`${r}.absolute`] && effIdle > effAbs * 60) {
        errors[`${r}.idle`] = t("sessions.policy.idleOverAbsolute", { idle: effIdle, absolute: effAbs });
      }
    }
    return { errors, body: { company: companyId, idle_minutes: cIdle, absolute_hours: cAbs, roles } };
  }

  async function save() {
    if (!form) return;
    const { errors, body } = validate(form);
    setFieldErrors(errors);
    if (Object.keys(errors).length) return;
    setSaving(true);
    setServerErrors([]);
    try {
      const { data } = await apiClient.post<Policy>("/admin/sessions/policy/", body, { silent: true });
      setPolicy(data);
      setForm(toForm(data));
      setSaved(true);
    } catch (err: any) {
      const d = err?.response?.data;
      setServerErrors(Array.isArray(d?.errors) ? d.errors : [typeof d?.detail === "string" ? d.detail : t("sessions.actionFailed")]);
    } finally {
      setSaving(false);
    }
  }

  const field = (key: string, value: string, placeholder: string, onChange: (v: string) => void, label: string) => (
    <TextField
      size="small"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      inputProps={{ inputMode: "numeric", "aria-label": label }}
      error={Boolean(fieldErrors[key])}
      helperText={fieldErrors[key] ?? " "}
      sx={{ width: 150 }}
    />
  );

  const companyIdlePh = form.company.idle || String(policy.platform.idle_minutes);
  const companyAbsPh = form.company.absolute || String(policy.platform.absolute_hours);

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography variant="subtitle2" fontWeight={700}>
        {t("sessions.policy.title")} — {companyName}
      </Typography>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
        {t("sessions.policy.help", { idle: policy.platform.idle_minutes, absolute: policy.platform.absolute_hours })}
      </Typography>
      <Table size="small" sx={{ "& td, & th": { borderBottom: "none", py: 0.5 } }}>
        <TableHead>
          <TableRow>
            <TableCell />
            <TableCell>{t("sessions.policy.idle")}</TableCell>
            <TableCell>{t("sessions.policy.absolute")}</TableCell>
            <TableCell>{t("sessions.policy.effective")}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          <TableRow>
            <TableCell sx={{ fontWeight: 700 }}>{t("sessions.policy.wholeCompany")}</TableCell>
            <TableCell>
              {field("company.idle", form.company.idle, String(policy.platform.idle_minutes), (v) => edit("company.idle", v, (f) => ({ ...f, company: { ...f.company, idle: v } })), t("sessions.policy.idle"))}
            </TableCell>
            <TableCell>
              {field("company.absolute", form.company.absolute, String(policy.platform.absolute_hours), (v) => edit("company.absolute", v, (f) => ({ ...f, company: { ...f.company, absolute: v } })), t("sessions.policy.absolute"))}
            </TableCell>
            <TableCell />
          </TableRow>
          {ROLES.map((r) => (
            <TableRow key={r}>
              <TableCell>{t(`sessions.policy.role.${r}`)}</TableCell>
              <TableCell>
                {field(`${r}.idle`, form.roles[r].idle, companyIdlePh, (v) => edit(`${r}.idle`, v, (f) => ({ ...f, roles: { ...f.roles, [r]: { ...f.roles[r], idle: v } } })), `${t(`sessions.policy.role.${r}`)} — ${t("sessions.policy.idle")}`)}
              </TableCell>
              <TableCell>
                {field(`${r}.absolute`, form.roles[r].absolute, companyAbsPh, (v) => edit(`${r}.absolute`, v, (f) => ({ ...f, roles: { ...f.roles, [r]: { ...f.roles[r], absolute: v } } })), `${t(`sessions.policy.role.${r}`)} — ${t("sessions.policy.absolute")}`)}
              </TableCell>
              <TableCell sx={{ color: "text.secondary", whiteSpace: "nowrap", verticalAlign: "top", pt: 1.5 }}>
                {t("sessions.policy.effectiveValue", { idle: policy.roles[r].effective_idle_minutes, absolute: policy.roles[r].effective_absolute_hours })}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {serverErrors.length > 0 && (
        <Alert severity="error" sx={{ mt: 1 }}>
          {serverErrors.map((e) => (
            <div key={e}>{e}</div>
          ))}
        </Alert>
      )}
      <Stack direction="row" spacing={2} alignItems="center" sx={{ mt: 1 }}>
        <Button variant="contained" onClick={save} disabled={saving}>
          {t("sessions.policy.save")}
        </Button>
        {saved && (
          <Typography variant="body2" color="success.main">
            {t("sessions.policy.saved")}
          </Typography>
        )}
      </Stack>
    </Paper>
  );
}
