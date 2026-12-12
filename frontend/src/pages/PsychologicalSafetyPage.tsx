import { Alert, Box, Button, FormControlLabel, MenuItem, Paper, Radio, RadioGroup, Stack, Tab, Tabs, TextField, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiClient } from "@/api/client";
import { useAppSelector } from "@/app/hooks";
import { useUnsavedChanges } from "@/app/unsavedChanges";
import DraftBanner from "@/components/sessions/DraftBanner";
import { useDraft } from "@/utils/drafts";
import type { EvaluationCampaign, Paginated, PsiResponse, PsiScope } from "@/api/types";
import { PSI_DIMENSIONS } from "@/utils/psychologicalSafety";

/** Questionnaire PSI d'un collaborateur : 12 affirmations notées de 1 à 5, sur
 * sa propre équipe et, séparément, sur son organisation — une réponse par
 * campagne et par portée. Qui n'est rattaché à aucune direction ne répond que
 * sur l'organisation. Anonyme : seule la moyenne est lue par l'encadrement. */
export default function PsychologicalSafetyPage({ onSaved }: { onSaved?: () => void } = {}) {
  const { t } = useTranslation();
  const { user } = useAppSelector((s) => s.auth);
  const [campaigns, setCampaigns] = useState<EvaluationCampaign[]>([]);
  const [campaignId, setCampaignId] = useState<number | "">("");
  const [responses, setResponses] = useState<PsiResponse[]>([]);
  const [scores, setScores] = useState<(number | null)[]>(Array(12).fill(null));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showMissing, setShowMissing] = useState(false);
  const [tab, setTab] = useState(0);
  const hasTeam = !!user?.department;
  const [scope, setScope] = useState<PsiScope>(hasTeam ? "TEAM" : "ORGANISATION");
  const org = scope === "ORGANISATION";

  useEffect(() => {
    Promise.all([
      apiClient.get<Paginated<EvaluationCampaign>>("/evaluation-campaigns/", { params: { page_size: 200 } }),
      apiClient.get<Paginated<PsiResponse>>("/psychological-safety-responses/", { params: { page_size: 200 } }),
    ])
      .then(([c, r]) => {
        const sorted = [...c.data.results].sort((a, b) => b.start_date.localeCompare(a.start_date));
        setCampaigns(sorted);
        setResponses(r.data.results);
        const open = sorted.find((x) => !x.is_closed) ?? sorted[0];
        setCampaignId(open?.id ?? "");
      })
      .catch(() => setError(t("psi.loadFailed")));
  }, [t]);

  const existing = useMemo(() => responses.find((r) => r.campaign === campaignId && r.scope === scope) ?? null, [responses, campaignId, scope]);
  const campaign = campaigns.find((c) => c.id === campaignId) ?? null;
  const readOnly = !!campaign?.is_closed;

  // Brouillon : une session qui expire pendant le questionnaire ne perd rien.
  const draft = useDraft(user?.id, campaign && !readOnly ? `psi:${campaign.id}:${scope}` : null, scores, dirty, (v) => {
    setScores(v);
    setDirty(true);
  });

  useEffect(() => {
    setScores(existing ? [...existing.scores] : Array(12).fill(null));
    setDirty(false);
    setSaved(false);
    setShowMissing(false);
  }, [existing, campaignId, scope]);

  const missing = scores.filter((s) => s === null).length;

  async function handleSave() {
    setError(null);
    if (campaignId === "") return;
    if (missing > 0) {
      setShowMissing(true);
      // Ouvre la première rubrique incomplète : l'oubli est sous les yeux.
      const firstGap = PSI_DIMENSIONS.findIndex((_, d) => scores.slice(d * 3, d * 3 + 3).some((x) => x === null));
      if (firstGap >= 0) setTab(firstGap);
      return;
    }
    setSaving(true);
    try {
      const body = { campaign: campaignId, scope, scores };
      const r = existing
        ? await apiClient.put<PsiResponse>(`/psychological-safety-responses/${existing.id}/`, body)
        : await apiClient.post<PsiResponse>("/psychological-safety-responses/", body);
      setResponses((prev) => [r.data, ...prev.filter((x) => x.id !== r.data.id)]);
      setSaved(true);
      setDirty(false);
      draft.clear();
      onSaved?.();
    } catch (err: any) {
      const d = err?.response?.data;
      const detail = d && typeof d === "object" ? Object.values(d).flat().join(" ") : "";
      setError(detail || t("psi.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  useUnsavedChanges(dirty, handleSave);

  return (
    <Stack spacing={2.5} maxWidth={980}>
      <Typography variant="h5" fontWeight={700}>
        {t("psi.title")}
      </Typography>
      <Typography variant="body2" sx={{ fontStyle: "italic" }}>
        « {t("psi.quote")} »
      </Typography>

      <Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap" useFlexGap>
        <TextField
          select
          size="small"
          label={t("psi.campaign")}
          value={campaignId}
          onChange={(e) => setCampaignId(Number(e.target.value))}
          sx={{ width: 280 }}
        >
          {campaigns.map((c) => (
            <MenuItem key={c.id} value={c.id}>
              {c.name}
            </MenuItem>
          ))}
        </TextField>
        {/* Sans direction, seule l'organisation peut être notée : pas de choix à offrir. */}
        {hasTeam && (
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography variant="body2" color="text.secondary">
              {t("psi.scope.label")}
            </Typography>
            <ToggleButtonGroup size="small" exclusive color="primary" value={scope} onChange={(_, v) => v && setScope(v)}>
              <ToggleButton value="TEAM" sx={{ fontWeight: 700, textTransform: "none" }}>
                {t("psi.scope.team")}
              </ToggleButton>
              <ToggleButton value="ORGANISATION" sx={{ fontWeight: 700, textTransform: "none" }}>
                {t("psi.scope.organisation")}
              </ToggleButton>
            </ToggleButtonGroup>
          </Stack>
        )}
      </Stack>

      <Typography fontWeight={700}>{t(org ? "psi.questionOrg" : "psi.question")}</Typography>
      <Typography variant="caption" color="text.secondary">
        {t("psi.scale")}
      </Typography>
      {readOnly && <Alert severity="info">{t("psi.closed")}</Alert>}
      <DraftBanner draft={draft} />

      <Paper elevation={0} sx={{ border: "1px solid", borderColor: "divider", overflow: "hidden" }}>
        <Tabs
          value={tab}
          onChange={(_, v) => setTab(v)}
          variant="scrollable"
          scrollButtons="auto"
          sx={{ borderBottom: "1px solid", borderColor: "divider", px: 1 }}
        >
          {PSI_DIMENSIONS.map((dim, d) => {
            const answered = scores.slice(d * 3, d * 3 + 3).filter((x) => x !== null).length;
            return <Tab key={dim} label={`${t(`psi.dimension.${dim}`).toUpperCase()} (${answered}/3)`} />;
          })}
        </Tabs>
        {PSI_DIMENSIONS.map((dim, d) =>
          d !== tab ? null : (
            <Box key={dim}>
              <Box sx={{ bgcolor: "primary.main", color: "#fff", px: 2, py: 1 }}>
                <Typography fontWeight={800}>{t(`psi.dimensionTitle.${dim}`)}</Typography>
                <Typography variant="caption" sx={{ opacity: 0.9 }}>
                  « {t(`${org ? "psi.dimensionQuestionOrg" : "psi.dimensionQuestion"}.${dim}`)} »
                </Typography>
              </Box>
          <Stack divider={<Box sx={{ borderTop: "1px solid", borderColor: "divider" }} />}>
            {[0, 1, 2].map((k) => {
              const i = d * 3 + k;
              const unanswered = showMissing && scores[i] === null;
              return (
                <Stack
                  key={i}
                  direction={{ xs: "column", md: "row" }}
                  spacing={1}
                  alignItems={{ md: "center" }}
                  justifyContent="space-between"
                  sx={{ px: 2, py: 1, bgcolor: unanswered ? "rgba(178,63,63,0.08)" : undefined }}
                >
                  <Typography variant="body2" sx={{ flex: 1 }}>
                    <strong>{i + 1}.</strong> {t(`${org ? "psi.statementsOrg" : "psi.statements"}.${i}`)}
                  </Typography>
                  <RadioGroup
                    row
                    value={scores[i] ?? ""}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setScores((prev) => prev.map((x, j) => (j === i ? v : x)));
                      setDirty(true);
                      setSaved(false);
                    }}
                  >
                    {[1, 2, 3, 4, 5].map((v) => (
                      <FormControlLabel key={v} value={v} disabled={readOnly} control={<Radio size="small" />} label={v} labelPlacement="bottom" sx={{ mx: 0.25 }} />
                    ))}
                  </RadioGroup>
                </Stack>
              );
            })}
          </Stack>
            </Box>
          )
        )}
      </Paper>
      <Stack direction="row" justifyContent="space-between">
        <Button disabled={tab === 0} onClick={() => setTab(tab - 1)}>
          {t("psi.previous")}
        </Button>
        <Button disabled={tab === PSI_DIMENSIONS.length - 1} onClick={() => setTab(tab + 1)}>
          {t("psi.next")}
        </Button>
      </Stack>

      {showMissing && missing > 0 && <Alert severity="warning">{t("psi.incomplete", { count: missing })}</Alert>}
      {error && <Alert severity="error">{error}</Alert>}
      {saved && <Alert severity="success">{t(org ? "psi.savedOrg" : "psi.saved")}</Alert>}
      {!readOnly && (
        <Stack direction="row" justifyContent="flex-end">
          <Button variant="contained" onClick={handleSave} disabled={saving || (!dirty && !!existing)}>
            {existing ? t("psi.update") : t("psi.save")}
          </Button>
        </Stack>
      )}
    </Stack>
  );
}
