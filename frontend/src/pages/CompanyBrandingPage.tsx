import CloudUploadOutlinedIcon from "@mui/icons-material/CloudUploadOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Paper,
  Stack,
  Switch,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiClient } from "@/api/client";
import type { Company, CompanyBranding } from "@/api/types";
import CompanyPickerLayout from "@/components/CompanyPickerLayout";
import { BRANDING_PLACES, DEFAULT_BRANDING, HEADER_LOGO_HEIGHT } from "@/utils/branding";

const MAX_BYTES = 2 * 1024 * 1024;
const ACCEPTED = ["image/png", "image/jpeg", "image/webp", "image/gif"];

function errorText(err: any, fallback: string): string {
  const data = err?.response?.data;
  const detail = data?.logo ?? data?.branding ?? data?.detail;
  if (Array.isArray(detail)) return detail.join(" ");
  if (typeof detail === "string") return detail;
  return fallback;
}

/** Logo d'une entreprise et les endroits où il apparaît, réglés par le super admin. */
function BrandingEditor({ companyId, onSaved }: { companyId: string; onSaved: (c: Company) => void }) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [company, setCompany] = useState<Company | null>(null);
  const [draft, setDraft] = useState<CompanyBranding>(DEFAULT_BRANDING);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [stamp, setStamp] = useState(Date.now());

  useEffect(() => {
    apiClient
      .get<Company>(`/companies/${companyId}/`)
      .then((r) => {
        setCompany(r.data);
        setDraft({ ...DEFAULT_BRANDING, ...r.data.branding });
      })
      .catch(() => setLoadError(true));
  }, [companyId]);

  function applied(c: Company, text: string) {
    setCompany(c);
    setDraft({ ...DEFAULT_BRANDING, ...c.branding });
    setStamp(Date.now());
    onSaved(c);
    setMessage({ kind: "success", text });
  }

  async function upload(file: File | undefined) {
    if (!file) return;
    setMessage(null);
    if (!ACCEPTED.includes(file.type)) {
      setMessage({ kind: "error", text: t("branding.badType", { type: file.type || file.name.split(".").pop() }) });
      return;
    }
    if (file.size > MAX_BYTES) {
      setMessage({ kind: "error", text: t("branding.tooBig", { size: (file.size / 1024 / 1024).toFixed(1) }) });
      return;
    }
    const form = new FormData();
    form.append("logo", file);
    setBusy(true);
    try {
      const r = await apiClient.post<Company>(`/companies/${companyId}/logo/`, form, { silent: true });
      applied(r.data, t("branding.uploaded"));
    } catch (err) {
      setMessage({ kind: "error", text: errorText(err, t("branding.uploadFailed")) });
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  async function remove() {
    setConfirmRemove(false);
    setBusy(true);
    setMessage(null);
    try {
      const r = await apiClient.delete<Company>(`/companies/${companyId}/logo/`, { silent: true });
      applied(r.data, t("branding.removed"));
    } catch (err) {
      setMessage({ kind: "error", text: errorText(err, t("branding.saveFailed")) });
    } finally {
      setBusy(false);
    }
  }

  async function saveSettings() {
    setBusy(true);
    setMessage(null);
    try {
      const r = await apiClient.patch<Company>(`/companies/${companyId}/`, { branding: draft }, { silent: true });
      applied(r.data, t("branding.saved"));
    } catch (err) {
      setMessage({ kind: "error", text: errorText(err, t("branding.saveFailed")) });
    } finally {
      setBusy(false);
    }
  }

  if (loadError) return <Alert severity="error" sx={{ flex: 1 }}>{t("branding.loadFailed")}</Alert>;
  if (!company) return null;
  const logo = company.logo ? `${company.logo}?v=${stamp}` : null;
  const changed = JSON.stringify(draft) !== JSON.stringify({ ...DEFAULT_BRANDING, ...company.branding });

  return (
    <Stack spacing={2.5} sx={{ flex: 1, minWidth: 0, maxWidth: 900 }}>
      <Typography variant="h6" fontWeight={700}>
        {company.name}
      </Typography>

      <Paper variant="outlined" sx={{ p: 2.5 }}>
        <Typography fontWeight={700} sx={{ mb: 1.5 }}>
          {t("branding.logoTitle")}
        </Typography>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={2.5} alignItems={{ sm: "center" }}>
          <Box
            sx={{
              width: 240,
              height: 120,
              flexShrink: 0,
              borderRadius: 2,
              border: "1px dashed",
              borderColor: "divider",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              p: 2,
              // Damier discret : montre la transparence du logo.
              backgroundColor: "#fff",
              backgroundImage: logo ? "repeating-conic-gradient(#f3f4f6 0% 25%, #fff 0% 50%)" : "none",
              backgroundSize: "16px 16px",
            }}
          >
            {logo ? (
              <Box component="img" src={logo} alt={t("branding.logoAlt", { company: company.name })} sx={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }} />
            ) : (
              <Typography variant="body2" color="text.secondary" textAlign="center">
                {t("branding.noLogo")}
              </Typography>
            )}
          </Box>
          <Stack spacing={1.25}>
            <input ref={input} type="file" accept={ACCEPTED.join(",")} hidden onChange={(e) => upload(e.target.files?.[0])} />
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Button variant="contained" startIcon={<CloudUploadOutlinedIcon />} disabled={busy} onClick={() => input.current?.click()}>
                {t(logo ? "branding.replace" : "branding.upload")}
              </Button>
              {logo && (
                <Button color="error" startIcon={<DeleteOutlineIcon />} disabled={busy} onClick={() => setConfirmRemove(true)}>
                  {t("branding.remove")}
                </Button>
              )}
            </Stack>
            <Typography variant="caption" color="text.secondary">
              {t("branding.formats")}
            </Typography>
          </Stack>
        </Stack>
      </Paper>

      <Paper variant="outlined" sx={{ p: 2.5 }}>
        <Typography fontWeight={700}>{t("branding.placesTitle")}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {t(logo ? "branding.placesHint" : "branding.placesHintNoLogo")}
        </Typography>
        <Stack divider={<Divider flexItem />}>
          {BRANDING_PLACES.map((place) => (
            <Stack key={place} sx={{ py: 1.25 }} spacing={1}>
              <FormControlLabel
                sx={{ alignItems: "flex-start", m: 0 }}
                control={
                  <Switch checked={draft[place]} onChange={(e) => setDraft((d) => ({ ...d, [place]: e.target.checked }))} sx={{ mt: -0.5 }} />
                }
                label={
                  <Box>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Typography fontWeight={600}>{t(`branding.place.${place}.label`)}</Typography>
                      {draft[place] !== DEFAULT_BRANDING[place] && <Chip size="small" variant="outlined" label={t("branding.notDefault")} />}
                    </Stack>
                    <Typography variant="body2" color="text.secondary">
                      {t(`branding.place.${place}.hint`)}
                    </Typography>
                  </Box>
                }
              />
              {place === "header" && draft.header && (
                <Stack direction="row" spacing={1.5} alignItems="center" sx={{ pl: 6.5 }} flexWrap="wrap" useFlexGap>
                  <Typography variant="body2">{t("branding.size")}</Typography>
                  <ToggleButtonGroup
                    size="small"
                    exclusive
                    value={draft.header_size}
                    onChange={(_, v) => v && setDraft((d) => ({ ...d, header_size: v }))}
                  >
                    {(["small", "medium", "large"] as const).map((s) => (
                      <ToggleButton key={s} value={s}>
                        {t(`branding.sizes.${s}`)}
                      </ToggleButton>
                    ))}
                  </ToggleButtonGroup>
                  {logo && (
                    <Box
                      sx={{ display: "flex", alignItems: "center", gap: 1.5, px: 1.5, height: 64, border: "1px solid", borderColor: "divider", borderRadius: 1.5, bgcolor: "background.paper" }}
                    >
                      <Box component="img" src={logo} alt="" sx={{ height: HEADER_LOGO_HEIGHT[draft.header_size], maxWidth: 160, objectFit: "contain" }} />
                      <Typography variant="subtitle2" fontWeight={600}>
                        {company.name}
                      </Typography>
                    </Box>
                  )}
                </Stack>
              )}
            </Stack>
          ))}
        </Stack>
        <Stack direction="row" justifyContent="flex-end" spacing={1.5} sx={{ mt: 1.5 }}>
          <Button disabled={busy || JSON.stringify(draft) === JSON.stringify(DEFAULT_BRANDING)} onClick={() => setDraft(DEFAULT_BRANDING)}>
            {t("branding.resetDefaults")}
          </Button>
          <Button variant="contained" disabled={busy || !changed} onClick={saveSettings}>
            {t("branding.save")}
          </Button>
        </Stack>
      </Paper>

      {message && <Alert severity={message.kind}>{message.text}</Alert>}

      <Dialog open={confirmRemove} onClose={() => setConfirmRemove(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t("branding.removeTitle")}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">{t("branding.removeBody", { company: company.name })}</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmRemove(false)}>{t("common.cancel")}</Button>
          <Button color="error" variant="contained" onClick={remove}>
            {t("branding.remove")}
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}

/** Rubrique super admin « Logo des entreprises ». */
export default function CompanyBrandingPage() {
  const { t } = useTranslation();
  return (
    <CompanyPickerLayout
      basePath="/branding"
      title={t("branding.sectionTitle")}
      subtitle={t("branding.sectionSubtitle")}
      pickHint={t("branding.pickCompany")}
      badge={(c) => (c.logo ? t("branding.hasLogo") : null)}
    >
      {(companyId, onSaved) => <BrandingEditor key={companyId} companyId={companyId} onSaved={onSaved} />}
    </CompanyPickerLayout>
  );
}
