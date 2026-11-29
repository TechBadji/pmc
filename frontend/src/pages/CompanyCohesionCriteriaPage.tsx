import RestartAltOutlinedIcon from "@mui/icons-material/RestartAltOutlined";
import { Alert, Box, Button, Chip, IconButton, Paper, Stack, TextField, Tooltip, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { apiClient } from "@/api/client";
import type { Company } from "@/api/types";
import PageHeader from "@/components/layout/PageHeader";
import { useDefaultCohesionCriteria } from "@/utils/cohesionCriteria";

const COUNT = 10;
const MIN_LENGTH = 10;
const MAX_LENGTH = 500;

/** Critères de cohésion d'une entreprise, réglés par le super admin : chacun
 *  des dix peut être réécrit ; un champ vide garde le texte par défaut.
 *  Les notes déjà saisies sont rattachées au numéro du critère, pas à son
 *  libellé : réécrire un critère en cours de campagne ne les perd pas. */
export default function CompanyCohesionCriteriaPage() {
  const { companyId } = useParams();
  return <CohesionCriteriaEditor companyId={companyId ?? ""} />;
}

/** L'éditeur seul : utilisé par la rubrique « Critères de cohésion » du super
 *  admin (`embedded`, à droite de la liste des entreprises) et par l'accès
 *  direct depuis la liste des entreprises. */
export function CohesionCriteriaEditor({
  companyId,
  embedded = false,
  onSaved,
}: {
  companyId: string | number;
  embedded?: boolean;
  onSaved?: (company: Company) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const defaults = useDefaultCohesionCriteria();
  const [company, setCompany] = useState<Company | null>(null);
  const [draft, setDraft] = useState<string[]>(Array(COUNT).fill(""));
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  const toDraft = (list?: string[]) => Array.from({ length: COUNT }, (_, i) => list?.[i] ?? "");

  useEffect(() => {
    setCompany(null);
    setSaved(false);
    setErrors([]);
    setLoadError(false);
    apiClient
      .get<Company>(`/companies/${companyId}/`)
      .then((r) => {
        setCompany(r.data);
        setDraft(toDraft(r.data.cohesion_criteria));
      })
      .catch(() => setLoadError(true));
  }, [companyId]);

  function update(i: number, value: string) {
    setSaved(false);
    setDraft((d) => d.map((v, j) => (j === i ? value : v)));
  }

  function check(values: string[]): string[] {
    const issues: string[] = [];
    const seen = new Map<string, number>();
    values.forEach((raw, i) => {
      const text = raw.trim().replace(/\s+/g, " ");
      const n = i + 1;
      if (!text) return;
      if (text.length < MIN_LENGTH) issues.push(t("cohesionCriteriaAdmin.tooShort", { n, min: MIN_LENGTH }));
      if (text.length > MAX_LENGTH) issues.push(t("cohesionCriteriaAdmin.tooLong", { n, max: MAX_LENGTH, length: text.length }));
      const key = text.toLowerCase();
      if (seen.has(key)) issues.push(t("cohesionCriteriaAdmin.duplicate", { n, other: seen.get(key) }));
      else seen.set(key, n);
    });
    return issues;
  }

  async function save(values: string[]) {
    setSaved(false);
    const issues = check(values);
    setErrors(issues);
    if (issues.length) return;
    setSaving(true);
    try {
      const payload = values.some((v) => v.trim()) ? values.map((v) => v.trim()) : [];
      const r = await apiClient.patch<Company>(`/companies/${companyId}/`, { cohesion_criteria: payload }, { silent: true });
      setCompany(r.data);
      setDraft(toDraft(r.data.cohesion_criteria));
      setSaved(true);
      onSaved?.(r.data);
    } catch (err: any) {
      const detail = err?.response?.data?.cohesion_criteria;
      setErrors([Array.isArray(detail) ? detail.join(" ") : t("cohesionCriteriaAdmin.saveFailed")]);
    } finally {
      setSaving(false);
    }
  }

  const customCount = draft.filter((v) => v.trim()).length;

  return (
    <Stack spacing={2.5} maxWidth={1000} sx={{ minWidth: 0, flex: 1 }}>
      {embedded ? (
        <Typography variant="h6" fontWeight={700}>
          {company?.name ?? ""}
        </Typography>
      ) : (
        <PageHeader
          title={t("cohesionCriteriaAdmin.title", { company: company?.name ?? "" })}
          subtitle={t("cohesionCriteriaAdmin.subtitle")}
        />
      )}
      {loadError && <Alert severity="error">{t("cohesionCriteriaAdmin.loadFailed")}</Alert>}
      <Alert severity="info">{t("cohesionCriteriaAdmin.help", { company: "{{company}}" })}</Alert>
      {company && (
        <>
          <Typography variant="body2" color="text.secondary">
            {t("cohesionCriteriaAdmin.summary", { count: customCount, total: COUNT })}
          </Typography>
          <Stack spacing={1.5}>
            {defaults.map((byDefault, i) => {
              const custom = draft[i].trim() !== "";
              return (
                <Paper key={i} variant="outlined" sx={{ p: 2 }}>
                  <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1} sx={{ mb: 1 }}>
                    <Stack direction="row" alignItems="center" gap={1}>
                      <Typography fontWeight={700}>{t("cohesionCriteriaAdmin.criterion", { n: i + 1 })}</Typography>
                      <Chip
                        size="small"
                        color={custom ? "primary" : "default"}
                        label={t(custom ? "cohesionCriteriaAdmin.custom" : "cohesionCriteriaAdmin.default")}
                      />
                    </Stack>
                    <Tooltip title={t("cohesionCriteriaAdmin.resetOne")}>
                      <span>
                        <IconButton size="small" disabled={!custom} onClick={() => update(i, "")}>
                          <RestartAltOutlinedIcon fontSize="small" />
                        </IconButton>
                      </span>
                    </Tooltip>
                  </Stack>
                  <TextField
                    fullWidth
                    multiline
                    minRows={1}
                    value={draft[i]}
                    placeholder={byDefault}
                    onChange={(e) => update(i, e.target.value)}
                    inputProps={{ maxLength: MAX_LENGTH + 50 }}
                    helperText={
                      custom ? (
                        <>
                          {t("cohesionCriteriaAdmin.defaultWas")} <i>{byDefault}</i>
                        </>
                      ) : (
                        t("cohesionCriteriaAdmin.emptyKeepsDefault")
                      )
                    }
                  />
                  {!custom && (
                    <Box sx={{ mt: 1 }}>
                      <Button size="small" onClick={() => update(i, byDefault)}>
                        {t("cohesionCriteriaAdmin.startFromDefault")}
                      </Button>
                    </Box>
                  )}
                </Paper>
              );
            })}
          </Stack>
          {errors.length > 0 && (
            <Alert severity="error">
              {errors.map((e) => (
                <div key={e}>{e}</div>
              ))}
            </Alert>
          )}
          {saved && <Alert severity="success">{t("cohesionCriteriaAdmin.saved")}</Alert>}
          <Stack direction="row" justifyContent="flex-end" spacing={1.5} flexWrap="wrap">
            {!embedded && <Button onClick={() => navigate("/companies")}>{t("cohesionCriteriaAdmin.back")}</Button>}
            <Button
              color="warning"
              disabled={saving || customCount === 0}
              onClick={() => {
                const empty = Array(COUNT).fill("");
                setDraft(empty);
                save(empty);
              }}
            >
              {t("cohesionCriteriaAdmin.resetAll")}
            </Button>
            <Button variant="contained" onClick={() => save(draft)} disabled={saving}>
              {t("cohesionCriteriaAdmin.save")}
            </Button>
          </Stack>
        </>
      )}
    </Stack>
  );
}
