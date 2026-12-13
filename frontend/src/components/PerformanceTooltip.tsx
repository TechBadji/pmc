import { Avatar, Box, Paper, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { Evaluation } from "@/api/types";
import { performanceColors } from "@/theme";

// sx forcé sur le tooltip MUI pour retirer son chrome gris foncé par défaut
// et ne laisser paraître que la Paper claire ci-dessous — même traitement
// que CustomTooltip sur la Matrice ID-3A (survol d'une vignette).
export const TOOLTIP_SLOT_SX = { bgcolor: "transparent", p: 0, m: 0, maxWidth: "none", boxShadow: "none" };

/** Contenu du hover — performance en cours (Altitude/HSI/SSI), même habillage
 * (Paper claire bordée) que CustomTooltip sur la Matrice ID-3A. */
export function PerformanceTooltip({ name, position, avatar, evaluation, hidePerformance }: { name: string; position: string; avatar: string | null; evaluation?: Evaluation; hidePerformance?: boolean }) {
  const { t } = useTranslation();
  return (
    <Paper elevation={0} sx={{ p: 1.5, minWidth: 200, border: "1px solid", borderColor: "divider" }}>
      <Stack direction="row" spacing={1.25} alignItems="center">
        <Avatar src={avatar ?? undefined} sx={{ width: 32, height: 32, fontSize: 14, bgcolor: "primary.main" }}>
          {name.charAt(0).toUpperCase()}
        </Avatar>
        <Box>
          <Typography variant="subtitle2" fontWeight={700} lineHeight={1.2}>
            {name}
          </Typography>
          <Typography variant="caption" color="text.secondary" display="block">
            {position}
          </Typography>
        </Box>
      </Stack>
      {hidePerformance ? null : evaluation ? (
        <>
          <Typography variant="body2" sx={{ mt: 0.75 }}>
            {t("evaluationForm.aptitudes")} (HSI): <strong>{Number(evaluation.hsi).toFixed(1)}</strong> ·{" "}
            {t("evaluationForm.attitudes")} (SSI): <strong>{Number(evaluation.ssi).toFixed(1)}</strong>
          </Typography>
          <Typography variant="body2" sx={{ color: performanceColors[evaluation.performance_rating] }}>
            {t("dashboard.manager.altitude")}: <strong>{evaluation.altitude_percentage}%</strong> —{" "}
            {t(`common.performance.${evaluation.performance_rating}`)}
          </Typography>
        </>
      ) : (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
          {t("evaluations.notEvaluated")}
        </Typography>
      )}
    </Paper>
  );
}

