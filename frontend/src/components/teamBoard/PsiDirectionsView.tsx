import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import { Box, Chip, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, Tooltip, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { PsiSummary } from "@/api/types";
import { dimensionReading, fmtPsi, globalReading, GLOBAL_READING_COLORS, READING_COLORS } from "@/utils/psychologicalSafety";
import PsiDirectionsHeatmap from "./PsiDirectionsHeatmap";

type Team = PsiSummary & { team: number; team_name: string };
const NAVY = "#1F2A44";
const UP = "#2E8B57";
const DOWN = "#D64545";
const CARD = { border: "1px solid", borderColor: "divider", borderRadius: 1.5, boxShadow: "0 1px 3px rgba(16,24,40,0.06)" } as const;
const pos = (v: number) => `${((Math.min(5, Math.max(1, v)) - 1) / 4) * 100}%`;

function Delta({ d }: { d: number | null }) {
  if (d == null || Math.abs(d) < 0.005) return <Typography component="span" variant="caption" color="text.secondary">=</Typography>;
  return <Typography component="span" variant="caption" fontWeight={800} sx={{ color: d > 0 ? UP : DOWN, whiteSpace: "nowrap" }}>{d > 0 ? "▲" : "▼"} {fmtPsi(Math.abs(d))}</Typography>;
}

function Kpi({ label, value, sub, color }: { label: string; value: string; sub: React.ReactNode; color?: string }) {
  return (
    <Paper elevation={0} sx={{ ...CARD, flex: "1 1 200px", minWidth: 0, p: 2.25 }}>
      <Typography fontWeight={700} sx={{ fontSize: 14 }}>{label}</Typography>
      <Typography sx={{ fontSize: 40, fontWeight: 400, lineHeight: 1.1, mt: 0.75, color: color ?? "text.primary" }}>{value}</Typography>
      <Box sx={{ mt: 0.5 }}>{typeof sub === "string" ? <Typography variant="body2" color="text.secondary">{sub}</Typography> : sub}</Box>
    </Paper>
  );
}

/**
 * Comparaison des directions façon cabinet : message clé, indicateurs, classement
 * des directions sur l'échelle de lecture, carte de chaleur et points d'attention.
 */
export default function PsiDirectionsView({ teams, previousTeams, company, previousCompany, previousName }: {
  teams: Team[];
  previousTeams: Team[];
  company?: PsiSummary;
  previousCompany?: PsiSummary | null;
  previousName: string;
}) {
  const { t } = useTranslation();
  const rows = teams.filter((x) => x.published && x.global != null).sort((a, b) => (b.global ?? 0) - (a.global ?? 0));
  if (rows.length < 2) return null;
  const prevOf = (id: number) => previousTeams.find((p) => p.team === id && p.published && p.global != null)?.global ?? null;
  const best = rows[0];
  const worst = rows[rows.length - 1];
  const solid = rows.filter((r) => globalReading(r.global!) === "solid").length;
  const fragile = rows.filter((r) => globalReading(r.global!) === "fragile");
  const spread = (best.global ?? 0) - (worst.global ?? 0);
  const orgGlobal = company?.published && company.global != null ? company.global : null;
  const orgDelta = orgGlobal != null && previousCompany?.published && previousCompany.global != null ? orgGlobal - previousCompany.global : null;
  const weakestOf = (r: Team) => [...(r.dimensions ?? [])].sort((a, b) => a.score - b.score)[0];
  const attention = [...rows].reverse().filter((r) => globalReading(r.global!) !== "solid").slice(0, 3);
  const short = (k: string) => t(`psi.dimension.${k}`).replace(" Safety", "");

  return (
    <Stack spacing={2.5}>
      <Stack direction="row" justifyContent="center" alignItems="center" spacing={1}>
        <Typography sx={{ fontSize: { xs: 22, md: 28 }, fontWeight: 600, textAlign: "center" }}>{t("psi.dirs.sectionTitle")}</Typography>
        <Tooltip title={t("psi.exec.method", { min: company?.min_respondents ?? 2 })} arrow>
          <InfoOutlinedIcon sx={{ color: "text.secondary", cursor: "help" }} />
        </Tooltip>
      </Stack>

      <Box sx={{ px: { xs: 2, md: 3 }, py: 2, bgcolor: NAVY, color: "#fff", borderRadius: 1.5 }}>
        <Typography variant="caption" sx={{ opacity: 0.75, fontWeight: 700, letterSpacing: 0.8, textTransform: "uppercase" }}>{t("psi.dirs.kicker")}</Typography>
        <Typography sx={{ fontSize: { xs: 16, md: 19 }, fontWeight: 700, lineHeight: 1.35, mt: 0.5 }}>
          {t("psi.dirs.headline", { solid, total: rows.length, best: best.team_name, bestScore: fmtPsi(best.global!), worst: worst.team_name, worstScore: fmtPsi(worst.global!), spread: fmtPsi(spread) })}
        </Typography>
      </Box>

      <Stack direction="row" flexWrap="wrap" useFlexGap gap={2}>
        <Kpi label={t("psi.dirs.kpiOrg")} value={orgGlobal != null ? fmtPsi(orgGlobal) : "—"} color={orgGlobal != null ? GLOBAL_READING_COLORS[globalReading(orgGlobal)] : undefined}
          sub={<Stack direction="row" spacing={1} alignItems="center"><Typography variant="body2" color="text.secondary">{orgGlobal != null ? t(`psi.exec.globalShort.${globalReading(orgGlobal)}`) : t("psi.dirs.orgHidden")}</Typography>{orgDelta != null && <Delta d={orgDelta} />}</Stack>} />
        <Kpi label={t("psi.dirs.kpiSolid")} value={`${solid} / ${rows.length}`} color={GLOBAL_READING_COLORS.solid} sub={t("psi.dirs.kpiSolidSub")} />
        <Kpi label={t("psi.dirs.kpiFragile")} value={String(fragile.length)} color={fragile.length ? GLOBAL_READING_COLORS.fragile : undefined}
          sub={fragile.length ? fragile.map((f) => f.team_name).join(", ") : t("psi.dirs.none")} />
        <Kpi label={t("psi.dirs.kpiSpread")} value={fmtPsi(spread)} sub={t("psi.dirs.kpiSpreadSub", { best: best.team_name, worst: worst.team_name })} />
      </Stack>

      {/* Classement : chaque direction placée sur l'échelle de lecture, avec son évolution. */}
      <Paper elevation={0} sx={{ ...CARD, p: 2.5 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="baseline" flexWrap="wrap" gap={1}>
          <Typography fontWeight={700} sx={{ fontSize: 16 }}>{t("psi.dirs.rankingTitle")}</Typography>
          <Typography variant="caption" color="text.secondary">{t("psi.exec.items", { count: rows.length })}</Typography>
        </Stack>
        <Box sx={{ display: { xs: "none", md: "grid" }, gridTemplateColumns: "28px 290px 1fr 120px", gap: 2, mt: 1.5 }}>
          <span /><span />
          <Box sx={{ position: "relative", height: 16 }}>
            {[1, 3.1, 4, 5].map((v, i, all) => (
              <Typography key={v} variant="caption" color="text.secondary" sx={{ position: "absolute", left: pos(v), transform: i === 0 ? "none" : i === all.length - 1 ? "translateX(-100%)" : "translateX(-50%)" }}>
                {Number.isInteger(v) ? v : fmtPsi(v).replace(/0$/, "")}
              </Typography>
            ))}
          </Box>
          <span />
        </Box>
        {rows.map((r, i) => {
          const reading = globalReading(r.global!);
          const prev = prevOf(r.team);
          return (
            <Box key={r.team} sx={{ display: "grid", gridTemplateColumns: { xs: "28px 1fr 90px", md: "28px 290px 1fr 120px" }, gap: 2, alignItems: "center", py: 1.1, borderTop: "1px solid", borderColor: "divider" }}>
              <Typography fontWeight={800} color="text.secondary">{i + 1}</Typography>
              <Box sx={{ minWidth: 0 }}>
                <Typography fontWeight={700} sx={{ lineHeight: 1.25 }}>{r.team_name}</Typography>
                <Typography variant="caption" color="text.secondary">{t("psi.exec.respondents", { n: r.respondents, total: r.headcount })}</Typography>
              </Box>
              <Box sx={{ position: "relative", height: 22, display: { xs: "none", md: "block" } }}>
                <Box sx={{ position: "absolute", left: 0, right: 0, top: 8, height: 6, borderRadius: 3, display: "flex", gap: "2px", overflow: "hidden" }}>
                  <Box sx={{ flex: "2.1 1 0", bgcolor: `${GLOBAL_READING_COLORS.fragile}33` }} />
                  <Box sx={{ flex: "0.9 1 0", bgcolor: `${GLOBAL_READING_COLORS.improvable}33` }} />
                  <Box sx={{ flex: "1 1 0", bgcolor: `${GLOBAL_READING_COLORS.solid}33` }} />
                </Box>
                {orgGlobal != null && <Tooltip title={t("psi.dirs.orgMarker", { value: fmtPsi(orgGlobal) })} arrow><Box sx={{ position: "absolute", left: pos(orgGlobal), top: 0, bottom: 0, borderLeft: `2px dashed ${NAVY}`, opacity: 0.55 }} /></Tooltip>}
                {prev != null && <Box sx={{ position: "absolute", left: pos(prev), top: 6, width: 10, height: 10, ml: "-5px", borderRadius: "50%", border: "2px solid #9AA4B2", bgcolor: "background.paper" }} />}
                <Box sx={{ position: "absolute", left: pos(r.global!), top: 4, width: 14, height: 14, ml: "-7px", borderRadius: "50%", bgcolor: GLOBAL_READING_COLORS[reading], border: "2px solid", borderColor: "background.paper", boxShadow: 1 }} />
              </Box>
              <Stack direction="row" spacing={1} alignItems="baseline" justifyContent="flex-end">
                <Typography sx={{ fontSize: 18, fontWeight: 800, color: GLOBAL_READING_COLORS[reading] }}>{fmtPsi(r.global!)}</Typography>
                <Delta d={prev != null ? r.global! - prev : null} />
              </Stack>
            </Box>
          );
        })}
        <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }}>
          {(["fragile", "improvable", "solid"] as const).map((k) => (
            <Stack key={k} direction="row" spacing={0.5} alignItems="center">
              <Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: GLOBAL_READING_COLORS[k] }} />
              <Typography variant="caption">{t(`psi.exec.globalShort.${k}`)}</Typography>
            </Stack>
          ))}
          <Stack direction="row" spacing={0.5} alignItems="center">
            <Box sx={{ width: 10, height: 10, borderRadius: "50%", border: "2px solid #9AA4B2" }} />
            <Typography variant="caption">{previousName || t("psi.dirs.previous")}</Typography>
          </Stack>
          {orgGlobal != null && (
            <Stack direction="row" spacing={0.5} alignItems="center">
              <Box sx={{ width: 0, height: 12, borderLeft: `2px dashed ${NAVY}` }} />
              <Typography variant="caption">{t("psi.dirs.orgLegend")}</Typography>
            </Stack>
          )}
        </Stack>
      </Paper>

      <PsiDirectionsHeatmap teams={teams} company={company} />

      {attention.length > 0 && (
        <Paper elevation={0} sx={{ ...CARD, overflowX: "auto" }}>
          <Box sx={{ px: 2.5, pt: 2 }}>
            <Typography fontWeight={700} sx={{ fontSize: 16 }}>{t("psi.dirs.attentionTitle")}</Typography>
            <Typography variant="caption" color="text.secondary">{t("psi.dirs.attentionHint")}</Typography>
          </Box>
          <Table size="small" sx={{ mt: 1 }}>
            <TableHead>
              <TableRow>
                <TableCell sx={{ fontWeight: 700 }}>{t("common.department")}</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>{t("psi.dirs.colWeakest")}</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>{t("psi.dirs.colAction")}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {attention.map((r) => {
                const w = weakestOf(r);
                return (
                  <TableRow key={r.team}>
                    <TableCell sx={{ fontWeight: 700, whiteSpace: "nowrap" }}>
                      {r.team_name}
                      <Typography variant="caption" sx={{ display: "block", color: GLOBAL_READING_COLORS[globalReading(r.global!)], fontWeight: 700 }}>PSI {fmtPsi(r.global!)}</Typography>
                    </TableCell>
                    <TableCell sx={{ whiteSpace: "nowrap" }}>
                      {w && <Chip size="small" label={`${short(w.key)} · ${fmtPsi(w.score)}`} sx={{ fontWeight: 700, bgcolor: `${READING_COLORS[dimensionReading(w.score)]}22`, color: READING_COLORS[dimensionReading(w.score)] }} />}
                    </TableCell>
                    <TableCell><Typography variant="body2" color="text.secondary">{w ? t(`psi.exec.action.${w.key}`) : "—"}</Typography></TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Paper>
      )}
    </Stack>
  );
}

