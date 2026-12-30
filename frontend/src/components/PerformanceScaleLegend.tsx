import { Box, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { PerformanceRating } from "@/api/types";
import { performanceColors } from "@/theme";

// Mêmes bornes que ratingForAltitude : < 50, < 75, < 90, ≤ 100, > 100.
const TIERS: { key: PerformanceRating; range: string }[] = [
  { key: "VERY_LOW", range: "< 50 %" },
  { key: "LOW", range: "50 – 74 %" },
  { key: "AVERAGE", range: "75 – 89 %" },
  { key: "GOOD", range: "90 – 100 %" },
  { key: "OUTSTANDING", range: "> 100 %" },
];

/**
 * Échelle des performances ID-PMC, présentée comme une planche de cabinet de conseil :
 * surtitre, phrase-titre, barre continue en cinq segments, puis une colonne par palier
 * (numéro, nom, plage d'Altitude, lecture).
 */
export default function PerformanceScaleLegend() {
  const { t } = useTranslation();
  return (
    <Box component="section" aria-label={t("performanceScale.title")}
      sx={{ bgcolor: "background.paper", border: "1px solid", borderColor: "divider", borderRadius: 1, px: { xs: 2, sm: 3 }, py: { xs: 2, sm: 2.5 } }}>
      <Typography sx={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: "text.secondary" }}>
        {t("performanceScale.title")}
      </Typography>
      <Typography sx={{ fontSize: { xs: 17, sm: 19 }, fontWeight: 600, lineHeight: 1.3, mt: 0.5, mb: 2, maxWidth: 760 }}>
        {t("performanceScale.headline")}
      </Typography>

      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "repeat(5, 1fr)" }, columnGap: 0, rowGap: { xs: 1.5, md: 0 } }}>
        {TIERS.map(({ key, range }, i) => (
          <Box key={key} sx={{ display: { xs: "grid", md: "block" }, gridTemplateColumns: { xs: "4px 1fr" }, columnGap: 1.5 }}>
            <Box sx={{ bgcolor: performanceColors[key], height: { xs: "100%", md: 6 } }} />
            <Box sx={{ pt: { md: 1.5 }, px: { md: 2 }, pl: { md: i === 0 ? 0 : 2 },
              minWidth: 0, height: { md: "100%" },
              borderLeftStyle: "solid", borderLeftWidth: { xs: 0, md: i === 0 ? 0 : 1 }, borderColor: "divider" }}>
              <Typography sx={{ fontSize: 11, fontWeight: 700, color: "text.disabled", fontVariantNumeric: "tabular-nums" }}>
                {String(i + 1).padStart(2, "0")}
              </Typography>
              <Typography sx={{ fontSize: 14, fontWeight: 700, color: performanceColors[key], lineHeight: 1.25 }}>
                {t(`common.performance.${key}`).replace(/\s*\(.*\)\s*$/, "")}
              </Typography>
              <Typography sx={{ fontSize: 22, fontWeight: 300, lineHeight: 1.2, my: 0.25, fontVariantNumeric: "tabular-nums" }}>
                {range}
              </Typography>
              <Typography sx={{ fontSize: 12.5, color: "text.secondary", lineHeight: 1.45 }}>
                {t(`performanceScale.reading.${key}`)}
              </Typography>
            </Box>
          </Box>
        ))}
      </Box>

      <Typography sx={{ fontSize: 11.5, color: "text.secondary", mt: 2, pt: 1.25, borderTop: "1px solid", borderColor: "divider" }}>
        {t("performanceScale.hint")}
      </Typography>
    </Box>
  );
}
