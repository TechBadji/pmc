import InfoIcon from "@mui/icons-material/Info";
import { Box, IconButton, Stack, Tooltip, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { SCALE_LEVELS, type SkillScaleKind } from "@/utils/skillScale";

/** Grille propre à une compétence : ce qu'on observe à chaque niveau, du 1
 *  au 5. Le ou les niveaux de la note saisie sont mis en avant. */
export default function SkillLevelGuide({ name, descriptors, kind, color, score }: {
  name: string;
  descriptors: string[];
  kind: SkillScaleKind;
  color: string;
  score?: unknown;
}) {
  const { t } = useTranslation();
  const n = Number(String(score ?? "").replace(",", "."));
  const active = Number.isFinite(n) && n >= 1 && n <= 5 ? [Math.floor(n), Math.ceil(n)] : [];
  const body = (
    <Box sx={{ maxWidth: 460, p: 0.5 }}>
      <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 0.75 }}>
        {t("skillScale.guideTitle", { name })}
      </Typography>
      <Stack spacing={0.6}>
        {SCALE_LEVELS.map((lvl) => {
          const on = active.includes(lvl);
          return (
            <Stack key={lvl} direction="row" spacing={1} alignItems="flex-start"
              sx={{ p: 0.6, borderRadius: 1, bgcolor: on ? `${color}22` : "transparent", border: "1px solid", borderColor: on ? color : "transparent" }}>
              <Box sx={{ width: 20, height: 20, flexShrink: 0, borderRadius: "50%", bgcolor: color, color: "#fff", fontSize: 12, fontWeight: 700, display: "grid", placeItems: "center", mt: 0.1 }}>
                {lvl}
              </Box>
              <Box>
                <Typography variant="caption" fontWeight={700} sx={{ display: "block", lineHeight: 1.3 }}>
                  {t(`skillScale.${kind}.${lvl}.label`)}
                </Typography>
                <Typography variant="caption" sx={{ display: "block", lineHeight: 1.35 }}>
                  {descriptors[lvl - 1]}
                </Typography>
              </Box>
            </Stack>
          );
        })}
      </Stack>
    </Box>
  );
  return (
    <Tooltip title={body} arrow placement="right" enterTouchDelay={0} leaveTouchDelay={8000}
      slotProps={{ tooltip: { sx: { bgcolor: "background.paper", color: "text.primary", boxShadow: 4, border: "1px solid", borderColor: "divider", maxWidth: 480 } }, arrow: { sx: { color: "background.paper" } } }}>
      <IconButton size="small" aria-label={t("skillScale.guideTitle", { name })} sx={{ color: "#1E6FD9", ml: 0.5, p: 0.25, verticalAlign: "middle", "&:hover": { color: "#1557B0" } }}>
        <InfoIcon sx={{ fontSize: 19 }} />
      </IconButton>
    </Tooltip>
  );
}
