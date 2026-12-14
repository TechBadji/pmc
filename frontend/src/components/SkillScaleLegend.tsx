import { Box, Stack, Tooltip, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { SCALE_LEVELS, type SkillScaleKind } from "@/utils/skillScale";

/** Légende 1 à 5 d'une échelle de compétence, comme celle de la fiche de
 *  cohésion : le libellé en clair, la phrase complète au survol. */
export default function SkillScaleLegend({ kind, color, title }: { kind: SkillScaleKind; color: string; title?: string }) {
  const { t } = useTranslation();
  return (
    <Box sx={{ px: 1.5, py: 1, bgcolor: `${color}0d`, borderBottom: "1px solid", borderColor: "divider" }}>
      <Typography variant="caption" fontWeight={700} sx={{ color, display: "block", mb: 0.5 }}>
        {title ?? t("skillScale.legendTitle")}
      </Typography>
      <Stack direction="row" spacing={0.75}>
        {SCALE_LEVELS.map((n) => (
          <Tooltip key={n} title={t(`skillScale.${kind}.${n}.desc`)} arrow>
            <Stack spacing={0.4} alignItems="center" tabIndex={0}
              sx={{ flex: "1 1 0", minWidth: 0, px: 0.5, py: 0.6, borderRadius: 1, bgcolor: "background.paper", border: "1px solid", borderColor: "divider", cursor: "help", textAlign: "center" }}>
              <Box sx={{ width: 20, height: 20, flexShrink: 0, borderRadius: "50%", bgcolor: color, color: "#fff", fontSize: 12, fontWeight: 700, display: "grid", placeItems: "center" }}>
                {n}
              </Box>
              <Typography variant="caption" lang="fr" sx={{ lineHeight: 1.2, fontSize: 11, hyphens: "auto", overflowWrap: "anywhere" }}>{t(`skillScale.${kind}.${n}.label`)}</Typography>
            </Stack>
          </Tooltip>
        ))}
      </Stack>
    </Box>
  );
}
