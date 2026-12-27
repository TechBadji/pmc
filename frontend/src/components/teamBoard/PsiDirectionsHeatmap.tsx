import { Box, Paper, Table, TableBody, TableCell, TableHead, TableRow, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { PsiSummary } from "@/api/types";
import { dimensionReading, fmtPsi, globalReading, GLOBAL_READING_COLORS, PSI_DIMENSIONS, READING_COLORS } from "@/utils/psychologicalSafety";

type Team = PsiSummary & { team: number; team_name: string };

/** Carte de chaleur des directions × dimensions, triée de la plus solide à la plus fragile. */
export default function PsiDirectionsHeatmap({ teams, company }: { teams: Team[]; company?: PsiSummary }) {
  const { t } = useTranslation();
  const rows = teams.filter((x) => x.published && x.global != null).sort((a, b) => (b.global ?? 0) - (a.global ?? 0));
  const hidden = teams.filter((x) => !(x.published && x.global != null) && x.headcount > 0);
  if (!rows.length) return null;
  const cell = (score?: number | null, isGlobal = false) => {
    if (score == null) return <TableCell align="center">—</TableCell>;
    const color = isGlobal ? GLOBAL_READING_COLORS[globalReading(score)] : READING_COLORS[dimensionReading(score)];
    return (
      <TableCell align="center" sx={{ bgcolor: `${color}${isGlobal ? "33" : "22"}`, color, fontWeight: 800, fontSize: 14, borderLeft: "2px solid", borderColor: "background.paper" }}>
        {fmtPsi(score)}
      </TableCell>
    );
  };
  const dim = (s: PsiSummary | undefined, k: string) => s?.dimensions?.find((d) => d.key === k)?.score ?? null;
  return (
    <Paper variant="outlined" sx={{ overflowX: "auto" }}>
      <Box sx={{ px: 2, pt: 1.5 }}>
        <Typography variant="subtitle2" fontWeight={800}>{t("psi.exec.heatmapTitle")}</Typography>
        <Typography variant="caption" color="text.secondary">{t("psi.exec.heatmapHint")}</Typography>
      </Box>
      <Table size="small" sx={{ mt: 1 }}>
        <TableHead>
          <TableRow sx={{ bgcolor: "#1F2A44" }}>
            <TableCell sx={{ color: "#fff", fontWeight: 700 }}>{t("common.department")}</TableCell>
            {PSI_DIMENSIONS.map((k) => (
              <TableCell key={k} align="center" sx={{ color: "#fff", fontWeight: 700, fontSize: 12 }}>{t(`psi.dimension.${k}`).replace(" Safety", "")}</TableCell>
            ))}
            <TableCell align="center" sx={{ color: "#fff", fontWeight: 800 }}>{t("psi.exec.globalCol")}</TableCell>
            <TableCell align="right" sx={{ color: "#fff", fontWeight: 700, fontSize: 12 }}>{t("reports.respondents")}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.team}>
              <TableCell sx={{ fontWeight: 700 }}>{r.team_name}</TableCell>
              {PSI_DIMENSIONS.map((k) => <CellWrap key={k}>{cell(dim(r, k))}</CellWrap>)}
              {cell(r.global, true)}
              <TableCell align="right" sx={{ color: "text.secondary" }}>{r.respondents}/{r.headcount}</TableCell>
            </TableRow>
          ))}
          {company?.published && company.global != null && !hidden.some((h) => h.respondents > 0) && (
            <TableRow sx={{ bgcolor: "action.hover" }}>
              <TableCell sx={{ fontWeight: 800 }}>{t("psiDepth.global")}</TableCell>
              {PSI_DIMENSIONS.map((k) => <CellWrap key={k}>{cell(dim(company, k))}</CellWrap>)}
              {cell(company.global, true)}
              <TableCell align="right" sx={{ fontWeight: 700 }}>{company.respondents}/{company.headcount}</TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      {hidden.length > 0 && (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", px: 2, py: 1 }}>
          {t("psi.exec.heatmapHidden", { names: hidden.map((h) => h.team_name).join(", ") })}
        </Typography>
      )}
    </Paper>
  );
}

function CellWrap({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
