import { Box, Chip, Paper, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { PsiSummary } from "@/api/types";
import {
  DIMENSION_THRESHOLDS,
  dimensionReading,
  fmtPsi,
  globalReading,
  GLOBAL_READING_COLORS,
  PSI_DIMENSIONS,
  READING_COLORS,
  type PsiDimension,
} from "@/utils/psychologicalSafety";

const NAVY = "#1F2A44";
const MIN = 1;
const MAX = 5;
const pct = (v: number) => `${((Math.min(MAX, Math.max(MIN, v)) - MIN) / (MAX - MIN)) * 100}%`;

/** Zones de lecture d'une dimension, du plus fragile au plus solide. */
const BANDS = [
  { from: MIN, to: DIMENSION_THRESHOLDS.watch, color: READING_COLORS.priority },
  { from: DIMENSION_THRESHOLDS.watch, to: DIMENSION_THRESHOLDS.consolidate, color: READING_COLORS.watch },
  { from: DIMENSION_THRESHOLDS.consolidate, to: DIMENSION_THRESHOLDS.strong, color: READING_COLORS.consolidate },
  { from: DIMENSION_THRESHOLDS.strong, to: MAX, color: READING_COLORS.strong },
];

function Delta({ now, before }: { now: number; before?: number | null }) {
  if (before == null) return null;
  const d = now - before;
  const flat = Math.abs(d) < 0.05;
  const color = flat ? "text.secondary" : d > 0 ? READING_COLORS.strong : READING_COLORS.priority;
  return (
    <Typography component="span" variant="caption" sx={{ color, fontWeight: 800, whiteSpace: "nowrap" }}>
      {flat ? "=" : d > 0 ? "▲" : "▼"} {flat ? "" : `${d > 0 ? "+" : ""}${fmtPsi(d)}`}
    </Typography>
  );
}

function Kpi({ label, value, sub, color }: { label: string; value: React.ReactNode; sub?: React.ReactNode; color?: string }) {
  return (
    <Box sx={{ flex: "1 1 170px", minWidth: 0, p: 1.75, borderRadius: 1.5, border: "1px solid", borderColor: "divider", borderTop: `4px solid ${color ?? NAVY}` }}>
      <Typography variant="caption" color="text.secondary" fontWeight={700} sx={{ textTransform: "uppercase", letterSpacing: 0.6 }}>
        {label}
      </Typography>
      <Typography sx={{ fontSize: 26, fontWeight: 800, lineHeight: 1.15, color: color ?? "text.primary", mt: 0.25 }}>{value}</Typography>
      {sub && <Box sx={{ mt: 0.25 }}>{sub}</Box>}
    </Box>
  );
}

/** Barre de positionnement : zones de lecture en fond, score en barre, campagne précédente en repère. */
function BulletRow({ dim, score, before }: { dim: PsiDimension; score: number; before?: number | null }) {
  const { t } = useTranslation();
  const reading = dimensionReading(score);
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "250px 1fr 150px" }, gap: { xs: 0.75, md: 2 }, alignItems: "center", py: 1.25, borderBottom: "1px solid", borderColor: "divider" }}>
      <Box>
        <Typography variant="body2" fontWeight={800}>{t(`psi.dimension.${dim}`)}</Typography>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", lineHeight: 1.3 }}>{t(`psi.dimensionTitle.${dim}`)}</Typography>
      </Box>
      <Box sx={{ position: "relative", height: 26 }}>
        <Box sx={{ position: "absolute", inset: 0, display: "flex", borderRadius: 1, overflow: "hidden" }}>
          {BANDS.map((b) => (
            <Box key={b.from} sx={{ width: `${((b.to - b.from) / (MAX - MIN)) * 100}%`, bgcolor: `${b.color}22` }} />
          ))}
        </Box>
        <Box sx={{ position: "absolute", left: 0, top: 7, height: 12, width: pct(score), bgcolor: READING_COLORS[reading], borderRadius: "0 3px 3px 0" }} />
        {before != null && (
          <Box title={t("psi.exec.previousMarker", { value: fmtPsi(before) })}
            sx={{ position: "absolute", left: pct(before), top: 2, bottom: 2, width: 3, ml: "-1.5px", bgcolor: NAVY, borderRadius: 1 }} />
        )}
      </Box>
      <Stack direction="row" spacing={1} alignItems="baseline" justifyContent={{ xs: "flex-start", md: "flex-end" }}>
        <Typography sx={{ fontSize: 20, fontWeight: 800 }}>{fmtPsi(score)}</Typography>
        <Delta now={score} before={before} />
        <Chip size="small" label={t(`psi.readingDim.${reading}`)} sx={{ height: 20, fontSize: 11, fontWeight: 700, bgcolor: `${READING_COLORS[reading]}22`, color: READING_COLORS[reading] }} />
      </Stack>
    </Box>
  );
}

/**
 * Synthèse Psychological Safety à la manière d'un livrable de cabinet : message
 * clé, indicateurs, barres de positionnement sur les zones de lecture, priorités
 * d'action et note de méthode.
 */
export default function PsiExecutiveView({ summary, previous, previousName, scopeName }: {
  summary: PsiSummary;
  previous: PsiSummary | null;
  previousName: string;
  scopeName: string;
}) {
  const { t } = useTranslation();
  const global = summary.global ?? 0;
  const reading = globalReading(global);
  const scoreOf = (s: PsiSummary | null, k: string) => s?.dimensions?.find((d) => d.key === k)?.score ?? null;
  const dims = PSI_DIMENSIONS.map((k) => ({ key: k, score: scoreOf(summary, k) ?? 0, before: scoreOf(previous, k) }));
  const sorted = [...dims].sort((a, b) => b.score - a.score);
  const best = sorted[0];
  const worst = sorted[sorted.length - 1];
  const participation = summary.headcount ? Math.round((summary.respondents / summary.headcount) * 100) : 0;
  const priorities = dims.filter((d) => dimensionReading(d.score) === "priority" || dimensionReading(d.score) === "watch").sort((a, b) => a.score - b.score);
  const actions = (priorities.length ? priorities : [worst]).slice(0, 2);

  return (
    <Paper variant="outlined" sx={{ overflow: "hidden" }}>
      {/* Message clé : la conclusion d'abord, comme le titre d'une planche de cabinet. */}
      <Box sx={{ px: { xs: 2, md: 3 }, py: 2, bgcolor: NAVY, color: "#fff" }}>
        <Typography variant="caption" sx={{ opacity: 0.75, fontWeight: 700, letterSpacing: 0.8, textTransform: "uppercase" }}>
          {t("psi.exec.kicker", { scope: scopeName })}
        </Typography>
        <Typography sx={{ fontSize: { xs: 17, md: 20 }, fontWeight: 800, lineHeight: 1.3, mt: 0.5 }}>
          {t("psi.exec.headline", {
            reading: t(`psi.readingGlobal.${reading}`),
            score: fmtPsi(global),
            best: t(`psi.dimension.${best.key}`),
            worst: t(`psi.dimension.${worst.key}`),
          })}
        </Typography>
      </Box>

      <Stack spacing={2.5} sx={{ p: { xs: 2, md: 3 } }}>
        <Stack direction="row" flexWrap="wrap" useFlexGap gap={1.5}>
          <Kpi label={t("psi.exec.kpiGlobal")} value={fmtPsi(global)} color={GLOBAL_READING_COLORS[reading]}
            sub={<Stack direction="row" spacing={1} alignItems="center"><Typography variant="caption" fontWeight={700} sx={{ color: GLOBAL_READING_COLORS[reading] }}>{t(`psi.exec.globalShort.${reading}`)}</Typography><Delta now={global} before={previous?.global} /></Stack>} />
          <Kpi label={t("psi.exec.kpiParticipation")} value={`${participation} %`}
            sub={<Typography variant="caption" color="text.secondary">{t("psi.exec.respondents", { n: summary.respondents, total: summary.headcount })}</Typography>} />
          <Kpi label={t("psi.exec.kpiBest")} value={fmtPsi(best.score)} color={READING_COLORS[dimensionReading(best.score)]}
            sub={<Typography variant="caption" fontWeight={700}>{t(`psi.dimension.${best.key}`)}</Typography>} />
          <Kpi label={t("psi.exec.kpiWorst")} value={fmtPsi(worst.score)} color={READING_COLORS[dimensionReading(worst.score)]}
            sub={<Typography variant="caption" fontWeight={700}>{t(`psi.dimension.${worst.key}`)}</Typography>} />
        </Stack>

        <Box>
          <Stack direction="row" justifyContent="space-between" alignItems="flex-end" flexWrap="wrap" gap={1} sx={{ mb: 0.5 }}>
            <Typography variant="subtitle2" fontWeight={800}>{t("psi.exec.dimensionsTitle")}</Typography>
            <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
              {(["priority", "watch", "consolidate", "strong"] as const).map((r) => (
                <Stack key={r} direction="row" spacing={0.5} alignItems="center">
                  <Box sx={{ width: 10, height: 10, borderRadius: 0.5, bgcolor: READING_COLORS[r] }} />
                  <Typography variant="caption">{t(`psi.readingDim.${r}`)}</Typography>
                </Stack>
              ))}
              {previous && (
                <Stack direction="row" spacing={0.5} alignItems="center">
                  <Box sx={{ width: 3, height: 12, bgcolor: NAVY, borderRadius: 1 }} />
                  <Typography variant="caption">{previousName}</Typography>
                </Stack>
              )}
            </Stack>
          </Stack>
          <Box sx={{ display: { xs: "none", md: "grid" }, gridTemplateColumns: "250px 1fr 150px", gap: 2 }}>
            <span />
            <Stack direction="row" justifyContent="space-between">
              {[1, 2, 3, 4, 5].map((n) => <Typography key={n} variant="caption" color="text.secondary">{n}</Typography>)}
            </Stack>
            <span />
          </Box>
          {dims.map((d) => <BulletRow key={d.key} dim={d.key} score={d.score} before={d.before} />)}
        </Box>

        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" }, gap: 2 }}>
          <Box sx={{ p: 2, borderRadius: 1.5, bgcolor: `${READING_COLORS.strong}12`, borderLeft: `4px solid ${READING_COLORS.strong}` }}>
            <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 0.5 }}>{t("psi.exec.leverTitle")}</Typography>
            <Typography variant="body2">{t(`psi.exec.lever.${best.key}`)}</Typography>
          </Box>
          <Box sx={{ p: 2, borderRadius: 1.5, bgcolor: `${READING_COLORS.priority}10`, borderLeft: `4px solid ${READING_COLORS.priority}` }}>
            <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 0.5 }}>{t("psi.exec.actionsTitle")}</Typography>
            <Stack component="ol" spacing={0.5} sx={{ m: 0, pl: 2.5 }}>
              {actions.map((a) => (
                <Typography key={a.key} component="li" variant="body2">
                  <b>{t(`psi.dimension.${a.key}`)} ({fmtPsi(a.score)})</b> — {t(`psi.exec.action.${a.key}`)}
                </Typography>
              ))}
            </Stack>
          </Box>
        </Box>

        <Typography variant="caption" color="text.secondary">
          {t("psi.exec.method", { min: summary.min_respondents })}
        </Typography>
      </Stack>
    </Paper>
  );
}
