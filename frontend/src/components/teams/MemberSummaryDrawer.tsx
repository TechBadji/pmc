import CloseIcon from "@mui/icons-material/Close";
import TrendingDownIcon from "@mui/icons-material/TrendingDown";
import TrendingUpIcon from "@mui/icons-material/TrendingUp";
import { Avatar, Box, Button, Chip, Divider, Drawer, IconButton, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import type { Evaluation, UserRecord } from "@/api/types";
import { performanceColors } from "@/theme";
import { ratingForAltitude } from "@/utils/performance";

interface Props {
  member: UserRecord | null;
  /** Toutes les évaluations chargées par la page ; le panneau garde celles du membre. */
  evaluations: Evaluation[];
  canEvaluate: boolean;
  onClose: () => void;
}

/** Résumé de la fiche d'un collaborateur, ouvert depuis « Mon équipe » sans
 * quitter la liste : identité, parcours, dernière évaluation et son évolution,
 * points forts et à travailler, historique ; la page complète reste à un clic. */
export default function MemberSummaryDrawer({ member, evaluations, canEvaluate, onClose }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const history = member
    ? evaluations
        .filter((e) => e.user === member.id)
        .sort((a, b) => b.campaign_start_date.localeCompare(a.campaign_start_date))
    : [];
  const last = history[0];
  const previous = history[1];
  const delta = last && previous ? Number(last.altitude_percentage) - Number(previous.altitude_percentage) : null;
  const scores = last ? [...last.skill_scores].sort((a, b) => Number(b.score) - Number(a.score)) : [];
  const strengths = scores.slice(0, 3);
  const toWork = scores.length > 3 ? scores.slice(-3).reverse() : [];
  const color = (altitude: string) => performanceColors[ratingForAltitude(Number(altitude))];
  const years = (n: number | null | undefined) => (n == null ? "—" : t("teams.summary.years", { count: n }));

  const fact = (label: string, value: string) => (
    <Box key={label} sx={{ minWidth: 0 }}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography fontWeight={600}>{value}</Typography>
    </Box>
  );

  return (
    <Drawer anchor="right" open={member !== null} onClose={onClose} PaperProps={{ sx: { width: { xs: "100%", sm: 440 } } }}>
      {member && (
        <Stack spacing={2.5} sx={{ p: 3 }}>
          <Stack direction="row" spacing={2} alignItems="center">
            <Avatar src={member.avatar ?? undefined} sx={{ width: 64, height: 64, bgcolor: "primary.main" }}>
              {(member.full_name || member.email).charAt(0).toUpperCase()}
            </Avatar>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="h6" fontWeight={700} noWrap>{member.full_name || member.email}</Typography>
              <Typography color="text.secondary" noWrap>{member.position || "—"}</Typography>
              <Typography variant="body2" color="text.secondary" noWrap>{member.department_name ?? ""}</Typography>
            </Box>
            <IconButton onClick={onClose} aria-label={t("common.close")}><CloseIcon /></IconButton>
          </Stack>

          <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1.5 }}>
            {fact(t("teams.age"), member.age == null ? "—" : String(member.age))}
            {fact(t("teams.summary.inCompany"), years(member.years_in_company))}
            {fact(t("teams.summary.inRole"), years(member.years_in_current_role))}
            {fact(t("teams.summary.experience"), years(member.total_experience_years))}
          </Box>

          <Divider />

          {!last ? (
            <Typography color="text.secondary">{t("teams.summary.noEvaluation")}</Typography>
          ) : (
            <>
              <Box>
                <Typography variant="caption" color="text.secondary">
                  {t("teams.summary.lastEvaluation", { campaign: last.campaign_name })}
                </Typography>
                <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Typography variant="h4" fontWeight={700} sx={{ color: color(last.altitude_percentage) }}>
                    {last.altitude_percentage}%
                  </Typography>
                  <Chip
                    size="small"
                    label={t(`common.performance.${last.performance_rating}`)}
                    sx={{
                      bgcolor: performanceColors[last.performance_rating] + "22",
                      color: performanceColors[last.performance_rating],
                      fontWeight: 600,
                    }}
                  />
                  {delta !== null && (
                    <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color: delta >= 0 ? "success.main" : "error.main" }}>
                      {delta >= 0 ? <TrendingUpIcon fontSize="small" /> : <TrendingDownIcon fontSize="small" />}
                      <Typography variant="body2" fontWeight={600}>
                        {t("teams.summary.vsPrevious", { delta: `${delta >= 0 ? "+" : ""}${delta.toFixed(1)}` })}
                      </Typography>
                    </Stack>
                  )}
                </Stack>
              </Box>
              <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1.5 }}>
                {fact(t("teams.summary.business"), `${last.business_objectives_score}%`)}
                {fact(t("teams.summary.people"), `${last.people_objectives_score}%`)}
                {fact(t("teams.summary.hsi"), last.hsi)}
                {fact(t("teams.summary.ssi"), last.ssi)}
              </Box>

              {strengths.length > 0 && (
                <Box>
                  <Typography variant="subtitle2" fontWeight={700} color="success.main">{t("teams.summary.strengths")}</Typography>
                  {strengths.map((s) => (
                    <Stack key={s.id} direction="row" justifyContent="space-between" spacing={1}>
                      <Typography variant="body2" noWrap>{s.skill_name}</Typography>
                      <Typography variant="body2" fontWeight={600}>{s.score}</Typography>
                    </Stack>
                  ))}
                </Box>
              )}
              {toWork.length > 0 && (
                <Box>
                  <Typography variant="subtitle2" fontWeight={700} color="error.main">{t("teams.summary.toWork")}</Typography>
                  {toWork.map((s) => (
                    <Stack key={s.id} direction="row" justifyContent="space-between" spacing={1}>
                      <Typography variant="body2" noWrap>{s.skill_name}</Typography>
                      <Typography variant="body2" fontWeight={600}>{s.score}</Typography>
                    </Stack>
                  ))}
                </Box>
              )}

              {history.length > 1 && (
                <Box>
                  <Typography variant="subtitle2" fontWeight={700}>{t("teams.summary.history")}</Typography>
                  {history.slice(0, 5).map((e) => (
                    <Stack key={e.id} direction="row" justifyContent="space-between" spacing={1}>
                      <Typography variant="body2" noWrap>{e.campaign_name}</Typography>
                      <Typography variant="body2" fontWeight={600} sx={{ color: color(e.altitude_percentage) }}>
                        {e.altitude_percentage}%
                      </Typography>
                    </Stack>
                  ))}
                </Box>
              )}
            </>
          )}

          <Divider />
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Button variant="contained" onClick={() => navigate(`/evaluations?user=${member.id}`)}>
              {t("teams.summary.openFull")}
            </Button>
            {canEvaluate && (
              <Button variant="outlined" onClick={() => navigate(`/evaluations/new?user=${member.id}`)}>
                {t("teams.summary.newEvaluation")}
              </Button>
            )}
          </Stack>
        </Stack>
      )}
    </Drawer>
  );
}
