import AssignmentOutlinedIcon from "@mui/icons-material/AssignmentOutlined";
import EmojiEventsOutlinedIcon from "@mui/icons-material/EmojiEventsOutlined";
import FavoriteBorderOutlinedIcon from "@mui/icons-material/FavoriteBorderOutlined";
import HubOutlinedIcon from "@mui/icons-material/HubOutlined";
import ShieldOutlinedIcon from "@mui/icons-material/ShieldOutlined";
import { alpha, Box, Paper, Stack, Typography } from "@mui/material";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { apiClient } from "@/api/client";
import type { ActionPlan, CohesionAggregate, EvaluationCampaign, Evaluation, Paginated, PsiResults } from "@/api/types";
import { GLOBAL_READING_COLORS, globalReading } from "@/utils/psychologicalSafety";

interface EnpsTeam {
  team: number;
  respondents: number;
  headcount: number;
  published: boolean;
  min_respondents: number;
  enps?: number;
  percentages?: { promoter: number; passive: number; detractor: number };
}

interface Props {
  /** Équipe lue : la direction encadrée, sinon le département du manager. */
  teamId: number | null;
  /** Dernière évaluation de chaque membre encadré (hors manager). */
  lastEvaluations: Evaluation[];
}

const GOOD = "#3F9142";
const WATCH = "#D9822B";
const BAD = "#C0392B";
const NEUTRAL = "#7A7F87";

/** Tuile d'indicateur : bandeau de couleur, chiffre, ligne d'explication. */
export function Tile(props: {
  icon: ReactNode;
  label: string;
  value: string;
  caption: string;
  color: string;
  onClick?: () => void;
}) {
  const { icon, label, value, caption, color, onClick } = props;
  return (
    <Paper
      elevation={0}
      onClick={onClick}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={(e) => {
        if (onClick && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onClick();
        }
      }}
      sx={{
        p: 2,
        borderRadius: 3,
        border: "1px solid",
        borderColor: "divider",
        borderTop: `4px solid ${color}`,
        cursor: onClick ? "pointer" : "default",
        transition: "box-shadow 150ms ease, transform 150ms ease",
        "&:hover": onClick ? { boxShadow: `0 6px 18px ${alpha(color, 0.18)}`, transform: "translateY(-1px)" } : undefined,
        minWidth: 0,
      }}
    >
      <Stack direction="row" spacing={1} alignItems="center" sx={{ color, mb: 1 }}>
        {icon}
        <Typography variant="body2" fontWeight={700} noWrap>{label}</Typography>
      </Stack>
      <Typography sx={{ fontSize: 30, fontWeight: 800, lineHeight: 1.1, color }}>{value}</Typography>
      <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }}>{caption}</Typography>
    </Paper>
  );
}

/** Indicateurs globaux de l'équipe, repris des rubriques de la plateforme :
 * cohésion, sécurité psychologique, eNPS, plans d'action et répartition des
 * performances. Les API ne renvoient au manager que ses équipes, et ne
 * publient un résultat d'enquête qu'au-delà du seuil de répondants. */
export default function ManagerTeamIndicators({ teamId, lastEvaluations }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [campaign, setCampaign] = useState<EvaluationCampaign | null>(null);
  const [cohesion, setCohesion] = useState<CohesionAggregate | null>(null);
  const [psi, setPsi] = useState<PsiResults | null>(null);
  const [enps, setEnps] = useState<EnpsTeam[] | null>(null);
  const [plans, setPlans] = useState<ActionPlan[] | null>(null);

  useEffect(() => {
    apiClient
      .get<CohesionAggregate>("/cohesion-responses/aggregate/", { silent: true })
      .then((r) => setCohesion(r.data))
      .catch(() => setCohesion(null));
    apiClient
      .get<Paginated<ActionPlan>>("/action-plans/", { params: { page_size: 500 }, silent: true })
      .then((r) => setPlans(r.data.results))
      .catch(() => setPlans(null));
    // Campagne de référence des enquêtes : la plus récente déjà ouverte.
    apiClient
      .get<Paginated<EvaluationCampaign>>("/evaluation-campaigns/", { params: { page_size: 500 }, silent: true })
      .then((r) => {
        const today = new Date().toISOString().slice(0, 10);
        const started = r.data.results
          .filter((c) => c.start_date <= today)
          .sort((a, b) => b.start_date.localeCompare(a.start_date));
        setCampaign(started[0] ?? null);
      })
      .catch(() => setCampaign(null));
  }, []);

  useEffect(() => {
    if (!campaign) return;
    apiClient
      .get<PsiResults>("/psychological-safety-responses/results/", { params: { campaign: campaign.id }, silent: true })
      .then((r) => setPsi(r.data))
      .catch(() => setPsi(null));
    apiClient
      .get<{ teams: EnpsTeam[] }>("/enps-responses/results/", { params: { campaign: campaign.id }, silent: true })
      .then((r) => setEnps(r.data.teams))
      .catch(() => setEnps(null));
  }, [campaign]);

  const pick = <T extends { team: number }>(rows: T[] | undefined | null): T | undefined =>
    rows?.find((r) => r.team === teamId) ?? rows?.[0];
  const notEnough = (n: number, min: number) => t("dashboard.manager.kpi.notEnough", { count: n, min });

  // Cohésion : dernier avis de chacun, note /5.
  const coh = pick(cohesion?.directions);
  const cohScore = coh?.published && coh.score != null ? coh.score : null;
  const cohColor = cohScore == null ? NEUTRAL : cohScore >= 4 ? GOOD : cohScore >= 3 ? WATCH : BAD;
  const cohCaption = !coh
    ? t("dashboard.manager.kpi.noData")
    : cohScore == null
      ? notEnough(coh.respondents, coh.min_respondents)
      : t("dashboard.manager.kpi.participation", {
          n: coh.respondents,
          total: coh.headcount ?? "—",
        });

  // Sécurité psychologique : indice global /5 et lecture du cabinet.
  const ps = pick(psi?.teams);
  const psScore = ps?.published && ps.global != null ? ps.global : null;
  const psColor = psScore == null ? NEUTRAL : GLOBAL_READING_COLORS[globalReading(psScore)];
  const psCaption = !ps
    ? t("dashboard.manager.kpi.noData")
    : psScore == null
      ? notEnough(ps.respondents, ps.min_respondents)
      : `${t(`dashboard.manager.kpi.psiReading.${globalReading(psScore)}`)} · ${t("dashboard.manager.kpi.participation", { n: ps.respondents, total: ps.headcount })}`;

  // eNPS : de -100 à +100.
  const en = pick(enps);
  const enScore = en?.published && en.enps != null ? en.enps : null;
  const enColor = enScore == null ? NEUTRAL : enScore > 0 ? GOOD : enScore === 0 ? WATCH : BAD;
  const enCaption = !en
    ? t("dashboard.manager.kpi.noData")
    : enScore == null || !en.percentages
      ? notEnough(en.respondents, en.min_respondents)
      : t("dashboard.manager.kpi.enpsSplit", { promoters: en.percentages.promoter, detractors: en.percentages.detractor });

  // Plans d'action : en cours et en retard.
  const today = new Date().toISOString().slice(0, 10);
  const open = (plans ?? []).filter((p) => p.status !== "DONE");
  const late = open.filter((p) => p.due_date && p.due_date < today);
  const done = (plans ?? []).filter((p) => p.status === "DONE").length;
  const planColor = plans === null || !plans.length ? NEUTRAL : late.length ? BAD : GOOD;

  // Répartition des performances : part de l'équipe à 90 % et plus (TPR) et au-delà de 100 % (TOPR).
  const altitudes = lastEvaluations.map((e) => Number(e.altitude_percentage));
  const tpr = altitudes.length ? Math.round((altitudes.filter((v) => v >= 90).length / altitudes.length) * 100) : null;
  const topr = altitudes.length ? Math.round((altitudes.filter((v) => v > 100).length / altitudes.length) * 100) : null;
  const tprColor = tpr == null ? NEUTRAL : tpr >= 70 ? GOOD : tpr >= 40 ? WATCH : BAD;

  return (
    <Box>
      <Stack direction="row" alignItems="baseline" spacing={1} sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
        <Typography variant="subtitle1" fontWeight={700}>{t("dashboard.manager.kpi.title")}</Typography>
        {campaign && (
          <Typography variant="body2" color="text.secondary">
            {t("dashboard.manager.kpi.campaign", { name: campaign.name })}
          </Typography>
        )}
      </Stack>
      <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)", lg: "repeat(5, 1fr)" } }}>
        <Tile
          icon={<HubOutlinedIcon fontSize="small" />}
          label={t("dashboard.manager.kpi.cohesion")}
          value={cohScore == null ? "—" : `${cohScore.toFixed(2)} / 5`}
          caption={cohCaption}
          color={cohColor}
          onClick={() => navigate("/cohesion?view=cohesion")}
        />
        <Tile
          icon={<ShieldOutlinedIcon fontSize="small" />}
          label={t("dashboard.manager.kpi.psi")}
          value={psScore == null ? "—" : `${psScore.toFixed(1)} / 5`}
          caption={psCaption}
          color={psColor}
          onClick={() => navigate("/cohesion?view=psi")}
        />
        <Tile
          icon={<FavoriteBorderOutlinedIcon fontSize="small" />}
          label="eNPS"
          value={enScore == null ? "—" : `${enScore > 0 ? "+" : ""}${enScore}`}
          caption={enCaption}
          color={enColor}
          onClick={() => navigate("/cohesion?view=enps")}
        />
        <Tile
          icon={<AssignmentOutlinedIcon fontSize="small" />}
          label={t("dashboard.manager.kpi.actionPlans")}
          value={plans === null ? "—" : String(open.length)}
          caption={
            plans === null
              ? t("dashboard.manager.kpi.noData")
              : t("dashboard.manager.kpi.plansSplit", { late: late.length, done })
          }
          color={planColor}
          onClick={() => navigate("/action-plans")}
        />
        <Tile
          icon={<EmojiEventsOutlinedIcon fontSize="small" />}
          label={t("dashboard.manager.kpi.tpr")}
          value={tpr == null ? "—" : `${tpr}%`}
          caption={
            topr == null
              ? t("dashboard.manager.kpi.noData")
              : t("dashboard.manager.kpi.toprCaption", { topr, n: altitudes.length })
          }
          color={tprColor}
          onClick={() => navigate("/talents-dashboard")}
        />
      </Box>
    </Box>
  );
}
