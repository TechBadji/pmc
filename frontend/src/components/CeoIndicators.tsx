import { Box, ButtonBase, LinearProgress, Paper, Stack, Tooltip, Typography } from "@mui/material";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { apiClient } from "@/api/client";
import type { Department, Evaluation, PerformanceRating, UserRecord } from "@/api/types";
import { performanceColors } from "@/theme";
import { enpsReading, type EnpsResults } from "@/utils/enps";
import { average } from "@/utils/performance";

const RATINGS: PerformanceRating[] = ["OUTSTANDING", "GOOD", "AVERAGE", "LOW", "VERY_LOW"];
/** Niveau moyen d'une compétence (3 sur 5) : il sépare les quadrants, comme sur la Matrice ID-3A. */
const MID = 3;
const QUADRANTS = [
  { key: "quadrantTalents", color: "#2e7d32", test: (h: number, s: number) => h >= MID && s >= MID },
  { key: "quadrantExperts", color: "#2E5AAC", test: (h: number, s: number) => h >= MID && s < MID },
  { key: "quadrantRelational", color: "#17A89E", test: (h: number, s: number) => h < MID && s >= MID },
  { key: "quadrantWatch", color: "#c0504d", test: (h: number, s: number) => h < MID && s < MID },
] as const;

function Tile({ title, children, onClick }: { title: string; children: ReactNode; onClick?: () => void }) {
  const body = (
    <Stack spacing={1} sx={{ p: 2, height: "100%", width: "100%", textAlign: "left" }}>
      <Typography variant="caption" fontWeight={700} color="text.secondary" sx={{ letterSpacing: 0.2 }}>
        {title}
      </Typography>
      {children}
    </Stack>
  );
  return (
    <Paper elevation={0} sx={{ border: "1px solid", borderColor: "divider", height: "100%", overflow: "hidden" }}>
      {onClick ? (
        <ButtonBase onClick={onClick} sx={{ width: "100%", height: "100%", alignItems: "stretch", "&:hover": { bgcolor: "action.hover" } }}>
          {body}
        </ButtonBase>
      ) : (
        body
      )}
    </Paper>
  );
}

/** Indicateurs utiles au dirigeant, sur la dernière campagne évaluée : couverture,
 *  performance et son évolution, paliers, quadrants ID-3A, eNPS, directions. */
export default function CeoIndicators({
  departments,
  members,
  evaluations,
}: {
  departments: Department[];
  members: UserRecord[];
  evaluations: Evaluation[];
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const campaigns = useMemo(() => {
    const byId = new Map<number, { id: number; name: string; start: string }>();
    evaluations.forEach((e) => byId.set(e.campaign, { id: e.campaign, name: e.campaign_name, start: e.campaign_start_date }));
    return [...byId.values()].sort((a, b) => b.start.localeCompare(a.start));
  }, [evaluations]);
  const current = campaigns[0];
  const previous = campaigns[1];

  const [enps, setEnps] = useState<EnpsResults | null>(null);
  useEffect(() => {
    if (!current) return;
    apiClient
      .get<EnpsResults>("/enps-responses/results/", { params: { campaign: current.id }, silent: true })
      .then((r) => setEnps(r.data))
      .catch(() => setEnps(null));
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!current) {
    return (
      <Paper elevation={0} sx={{ p: 2, border: "1px solid", borderColor: "divider" }}>
        <Typography variant="body2" color="text.secondary">{t("ceoIndicators.noCampaign")}</Typography>
      </Paper>
    );
  }

  const now = evaluations.filter((e) => e.campaign === current.id);
  const before = previous ? evaluations.filter((e) => e.campaign === previous.id) : [];
  const population = members.filter((m) => m.is_active && m.role !== "COMPANY_ADMIN" && m.role !== "SUPER_ADMIN");
  const evaluatedIds = new Set(now.map((e) => e.user));
  const done = population.filter((m) => evaluatedIds.has(m.id)).length;
  const total = population.length;
  const coverage = total ? Math.round((done / total) * 100) : 0;

  const avgNow = average(now.map((e) => Number(e.altitude_percentage)));
  const avgBefore = before.length ? average(before.map((e) => Number(e.altitude_percentage))) : null;
  const delta = avgBefore !== null ? avgNow - avgBefore : null;
  const beforeByUser = new Map(before.map((e) => [e.user, Number(e.altitude_percentage)]));
  let up = 0;
  let down = 0;
  now.forEach((e) => {
    const b = beforeByUser.get(e.user);
    if (b === undefined) return;
    const d = Number(e.altitude_percentage) - b;
    if (d > 0.5) up += 1;
    else if (d < -0.5) down += 1;
  });

  const ratingCounts = RATINGS.map((r) => ({ r, n: now.filter((e) => e.performance_rating === r).length }));
  const quadrantCounts = QUADRANTS.map((q) => ({ ...q, n: now.filter((e) => q.test(Number(e.hsi), Number(e.ssi))).length }));

  const deptRows = departments
    .map((d) => {
      const ids = new Set(members.filter((m) => m.department === d.id).map((m) => m.id));
      const evs = now.filter((e) => ids.has(e.user));
      return { d, n: evs.length, avg: average(evs.map((e) => Number(e.altitude_percentage))) };
    })
    .filter((x) => x.n > 0)
    .sort((a, b) => b.avg - a.avg);
  const best = deptRows.slice(0, 3);
  const watch = deptRows.length > 3 ? deptRows.slice(-3).reverse() : [];

  const company = enps?.company;
  const pct = (n: number) => `${n.toFixed(0)} %`;

  const deptLine = (x: (typeof deptRows)[number]) => (
    <ButtonBase key={x.d.id} onClick={() => navigate(`/departments/${x.d.id}`)} sx={{ justifyContent: "space-between", width: "100%", py: 0.25, borderRadius: 1, "&:hover": { bgcolor: "action.hover" } }}>
      <Typography variant="body2" noWrap sx={{ minWidth: 0, pr: 1 }}>{x.d.name}</Typography>
      <Typography variant="body2" fontWeight={700} sx={{ color: performanceColors[x.avg > 100 ? "OUTSTANDING" : x.avg >= 90 ? "GOOD" : x.avg >= 75 ? "AVERAGE" : x.avg >= 50 ? "LOW" : "VERY_LOW"] }}>
        {pct(x.avg)}
      </Typography>
    </ButtonBase>
  );

  return (
    <Stack spacing={1.5}>
      <Stack direction="row" alignItems="baseline" spacing={1.5}>
        <Typography variant="h6" fontWeight={800}>{t("ceoIndicators.title")}</Typography>
        <Typography variant="body2" color="text.secondary">{t("ceoIndicators.subtitle", { campaign: current.name })}</Typography>
      </Stack>
      <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)", lg: "repeat(3, 1fr)" } }}>
        <Tile title={t("ceoIndicators.coverage")} onClick={() => navigate("/evaluations")}>
          <Typography variant="h4" fontWeight={800}>{pct(coverage)}</Typography>
          <LinearProgress variant="determinate" value={coverage} sx={{ height: 8, borderRadius: 4 }} />
          <Typography variant="body2">{t("ceoIndicators.coverageValue", { done, total })}</Typography>
          <Typography variant="caption" color="text.secondary">
            {total - done > 0 ? t("ceoIndicators.coverageMissing", { count: total - done }) : t("ceoIndicators.coverageDone")}
          </Typography>
        </Tile>

        <Tile title={t("ceoIndicators.performance")}>
          <Typography variant="h4" fontWeight={800} sx={{ color: performanceColors[avgNow > 100 ? "OUTSTANDING" : avgNow >= 90 ? "GOOD" : avgNow >= 75 ? "AVERAGE" : avgNow >= 50 ? "LOW" : "VERY_LOW"] }}>
            {pct(avgNow)}
          </Typography>
          <Typography variant="body2" sx={{ color: delta === null ? "text.secondary" : delta >= 0 ? "success.main" : "error.main", fontWeight: 600 }}>
            {delta === null ? t("ceoIndicators.noPrevious") : t("ceoIndicators.vsPrevious", { delta: `${delta >= 0 ? "+" : "−"}${Math.abs(delta).toFixed(1)}`, campaign: previous!.name })}
          </Typography>
          {delta !== null && <Typography variant="caption" color="text.secondary">{t("ceoIndicators.movers", { up, down })}</Typography>}
        </Tile>

        <Tile title={t("ceoIndicators.ratings")} onClick={() => navigate("/talents-dashboard")}>
          <Box sx={{ display: "flex", height: 14, borderRadius: 7, overflow: "hidden", bgcolor: "action.hover" }}>
            {ratingCounts.filter((x) => x.n).map((x) => (
              <Tooltip key={x.r} title={`${t(`common.performance.${x.r}`)} : ${x.n}`}>
                <Box sx={{ flex: x.n, bgcolor: performanceColors[x.r] }} />
              </Tooltip>
            ))}
          </Box>
          <Stack spacing={0.25}>
            {ratingCounts.map((x) => (
              <Stack key={x.r} direction="row" spacing={1} alignItems="center">
                <Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: performanceColors[x.r], flexShrink: 0 }} />
                <Typography variant="body2" sx={{ flex: 1 }} noWrap>{t(`common.performance.${x.r}`)}</Typography>
                <Typography variant="body2" fontWeight={700}>{x.n}</Typography>
              </Stack>
            ))}
          </Stack>
        </Tile>

        <Tile title={t("ceoIndicators.id3a")} onClick={() => navigate("/id3a-matrix")}>
          <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1 }}>
            {[quadrantCounts[1], quadrantCounts[0], quadrantCounts[3], quadrantCounts[2]].map((q) => (
              <Box key={q.key} sx={{ p: 1, borderRadius: 1, bgcolor: `${q.color}14`, borderLeft: `3px solid ${q.color}` }}>
                <Typography variant="h6" fontWeight={800} sx={{ color: q.color, lineHeight: 1.1 }}>{q.n}</Typography>
                <Typography variant="caption">{t(`id3aMatrix.${q.key}`)}</Typography>
              </Box>
            ))}
          </Box>
        </Tile>

        <Tile title={t("ceoIndicators.enps")} onClick={() => navigate("/cohesion")}>
          {company?.published && company.enps != null ? (
            <>
              <Typography variant="h4" fontWeight={800} sx={{ color: enpsReading(company.enps).color }}>
                {company.enps > 0 ? "+" : ""}{company.enps}
                <Typography component="span" variant="body2" sx={{ ml: 1, color: "text.secondary", fontWeight: 600 }}>
                  {t(`ceoIndicators.enpsReading.${enpsReading(company.enps).key}`)}
                </Typography>
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {t("ceoIndicators.enpsRespondents", { respondents: company.respondents, headcount: company.headcount })}
              </Typography>
            </>
          ) : (
            <Typography variant="body2" color="text.secondary">
              {t("ceoIndicators.enpsUnpublished", { respondents: company?.respondents ?? 0, min: company?.min_respondents ?? "—" })}
            </Typography>
          )}
        </Tile>

        <Tile title={t("ceoIndicators.directions")}>
          <Typography variant="caption" fontWeight={700} sx={{ color: "success.main" }}>{t("ceoIndicators.best")}</Typography>
          <Stack>{best.map(deptLine)}</Stack>
          {watch.length > 0 && (
            <>
              <Typography variant="caption" fontWeight={700} sx={{ color: "error.main" }}>{t("ceoIndicators.watch")}</Typography>
              <Stack>{watch.map(deptLine)}</Stack>
            </>
          )}
        </Tile>
      </Box>
    </Stack>
  );
}
