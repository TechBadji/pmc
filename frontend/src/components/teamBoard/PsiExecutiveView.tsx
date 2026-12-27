import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import { Box, Chip, Divider, Link, Paper, Stack, Tooltip, Typography } from "@mui/material";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from "recharts";
import type { PsiSummary } from "@/api/types";
import { DIMENSION_THRESHOLDS, dimensionReading, fmtPsi, globalReading, PSI_DIMENSIONS, READING_COLORS, type PsiDimension } from "@/utils/psychologicalSafety";

/** Tons verts pâles du modèle : clair = référence, soutenu = valeur actuelle. */
const MINT_LIGHT = "#BFE8DA";
const MINT = "#7CC6AA";
const UP = "#2E8B57";
const DOWN = "#D64545";
const CARD = { border: "1px solid", borderColor: "divider", borderRadius: 1.5, boxShadow: "0 1px 3px rgba(16,24,40,0.06)" } as const;

function Arrow({ d }: { d: number | null }) {
  if (d == null || Math.abs(d) < 0.005) return null;
  return <Typography component="span" sx={{ color: d > 0 ? UP : DOWN, fontSize: 30, fontWeight: 400, lineHeight: 1, mr: 0.5, alignSelf: "flex-start", mt: 0.75 }}>{d > 0 ? "↑" : "↓"}</Typography>;
}


const ZONES = [
  { key: "priority", from: 1, to: DIMENSION_THRESHOLDS.watch },
  { key: "watch", from: DIMENSION_THRESHOLDS.watch, to: DIMENSION_THRESHOLDS.consolidate },
  { key: "consolidate", from: DIMENSION_THRESHOLDS.consolidate, to: DIMENSION_THRESHOLDS.strong },
  { key: "strong", from: DIMENSION_THRESHOLDS.strong, to: 5 },
] as const;
const pos = (v: number) => `${((Math.min(5, Math.max(1, v)) - 1) / 4) * 100}%`;

/** Jauge d'une dimension : barre segmentée par zones de lecture, curseur ▼ sur le score. */
function DimensionGauge({ dim, score, before, previousName }: { dim: PsiDimension; score: number; before: number | null; previousName: string }) {
  const { t } = useTranslation();
  const reading = dimensionReading(score);
  const d = before == null ? null : score - before;
  return (
    <Box sx={{ py: 1.25 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="baseline" spacing={1}>
        <Typography fontWeight={700} sx={{ fontSize: 15 }}>{t(`psi.dimension.${dim}`)}</Typography>
        <Stack direction="row" spacing={1} alignItems="baseline">
          {d != null && Math.abs(d) >= 0.005 && (
            <Typography variant="caption" fontWeight={800} sx={{ color: d > 0 ? UP : DOWN }}>{d > 0 ? "▲" : "▼"} {fmtPsi(Math.abs(d))}</Typography>
          )}
          <Typography sx={{ fontSize: 18, fontWeight: 800, color: READING_COLORS[reading] }}>{fmtPsi(score)}</Typography>
        </Stack>
      </Stack>
      <Box sx={{ position: "relative", pt: 1.5, mt: 0.25 }}>
        <Tooltip title={`${t(`psi.readingDim.${reading}`)} · ${fmtPsi(score)}`} arrow>
          <Box sx={{ position: "absolute", top: 2, left: pos(score), transform: "translateX(-50%)", width: 0, height: 0,
            borderLeft: "6px solid transparent", borderRight: "6px solid transparent", borderTop: "9px solid #1F2A44" }} />
        </Tooltip>
        <Box sx={{ display: "flex", gap: "3px", height: 8 }}>
          {ZONES.map((z, i) => (
            <Box key={z.key} sx={{ flex: `${z.to - z.from} 1 0`, bgcolor: READING_COLORS[z.key],
              borderRadius: i === 0 ? "4px 0 0 4px" : i === ZONES.length - 1 ? "0 4px 4px 0" : 0 }} />
          ))}
        </Box>
        {before != null && (
          <Tooltip title={t("psi.exec.previousMarker", { value: fmtPsi(before) }) + ` (${previousName})`} arrow>
            <Box sx={{ position: "absolute", top: 21, left: pos(before), transform: "translateX(-50%)", width: 0, height: 0,
              borderLeft: "5px solid transparent", borderRight: "5px solid transparent", borderBottom: "7px solid #9AA4B2" }} />
          </Tooltip>
        )}
      </Box>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: before != null ? 1.25 : 0.5 }}>
        {t(`psi.dimensionTitle.${dim}`)}
      </Typography>
    </Box>
  );
}

/** Carte d'indicateur : titre, étiquettes, gros chiffre fléché, deux textes, pied « Voir le détail ». */
function InsightCard({ title, chips, value, delta, unitText, sideText, onMore }: {
  title: string; chips: string[]; value: string; delta: number | null; unitText: string; sideText: string; onMore: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Paper elevation={0} sx={{ ...CARD, flex: "1 1 260px", minWidth: 0, display: "flex", flexDirection: "column" }}>
      <Box sx={{ px: 2.5, pt: 2, pb: 1.5, flex: 1 }}>
        <Typography fontWeight={700} sx={{ fontSize: 16 }}>{title}</Typography>
        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
          {chips.map((c) => <Chip key={c} label={c} size="small" sx={{ bgcolor: "action.hover", fontWeight: 600, borderRadius: 2 }} />)}
        </Stack>
        <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mt: 1.5 }}>
          <Stack direction="row" alignItems="center">
            <Arrow d={delta} />
            <Typography sx={{ fontSize: 50, fontWeight: 400, lineHeight: 1, letterSpacing: -1 }}>{value}</Typography>
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.35, maxWidth: 120 }}>{unitText}</Typography>
          <Divider orientation="vertical" flexItem />
          <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.35 }}>{sideText}</Typography>
        </Stack>
      </Box>
      <Divider />
      <Box sx={{ px: 2.5, py: 1.25 }}>
        <Link component="button" underline="hover" onClick={onMore} sx={{ fontWeight: 700, fontSize: 14 }}>{t("psi.exec.viewMore")}</Link>
      </Box>
    </Paper>
  );
}

function ChartCard({ title, items, children, refEl }: { title: string; items: string; children: React.ReactNode; refEl?: React.Ref<HTMLDivElement> }) {
  return (
    <Paper elevation={0} ref={refEl} sx={{ ...CARD, flex: "1 1 420px", minWidth: 0, p: 2.5 }}>
      <Typography fontWeight={700} sx={{ fontSize: 16 }}>{title}</Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", textAlign: "right" }}>{items}</Typography>
      {children}
    </Paper>
  );
}

/**
 * Psychological Safety en tableau de bord analytique : titre de section centré,
 * cartes d'indicateurs fléchées, graphiques en tons verts pâles, puis priorités.
 */
export default function PsiExecutiveView({ summary, previous, previousName, scopeName, history }: {
  summary: PsiSummary;
  previous: PsiSummary | null;
  previousName: string;
  scopeName: string;
  history: { name: string; global: number; current: boolean }[];
}) {
  const { t } = useTranslation();
  const detail = useRef<HTMLDivElement>(null);
  const more = () => detail.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  const global = summary.global ?? 0;
  const reading = globalReading(global);
  const scoreOf = (s: PsiSummary | null, k: string) => s?.dimensions?.find((d) => d.key === k)?.score ?? null;
  const dims = PSI_DIMENSIONS.map((k) => ({ key: k, score: scoreOf(summary, k) ?? 0, before: scoreOf(previous, k) }));
  const sorted = [...dims].sort((a, b) => b.score - a.score);
  const best = sorted[0];
  const worst = sorted[sorted.length - 1];
  const delta = (now: number, before: number | null | undefined) => (before == null ? null : now - before);
  const vs = (d: number | null) => (d == null ? t("psi.exec.noPrevious") : t("psi.exec.pointsVs", { value: `${d > 0 ? "+" : ""}${fmtPsi(d)}`, campaign: previousName }));
  const participation = summary.headcount ? Math.round((summary.respondents / summary.headcount) * 100) : 0;
  const dimLabel = (k: string) => t(`psi.dimension.${k}`).replace(" Safety", "");
  const priorities = dims.filter((d) => ["priority", "watch"].includes(dimensionReading(d.score))).sort((a, b) => a.score - b.score);
  const actions = (priorities.length ? priorities : [worst]).slice(0, 2);

  return (
    <Stack spacing={2.5}>
      <Stack direction="row" justifyContent="center" alignItems="center" spacing={1}>
        <Typography sx={{ fontSize: { xs: 22, md: 28 }, fontWeight: 600 }}>{t("psi.exec.sectionTitle")}</Typography>
        <Tooltip title={t("psi.exec.method", { min: summary.min_respondents })} arrow>
          <InfoOutlinedIcon sx={{ color: "text.secondary", cursor: "help" }} />
        </Tooltip>
      </Stack>

      <Stack direction="row" flexWrap="wrap" useFlexGap gap={2}>
        <InsightCard title={t("psi.exec.kpiGlobal")} chips={[scopeName, t(`psi.exec.globalShort.${reading}`)]}
          value={fmtPsi(global)} delta={delta(global, previous?.global)} unitText={vs(delta(global, previous?.global))}
          sideText={t("psi.exec.respondents", { n: summary.respondents, total: summary.headcount }) + ` (${participation} %)`} onMore={more} />
        <InsightCard title={t("psi.exec.kpiBest")} chips={[dimLabel(best.key), t(`psi.readingDim.${dimensionReading(best.score)}`)]}
          value={fmtPsi(best.score)} delta={delta(best.score, best.before)} unitText={vs(delta(best.score, best.before))}
          sideText={t(`psi.dimensionTitle.${best.key}`)} onMore={more} />
        <InsightCard title={t("psi.exec.kpiWorst")} chips={[dimLabel(worst.key), t(`psi.readingDim.${dimensionReading(worst.score)}`)]}
          value={fmtPsi(worst.score)} delta={delta(worst.score, worst.before)} unitText={vs(delta(worst.score, worst.before))}
          sideText={t(`psi.dimensionTitle.${worst.key}`)} onMore={more} />
      </Stack>

      <Stack direction="row" flexWrap="wrap" useFlexGap gap={2}>
        <ChartCard refEl={detail} title={t("psi.exec.chartDimsGauge")} items={t("psi.exec.items", { count: 4 })}>
          <Stack divider={<Divider flexItem />}>
            {dims.map((d) => <DimensionGauge key={d.key} dim={d.key} score={d.score} before={d.before} previousName={previousName} />)}
          </Stack>
          <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
            {ZONES.map((z) => (
              <Stack key={z.key} direction="row" spacing={0.5} alignItems="center">
                <Box sx={{ width: 10, height: 10, borderRadius: 0.5, bgcolor: READING_COLORS[z.key] }} />
                <Typography variant="caption">{t(`psi.readingDim.${z.key}`)}</Typography>
              </Stack>
            ))}
            {previous && (
              <Stack direction="row" spacing={0.5} alignItems="center">
                <Box sx={{ width: 0, height: 0, borderLeft: "5px solid transparent", borderRight: "5px solid transparent", borderBottom: "7px solid #9AA4B2" }} />
                <Typography variant="caption">{previousName}</Typography>
              </Stack>
            )}
          </Stack>
        </ChartCard>

        <ChartCard title={t("psi.exec.chartHistory")} items={t("psi.exec.items", { count: history.length })}>
          {history.length === 0 ? (
            <Box sx={{ height: 300, display: "grid", placeItems: "center", textAlign: "center", px: 2 }}>
              <Typography variant="body2" color="text.secondary">{t("psi.exec.historyEmpty")}</Typography>
            </Box>
          ) : (
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={history} margin={{ top: 22, right: 10, left: 0, bottom: 18 }} barCategoryGap="28%">
              <CartesianGrid vertical={false} stroke="#E6E9EE" />
              <XAxis dataKey="name" tick={{ fontSize: 11 }} interval={0}
                label={{ value: t("psi.exec.axisCampaign"), position: "insideBottom", offset: -12, fontSize: 13, fontWeight: 700 }} />
              <YAxis domain={[0, 5]} ticks={[0, 1, 2, 3, 4, 5]} tick={{ fontSize: 12 }} width={30} />
              <RTooltip formatter={(v: number) => fmtPsi(v)} />
              <Bar dataKey="global" name={t("psi.exec.kpiGlobal")} isAnimationActive={false} minPointSize={2}>
                {history.map((h) => <Cell key={h.name} fill={h.current ? MINT : MINT_LIGHT} />)}
                <LabelList dataKey="global" position="top" formatter={(v: number) => fmtPsi(v)} fill="#475467" style={{ fontSize: 12, fontWeight: 700 }} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          )}
        </ChartCard>
      </Stack>

      <Stack direction="row" flexWrap="wrap" useFlexGap gap={2}>
        <Paper elevation={0} sx={{ ...CARD, flex: "1 1 320px", p: 2.5 }}>
          <Typography fontWeight={700} sx={{ fontSize: 16, mb: 1 }}>{t("psi.exec.leverTitle")}</Typography>
          <Chip size="small" label={dimLabel(best.key)} sx={{ bgcolor: `${MINT}33`, fontWeight: 700, mb: 1 }} />
          <Typography variant="body2" color="text.secondary">{t(`psi.exec.lever.${best.key}`)}</Typography>
        </Paper>
        <Paper elevation={0} sx={{ ...CARD, flex: "1 1 320px", p: 2.5 }}>
          <Typography fontWeight={700} sx={{ fontSize: 16, mb: 1 }}>{t("psi.exec.actionsTitle")}</Typography>
          <Stack spacing={1.25}>
            {actions.map((a) => (
              <Box key={a.key}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Chip size="small" label={dimLabel(a.key)} sx={{ bgcolor: `${READING_COLORS[dimensionReading(a.score)]}22`, color: READING_COLORS[dimensionReading(a.score)], fontWeight: 700 }} />
                  <Typography variant="body2" fontWeight={700}>{fmtPsi(a.score)}</Typography>
                </Stack>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{t(`psi.exec.action.${a.key}`)}</Typography>
              </Box>
            ))}
          </Stack>
        </Paper>
      </Stack>
    </Stack>
  );
}
