import { Box, Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { PerformanceRating } from "@/api/types";
import { performanceColors } from "@/theme";

const TIERS: PerformanceRating[] = ["VERY_LOW", "LOW", "AVERAGE", "GOOD", "OUTSTANDING"];

/** Échelle des performances ID-PMC : les cinq paliers d'Altitude, aux couleurs de la matrice ID-3A. */
export default function PerformanceScaleLegend() {
  const { t } = useTranslation();
  return (
    <Box sx={{ px: 1.5, py: 1, border: "1px solid", borderColor: "divider", borderRadius: 1, bgcolor: "background.paper" }}>
      <Typography variant="caption" fontWeight={700} sx={{ display: "block" }}>{t("performanceScale.title")}</Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.75 }}>{t("performanceScale.hint")}</Typography>
      <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap">
        {TIERS.map((k) => (
          <Stack key={k} direction="row" spacing={0.75} alignItems="center"
            sx={{ flex: "1 1 140px", px: 1, py: 0.6, borderRadius: 1, border: "1px solid", borderColor: "divider", borderLeft: `4px solid ${performanceColors[k]}` }}>
            <Box sx={{ width: 12, height: 12, borderRadius: "50%", border: `2.5px solid ${performanceColors[k]}`, flexShrink: 0 }} />
            <Typography variant="caption" sx={{ lineHeight: 1.2 }}>{t(`common.performance.${k}`)}</Typography>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}
