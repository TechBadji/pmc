import { Box, Paper, Tooltip, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { PsiSummary } from "@/api/types";
import { dimensionReading, fmtPsi, globalReading, GLOBAL_READING_COLORS, PSI_DIMENSIONS, type PsiReading } from "@/utils/psychologicalSafety";

type Team = PsiSummary & { team: number; team_name: string };

const NAVY = "#1F2A44";
// Teintes pleines graduées par lecture : plus la case est foncée, plus la lecture est marquée.
const FILL: Record<PsiReading, { bg: string; fg: string }> = {
  strong: { bg: "#2F7D4F", fg: "#fff" },
  consolidate: { bg: "#A8D5BA", fg: "#163D27" },
  watch: { bg: "#F6C98B", fg: "#5A3200" },
  priority: { bg: "#C8423B", fg: "#fff" },
};
const READINGS: PsiReading[] = ["priority", "watch", "consolidate", "strong"];

/** Carte de chaleur des directions × dimensions, style cabinet : cases pleines graduées, écart à
 * l'organisation dans chaque case, point le plus faible de chaque direction cerclé, colonne PSI global
 * mise en avant, ligne Organisation en repère et légende de l'échelle. */
export default function PsiDirectionsHeatmap({ teams, company }: { teams: Team[]; company?: PsiSummary }) {
  const { t } = useTranslation();
  const rows = teams.filter((x) => x.published && x.global != null).sort((a, b) => (b.global ?? 0) - (a.global ?? 0));
  const hidden = teams.filter((x) => !(x.published && x.global != null) && x.headcount > 0);
  if (!rows.length) return null;
  const dim = (s: PsiSummary | undefined, k: string) => s?.dimensions?.find((d) => d.key === k)?.score ?? null;
  const showOrg = !!(company?.published && company.global != null && !hidden.some((h) => h.respondents > 0));
  const delta = (v: number, ref: number | null) => {
    if (ref == null) return null;
    const d = v - ref;
    return Math.abs(d) < 0.005 ? "=" : `${d > 0 ? "+" : "−"}${fmtPsi(Math.abs(d))}`;
  };
  const cols = `minmax(170px, 1.6fr) repeat(${PSI_DIMENSIONS.length}, minmax(86px, 1fr)) 10px minmax(104px, 1.1fr)`;
  const head = (label: string, key: string, strong = false, left = false) => (
    <Box key={key} sx={{ px: 1, pb: 1, textAlign: left ? "left" : "center", borderBottom: `2px solid ${NAVY}` }}>
      <Typography sx={{ fontSize: 11.5, fontWeight: 800, color: strong ? NAVY : "text.primary", textTransform: "uppercase", letterSpacing: 0.4, lineHeight: 1.2 }}>{label}</Typography>
    </Box>
  );
  const tile = (score: number | null, ref: number | null, weakest: boolean, key: string) => {
    if (score == null) return <Box key={key} sx={{ m: "2px", bgcolor: "action.hover", borderRadius: 1, display: "grid", placeItems: "center", minHeight: 48 }}>—</Box>;
    const r = dimensionReading(score);
    const d = delta(score, ref);
    return (
      <Tooltip key={key} title={`${t(`psi.readingDim.${r}`)}${d ? ` · ${d} vs ${t("psiDepth.global")}` : ""}`} arrow>
        <Box sx={{ m: "2px", bgcolor: FILL[r].bg, color: FILL[r].fg, borderRadius: 1, minHeight: 48, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", position: "relative",
          outline: weakest ? `2.5px solid ${NAVY}` : "none", outlineOffset: weakest ? "-2.5px" : 0 }}>
          <Typography sx={{ fontSize: 15, fontWeight: 800, fontVariantNumeric: "tabular-nums", lineHeight: 1.1 }}>{fmtPsi(score)}</Typography>
          {d && <Typography sx={{ fontSize: 10, fontWeight: 700, opacity: 0.85, fontVariantNumeric: "tabular-nums" }}>{d}</Typography>}
        </Box>
      </Tooltip>
    );
  };
  const globalTile = (score: number, ref: number | null, key: string) => {
    const g = globalReading(score);
    const color = GLOBAL_READING_COLORS[g];
    const d = delta(score, ref);
    return (
      <Box key={key} sx={{ m: "2px", border: `2px solid ${color}`, borderRadius: 1, minHeight: 48, display: "flex", alignItems: "center", justifyContent: "center", gap: 1, px: 1, bgcolor: `${color}14` }}>
        <Typography sx={{ fontSize: 17, fontWeight: 900, color, fontVariantNumeric: "tabular-nums" }}>{fmtPsi(score)}</Typography>
        <Box sx={{ textAlign: "left" }}>
          <Typography sx={{ fontSize: 9.5, fontWeight: 800, color, textTransform: "uppercase", lineHeight: 1.1 }}>{t(`psi.exec.globalShort.${g}`)}</Typography>
          {d && <Typography sx={{ fontSize: 10, fontWeight: 700, color: "text.secondary", fontVariantNumeric: "tabular-nums" }}>{d}</Typography>}
        </Box>
      </Box>
    );
  };
  const orgGlobal = showOrg ? company!.global! : null;
  const row = (name: string, sub: string, s: PsiSummary, isOrg: boolean) => {
    const scores = PSI_DIMENSIONS.map((k) => dim(s, k));
    const valid = scores.filter((v): v is number => v != null);
    const min = valid.length ? Math.min(...valid) : null;
    return [
      <Box key={`${name}-n`} sx={{ px: 1, display: "flex", flexDirection: "column", justifyContent: "center", minHeight: 52, borderTop: isOrg ? `2px solid ${NAVY}` : "none" }}>
        <Typography sx={{ fontSize: 13, fontWeight: isOrg ? 900 : 700, color: isOrg ? NAVY : "text.primary", lineHeight: 1.2 }}>{name}</Typography>
        <Typography sx={{ fontSize: 11, color: "text.secondary" }}>{sub}</Typography>
      </Box>,
      ...scores.map((v, i) => (
        <Box key={`${name}-${i}`} sx={{ borderTop: isOrg ? `2px solid ${NAVY}` : "none", display: "grid" }}>
          {tile(v, isOrg ? null : dim(company, PSI_DIMENSIONS[i]) as number | null, !isOrg && v != null && v === min, `${name}-t${i}`)}
        </Box>
      )),
      <Box key={`${name}-sp`} sx={{ borderTop: isOrg ? `2px solid ${NAVY}` : "none" }} />,
      <Box key={`${name}-g`} sx={{ borderTop: isOrg ? `2px solid ${NAVY}` : "none", display: "grid" }}>{globalTile(s.global!, isOrg ? null : orgGlobal, `${name}-gt`)}</Box>,
    ];
  };
  return (
    <Paper variant="outlined" sx={{ overflowX: "auto", p: 2 }}>
      <Typography sx={{ fontSize: 15, fontWeight: 800, color: NAVY }}>{t("psi.exec.heatmapTitle")}</Typography>
      <Typography variant="caption" color="text.secondary">{t("psi.exec.heatmapHint")} {t("psi.exec.heatmapRead")}</Typography>
      <Box sx={{ display: "grid", gridTemplateColumns: cols, mt: 2, minWidth: 720 }}>
        {head(t("common.department"), "h-n", false, true)}
        {PSI_DIMENSIONS.map((k) => head(t(`psi.dimension.${k}`).replace(" Safety", ""), `h-${k}`))}
        <Box />
        {head(t("psi.exec.globalCol"), "h-g", true)}
        {rows.flatMap((r) => row(r.team_name, `${r.respondents}/${r.headcount} ${t("reports.respondents").toLowerCase()}`, r, false))}
        {showOrg && row(t("psiDepth.global"), `${company!.respondents}/${company!.headcount} ${t("reports.respondents").toLowerCase()}`, company!, true)}
      </Box>
      <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 2, mt: 2, pt: 1.5, borderTop: "1px solid", borderColor: "divider" }}>
        <Box sx={{ display: "flex", borderRadius: 1, overflow: "hidden" }}>
          {READINGS.map((r) => (
            <Box key={r} sx={{ bgcolor: FILL[r].bg, color: FILL[r].fg, px: 1.25, py: 0.4, fontSize: 11, fontWeight: 800 }}>{t(`psi.readingDim.${r}`)}</Box>
          ))}
        </Box>
        <Typography sx={{ fontSize: 11, color: "text.secondary" }}>{t("psi.exec.heatmapScale")}</Typography>
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
          <Box sx={{ width: 16, height: 12, borderRadius: 0.5, outline: `2.5px solid ${NAVY}`, outlineOffset: "-2.5px" }} />
          <Typography sx={{ fontSize: 11, color: "text.secondary" }}>{t("psi.exec.heatmapWeakest")}</Typography>
        </Box>
      </Box>
      {hidden.length > 0 && (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
          {t("psi.exec.heatmapHidden", { names: hidden.map((h) => h.team_name).join(", ") })}
        </Typography>
      )}
    </Paper>
  );
}
