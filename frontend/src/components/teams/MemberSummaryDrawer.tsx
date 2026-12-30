import SwapHorizIcon from "@mui/icons-material/SwapHoriz";
import { departmentTree } from "@/utils/departments";
import LockResetOutlinedIcon from "@mui/icons-material/LockResetOutlined";
import InlineApiError from "@/components/feedback/InlineApiError";
import { describeApiError, type ApiErrorInfo } from "@/utils/apiError";
import AutoGraphOutlinedIcon from "@mui/icons-material/AutoGraphOutlined";
import GroupsOutlinedIcon from "@mui/icons-material/GroupsOutlined";
import BadgeOutlinedIcon from "@mui/icons-material/BadgeOutlined";
import CloseIcon from "@mui/icons-material/Close";
import FitnessCenterOutlinedIcon from "@mui/icons-material/FitnessCenterOutlined";
import HistoryOutlinedIcon from "@mui/icons-material/HistoryOutlined";
import InsightsOutlinedIcon from "@mui/icons-material/InsightsOutlined";
import TrendingDownIcon from "@mui/icons-material/TrendingDown";
import TrendingUpIcon from "@mui/icons-material/TrendingUp";
import {
  alpha,
  lighten,
  Alert,
  Avatar,
  ListSubheader,
  MenuItem,
  TextField,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Drawer,
  FormControlLabel,
  IconButton,
  LinearProgress,
  Stack,
  Tooltip,
  Typography,
  useTheme,
} from "@mui/material";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { apiClient } from "@/api/client";
import ReportButton from "@/components/reports/ReportButton";
import type { Evaluation, Paginated, SkillNote, UserRecord } from "@/api/types";
import { performanceColors } from "@/theme";
import { ratingForAltitude } from "@/utils/performance";
import { scaleKindOf, skillScoreDescription, skillScoreLabel } from "@/utils/skillScale";

/** Mêmes teintes que la rubrique Forces & Faiblesses de la fiche complète. */
const STRENGTH = "#3F9142";
const WEAKNESS = "#8B2E2E";

interface ReassignTarget {
  id: number;
  name: string;
  parent: number | null;
  manager: number | null;
  manager_name: string | null;
}

interface Props {
  member: UserRecord | null;
  /** Toutes les évaluations chargées par la page ; le panneau garde celles du membre. */
  evaluations: Evaluation[];
  canEvaluate: boolean;
  /** Présent seulement si l'utilisateur peut gérer ce compte : remet le mot de passe par défaut (123456). */
  onResetPassword?: (member: UserRecord) => Promise<void>;
  /** Collaborateurs dont la personne est le responsable direct. */
  reports?: UserRecord[];
  /** Présent si l'utilisateur peut réaffecter ce collaborateur : nouveau département et responsable. */
  onReassign?: (member: UserRecord, department: number, manager: number | null) => Promise<void>;
  /** CEO seulement : place la personne à la tête du service choisi. */
  onAppointHead?: (member: UserRecord, department: number) => Promise<void>;
  /** Collaborateurs visibles, proposés comme chef direct dans le service choisi. */
  colleagues?: UserRecord[];
  /** Ouvre la fiche d'un de ces collaborateurs. */
  onOpenMember?: (member: UserRecord) => void;
  onClose: () => void;
}

/** Bloc du panneau : carte arrondie, pictogramme et titre en tête. */
function Block({ icon, title, color, children }: { icon: ReactNode; title: string; color: string; children: ReactNode }) {
  return (
    <Box sx={{ borderRadius: 3, border: "1px solid", borderColor: "divider", bgcolor: "background.paper", overflow: "hidden" }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ px: 2, py: 1.25, bgcolor: alpha(color, 0.08) }}>
        <Box sx={{ color, display: "flex" }}>{icon}</Box>
        <Typography variant="subtitle2" fontWeight={700} sx={{ color, letterSpacing: 0.3, textTransform: "uppercase" }}>
          {title}
        </Typography>
      </Stack>
      <Box sx={{ p: 2 }}>{children}</Box>
    </Box>
  );
}

/** Petite tuile chiffrée. */
function Tile({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <Box sx={{ p: 1.25, borderRadius: 2, bgcolor: (th) => alpha(th.palette.text.primary, 0.035), minWidth: 0 }}>
      <Typography variant="caption" color="text.secondary" noWrap component="div">{label}</Typography>
      <Typography fontWeight={700} sx={{ color, fontSize: 17 }} noWrap>{value}</Typography>
    </Box>
  );
}

/** Liste de forces ou de faiblesses, regroupées Soft / Hard. */
function NotesList({ notes, color, emptyLabel }: { notes: SkillNote[]; color: string; emptyLabel: string }) {
  const { t } = useTranslation();
  if (!notes.length) return <Typography variant="body2" color="text.secondary">{emptyLabel}</Typography>;
  return (
    <Stack spacing={0.75}>
      {notes.map((n) => (
        <Stack
          key={n.id}
          direction="row"
          spacing={1}
          alignItems="center"
          sx={{ px: 1.25, py: 0.75, borderRadius: 2, bgcolor: alpha(color, 0.07), borderLeft: `3px solid ${color}` }}
        >
          <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }}>{n.text}</Typography>
          <Chip
            size="small"
            variant="outlined"
            label={n.category.startsWith("SOFT") ? t("teams.summary.soft") : t("teams.summary.hard")}
            sx={{ height: 20, fontSize: 11 }}
          />
          {n.score !== null && (
            <Tooltip title={skillScoreDescription(t, scaleKindOf(n.category), n.score) ?? ""} arrow>
              <Typography variant="body2" fontWeight={700} sx={{ color, minWidth: 24, textAlign: "right", cursor: "help" }}>
                {Number(n.score).toFixed(1)}
              </Typography>
            </Tooltip>
          )}
        </Stack>
      ))}
    </Stack>
  );
}

/** Résumé de la fiche d'un collaborateur, ouvert depuis « Mon équipe » sans
 * quitter la liste, organisé en blocs : parcours, performance, compétences,
 * forces et faiblesses, historique ; la fiche complète reste à un clic. */
export default function MemberSummaryDrawer({ member, evaluations, canEvaluate, onResetPassword, reports = [], onOpenMember, onReassign, onAppointHead, colleagues = [], onClose }: Props) {
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetDone, setResetDone] = useState(false);
  const [resetError, setResetError] = useState<ApiErrorInfo | null>(null);
  // Réaffectation : départements de toute l'entreprise, chargés à l'ouverture du volet.
  const [reassignOpen, setReassignOpen] = useState(false);
  const [targets, setTargets] = useState<ReassignTarget[]>([]);
  const [targetDept, setTargetDept] = useState<number | "">("");
  const [targetManager, setTargetManager] = useState<number | "">("");
  const [makeHead, setMakeHead] = useState(false);
  const [reassignError, setReassignError] = useState<ApiErrorInfo | null>(null);
  const [reassignDone, setReassignDone] = useState<string | null>(null);
  useEffect(() => {
    if (!reassignOpen || targets.length) return;
    apiClient
      .get<ReassignTarget[]>("/departments/reassign-targets/", { silent: true })
      .then((r) => setTargets(r.data))
      .catch((err) => setReassignError(describeApiError(err)));
  }, [reassignOpen, targets.length]);
  /** Chefs du département choisi puis des niveaux au-dessus : le premier est proposé par défaut. */
  const headsOf = (id: number | ""): { id: number; name: string; dept: string }[] => {
    const out: { id: number; name: string; dept: string }[] = [];
    const seen = new Set<number>();
    for (let d = targets.find((x) => x.id === id); d && !seen.has(d.id); d = targets.find((x) => x.id === d!.parent)) {
      seen.add(d.id);
      if (d.manager !== null && d.manager !== member?.id && !out.some((o) => o.id === d!.manager)) out.push({ id: d.manager, name: d.manager_name ?? "—", dept: d.name });
    }
    return out;
  };
  /** Collègues du service choisi (hors la personne et hors chefs déjà proposés). */
  const colleaguesIn = (id: number | ""): UserRecord[] =>
    id === ""
      ? []
      : colleagues
          .filter((c) => c.department === id && c.id !== member?.id && c.is_active && !headsOf(id).some((h) => h.id === c.id))
          .sort((a, b) => (a.full_name || a.email).localeCompare(b.full_name || b.email));
  useEffect(() => {
    setReassignOpen(false);
    setTargetDept("");
    setTargetManager("");
    setMakeHead(false);
    setReassignError(null);
    setReassignDone(null);
  }, [member?.id]);
  useEffect(() => {
    setConfirmReset(false);
    setResetDone(false);
    setResetError(null);
  }, [member?.id]);
  const { t } = useTranslation();
  const navigate = useNavigate();
  // En thème sombre, les teintes foncées des titres sont éclaircies pour rester lisibles.
  const dark = useTheme().palette.mode === "dark";
  const tone = (c: string) => (dark ? lighten(c, 0.45) : c);
  const green = tone(STRENGTH);
  const red = tone(WEAKNESS);
  const history = member
    ? evaluations
        .filter((e) => e.user === member.id)
        .sort((a, b) => b.campaign_start_date.localeCompare(a.campaign_start_date))
    : [];
  const last = history[0];
  const previous = history[1];
  const lastId = last?.id ?? null;

  // Forces et faiblesses de la dernière évaluation, chargées à l'ouverture.
  const [notes, setNotes] = useState<SkillNote[] | null>(null);
  const [notesError, setNotesError] = useState(false);
  useEffect(() => {
    setNotes(null);
    setNotesError(false);
    if (lastId === null) return;
    let alive = true;
    apiClient
      .get<Paginated<SkillNote>>("/skill-notes/", { params: { evaluation: lastId, page_size: 100 } })
      .then((r) => alive && setNotes(r.data.results.filter((n) => n.text.trim() !== "")))
      .catch(() => alive && setNotesError(true));
    return () => {
      alive = false;
    };
  }, [lastId]);

  const delta = last && previous ? Number(last.altitude_percentage) - Number(previous.altitude_percentage) : null;
  const scores = last ? [...last.skill_scores].sort((a, b) => Number(b.score) - Number(a.score)) : [];
  const best = scores.slice(0, 3);
  const toWork = scores.length > 3 ? scores.slice(-3).reverse() : [];
  const colorOf = (altitude: string) => performanceColors[ratingForAltitude(Number(altitude))];
  const years = (n: number | null | undefined) => (n == null ? "—" : t("teams.summary.years", { count: n }));
  const byOrder = (a: SkillNote, b: SkillNote) => a.category.localeCompare(b.category) || a.order - b.order;
  const strengths = (notes ?? []).filter((n) => n.category.endsWith("STRENGTH")).sort(byOrder);
  const weaknesses = (notes ?? []).filter((n) => n.category.endsWith("WEAKNESS")).sort(byOrder);
  const accent = (last && performanceColors[last.performance_rating]) || "#2E5AAC";

  const scoreRow = (s: { id: number; skill_name: string; skill_type: "HARD" | "SOFT"; score: string }, color: string) => (
    <Box key={s.id}>
      <Stack direction="row" justifyContent="space-between" spacing={1}>
        <Typography variant="body2" noWrap>{s.skill_name}</Typography>
        <Tooltip title={skillScoreDescription(t, scaleKindOf(s.skill_type), s.score) ?? ""} arrow>
          <Typography variant="body2" fontWeight={700} sx={{ color, cursor: "help" }}>{s.score}</Typography>
        </Tooltip>
      </Stack>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", lineHeight: 1.2 }}>
        {skillScoreLabel(t, scaleKindOf(s.skill_type), s.score, true)}
      </Typography>
      <LinearProgress
        variant="determinate"
        value={Math.min(100, (Number(s.score) / 5) * 100)}
        sx={{ height: 4, borderRadius: 2, mt: 0.25, bgcolor: alpha(color, 0.12), "& .MuiLinearProgress-bar": { bgcolor: color } }}
      />
    </Box>
  );

  return (
    <Drawer
      anchor="right"
      open={member !== null}
      onClose={onClose}
      PaperProps={{ sx: { width: { xs: "100%", sm: 500 }, bgcolor: (th) => (th.palette.mode === "dark" ? "background.default" : "#F6F7F9") } }}
    >
      {member && (
        <Stack sx={{ minHeight: "100%" }}>
          {/* En-tête : bandeau aux couleurs de la performance. */}
          <Box
            sx={{
              position: "relative",
              px: 3,
              pt: 3,
              pb: 2.5,
              color: "#fff",
              background: `linear-gradient(135deg, ${accent} 0%, ${alpha(accent, 0.75)} 100%)`,
            }}
          >
            <IconButton onClick={onClose} aria-label={t("common.close")} sx={{ position: "absolute", top: 8, right: 8, color: "#fff" }}>
              <CloseIcon />
            </IconButton>
            <Stack direction="row" spacing={2} alignItems="center">
              <Avatar
                src={member.avatar ?? undefined}
                sx={{ width: 96, height: 96, border: "3px solid rgba(255,255,255,0.85)", bgcolor: "rgba(255,255,255,0.25)", fontSize: 34 }}
              >
                {(member.full_name || member.email).charAt(0).toUpperCase()}
              </Avatar>
              <Box sx={{ minWidth: 0, pr: 4 }}>
                <Typography variant="h6" fontWeight={800} noWrap>{member.full_name || member.email}</Typography>
                <Typography sx={{ opacity: 0.92 }} noWrap>{member.position || "—"}</Typography>
                <Typography variant="body2" sx={{ opacity: 0.8 }} noWrap>{member.department_name ?? ""}</Typography>
                {/* Identifiant de connexion : celui que la personne saisit sur la page de connexion. */}
                <Typography variant="body2" sx={{ mt: 0.5, fontWeight: 700 }} noWrap>
                  {t("teams.summary.login")} : <Box component="span" sx={{ fontFamily: "monospace", fontSize: 15 }}>{member.generated_login || member.email}</Box>
                </Typography>
                {last && (
                  <Chip
                    size="small"
                    label={t(`common.performance.${last.performance_rating}`)}
                    sx={{ mt: 1, bgcolor: "rgba(255,255,255,0.22)", color: "#fff", fontWeight: 700 }}
                  />
                )}
              </Box>
            </Stack>
          </Box>

          <Stack spacing={2} sx={{ p: 2, flex: 1 }}>
            {reports.length > 0 && (
              <Block icon={<GroupsOutlinedIcon fontSize="small" />} title={t("teams.summary.reports", { count: reports.length })} color={tone("#1F7A6D")}>
                <Stack divider={<Box sx={{ borderTop: "1px solid", borderColor: "divider" }} />}>
                  {[...reports].sort((a, b) => (a.full_name || a.email).localeCompare(b.full_name || b.email)).map((r) => (
                    <Stack
                      key={r.id}
                      direction="row"
                      spacing={1.5}
                      alignItems="center"
                      onClick={onOpenMember ? () => onOpenMember(r) : undefined}
                      sx={{ py: 1, px: 0.5, borderRadius: 1, cursor: onOpenMember ? "pointer" : "default", "&:hover": onOpenMember ? { bgcolor: "action.hover" } : undefined }}
                    >
                      <Avatar src={r.avatar ?? undefined} sx={{ width: 36, height: 36, fontSize: 15 }}>
                        {(r.full_name || r.email).charAt(0).toUpperCase()}
                      </Avatar>
                      <Box sx={{ minWidth: 0, flex: 1 }}>
                        <Typography variant="body2" fontWeight={700} noWrap>{r.full_name || r.email}</Typography>
                        <Typography variant="caption" color="text.secondary" noWrap component="div">
                          {[r.position, r.department_name].filter(Boolean).join(" · ") || "—"}
                        </Typography>
                      </Box>
                      {!r.is_active && <Chip size="small" label={t("common.blocked")} />}
                    </Stack>
                  ))}
                </Stack>
              </Block>
            )}
            <Block icon={<BadgeOutlinedIcon fontSize="small" />} title={t("teams.summary.career")} color={tone("#2E5AAC")}>
              <Box sx={{ display: "grid", gridTemplateColumns: { xs: "repeat(2, 1fr)", sm: "repeat(4, 1fr)" }, gap: 1 }}>
                <Tile label={t("teams.age")} value={member.age == null ? "—" : String(member.age)} />
                <Tile label={t("teams.summary.inCompany")} value={years(member.years_in_company)} />
                <Tile label={t("teams.summary.inRole")} value={years(member.years_in_current_role)} />
                <Tile label={t("teams.summary.experience")} value={years(member.total_experience_years)} />
              </Box>
            </Block>

            {!last ? (
              <Box sx={{ p: 3, borderRadius: 3, border: "1px dashed", borderColor: "divider", textAlign: "center" }}>
                <Typography color="text.secondary">{t("teams.summary.noEvaluation")}</Typography>
              </Box>
            ) : (
              <>
                <Block
                  icon={<InsightsOutlinedIcon fontSize="small" />}
                  title={t("teams.summary.lastEvaluation", { campaign: last.campaign_name })}
                  color={accent}
                >
                  <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 1.5 }}>
                    <Box>
                      <Typography variant="caption" color="text.secondary">Altitude</Typography>
                      <Typography sx={{ fontSize: 40, lineHeight: 1, fontWeight: 800, color: accent }}>
                        {last.altitude_percentage}%
                      </Typography>
                    </Box>
                    {delta !== null && (
                      <Chip
                        icon={delta >= 0 ? <TrendingUpIcon /> : <TrendingDownIcon />}
                        label={t("teams.summary.vsPrevious", { delta: `${delta >= 0 ? "+" : ""}${delta.toFixed(1)}` })}
                        color={delta >= 0 ? "success" : "error"}
                        variant="outlined"
                        sx={{ fontWeight: 700 }}
                      />
                    )}
                  </Stack>
                  <Box sx={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 1 }}>
                    <Tile label={t("teams.summary.business")} value={`${last.business_objectives_score}%`} />
                    <Tile label={t("teams.summary.people")} value={`${last.people_objectives_score}%`} />
                    <Tile label={t("teams.summary.hsi")} value={last.hsi} color={tone("#2E5AAC")} />
                    <Tile label={t("teams.summary.ssi")} value={last.ssi} color={green} />
                  </Box>
                </Block>

                {best.length > 0 && (
                  <Block icon={<FitnessCenterOutlinedIcon fontSize="small" />} title={t("teams.summary.skills")} color={tone("#6B4FA0")}>
                    <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 2 }}>
                      <Stack spacing={1}>
                        <Typography variant="caption" fontWeight={700} sx={{ color: green }}>{t("teams.summary.strengths")}</Typography>
                        {best.map((s) => scoreRow(s, green))}
                      </Stack>
                      {toWork.length > 0 && (
                        <Stack spacing={1}>
                          <Typography variant="caption" fontWeight={700} sx={{ color: red }}>{t("teams.summary.toWork")}</Typography>
                          {toWork.map((s) => scoreRow(s, red))}
                        </Stack>
                      )}
                    </Box>
                  </Block>
                )}

                <Block icon={<AutoGraphOutlinedIcon fontSize="small" />} title={t("teams.summary.strengthsWeaknesses")} color={tone("#7A5C1E")}>
                  {notesError ? (
                    <Typography variant="body2" color="error">{t("teams.summary.notesError")}</Typography>
                  ) : notes === null ? (
                    <Box sx={{ display: "flex", justifyContent: "center", py: 1 }}><CircularProgress size={22} /></Box>
                  ) : (
                    <Stack spacing={2}>
                      <Box>
                        <Typography variant="caption" fontWeight={700} sx={{ color: green, display: "block", mb: 0.75 }}>
                          {t("teams.summary.forces")}
                        </Typography>
                        <NotesList notes={strengths} color={green} emptyLabel={t("teams.summary.noForces")} />
                      </Box>
                      <Box>
                        <Typography variant="caption" fontWeight={700} sx={{ color: red, display: "block", mb: 0.75 }}>
                          {t("teams.summary.weaknesses")}
                        </Typography>
                        <NotesList notes={weaknesses} color={red} emptyLabel={t("teams.summary.noWeaknesses")} />
                      </Box>
                    </Stack>
                  )}
                </Block>

                {history.length > 1 && (
                  <Block icon={<HistoryOutlinedIcon fontSize="small" />} title={t("teams.summary.history")} color={tone("#4A5568")}>
                    <Stack spacing={1}>
                      {history.slice(0, 5).map((e) => (
                        <Stack key={e.id} direction="row" spacing={1.5} alignItems="center">
                          <Typography variant="body2" noWrap sx={{ width: 140, flexShrink: 0 }}>{e.campaign_name}</Typography>
                          <LinearProgress
                            variant="determinate"
                            value={Math.min(100, Number(e.altitude_percentage) / 1.2)}
                            sx={{
                              flex: 1,
                              height: 8,
                              borderRadius: 4,
                              bgcolor: alpha(colorOf(e.altitude_percentage), 0.12),
                              "& .MuiLinearProgress-bar": { bgcolor: colorOf(e.altitude_percentage), borderRadius: 4 },
                            }}
                          />
                          <Typography variant="body2" fontWeight={700} sx={{ width: 56, textAlign: "right", color: colorOf(e.altitude_percentage) }}>
                            {e.altitude_percentage}%
                          </Typography>
                        </Stack>
                      ))}
                    </Stack>
                  </Block>
                )}
              </>
            )}
          </Stack>

          {/* Actions toujours visibles en bas du panneau. */}
          <Stack
            direction="row"
            spacing={1}
            flexWrap="wrap"
            useFlexGap
            sx={{ position: "sticky", bottom: 0, p: 2, bgcolor: "background.paper", borderTop: "1px solid", borderColor: "divider" }}
          >
            <Button fullWidth variant="contained" onClick={() => navigate(`/evaluations?user=${member.id}`)}>
              {t("teams.summary.openFull")}
            </Button>
            {/* Rapport individuel Performance ID de la personne ouverte dans le panneau. */}
            <ReportButton kinds={["person_id"]} defaultSubject={member.id} />
            {onReassign && (
              <Stack spacing={1} sx={{ width: "100%" }}>
                {reassignDone && <Alert severity="success">{reassignDone}</Alert>}
                <InlineApiError info={reassignError} onClose={() => setReassignError(null)} />
                {reassignOpen ? (
                  <Stack spacing={1.5} sx={{ p: 1.5, border: "1px solid", borderColor: "divider", borderRadius: 2 }}>
                    <TextField
                      select
                      size="small"
                      label={t("teams.summary.reassignTo")}
                      value={targetDept}
                      onChange={(e) => {
                        const id = Number(e.target.value);
                        setTargetDept(id);
                        setTargetManager(headsOf(id)[0]?.id ?? "");
                      }}
                    >
                      {departmentTree(targets).map(({ dept, level }) => (
                        <MenuItem key={dept.id} value={dept.id} sx={{ pl: 2 + 2 * level }}>
                          {level > 0 ? `${"— ".repeat(level)}${dept.name}` : dept.name}
                          {dept.manager_name ? ` (${dept.manager_name})` : ""}
                        </MenuItem>
                      ))}
                    </TextField>
                    {onAppointHead && (
                      <FormControlLabel
                        control={<Checkbox size="small" checked={makeHead} onChange={(e) => setMakeHead(e.target.checked)} />}
                        label={<Typography variant="body2">{t("orgStructure.makeHead")}</Typography>}
                      />
                    )}
                    {makeHead && <Typography variant="caption" color="text.secondary">{t("orgStructure.makeHeadHint")}</Typography>}
                    {!makeHead && (
                    <TextField
                      select
                      size="small"
                      label={t("teams.directManager")}
                      value={targetManager}
                      disabled={targetDept === ""}
                      onChange={(e) => setTargetManager(e.target.value === "" ? "" : Number(e.target.value))}
                      helperText={targetDept !== "" && headsOf(targetDept).length === 0 ? t("teams.summary.noHead") : undefined}
                    >
                      {headsOf(targetDept).map((h) => (
                        <MenuItem key={h.id} value={h.id}>{h.name} — {h.dept}</MenuItem>
                      ))}
                      {colleaguesIn(targetDept).length > 0 && <ListSubheader>{t("teams.summary.colleagues")}</ListSubheader>}
                      {colleaguesIn(targetDept).map((c) => (
                        <MenuItem key={c.id} value={c.id}>{c.full_name || c.email}{c.position ? ` — ${c.position}` : ""}</MenuItem>
                      ))}
                    </TextField>
                    )}
                    <Stack direction="row" spacing={1} justifyContent="flex-end">
                      <Button size="small" onClick={() => setReassignOpen(false)}>{t("common.cancel")}</Button>
                      <Button
                        size="small"
                        variant="contained"
                        disabled={targetDept === ""}
                        onClick={async () => {
                          if (targetDept === "") return;
                          setReassignError(null);
                          try {
                            if (makeHead && onAppointHead) {
                              await onAppointHead(member, targetDept);
                              const dept = targets.find((x) => x.id === targetDept);
                              setReassignDone(t("orgStructure.appointed", { name: member.full_name || member.email, team: dept?.name ?? "" }));
                              setReassignOpen(false);
                              setTargets([]);
                              return;
                            }
                            await onReassign(member, targetDept, targetManager === "" ? null : targetManager);
                            const dept = targets.find((x) => x.id === targetDept);
                            const head = headsOf(targetDept).find((h) => h.id === targetManager) ?? (() => { const c = colleagues.find((x) => x.id === targetManager); return c ? { name: c.full_name || c.email } : undefined; })();
                            setReassignDone(t("teams.summary.reassigned", { name: member.full_name || member.email, team: dept?.name ?? "", manager: head?.name ?? "—" }));
                            setReassignOpen(false);
                          } catch (err) {
                            setReassignError(describeApiError(err));
                          }
                        }}
                      >
                        {t("teams.summary.reassignConfirm")}
                      </Button>
                    </Stack>
                  </Stack>
                ) : (
                  <Button fullWidth variant="outlined" startIcon={<SwapHorizIcon />} onClick={() => { setReassignDone(null); setReassignOpen(true); }}>
                    {t("teams.summary.reassign")}
                  </Button>
                )}
              </Stack>
            )}
            {onResetPassword && (
              <Stack spacing={1} sx={{ width: "100%" }}>
                {resetDone && <Alert severity="success">{t("teams.summary.resetDone", { login: member.generated_login || member.email })}</Alert>}
                <InlineApiError info={resetError} onClose={() => setResetError(null)} />
                {confirmReset ? (
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Typography variant="body2" sx={{ flex: 1 }}>{t("teams.summary.resetConfirm")}</Typography>
                    <Button size="small" onClick={() => setConfirmReset(false)}>{t("common.cancel")}</Button>
                    <Button
                      size="small"
                      variant="contained"
                      color="warning"
                      onClick={async () => {
                        try {
                          await onResetPassword(member);
                          setResetDone(true);
                        } catch (err) {
                          setResetError(describeApiError(err));
                        } finally {
                          setConfirmReset(false);
                        }
                      }}
                    >
                      {t("common.confirm")}
                    </Button>
                  </Stack>
                ) : (
                  <Button fullWidth variant="outlined" color="warning" startIcon={<LockResetOutlinedIcon />} onClick={() => { setResetDone(false); setConfirmReset(true); }}>
                    {t("teams.summary.resetPassword")}
                  </Button>
                )}
              </Stack>
            )}
            {canEvaluate && (
              <Button fullWidth variant="outlined" onClick={() => navigate(`/evaluations/new?user=${member.id}`)}>
                {t("teams.summary.newEvaluation")}
              </Button>
            )}
          </Stack>
        </Stack>
      )}
    </Drawer>
  );
}
