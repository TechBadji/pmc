import { useDisplayScope } from "@/utils/displayScope";
import AddOutlinedIcon from "@mui/icons-material/AddOutlined";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import {
  Alert,
  ToggleButton,
  ToggleButtonGroup,
  Avatar,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { apiClient } from "@/api/client";
import { useAppSelector } from "@/app/hooks";
import PageHeader from "@/components/layout/PageHeader";
import ManagerDevelopmentPlan from "@/components/ManagerDevelopmentPlan";
import type { ActionPlan, Department, Evaluation, Paginated, UserRecord } from "@/api/types";
import { performanceColors } from "@/theme";
import ValidationSummary from "@/components/feedback/ValidationSummary";
import { isBlank, isRealDate, useIssues } from "@/utils/validation";
import { SUPPORT_THRESHOLD, lastEvaluationByUser, ratingForAltitude } from "@/utils/performance";

const EMPTY_FORM = {
  team: "" as number | "",
  target_user: "" as number | "",
  category: "SOFT_SKILLS" as ActionPlan["category"],
  priority: "",
  objective: "",
  start_date: "",
  due_date: "",
};

/** Option du sélecteur : l'équipe formée par le CEO et ses directeurs. */
const DIRECTORS_TEAM = "__directors__";

export default function ActionPlansPage() {
  const { t } = useTranslation();
  const { user } = useAppSelector((s) => s.auth);
  const [searchParams, setSearchParams] = useSearchParams();
  const [plans, setPlans] = useState<ActionPlan[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [people, setPeople] = useState<UserRecord[]>([]);
  const [evaluations, setEvaluations] = useState<Evaluation[]>([]);
  const [managers, setManagers] = useState<UserRecord[]>([]);
  const [selectedManagerId, setSelectedManagerId] = useState<number | "" | typeof DIRECTORS_TEAM>("");
  // Deux plans coexistent : celui d'une personne (grille de développement) et
  // celui de l'équipe (actions libres). Ils ne se lisent pas ensemble.
  const displayScope = useDisplayScope();
  const [view, setView] = useState<"individual" | "team">(() => displayScope.firstShown("actionplans", ["team", "individual"] as const));
  const isCompanyAdmin = user?.role === "COMPANY_ADMIN";
  // Le comité de direction : le département dont le CEO est le manager. C'est
  // lui que désigne l'option « Tous les directeurs ».
  const ownTeam = isCompanyAdmin ? departments.find((d) => d.manager === user!.id) : undefined;
  /** Équipe dont la grille est affichée : celle du manager choisi, ou le comité
   *  de direction quand tous les directeurs sont visés. */
  const teamScopeId =
    selectedManagerId === DIRECTORS_TEAM
      ? ownTeam?.id ?? null
      : managers.find((m) => m.id === selectedManagerId)?.department ?? null;
  const teamScopeName =
    selectedManagerId === DIRECTORS_TEAM
      ? t("actionPlans.allDirectors")
      : departments.find((d) => d.id === teamScopeId)?.name ?? "";
  const canEdit = isCompanyAdmin || user?.role === "MANAGER";
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const supportRef = useRef<HTMLDivElement>(null);
  const [creating, setCreating] = useState(false);
  const { issues, check, clear, has, messageFor } = useIssues();

  function load() {
    // page_size explicite : sans lui, la pagination par défaut tronquait la
    // liste dès qu'une équipe accumulait des actions.
    apiClient
      .get<Paginated<ActionPlan>>("/action-plans/", { params: { page_size: 500 } })
      .then((r) => setPlans(r.data.results))
      .catch(() => undefined);
    apiClient
      .get<Paginated<Department>>("/departments/")
      .then((r) => setDepartments(r.data.results))
      .catch(() => undefined);
    // Collaborateurs : alimentent le sélecteur "Collaborateur concerné" et,
    // pour un manager, la liste des personnes à accompagner. Les deux API sont
    // déjà restreintes côté serveur à son équipe.
    apiClient
      .get<Paginated<UserRecord>>("/users/", { params: { page_size: 500 } })
      .then((r) => setPeople(r.data.results))
      .catch(() => undefined);
    apiClient
      .get<Paginated<Evaluation>>("/evaluations/", { params: { page_size: 500 } })
      .then((r) => setEvaluations(r.data.results))
      .catch(() => undefined);
  }

  useEffect(load, []);

  const lastByUser = useMemo(() => lastEvaluationByUser(evaluations), [evaluations]);

  /** Collaborateurs dont la dernière Altitude reste sous le seuil : c'est la
   * file de travail annoncée par le tableau de bord du manager. Le plus en
   * difficulté d'abord, avec les actions déjà ouvertes pour lui. */
  const toSupport = useMemo(() => {
    if (user?.role !== "MANAGER") return [];
    return people
      .filter((m) => m.id !== user.id)
      .map((member) => ({ member, evaluation: lastByUser.get(member.id) ?? null }))
      .filter(
        (row) =>
          row.evaluation !== null && Number(row.evaluation.altitude_percentage) < SUPPORT_THRESHOLD
      )
      .map((row) => ({
        ...row,
        openPlans: plans.filter((p) => p.target_user === row.member.id && p.status !== "DONE").length,
      }))
      .sort(
        (a, b) => Number(a.evaluation!.altitude_percentage) - Number(b.evaluation!.altitude_percentage)
      );
  }, [people, plans, lastByUser, user]);

  // Arrivée depuis la carte "Collaborateurs à accompagner" du tableau de bord :
  // la liste est amenée sous les yeux plutôt que laissée à chercher dans la page.
  useEffect(() => {
    if (searchParams.get("focus") === "support" && toSupport.length > 0) {
      supportRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      searchParams.delete("focus");
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams, toSupport.length]);

  /** Ouvre le formulaire prérempli pour un collaborateur : son équipe, la
   * catégorie de son indice le plus faible, et une priorité chiffrée qui
   * rappelle l'écart à combler — tout reste modifiable. */
  function openForMember(member: UserRecord, evaluation: Evaluation) {
    setForm({
      ...EMPTY_FORM,
      team: member.department ?? "",
      target_user: member.id,
      category: Number(evaluation.hsi) <= Number(evaluation.ssi) ? "HARD_SKILLS" : "SOFT_SKILLS",
      priority: t("actionPlans.suggestedPriority", {
        current: evaluation.altitude_percentage,
        target: SUPPORT_THRESHOLD,
      }),
    });
    clear();
    setOpen(true);
  }

  // Sujets possibles d'un plan individuel : ses directeurs pour le CEO, les
  // collaborateurs encadrés pour un directeur — jamais lui-même, sa propre
  // fiche relevant du CEO.
  useEffect(() => {
    if (user?.role === "COMPANY_ADMIN") {
      apiClient
        .get<Paginated<UserRecord>>("/users/", { params: { role: "MANAGER", page_size: 500 } })
        .then((r) => setManagers(r.data.results))
        .catch(() => undefined);
    } else if (user?.role === "MANAGER") {
      apiClient
        .get<Paginated<UserRecord>>("/users/", { params: { page_size: 500 } })
        .then((r) => setManagers(r.data.results.filter((u) => u.id !== user.id)))
        .catch(() => undefined);
    }
  }, [user?.role, user?.id]);

  async function handleCreate() {
    const validStart = isRealDate(form.start_date);
    const validDue = isRealDate(form.due_date);
    const proceed = check([
      [form.team === "", t("validation.actionPlan.teamRequired"), "team"],
      [isBlank(form.priority), t("validation.actionPlan.priorityRequired"), "priority"],
      [form.priority.length > 255, t("validation.actionPlan.priorityTooLong", { count: form.priority.length }), "priority"],
      [isBlank(form.objective), t("validation.actionPlan.objectiveRequired"), "objective"],
      [form.start_date !== "" && !validStart, t("validation.actionPlan.startInvalid"), "start_date"],
      [form.due_date !== "" && !validDue, t("validation.actionPlan.dueInvalid"), "due_date"],
      [validStart && validDue && form.due_date < form.start_date, t("validation.actionPlan.endBeforeStart"), "due_date"],
    ]);
    if (!proceed) return;
    setCreating(true);
    try {
      // Les dates vides doivent partir en null : "" n'est pas une date valide
      // pour un DateField côté API. Idem pour le collaborateur, facultatif :
      // vide signifie "toute l'équipe".
      await apiClient.post("/action-plans/", {
        ...form,
        target_user: form.target_user === "" ? null : form.target_user,
        start_date: form.start_date || null,
        due_date: form.due_date || null,
        status: "TODO",
      });
      setOpen(false);
      setForm(EMPTY_FORM);
      clear();
      load();
    } catch {
      // Le motif du refus est donné par la notification ; le formulaire reste ouvert pour être corrigé.
    } finally {
      setCreating(false);
    }
  }

  // Membres proposés au formulaire : ceux de l'équipe choisie.
  const teamMembers = people.filter((m) => form.team !== "" && m.department === form.team && m.id !== user?.id);

  return (
    <Stack spacing={3}>
      <PageHeader
        title={t("actionPlans.title")}
        view={
          canEdit
            ? t(
                view === "individual"
                  ? isCompanyAdmin
                    ? "actionPlans.viewIndividualManagers"
                    : "actionPlans.viewIndividualMembers"
                  : isCompanyAdmin
                    ? "actionPlans.viewTeam"
                    : "actionPlans.viewTeamDepartment"
              )
            : undefined
        }
      />

      {canEdit && (
        <Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap" useFlexGap>
          <ToggleButtonGroup
            size="small"
            exclusive
            value={view}
            onChange={(_, v) => v && setView(v)}
            sx={{
              height: 40,
              "& .MuiToggleButton-root": { px: 2, fontWeight: 700, borderColor: "primary.main", color: "primary.main" },
              "& .MuiToggleButton-root.Mui-selected, & .MuiToggleButton-root.Mui-selected:hover": { bgcolor: "primary.main", color: "#fff !important" },
            }}
          >
            {!displayScope.viewHidden("actionplans.individual") && (
              <ToggleButton value="individual">
                {isCompanyAdmin ? t("actionPlans.viewIndividualManagers") : t("actionPlans.viewIndividualMembers")}
              </ToggleButton>
            )}
            {!displayScope.viewHidden("actionplans.team") && (
              <ToggleButton value="team">
                {isCompanyAdmin ? t("actionPlans.viewTeam") : t("actionPlans.viewTeamDepartment")}
              </ToggleButton>
            )}
          </ToggleButtonGroup>

          {/* Un seul sélecteur pour les deux vues : il désigne la personne dont
            * on lit la fiche, ou le manager dont on lit la grille d'équipe. */}
          <TextField
            select
            size="small"
            label={isCompanyAdmin ? t("managerDevPlan.selectManager") : t("actionPlans.selectMember")}
            value={selectedManagerId}
            onChange={(e) =>
              setSelectedManagerId(
                e.target.value === ""
                  ? ""
                  : e.target.value === DIRECTORS_TEAM
                    ? DIRECTORS_TEAM
                    : Number(e.target.value)
              )
            }
            sx={{ width: 260 }}
          >
            {view === "team" && ownTeam && (
              <MenuItem value={DIRECTORS_TEAM}>{t("actionPlans.allDirectors")}</MenuItem>
            )}
            {managers.map((m) => (
              // Département suffixé au nom : deux homonymes restent distincts.
              <MenuItem key={m.id} value={m.id}>
                {m.full_name || m.email}
                {m.department_name ? ` — ${m.department_name}` : ""}
              </MenuItem>
            ))}
          </TextField>
        </Stack>
      )}

      {view === "individual" &&
        (selectedManagerId === "" || selectedManagerId === DIRECTORS_TEAM ? (
          <Alert severity="info">
            {isCompanyAdmin ? t("actionPlans.pickManagerFirst") : t("actionPlans.pickMemberFirst")}
          </Alert>
        ) : (
          <ManagerDevelopmentPlan
            scope={{ kind: "user", id: selectedManagerId as number }}
            title={t("managerDevPlan.title", {
              name: managers.find((m) => m.id === selectedManagerId)?.full_name ?? "",
            })}
          />
        ))}

      {view === "team" && user?.role === "MANAGER" && (
        <Box ref={supportRef}>
          {toSupport.length === 0 ? (
            <Alert severity="success" icon={<CheckCircleOutlineIcon />}>
              {t("actionPlans.supportNone", { threshold: SUPPORT_THRESHOLD })}
            </Alert>
          ) : (
            <Paper elevation={0} sx={{ p: 2, border: "1px solid", borderColor: "warning.light" }}>
              <Typography variant="subtitle1" fontWeight={700}>
                {t("actionPlans.supportTitle", { count: toSupport.length })}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {t("actionPlans.supportHint", { threshold: SUPPORT_THRESHOLD })}
              </Typography>
              <Stack spacing={1} sx={{ mt: 1.5 }}>
                {toSupport.map(({ member, evaluation, openPlans }) => {
                  const rating = ratingForAltitude(Number(evaluation!.altitude_percentage));
                  return (
                    <Stack
                      key={member.id}
                      direction="row"
                      spacing={1.5}
                      alignItems="center"
                      flexWrap="wrap"
                      useFlexGap
                      sx={{ p: 1, borderRadius: 1, bgcolor: "action.hover" }}
                    >
                      <Avatar src={member.avatar ?? undefined} sx={{ width: 34, height: 34, bgcolor: "primary.main" }}>
                        {(member.full_name || member.email).charAt(0).toUpperCase()}
                      </Avatar>
                      <Stack sx={{ minWidth: 160, flexGrow: 1 }}>
                        <Typography variant="body2" fontWeight={700}>
                          {member.full_name || member.email}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {member.position}
                        </Typography>
                      </Stack>
                      <Typography sx={{ color: performanceColors[rating], fontWeight: 700, minWidth: 60 }}>
                        {evaluation!.altitude_percentage}%
                      </Typography>
                      <Chip
                        size="small"
                        label={t(`common.performance.${rating}`)}
                        sx={{ bgcolor: performanceColors[rating] + "22", color: performanceColors[rating], fontWeight: 600 }}
                      />
                      <Typography variant="caption" color={openPlans ? "text.secondary" : "warning.main"} sx={{ minWidth: 130 }}>
                        {openPlans
                          ? t("actionPlans.supportOpenPlans", { count: openPlans })
                          : t("actionPlans.supportNoPlan")}
                      </Typography>
                      <Button
                        size="small"
                        variant={openPlans ? "outlined" : "contained"}
                        startIcon={<AddOutlinedIcon />}
                        onClick={() => openForMember(member, evaluation!)}
                      >
                        {t("actionPlans.supportCreate")}
                      </Button>
                    </Stack>
                  );
                })}
              </Stack>
            </Paper>
          )}
        </Box>
      )}

      {/* La grille du plan de développement, mais rapportée à l'équipe : mêmes
        * priorités, mêmes actions, sans destinataire nommé. Le tableau de suivi
        * des actions libres qui occupait cette place ne disait rien du plan
        * lui-même — il listait des lignes, quand la grille les organise. */}
      {view === "team" &&
        (teamScopeId === null ? (
          <Alert severity="info">{t("actionPlans.pickTeamFirst")}</Alert>
        ) : (
          <ManagerDevelopmentPlan
            scope={{ kind: "team", id: teamScopeId }}
            title={t("actionPlans.teamPlanTitle", { name: teamScopeName })}
          />
        ))}

      <Dialog
        open={open}
        onClose={() => {
          setOpen(false);
          clear();
        }}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle>{t("actionPlans.newPlan")}</DialogTitle>
        <DialogContent>
          {/* Champs courts (listes, dates) volontairement bornés en largeur :
           * étirés sur toute la boîte de dialogue, ils déséquilibraient le
           * formulaire face aux champs texte. */}
          <Stack spacing={2} alignItems="flex-start" sx={{ mt: 1 }}>
            <Stack direction="row" spacing={2} flexWrap="wrap">
              <TextField
                select
                size="small"
                label={t("cohesion.team")}
                value={form.team}
                // Changer d'équipe invalide le collaborateur déjà choisi :
                // il n'appartient pas forcément à la nouvelle.
                onChange={(e) => {
                  setForm({ ...form, team: Number(e.target.value), target_user: "" });
                  clear();
                }}
                error={has("team")}
                helperText={messageFor("team")}
                sx={{ width: 240 }}
              >
                {departments.map((d) => (
                  <MenuItem key={d.id} value={d.id}>
                    {d.name}
                  </MenuItem>
                ))}
              </TextField>
              {/* Une action peut viser toute l'équipe ou un collaborateur
                * précis — la base le prévoyait déjà, le formulaire ne le
                * proposait pas. */}
              <TextField
                select
                size="small"
                label={t("actionPlans.targetUser")}
                value={form.target_user}
                onChange={(e) => setForm({ ...form, target_user: e.target.value === "" ? "" : Number(e.target.value) })}
                disabled={form.team === ""}
                helperText={form.team === "" ? t("actionPlans.targetUserHelper") : undefined}
                sx={{ width: 240 }}
              >
                <MenuItem value="">{t("actionPlans.wholeTeam")}</MenuItem>
                {teamMembers.map((m) => (
                  <MenuItem key={m.id} value={m.id}>
                    {m.full_name || m.email}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                select
                size="small"
                label={t("actionPlans.category")}
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value as ActionPlan["category"] })}
                sx={{ width: 180 }}
              >
                <MenuItem value="SOFT_SKILLS">Soft Skills</MenuItem>
                <MenuItem value="HARD_SKILLS">Hard Skills</MenuItem>
              </TextField>
            </Stack>
            <TextField
              size="small"
              label={t("actionPlans.priorityLabel")}
              value={form.priority}
              onChange={(e) => {
                setForm({ ...form, priority: e.target.value });
                clear();
              }}
              error={has("priority")}
              helperText={messageFor("priority")}
              fullWidth
            />
            <TextField
              size="small"
              label={t("actionPlans.actionToTake")}
              value={form.objective}
              onChange={(e) => {
                setForm({ ...form, objective: e.target.value });
                clear();
              }}
              error={has("objective")}
              helperText={messageFor("objective")}
              multiline
              minRows={2}
              fullWidth
            />
            <Stack direction="row" spacing={2} flexWrap="wrap">
              <TextField
                size="small"
                label={t("actionPlans.startDate")}
                type="date"
                value={form.start_date}
                onChange={(e) => {
                  setForm({ ...form, start_date: e.target.value });
                  clear();
                }}
                error={has("start_date")}
                InputLabelProps={{ shrink: true }}
                sx={{ width: 180 }}
              />
              <TextField
                size="small"
                label={t("actionPlans.endDate")}
                type="date"
                value={form.due_date}
                onChange={(e) => {
                  setForm({ ...form, due_date: e.target.value });
                  clear();
                }}
                error={has("due_date")}
                InputLabelProps={{ shrink: true }}
                sx={{ width: 180 }}
              />
            </Stack>
            <Box sx={{ width: "100%" }}>
              <ValidationSummary issues={issues} onClose={clear} />
            </Box>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() => {
              setOpen(false);
              clear();
            }}
          >
            {t("common.cancel")}
          </Button>
          <Button variant="contained" onClick={handleCreate} disabled={creating}>
            {t("common.create")}
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
