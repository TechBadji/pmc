import { Box, Chip, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { SkillMatrix } from "@/api/types";
import SkillLevelGuide from "@/components/SkillLevelGuide";
import SkillScaleLegend from "@/components/SkillScaleLegend";
import { HARD_SKILLS_COLOR, SOFT_SKILLS_COLOR } from "@/theme";

/** Un référentiel présenté comme dans le formulaire d'évaluation : bandeau de
 *  couleur Aptitudes / Attitudes, échelle 1 à 5, puis chaque compétence avec
 *  sa description détaillée, sa grille 1 à 5 (icône) et sa pondération. */
export default function SkillReferentialCard({ matrix }: { matrix: SkillMatrix }) {
  const { t } = useTranslation();
  const hard = matrix.type === "HARD";
  const color = hard ? HARD_SKILLS_COLOR : SOFT_SKILLS_COLOR;
  const kind = hard ? "hard" : "soft";
  const items = [...matrix.items].sort((a, b) => a.order - b.order);
  return (
    <Paper elevation={0} sx={{ flex: 1, minWidth: 0, border: "1px solid", borderColor: "divider", overflow: "hidden" }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ px: 2, py: 1.25, bgcolor: color }}>
        <Typography sx={{ color: "#fff", fontWeight: 700 }}>
          {hard ? t("evaluationForm.aptitudes") : t("evaluationForm.attitudes")}
        </Typography>
        <Chip size="small" label={hard ? "HSI" : "SSI"} sx={{ bgcolor: "rgba(255,255,255,0.2)", color: "#fff", fontWeight: 700 }} />
      </Stack>
      <SkillScaleLegend kind={kind} color={color} />
      {items.some((it) => it.level_descriptors?.length === 5) && (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", px: 1.5, py: 0.75, borderBottom: "1px solid", borderColor: "divider" }}>
          {t("skillScale.guideHint")}
        </Typography>
      )}
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>{t("skills.competency")}</TableCell>
            <TableCell align="right" sx={{ width: 56 }}>{t("referential.weight")}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {items.map((item, i) => (
            <TableRow key={item.id} hover>
              <TableCell>
                <Box component="span" sx={{ fontWeight: 600 }}>{i + 1}. {item.name}</Box>
                {item.level_descriptors?.length === 5 && (
                  <SkillLevelGuide name={item.name} descriptors={item.level_descriptors} kind={kind} color={color} />
                )}
                <Typography variant="caption" color={item.description ? "text.secondary" : "text.disabled"}
                  sx={{ display: "block", lineHeight: 1.35, mt: 0.25, whiteSpace: "pre-line", fontStyle: item.description ? "normal" : "italic" }}>
                  {item.description || t("referential.noDescription")}
                </Typography>
              </TableCell>
              <TableCell align="right">{item.weight}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Paper>
  );
}
