import AutoAwesomeOutlinedIcon from "@mui/icons-material/AutoAwesomeOutlined";
import LibraryBooksOutlinedIcon from "@mui/icons-material/LibraryBooksOutlined";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiClient } from "@/api/client";
import type { SkillItem } from "@/api/types";
import ValidationSummary from "@/components/feedback/ValidationSummary";
import { HARD_SKILLS_COLOR, SOFT_SKILLS_COLOR } from "@/theme";
import { SCALE_LEVELS, type SkillScaleKind } from "@/utils/skillScale";
import { useIssues } from "@/utils/validation";

const MAX = 600;
const ADVISED = 220;
const EMPTY = ["", "", "", "", ""];

interface LibraryGrid {
  level_descriptors: string[];
  companies: string[];
}

/** Saisie de la grille 1 à 5 d'une compétence, à la manière des cabinets :
 *  on part d'un modèle ou d'une grille existante, on écrit d'abord le
 *  niveau 3 (l'attendu du poste), puis on décline vers le bas et le haut. */
export default function SkillGridEditorDialog({ item, kind, isSuperAdmin, onClose, onSaved }: {
  item: SkillItem | null;
  kind: SkillScaleKind;
  isSuperAdmin: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const color = kind === "hard" ? HARD_SKILLS_COLOR : SOFT_SKILLS_COLOR;
  const [form, setForm] = useState<string[]>(EMPTY);
  const [description, setDescription] = useState("");
  const [library, setLibrary] = useState<LibraryGrid[]>([]);
  const [sameCount, setSameCount] = useState(1);
  const [applyAll, setApplyAll] = useState(true);
  const [saving, setSaving] = useState(false);
  const issues = useIssues();

  useEffect(() => {
    if (!item) return;
    issues.clear();
    setForm(item.level_descriptors?.length === 5 ? [...item.level_descriptors] : EMPTY);
    setDescription(item.description ?? "");
    setLibrary([]);
    setSameCount(1);
    setApplyAll(true);
    if (isSuperAdmin) {
      apiClient
        .get<{ grids: LibraryGrid[]; same_name_count: number }>(`/skill-items/${item.id}/descriptor-library/`)
        .then((r) => {
          setLibrary(r.data.grids);
          setSameCount(r.data.same_name_count);
        })
        .catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id]);

  if (!item) return null;
  const filled = form.filter((x) => x.trim()).length;

  function fillTemplate() {
    setForm(SCALE_LEVELS.map((lvl) => t(`skillScale.editor.template.${kind}.${lvl}`, { name: item!.name })));
    issues.clear();
  }

  async function save(levels: string[]) {
    const texts = levels.map((x) => x.trim());
    const count = texts.filter((x) => x).length;
    const ok = issues.check([
      ...texts.map((x, i): [boolean, string, string] => [count > 0 && !x, t("validation.skillsAdmin.levelEmpty", { level: i + 1 }), `level${i + 1}`]),
      ...texts.map((x, i): [boolean, string, string] => [x.length > MAX, t("validation.skillsAdmin.levelTooLong", { level: i + 1, count: x.length }), `level${i + 1}`]),
      [description.trim().length > 2000, t("validation.skillsAdmin.descriptionTooLong", { count: description.trim().length }), "description"],
    ]);
    if (!ok) return;
    setSaving(true);
    try {
      await apiClient.post(`/skill-items/${item!.id}/set-descriptors/`, {
        level_descriptors: count ? texts : [],
        description: description.trim(),
        apply_to_same_name: applyAll && sameCount > 1,
      });
      onSaved();
    } catch {
      // le toast du client explique le refus ; la fenêtre reste ouverte pour corriger
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle sx={{ pb: 1 }}>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
          <span>{item.name}</span>
          <Chip size="small" label={kind === "hard" ? t("skillScale.editor.hard") : t("skillScale.editor.soft")} sx={{ bgcolor: `${color}22`, color, fontWeight: 600 }} />
        </Stack>
      </DialogTitle>
      <DialogContent>
        <Alert severity="info" icon={false} sx={{ mb: 2, py: 0.5 }}>
          <Typography variant="body2" fontWeight={700} sx={{ mb: 0.25 }}>{t("skillScale.editor.methodTitle")}</Typography>
          <Typography variant="body2">{t("skillScale.editor.method")}</Typography>
        </Alert>

        <TextField
          label={t("skillScale.editor.description")}
          helperText={issues.messageFor("description") ?? t("skillScale.editor.descriptionHint")}
          error={issues.has("description")}
          value={description}
          onChange={(e) => { setDescription(e.target.value); issues.clear(); }}
          multiline
          minRows={3}
          fullWidth
          size="small"
          sx={{ mb: 2 }}
        />
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
          <Typography variant="body2" fontWeight={600}>{t("skillScale.editor.startFrom")}</Typography>
          <Button size="small" variant="outlined" startIcon={<AutoAwesomeOutlinedIcon />} onClick={fillTemplate}>
            {t("skillScale.editor.useTemplate")}
          </Button>
          {library.map((g, i) => (
            <Button key={i} size="small" variant="outlined" startIcon={<LibraryBooksOutlinedIcon />}
              onClick={() => { setForm([...g.level_descriptors]); issues.clear(); }}
              title={g.level_descriptors[2]}>
              {t("skillScale.editor.useGrid", { companies: g.companies.slice(0, 2).join(", ") + (g.companies.length > 2 ? ` +${g.companies.length - 2}` : "") })}
            </Button>
          ))}
        </Stack>

        <Stack spacing={1.25}>
          {SCALE_LEVELS.map((lvl) => {
            const value = form[lvl - 1];
            const expected = lvl === 3;
            return (
              <Box key={lvl} sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "190px 1fr" }, gap: 1.5, p: 1.25, borderRadius: 1.5, border: "1px solid", borderColor: expected ? color : "divider", bgcolor: expected ? `${color}0d` : "transparent" }}>
                <Stack direction="row" spacing={1} alignItems="flex-start">
                  <Box sx={{ width: 26, height: 26, flexShrink: 0, borderRadius: "50%", bgcolor: color, color: "#fff", fontWeight: 700, display: "grid", placeItems: "center" }}>{lvl}</Box>
                  <Box>
                    <Typography variant="body2" fontWeight={700} sx={{ lineHeight: 1.25 }}>{t(`skillScale.${kind}.${lvl}.label`)}</Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block", lineHeight: 1.3 }}>{t(`skillScale.editor.axis.${kind}.${lvl}`)}</Typography>
                    {expected && <Chip size="small" label={t("skillScale.editor.expected")} sx={{ mt: 0.5, height: 20, fontSize: 11, bgcolor: color, color: "#fff" }} />}
                  </Box>
                </Stack>
                <TextField
                  value={value}
                  onChange={(e) => {
                    const next = [...form];
                    next[lvl - 1] = e.target.value;
                    setForm(next);
                    issues.clear();
                  }}
                  placeholder={t(`skillScale.editor.placeholder.${kind}.${lvl}`)}
                  error={issues.has(`level${lvl}`)}
                  helperText={issues.messageFor(`level${lvl}`) ?? (value.length > ADVISED ? t("skillScale.editor.tooLong", { count: value.length }) : `${value.length} / ${ADVISED}`)}
                  FormHelperTextProps={{ sx: { textAlign: issues.has(`level${lvl}`) ? "left" : "right", color: value.length > ADVISED && !issues.has(`level${lvl}`) ? "warning.main" : undefined } }}
                  multiline
                  minRows={2}
                  size="small"
                  fullWidth
                  autoFocus={expected}
                />
              </Box>
            );
          })}
        </Stack>

        {sameCount > 1 && (
          <FormControlLabel
            sx={{ mt: 1.5 }}
            control={<Checkbox checked={applyAll} onChange={(e) => setApplyAll(e.target.checked)} />}
            label={t("skillScale.editor.applyAll", { count: sameCount, name: item.name })}
          />
        )}
        <ValidationSummary issues={issues.issues} onClose={issues.clear} />
      </DialogContent>
      <DialogActions sx={{ justifyContent: "space-between", px: 3 }}>
        <Button color="inherit" disabled={saving || (!filled && !item.level_descriptors?.length)} onClick={() => save(EMPTY)}>
          {t("skillScale.editor.reset")}
        </Button>
        <Stack direction="row" spacing={1}>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="contained" onClick={() => save(form)} disabled={saving}>
            {t("common.save")}
          </Button>
        </Stack>
      </DialogActions>
    </Dialog>
  );
}
