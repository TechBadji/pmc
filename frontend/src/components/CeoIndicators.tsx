import { Box, ButtonBase, Paper, Stack, Tooltip, Typography } from "@mui/material";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { apiClient } from "@/api/client";
import type { Department, Evaluation, PerformanceRating, UserRecord } from "@/api/types";
import { HARD_SKILLS_COLOR, SOFT_SKILLS_COLOR, performanceColors } from "@/theme";
import { enpsReading, type EnpsResults } from "@/utils/enps";
import { average, ratingForAltitude } from "@/utils/performance";

/* Point de situation du dirigeant : un bandeau sombre porte l'essentiel (Altitude,
 * évolution, couverture, eNPS) ; dessous, trois lectures sobres sur fond clair. */
export const INK = "#15334F"; // bleu nuit du bandeau, dérivé du bleu du logo
export const INK_SOFT = "rgba(255,255,255,0.64)";
export const DISPLAY = `"Baloo 2", system-ui, -apple-system, "Segoe UI", sans-serif`;
export const NUM = { fontVariantNumeric: "tabular-nums" } as const;
const RATINGS: PerformanceRating[] = ["OUTSTANDING", "GOOD", "AVERAGE", "LOW", "VERY_LOW"];
export const MID = 3; // niveau moyen d'une compétence : il sépare les quadrants ID-3A

/** Anneau d'Altitude : 0 à 125 % sur le tour, couleur du palier, repère à 90 %. */
export function AltitudeRing({ value, size = 168 }: { value: number; size?: number }) {
  const stroke = 12;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const max = 125;
  const frac = Math.max(0, Math.min(value, max)) / max;
  const mark = (90 / max) * 2 * Math.PI - Math.PI / 2;
  const rating = ratingForAltitude(value);
  // Le gris du palier « Moyenne » s'éteint sur le bleu nuit : on l'éclaircit ici seulement.
  const color = rating === "AVERAGE" ? "#c9c6bc" : performanceColors[rating];
  return (
    <Box sx={{ position: "relative", width: size, height: size, flexShrink: 0 }}>
      <svg width={size} height={size} role="img" aria-label={`${value.toFixed(0)} %`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth={stroke} />
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={`${frac * c} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
        <line
          x1={size / 2 + (r - stroke) * Math.cos(mark)} y1={size / 2 + (r - stroke) * Math.sin(mark)}
          x2={size / 2 + (r + stroke) * Math.cos(mark)} y2={size / 2 + (r + stroke) * Math.sin(mark)}
          stroke="#fff" strokeWidth={2} opacity={0.8}
        />
      </svg>
      <Stack sx={{ position: "absolute", inset: 0 }} alignItems="center" justifyContent="center">
        <Typography sx={{ fontFamily: DISPLAY, fontWeight: 800, fontSize: 44, lineHeight: 1, color: "#fff", ...NUM }}>
          {value.toFixed(0)}
          <Box component="span" sx={{ fontSize: 22, ml: 0.25 }}>%</Box>
        </Typography>
      </Stack>
    </Box>
  );
}

/** Une mesure du bandeau : libellé discret, valeur en grand, précision dessous. */
export function HeroFigure({ label, value, detail, color, onClick }: { label: string; value: ReactNode; detail?: ReactNode; color?: string; onClick?: () => void }) {
  const inner = (
    <Stack spacing={0.25} sx={{ textAlign: "left", py: 0.5, px: 1, borderRadius: 1.5 }}>
      <Typography variant="body2" sx={{ color: INK_SOFT }}>{label}</Typography>
      <Typography sx={{ fontFamily: DISPLAY, fontWeight: 800, fontSize: 30, lineHeight: 1.1, whiteSpace: "nowrap", color: color ?? "#fff", ...NUM }}>{value}</Typography>
      {detail && <Typography variant="caption" sx={{ color: INK_SOFT }}>{detail}</Typography>}
    </Stack>
  );
  return onClick ? (
    <ButtonBase onClick={onClick} sx={{ borderRadius: 1.5, justifyContent: "flex-start", alignItems: "flex-start", "&:hover": { bgcolor: "rgba(255,255,255,0.06)" }, "&:focus-visible": { outline: "2px solid #fff" } }}>
      {inner}
    </ButtonBase>
  ) : (
    inner
  );
}

/** Panneau clair : un titre en phrase, un lien discret, le contenu. */
export function Panel({ title, onOpen, children, span }: { title: string; onOpen?: () => void; children: ReactNode; span?: number }) {
  const { t } = useTranslation();
  return (
    <Paper elevation={0} sx={{ p: 2.25, border: "1px solid", borderColor: "divider", borderRadius: 2, gridColumn: span ? `span ${span}` : undefined }}>
      <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 1.75 }}>
        <Typography variant="subtitle1" fontWeight={700} sx={{ color: INK }}>{title}</Typography>
        {onOpen && (
          <ButtonBase onClick={onOpen} sx={{ fontSize: 13, color: "primary.main", fontWeight: 600, borderRadius: 1, px: 0.5, "&:hover": { textDecoration: "underline" } }}>
            {t("ceoIndicators.open")}
          </ButtonBase>
        )}
      </Stack>
      {children}
    </Paper>
  );
}

export default function CeoIndicators({
  departments,
  members,
  evaluations,
  scope = "company",
  population: populationProp,
  enpsTeam,
  team,
}: {
  departments: Department[];
  members: UserRecord[];
  evaluations: Evaluation[];
  /** « company » pour le dirigeant ; « team » pour un manager (son équipe, ses services). */
  scope?: "company" | "team";
  /** Personnes comptées (par défaut : tous les comptes actifs hors dirigeant). */
  population?: UserRecord[];
  /** eNPS d'une équipe plutôt que de l'organisation. */
  enpsTeam?: number | null;
  /** Côté manager : les accès à l'action (à accompagner, revue) remplacent l'eNPS,
   *  déjà lu dans « Climat et engagement ». */
  team?: { supportCount: number; supportThreshold: number; reviewCount: number };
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
      .get<EnpsResults>("/enps-responses/results/", { params: { campaign: current.id, ...(enpsTeam ? { team: enpsTeam } : {}) }, silent: true })
      .then((r) => setEnps(r.data))
      .catch(() => setEnps(null));
  }, [current?.id, enpsTeam]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!current) {
    return (
      <Paper elevation={0} sx={{ p: 2.5, border: "1px solid", borderColor: "divider", borderRadius: 2 }}>
        <Typography variant="body2" color="text.secondary">{t("ceoIndicators.noCampaign")}</Typography>
      </Paper>
    );
  }

  const population = populationProp ?? members.filter((m) => m.is_active && m.role !== "COMPANY_ADMIN" && m.role !== "SUPER_ADMIN");
  // Les évaluations comptées sont celles de la population : pour un manager, son équipe sans lui-même.
  const inScope = new Set(population.map((m) => m.id));
  const now = evaluations.filter((e) => e.campaign === current.id && inScope.has(e.user));
  const before = previous ? evaluations.filter((e) => e.campaign === previous.id && inScope.has(e.user)) : [];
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
  const rated = ratingCounts.reduce((s, x) => s + x.n, 0) || 1;
  const quad = (hi: boolean, si: boolean) => now.filter((e) => (Number(e.hsi) >= MID) === hi && (Number(e.ssi) >= MID) === si).length;

  const deptRows = departments
    .map((d) => {
      const ids = new Set(members.filter((m) => m.department === d.id).map((m) => m.id));
      const evs = now.filter((e) => ids.has(e.user));
      return { d, n: evs.length, avg: average(evs.map((e) => Number(e.altitude_percentage))) };
    })
    .filter((x) => x.n > 0)
    .sort((a, b) => b.avg - a.avg);
  const scaleMax = Math.max(125, ...deptRows.map((x) => x.avg));

  const company = enpsTeam ? enps?.teams.find((x) => x.team === enpsTeam) ?? enps?.company : enps?.company;
  const enpsValue = company?.published && company.enps != null ? company.enps : null;
  const signed = (v: number, digits = 1) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(digits).replace(".", ",")}`;

  const quadrants = [
    { key: "quadrantExperts", n: quad(true, false), color: HARD_SKILLS_COLOR },
    { key: "quadrantTalents", n: quad(true, true), color: performanceColors.OUTSTANDING },
    { key: "quadrantWatch", n: quad(false, false), color: performanceColors.VERY_LOW },
    { key: "quadrantRelational", n: quad(false, true), color: SOFT_SKILLS_COLOR },
  ];

  return (
    <Stack spacing={2}>
      {/* Le bandeau : la seule pièce affirmée du panneau. */}
      <Box sx={{ bgcolor: INK, color: "#fff", borderRadius: 3, px: { xs: 2.5, md: 4 }, py: { xs: 2.5, md: 3 }, position: "relative", overflow: "hidden" }}>
        <Stack direction={{ xs: "column", md: "row" }} spacing={{ xs: 2.5, md: 4 }} alignItems={{ md: "center" }} sx={{ position: "relative" }}>
          <Stack direction="row" spacing={3} alignItems="center">
            <AltitudeRing value={avgNow} />
            <Box>
              <Typography sx={{ fontFamily: DISPLAY, fontWeight: 800, fontSize: 26, lineHeight: 1.15 }}>{t(scope === "team" ? "ceoIndicators.heroTitleTeam" : "ceoIndicators.heroTitle")}</Typography>
              <Typography variant="body2" sx={{ color: INK_SOFT, mt: 0.5 }}>{t("ceoIndicators.subtitle", { campaign: current.name })}</Typography>
              <Typography variant="body2" sx={{ color: INK_SOFT, mt: 1.5 }}>
                {t("ceoIndicators.altitude")} · {t(`common.performance.${ratingForAltitude(avgNow)}`)}
              </Typography>
            </Box>
          </Stack>
          <Box sx={{ flex: 1, display: "grid", gap: 1, gridTemplateColumns: { xs: "1fr 1fr", sm: team ? "repeat(2, 1fr)" : "repeat(3, 1fr)" }, rowGap: 1.5, borderLeft: { md: "1px solid rgba(255,255,255,0.14)" }, pl: { md: 3 } }}>
            <HeroFigure
              label={t("ceoIndicators.evolution")}
              value={delta === null ? "—" : `${signed(delta)} pts`}
              color={delta === null ? undefined : delta >= 0 ? "#7fdc8a" : "#ff9a8a"}
              detail={delta === null ? t("ceoIndicators.noPrevious") : `${up} ${t("ceoIndicators.up")} · ${down} ${t("ceoIndicators.down")}`}
            />
            <HeroFigure
              label={t("ceoIndicators.coverageShort")}
              value={`${coverage} %`}
              detail={t("ceoIndicators.coverageValue", { done, total })}
              onClick={() => navigate("/evaluations")}
            />
{team ? (
              <>
                <HeroFigure
                  label={t("ceoIndicators.toSupport")}
                  value={String(team.supportCount)}
                  color={team.supportCount ? "#ffb37a" : "#7fdc8a"}
                  detail={t("ceoIndicators.toSupportDetail", { threshold: team.supportThreshold })}
                  onClick={() => navigate("/action-plans?focus=support")}
                />
                <HeroFigure
                  label={t("ceoIndicators.review")}
                  value={String(team.reviewCount)}
                  detail={t("ceoIndicators.reviewDetail")}
                  onClick={() => navigate("/directors-performance-review")}
                />
              </>
            ) : (
            <HeroFigure
              label={t("ceoIndicators.enpsShort")}
              value={enpsValue === null ? "—" : `${enpsValue > 0 ? "+" : ""}${enpsValue}`}
              color={enpsValue === null ? undefined : enpsReading(enpsValue).color}
              detail={
                enpsValue === null
                  ? `${t("ceoIndicators.notPublished")} · ${company?.respondents ?? 0} / ${company?.min_respondents ?? "—"}`
                  : `${t(`ceoIndicators.enpsReading.${enpsReading(enpsValue).key}`)} · ${t("ceoIndicators.enpsRespondents", { respondents: company!.respondents, headcount: company!.headcount })}`
              }
              onClick={() => navigate("/cohesion")}
            />
            )}
          </Box>
        </Stack>
      </Box>

      <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", md: "repeat(2, 1fr)" } }}>
        <Panel title={t("ceoIndicators.ratingsTitle")} onOpen={() => navigate("/talents-dashboard")}>
          <Box sx={{ display: "flex", height: 12, borderRadius: 6, overflow: "hidden", mb: 2, bgcolor: "action.hover" }}>
            {ratingCounts.filter((x) => x.n).map((x) => (
              <Tooltip key={x.r} title={`${t(`common.performance.${x.r}`)} : ${x.n}`}>
                <Box sx={{ flex: x.n, bgcolor: performanceColors[x.r], "& + &": { borderLeft: "2px solid #fff" } }} />
              </Tooltip>
            ))}
          </Box>
          <Stack spacing={1}>
            {ratingCounts.map((x) => (
              <Stack key={x.r} direction="row" alignItems="center" spacing={1.5}>
                <Box sx={{ width: 4, height: 18, borderRadius: 2, bgcolor: performanceColors[x.r], flexShrink: 0 }} />
                <Typography variant="body2" sx={{ flex: 1 }} noWrap>{t(`common.performance.${x.r}`)}</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ width: 44, textAlign: "right", ...NUM }}>{Math.round((x.n / rated) * 100)} %</Typography>
                <Typography variant="body2" fontWeight={700} sx={{ width: 36, textAlign: "right", ...NUM }}>{x.n}</Typography>
              </Stack>
            ))}
          </Stack>
        </Panel>

        <Panel title={t("ceoIndicators.id3aTitle")} onOpen={() => navigate("/id3a-matrix")}>
          {/* Une vraie matrice : Aptitudes en ordonnée, Attitudes en abscisse, seuil 3 sur 5. */}
          <Stack direction="row" spacing={1}>
            <Typography variant="caption" sx={{ writingMode: "vertical-rl", transform: "rotate(180deg)", color: HARD_SKILLS_COLOR, fontWeight: 700, textAlign: "center" }}>
              {t("ceoIndicators.aptitudes")}
            </Typography>
            <Box sx={{ flex: 1 }}>
              <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "2px", bgcolor: "divider", borderRadius: 1.5, overflow: "hidden" }}>
                {quadrants.map((q) => (
                  <Stack key={q.key} spacing={0.25} sx={{ bgcolor: "background.paper", p: 1.5, minHeight: 78, position: "relative" }}>
                    <Box sx={{ position: "absolute", inset: 0, bgcolor: q.color, opacity: 0.07 }} />
                    <Typography sx={{ fontFamily: DISPLAY, fontWeight: 800, fontSize: 28, lineHeight: 1, color: q.color, ...NUM, position: "relative" }}>{q.n}</Typography>
                    <Typography variant="body2" sx={{ position: "relative" }}>{t(`id3aMatrix.${q.key}`)}</Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ position: "relative", ...NUM }}>
                      {Math.round((q.n / (now.length || 1)) * 100)} %
                    </Typography>
                  </Stack>
                ))}
              </Box>
              <Typography variant="caption" sx={{ display: "block", textAlign: "center", mt: 0.5, color: SOFT_SKILLS_COLOR, fontWeight: 700 }}>
                {t("ceoIndicators.attitudes")}
              </Typography>
            </Box>
          </Stack>
        </Panel>

        {deptRows.length > 0 && (
        <Panel title={t(scope === "team" ? "ceoIndicators.servicesTitle" : "ceoIndicators.directionsTitle")} span={2}>
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: -1, mb: 1.5 }}>
            {t(scope === "team" ? "ceoIndicators.servicesHint" : "ceoIndicators.directionsHint")}
          </Typography>
          <Box sx={{ display: "grid", columnGap: 4, rowGap: 0.5, gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" } }}>
            {deptRows.map((x) => {
              const color = performanceColors[ratingForAltitude(x.avg)];
              return (
                <ButtonBase
                  key={x.d.id}
                  onClick={() => navigate(`/departments/${x.d.id}`)}
                  sx={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 140px 48px", alignItems: "center", gap: 1.5, py: 0.6, px: 0.75, borderRadius: 1, textAlign: "left", "&:hover": { bgcolor: "action.hover" }, "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main" } }}
                >
                  <Typography variant="body2" noWrap title={x.d.name}>{x.d.name}</Typography>
                  <Box sx={{ position: "relative", height: 8, borderRadius: 4, bgcolor: "action.hover" }}>
                    <Box sx={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${(x.avg / scaleMax) * 100}%`, borderRadius: 4, bgcolor: color }} />
                    <Box sx={{ position: "absolute", left: `${(90 / scaleMax) * 100}%`, top: -3, bottom: -3, width: "2px", bgcolor: INK, opacity: 0.55 }} />
                  </Box>
                  <Typography variant="body2" fontWeight={700} sx={{ textAlign: "right", color, ...NUM }}>{x.avg.toFixed(0)} %</Typography>
                </ButtonBase>
              );
            })}
          </Box>
        </Panel>
        )}
      </Box>
    </Stack>
  );
}
