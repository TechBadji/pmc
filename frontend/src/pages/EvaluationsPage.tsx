import AddOutlinedIcon from "@mui/icons-material/AddOutlined";
import DeleteOutlineRoundedIcon from "@mui/icons-material/DeleteOutlineRounded";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import GroupsOutlinedIcon from "@mui/icons-material/GroupsOutlined";
import NavigateNextOutlinedIcon from "@mui/icons-material/NavigateNextOutlined";
import TrendingDownOutlinedIcon from "@mui/icons-material/TrendingDownOutlined";
import TrendingFlatOutlinedIcon from "@mui/icons-material/TrendingFlatOutlined";
import TrendingUpOutlinedIcon from "@mui/icons-material/TrendingUpOutlined";
import {
  Alert,
  Avatar,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField,
  Tooltip,
  Typography,
  ToggleButton,
  ToggleButtonGroup,
} from "@mui/material";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { apiClient } from "@/api/client";
import { useAppSelector } from "@/app/hooks";
import type { Department, Evaluation, EvaluationCampaign, Paginated, SkillScore, UserRecord } from "@/api/types";
import ValidationSummary from "@/components/feedback/ValidationSummary";
import { usePeerDirection } from "@/app/peerDirection";
import PageHeader from "@/components/layout/PageHeader";
import SelfAssessmentPanel from "@/components/SelfAssessmentPanel";
import ManagerialSelfAssessmentPanel from "@/components/ManagerialSelfAssessmentPanel";
import Feedback360Panel from "@/components/Feedback360Panel";
import FeedforwardPanel from "@/components/FeedforwardPanel";
import { useDisplayScope } from "@/utils/displayScope";
import MonkeyManagementPanel from "@/components/MonkeyManagementPanel";
import ObjectivesSheetPanel from "@/components/objectives/ObjectivesSheetPanel";
import StatCard from "@/components/StatCard";
import StrengthsWeaknesses from "@/components/StrengthsWeaknesses";
import { scaleKindOf, skillScoreDescription, skillScoreLabel } from "@/utils/skillScale";
import { performanceColors } from "@/theme";
import { useIssues } from "@/utils/validation";

function average(values: number[]): number | null {
  if (!values.length) return null;
  return Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10;
}

function DeltaBadge({ current, previous }: { current: number; previous: number | null }) {
  const { t } = useTranslation();
  if (previous === null) return null;
  const delta = Math.round((current - previous) * 10) / 10;
  if (delta > 0.05)
    return (
      <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color: "success.main" }}>
        <TrendingUpOutlinedIcon fontSize="small" />
        <Typography variant="body2" fontWeight={700}>
          +{delta} {t("evaluations.sincePrevious")}
        </Typography>
      </Stack>
    );
  if (delta < -0.05)
    return (
      <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color: "error.main" }}>
        <TrendingDownOutlinedIcon fontSize="small" />
        <Typography variant="body2" fontWeight={700}>
          {delta} {t("evaluations.sincePrevious")}
        </Typography>
      </Stack>
    );
  return (
    <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color: "text.secondary" }}>
      <TrendingFlatOutlinedIcon fontSize="small" />
      <Typography variant="body2">{t("evaluations.stable")}</Typography>
    </Stack>
  );
}

export default function EvaluationsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAppSelector((s) => s.auth);
  // Direction d'un pair consultée : lecture seule, sans saisie ni vues personnelles.
  const { readOnly: peerReadOnly } = usePeerDirection();
  // Supprimer une évaluation saisie par erreur : CEO et managers (le serveur applique la même règle).
  const canDelete = (user?.role === "COMPANY_ADMIN" || user?.role === "MANAGER") && !peerReadOnly;
  const [toDelete, setToDelete] = useState<{ evaluation: Evaluation; name: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  async function confirmDelete() {
    if (!toDelete) return;
    setDeleting(true);
    setDeleteError("");
    try {
      await apiClient.delete(`/evaluations/${toDelete.evaluation.id}/`);
      setEvaluations((list) => list.filter((e) => e.id !== toDelete.evaluation.id));
      setToDelete(null);
    } catch (err: any) {
      const detail = err?.response?.data?.detail ?? (typeof err?.response?.data === "string" ? err.response.data : "");
      setDeleteError(err?.response?.status === 403 ? t("evaluations.deleteForbidden") : detail || t("evaluations.deleteFailed"));
    } finally {
      setDeleting(false);
    }
  }
  const scope = useDisplayScope();
  // Un manager évalue les membres de son équipe ; l'Admin Entreprise évalue
  // ses directeurs (rôle MANAGER) — même page, même parcours, scope différent.
  const evaluatedRole = user?.role === "COMPANY_ADMIN" ? "MANAGER" : "MEMBER";
  // Un collaborateur consulte ses propres évaluations, campagne par campagne :
  // la liste se réduit à lui et rien ne s'y saisit.
  const selfMode = user?.role === "MEMBER";
  const [members, setMembers] = useState<UserRecord[]>([]);
  const [evaluations, setEvaluations] = useState<Evaluation[]>([]);
  const [campaigns, setCampaigns] = useState<EvaluationCampaign[]>([]);
  const [selectedMemberId, setSelectedMemberId] = useState<number | null>(null);
  const [selectedCampaignId, setSelectedCampaignId] = useState<number | "">("");
  const [skillDialog, setSkillDialog] = useState<{ skillItem: number; name: string; type: "HARD" | "SOFT" } | null>(null);
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const [loadError, setLoadError] = useState(false);
  const { issues, check, clear } = useIssues();
  // Trois lectures d'une même campagne : l'évaluation ID-3A, la fiche
  // d'objectifs d'un employé, celle de son équipe.
  // La page s'ouvre sur les évaluations ID-3A, ou sur la première vue qui
  // reste quand certaines sont retirées du périmètre affiché de l'entreprise.
  const [view, setView] = useState<"id3a" | "employee" | "self" | "team" | "managerial" | "monkey" | "feedback" | "forward">(
    () =>
      selfMode
        ? scope.firstShown("evaluations", ["id3a", "employee", "self", "team", "monkey"] as const)
        : scope.firstShown("evaluations", ["id3a", "employee", "team", "managerial", "monkey", "feedback", "forward"] as const)
  );
  const [departments, setDepartments] = useState<Department[]>([]);

  function load() {
    setLoadError(false);
    Promise.all([
      apiClient.get<Paginated<UserRecord>>("/users/", { params: { page_size: 500, role: evaluatedRole } }),
      apiClient.get<Paginated<Evaluation>>("/evaluations/", { params: { page_size: 500 } }),
      apiClient.get<Paginated<EvaluationCampaign>>("/evaluation-campaigns/", { params: { page_size: 500 } }),
      apiClient.get<Paginated<Department>>("/departments/", { params: { page_size: 500 } }),
    ])
      .then(([membersRes, evaluationsRes, campaignsRes, departmentsRes]) => {
        setMembers(selfMode ? membersRes.data.results.filter((m) => m.id === user?.id) : membersRes.data.results);
        if (selfMode && user) setSelectedMemberId(user.id);
        setEvaluations(evaluationsRes.data.results);
        setCampaigns(campaignsRes.data.results);
        setDepartments(departmentsRes.data.results);
        // Campagne demandée par l'adresse : on arrive depuis la liste des
        // campagnes, où l'on a cliqué sur une période passée. Elle prime sur
        // la période par défaut, sans quoi le clic ramènerait toujours à la
        // campagne courante.
        const wanted = Number(searchParams.get("campaign"));
        if (wanted && campaignsRes.data.results.some((c) => c.id === wanted)) {
          setSelectedCampaignId(wanted);
          return;
        }
        // Sinon la campagne la plus récente qui existe (pas seulement celle
        // qui a déjà des évaluations) — une campagne fraîchement créée doit
        // être sélectionnable immédiatement, avant toute saisie.
        const sorted = [...campaignsRes.data.results].sort((a, b) => a.start_date.localeCompare(b.start_date));
        if (sorted.length) setSelectedCampaignId((prev) => (prev === "" ? sorted[sorted.length - 1].id : prev));
      })
      .catch(() => setLoadError(true));
  }

  useEffect(load, []);

  // Pré-sélectionne le membre visé par ?user=<id> (ex: clic depuis "Mon
  // équipe") dès que la liste est chargée.
  useEffect(() => {
    const userParam = searchParams.get("user");
    if (!userParam || members.length === 0) return;
    const id = Number(userParam);
    if (members.some((m) => m.id === id)) setSelectedMemberId(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [members, searchParams]);

  // Campagnes disponibles, triées chronologiquement — alimente le sélecteur
  // de période global. Source : la vraie liste des campagnes (pas les
  // évaluations existantes), pour qu'une campagne fraîchement créée soit
  // immédiatement sélectionnable, avant toute saisie.
  const campaignOptions = useMemo(
    () => [...campaigns].sort((a, b) => a.start_date.localeCompare(b.start_date)),
    [campaigns]
  );

  // Historique complet (trié chronologiquement) par collaborateur — permet de
  // retrouver l'évaluation de n'importe quelle période sélectionnée ainsi que
  // celle qui la précède, pour calculer une tendance, sans requête supplémentaire.
  const historyByMember = useMemo(() => {
    const map = new Map<number, Evaluation[]>();
    evaluations.forEach((e) => {
      if (!map.has(e.user)) map.set(e.user, []);
      map.get(e.user)!.push(e);
    });
    map.forEach((list) => list.sort((a, b) => a.campaign_start_date.localeCompare(b.campaign_start_date)));
    return map;
  }, [evaluations]);

  const evaluationForSelectedCampaign = useMemo(() => {
    const map = new Map<number, Evaluation>();
    if (selectedCampaignId !== "") {
      // Seules les personnes de la liste affichée comptent (sinon le taux
      // d'avancement mêlait les évaluations de toute l'entreprise).
      const shown = new Set(members.map((m) => m.id));
      evaluations.forEach((e) => {
        if (e.campaign === selectedCampaignId && shown.has(e.user)) map.set(e.user, e);
      });
    }
    return map;
  }, [evaluations, selectedCampaignId, members]);

  // Moyennes d'équipe sur la période sélectionnée — THSI/TSSI (indices moyens),
  // TAP (Altitude moyenne), TPR/TOPR (part de l'équipe >= 90 % / > 100 %) :
  // mêmes définitions que côté CEO, restreintes aux personnes affichées.
  const teamAverages = useMemo(() => {
    const evals = Array.from(evaluationForSelectedCampaign.values());
    if (!evals.length) return null;
    const altitudes = evals.map((e) => Number(e.altitude_percentage));
    return {
      thsi: average(evals.map((e) => Number(e.hsi))),
      tsi: average(evals.map((e) => Number(e.ssi))),
      tap: average(altitudes),
      tppr: (altitudes.filter((v) => v >= 90).length / altitudes.length) * 100,
      tospr: (altitudes.filter((v) => v > 100).length / altitudes.length) * 100,
    };
  }, [evaluationForSelectedCampaign]);

  // Avancement de la saisie pour la période sélectionnée — répond à "me
  // reste-t-il des personnes à évaluer ?", absent jusqu'ici de cet écran.
  const evaluatedCount = evaluationForSelectedCampaign.size;
  const completionPct = members.length > 0 ? Math.round((evaluatedCount / members.length) * 100) : 0;

  // Classement par performance sur la période sélectionnée : Altitude décroissante
  // (à égalité, ordre alphabétique), puis les non-évalués en fin de liste — le
  // bouton « Évaluer le suivant » continue de les retrouver.
  const sortedMembers = useMemo(() => {
    if (selectedCampaignId === "") return members;
    const alt = (id: number) => Number(evaluationForSelectedCampaign.get(id)?.altitude_percentage ?? 0);
    const evaluated = members
      .filter((m) => evaluationForSelectedCampaign.has(m.id))
      .sort((a, b) => alt(b.id) - alt(a.id) || a.full_name.localeCompare(b.full_name));
    const unevaluated = members.filter((m) => !evaluationForSelectedCampaign.has(m.id));
    return [...evaluated, ...unevaluated];
  }, [members, evaluationForSelectedCampaign, selectedCampaignId]);

  const nextUnevaluated = sortedMembers.find((m) => !evaluationForSelectedCampaign.has(m.id)) ?? null;

  const pagedMembers = sortedMembers.slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage);

  const selectedMember = members.find((m) => m.id === selectedMemberId) ?? null;
  const selectedHistory = selectedMemberId ? historyByMember.get(selectedMemberId) ?? [] : [];
  const selectedEvaluation = selectedHistory.find((e) => e.campaign === selectedCampaignId) ?? null;
  const selectedIndex = selectedEvaluation ? selectedHistory.indexOf(selectedEvaluation) : -1;
  const previousEvaluation = selectedIndex > 0 ? selectedHistory[selectedIndex - 1] : null;

  const hardScores: SkillScore[] = selectedEvaluation?.skill_scores.filter((s) => s.skill_type === "HARD") ?? [];
  const softScores: SkillScore[] = selectedEvaluation?.skill_scores.filter((s) => s.skill_type === "SOFT") ?? [];

  const hso = average(hardScores.map((s) => s.objective_score).filter((v): v is string => v !== null).map(Number));
  const sso = average(softScores.map((s) => s.objective_score).filter((v): v is string => v !== null).map(Number));

  const skillHistory = useMemo(() => {
    if (!skillDialog) return [];
    return selectedHistory
      .map((e) => ({
        period: e.campaign_name,
        score: e.skill_scores.find((s) => s.skill_item === skillDialog.skillItem) ?? null,
      }))
      .filter((row) => row.score !== null) as { period: string; score: SkillScore }[];
  }, [skillDialog, selectedHistory]);

  function handleNewEvaluation(member: UserRecord) {
    const chosen = campaigns.find((c) => c.id === selectedCampaignId);
    const existing = selectedCampaignId !== "" ? evaluations.find((e) => e.user === member.id && e.campaign === selectedCampaignId) : undefined;
    const name = member.full_name || member.email;
    if (
      !check([
        [!!chosen?.is_closed, t("validation.evaluations.campaignClosed", { name: chosen?.name })],
        [!!existing && !chosen?.is_closed, t("validation.evaluations.alreadyEvaluated", { name, campaign: chosen?.name })],
      ])
    )
      return;
    const campaignParam = selectedCampaignId !== "" ? `&campaign=${selectedCampaignId}` : "";
    navigate(`/evaluations/new?user=${member.id}${campaignParam}`);
  }

  function renderSkillTable(scores: SkillScore[], headerColor: string, title: string) {
    return (
      <TableContainer
        sx={{
          flex: 1,
          border: "1px solid",
          borderColor: "divider",
          borderRadius: 1,
          "& .MuiTableCell-root": { fontSize: 12, py: 0.5 },
        }}
      >
        <Table size="small">
          <TableHead>
            <TableRow sx={{ bgcolor: headerColor }}>
              <TableCell sx={{ color: "#fff", fontWeight: 700 }}>{title}</TableCell>
              <TableCell sx={{ color: "#fff", fontWeight: 700 }} align="right">
                {t("evaluationForm.current")}
              </TableCell>
              <TableCell sx={{ color: "#fff", fontWeight: 700 }} align="right">
                {t("evaluationForm.objective")}
              </TableCell>
              <TableCell sx={{ color: "#fff", fontWeight: 700 }} align="right">
                {t("evaluationForm.achieved")}
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {scores.map((s, i) => (
              <TableRow
                key={s.id}
                hover
                sx={{ cursor: "pointer" }}
                onClick={() => setSkillDialog({ skillItem: s.skill_item, name: s.skill_name, type: s.skill_type })}
              >
                <TableCell>
                  {i + 1}. {s.skill_name}
                  <Box component="span" sx={{ display: "block", fontSize: 11, color: "text.secondary", lineHeight: 1.25 }}>
                    {skillScoreLabel(t, scaleKindOf(s.skill_type), s.score, true)}
                  </Box>
                </TableCell>
                <TableCell align="right">
                  <Tooltip title={skillScoreDescription(t, scaleKindOf(s.skill_type), s.score) ?? ""} arrow>
                    <span style={{ cursor: "help" }}>{Number(s.score).toFixed(1)}</span>
                  </Tooltip>
                </TableCell>
                <TableCell align="right">{s.objective_score ? Number(s.objective_score).toFixed(1) : "—"}</TableCell>
                <TableCell align="right">{s.achievement_rate ? Number(s.achievement_rate).toFixed(1) : "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    );
  }

  return (
    <Stack spacing={3}>
      <Dialog open={!!toDelete} onClose={() => !deleting && setToDelete(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{t("evaluations.deleteTitle")}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 1.5 }}>
            {toDelete && t("evaluations.deleteConfirm", { name: toDelete.name, campaign: toDelete.evaluation.campaign_name })}
          </Typography>
          <Alert severity="warning">{t("evaluations.deleteWarning")}</Alert>
          {deleteError && <Alert severity="error" sx={{ mt: 1.5 }}>{deleteError}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setToDelete(null)} disabled={deleting}>{t("common.cancel")}</Button>
          <Button color="error" variant="contained" onClick={confirmDelete} disabled={deleting}>{t("evaluations.deleteAction")}</Button>
        </DialogActions>
      </Dialog>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" flexWrap="wrap" gap={2} className="pmc-no-print">
        <PageHeader
          title={t(
            view === "id3a"
              ? "evaluations.title"
              : view === "employee"
                ? "objectivesSheet.title"
                : view === "team"
                  ? "objectivesSheet.titleTeam"
                  : view === "self"
                    ? "objectivesSheet.viewSelfAssessment"
                  : view === "managerial"
                    ? "managerialSelfAssessment.title"
                    : view === "feedback"
                      ? "feedback360.feedbackTitle"
                      : view === "forward"
                        ? "feedback360.forwardTitle"
                        : "monkeyManagement.title"
          )}
          view={t(
            view === "id3a"
              ? "objectivesSheet.viewId3a"
              : view === "employee"
                ? "objectivesSheet.viewEmployee"
                : view === "self"
                ? "objectivesSheet.viewSelfAssessment"
                : view === "team"
                  ? "objectivesSheet.viewTeam"
                  : view === "managerial"
                    ? "objectivesSheet.viewManagerial"
                    : view === "feedback"
                      ? "feedback360.feedbackTitle"
                      : view === "forward"
                        ? "feedback360.forwardTitle"
                        : "objectivesSheet.viewMonkeyManagement"
          )}
          subtitle={t(
            view === "id3a"
              ? "evaluations.clickHint"
              : view === "self"
                ? "selfAssessment.steps"
              : view === "managerial"
                ? "managerialSelfAssessment.subtitle"
                : view === "monkey"
                  ? "monkeyManagement.subtitle"
                  : view === "feedback"
                    ? "feedback360.viewHint"
                    : view === "forward"
                      ? "feedforward.viewHint"
                    : "objectivesSheet.sheetHint"
          )}
          parent={
            searchParams.get("campaign")
              ? { label: t("nav.evaluationCampaigns"), to: "/evaluation-campaigns" }
              : undefined
          }
        />
      </Stack>

      <Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap" useFlexGap className="pmc-no-print">
        <ToggleButtonGroup
          size="small"
          exclusive
          value={view}
          onChange={(_, v) => v && setView(v)}
          sx={{
            height: 40,
            "& .MuiToggleButton-root": { px: 1.5, fontSize: 12.5, fontWeight: 700, borderColor: "primary.main", color: "primary.main" },
            "& .MuiToggleButton-root.Mui-selected, & .MuiToggleButton-root.Mui-selected:hover": { bgcolor: "primary.main", color: "#fff !important" },
          }}
        >
          {!scope.viewHidden("evaluations.id3a") && <ToggleButton value="id3a">{t("objectivesSheet.viewId3a")}</ToggleButton>}
          {!scope.viewHidden("evaluations.employee") && <ToggleButton value="employee">{t("objectivesSheet.viewEmployee")}</ToggleButton>}
          {!peerReadOnly && user?.role !== "COMPANY_ADMIN" && !scope.viewHidden("evaluations.self") && <ToggleButton value="self">{t("objectivesSheet.viewSelfAssessment")}</ToggleButton>}
          {!scope.viewHidden("evaluations.team") && <ToggleButton value="team">{t("objectivesSheet.viewTeam")}</ToggleButton>}
          {!peerReadOnly && !selfMode && !scope.viewHidden("evaluations.managerial") && <ToggleButton value="managerial">{t("objectivesSheet.viewManagerial")}</ToggleButton>}
          {!peerReadOnly && !scope.viewHidden("evaluations.monkey") && <ToggleButton value="monkey">{t("objectivesSheet.viewMonkeyManagement")}</ToggleButton>}
          {!peerReadOnly && !selfMode && !scope.viewHidden("evaluations.feedback") && <ToggleButton value="feedback">{t("feedback360.feedbackTitle")}</ToggleButton>}
          {!peerReadOnly && !selfMode && !scope.viewHidden("evaluations.forward") && <ToggleButton value="forward">{t("feedback360.forwardTitle")}</ToggleButton>}
        </ToggleButtonGroup>
      </Stack>

      {view === "id3a" && campaignOptions.length > 0 && (
        <TextField
          select
          size="small"
          label={t("common.period")}
          value={selectedCampaignId}
          onChange={(e) => {
            clear();
            setSelectedCampaignId(Number(e.target.value));
          }}
          sx={{ minWidth: 200, alignSelf: "flex-start" }}
        >
          {campaignOptions.map((c) => (
            <MenuItem key={c.id} value={c.id}>
              {c.name}
            </MenuItem>
          ))}
        </TextField>
      )}

      {(view === "employee" || view === "team") && (
        <ObjectivesSheetPanel
          mode={view}
          people={members}
          departments={departments}
          campaigns={campaigns}
          evaluations={evaluations}
          canEdit={(user?.role === "COMPANY_ADMIN" || user?.role === "MANAGER") && !peerReadOnly}
          companyName={user?.company_name ?? ""}
          selfOnly={selfMode}
          currentUserId={user?.id}
        />
      )}

      {view === "self" && user?.role !== "COMPANY_ADMIN" && (
        <SelfAssessmentPanel people={members} campaigns={campaigns} evaluations={evaluations} selfMode={selfMode} currentUserId={user?.id}
          me={user} canSelf={selfMode} />
      )}
      {view === "managerial" && <ManagerialSelfAssessmentPanel />}
      {view === "monkey" && <MonkeyManagementPanel />}
      {view === "feedback" && <Feedback360Panel />}
      {view === "forward" && <FeedforwardPanel />}

      {view === "id3a" && loadError && (
        <Alert
          severity="error"
          action={
            <Button color="inherit" size="small" onClick={load}>
              {t("common.retry")}
            </Button>
          }
        >
          {t("common.loadError")}
        </Alert>
      )}

      {view === "id3a" && <ValidationSummary issues={issues} onClose={clear} />}

      {view === "id3a" && !selfMode && selectedCampaignId !== "" && members.length > 0 && (
        <Stack direction="row" spacing={2} flexWrap="wrap" alignItems="stretch">
          <StatCard
            label={t("evaluations.completionLabel")}
            value={`${evaluatedCount} / ${members.length} (${completionPct}%)`}
            color={completionPct === 100 ? "#0ca30c" : "#B23FA0"}
            icon={<GroupsOutlinedIcon />}
          />
          {nextUnevaluated && !peerReadOnly && (
            <Stack justifyContent="center">
              <Button
                variant="contained"
                startIcon={<NavigateNextOutlinedIcon />}
                onClick={() => handleNewEvaluation(nextUnevaluated)}
              >
                {t("evaluations.rateNext", { name: nextUnevaluated.full_name || nextUnevaluated.email })}
              </Button>
            </Stack>
          )}
          {teamAverages && (
            <>
              <StatCard label={t("evaluations.thsi")} value={teamAverages.thsi ?? "—"} color="#2E5AAC" />
              <StatCard label={t("evaluations.tssi")} value={teamAverages.tsi ?? "—"} color="#3F9142" />
              <StatCard label={t("evaluations.tap")} value={teamAverages.tap != null ? `${Number(teamAverages.tap).toFixed(0)}%` : "—"} color="#2E8FCB" />
              <StatCard label={t("evaluations.tppr")} value={`${teamAverages.tppr.toFixed(0)}%`} color="#4caf50" />
              <StatCard label={t("evaluations.tospr")} value={`${teamAverages.tospr.toFixed(0)}%`} color="#0ca30c" />
            </>
          )}
        </Stack>
      )}

      {view === "id3a" && !selfMode && (
      <Paper elevation={0} sx={{ border: "1px solid", borderColor: "divider" }}>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>{t("dashboard.manager.member")}</TableCell>
                <TableCell>{t("common.position")}</TableCell>
                <TableCell align="center">HSI</TableCell>
                <TableCell align="center">SSI</TableCell>
                <TableCell align="right">{t("dashboard.manager.altitude")}</TableCell>
                <TableCell>{t("dashboard.companyAdmin.performance")}</TableCell>
                {canDelete && <TableCell align="center" sx={{ width: 96 }} />}
              </TableRow>
            </TableHead>
            <TableBody>
              {pagedMembers.map((m) => {
                const evalRow = evaluationForSelectedCampaign.get(m.id);
                return (
                  <TableRow
                    key={m.id}
                    hover
                    selected={selectedMemberId === m.id}
                    sx={{ cursor: "pointer" }}
                    onClick={() => setSelectedMemberId(m.id)}
                    tabIndex={0}
                    role="button"
                    aria-label={m.full_name || m.email}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedMemberId(m.id);
                      }
                    }}
                  >
                    <TableCell>
                      <Stack direction="row" spacing={1.5} alignItems="center">
                        <Avatar src={m.avatar ?? undefined} sx={{ width: 32, height: 32, fontSize: 14, bgcolor: "primary.main" }}>
                          {(m.full_name || m.email).charAt(0).toUpperCase()}
                        </Avatar>
                        <span>{m.full_name || "—"}</span>
                      </Stack>
                    </TableCell>
                    <TableCell>{m.position}</TableCell>
                    <TableCell align="center">{evalRow?.hsi ?? "—"}</TableCell>
                    <TableCell align="center">{evalRow?.ssi ?? "—"}</TableCell>
                    <TableCell align="right">{evalRow ? `${evalRow.altitude_percentage}%` : "—"}</TableCell>
                    <TableCell>
                      {evalRow ? (
                        <Chip
                          size="small"
                          label={t(`common.performance.${evalRow.performance_rating}`)}
                          sx={{
                            bgcolor: performanceColors[evalRow.performance_rating] + "22",
                            color: performanceColors[evalRow.performance_rating],
                            fontWeight: 600,
                          }}
                        />
                      ) : (
                        <Chip size="small" variant="outlined" label={t("evaluations.notEvaluated")} />
                      )}
                    </TableCell>
                    {canDelete && (
                      <TableCell align="center" onClick={(e) => e.stopPropagation()}>
                        {evalRow && (user?.role === "COMPANY_ADMIN" || !evalRow.campaign_is_closed) && (
                          <Tooltip title={t("evaluations.edit")}>
                            <IconButton size="small" color="primary" aria-label={t("evaluations.edit")} onClick={() => navigate(`/evaluations/${evalRow.id}`)}>
                              <EditOutlinedIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}
                        {evalRow && (user?.role === "COMPANY_ADMIN" || !evalRow.campaign_is_closed) && (
                          <Tooltip title={t("evaluations.delete")}>
                            <IconButton size="small" color="error" aria-label={t("evaluations.delete")}
                              onClick={() => { setDeleteError(""); setToDelete({ evaluation: evalRow, name: m.full_name || m.email }); }}>
                              <DeleteOutlineRoundedIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePagination
          component="div"
          count={members.length}
          page={page}
          onPageChange={(_, newPage) => setPage(newPage)}
          rowsPerPage={rowsPerPage}
          onRowsPerPageChange={(e) => {
            setRowsPerPage(Number(e.target.value));
            setPage(0);
          }}
          rowsPerPageOptions={[10, 25, 50]}
          labelRowsPerPage={t("evaluations.rowsPerPage")}
        />
      </Paper>
      )}

      {view === "id3a" && selectedMember && (
        <Paper elevation={0} sx={{ p: 3, border: "1px solid", borderColor: "divider" }}>
          <Stack
            direction={{ xs: "column", sm: "row" }}
            spacing={2}
            alignItems={{ xs: "flex-start", sm: "center" }}
            justifyContent="space-between"
            sx={{ mb: 2.5 }}
          >
            <Stack direction="row" spacing={2} alignItems="center">
              <Avatar
                src={selectedMember.avatar ?? undefined}
                sx={{ width: 64, height: 64, fontSize: 24, bgcolor: "primary.main" }}
              >
                {(selectedMember.full_name || selectedMember.email).charAt(0).toUpperCase()}
              </Avatar>
              <Box>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Typography variant="h6" fontWeight={700} lineHeight={1.2}>
                    {selectedMember.full_name}
                  </Typography>
                  {selectedEvaluation && (
                    <Chip
                      size="small"
                      label={t(`common.performance.${selectedEvaluation.performance_rating}`)}
                      sx={{
                        bgcolor: performanceColors[selectedEvaluation.performance_rating] + "22",
                        color: performanceColors[selectedEvaluation.performance_rating],
                        fontWeight: 600,
                      }}
                    />
                  )}
                </Stack>
                <Typography variant="body2" color="text.secondary">
                  {selectedMember.position}
                </Typography>
                {selectedEvaluation && (
                  <Typography variant="caption" color="text.secondary">
                    {t("evaluations.lastPeriod", { period: selectedEvaluation.campaign_name })}
                  </Typography>
                )}
              </Box>
            </Stack>
            {!selfMode && !peerReadOnly && (
              <Button
                variant="contained"
                startIcon={<AddOutlinedIcon />}
                onClick={() => handleNewEvaluation(selectedMember)}
              >
                {t("evaluations.newEvaluation")}
              </Button>
            )}
          </Stack>

          {selectedEvaluation ? (
            <>
              {/* Altitude — la métrique qui résume la performance globale,
                  mise en avant en priorité devant le détail HSI/SSI. */}
              <Paper
                elevation={0}
                sx={{
                  p: 0.75,
                  mb: 1,
                  width: "fit-content",
                  maxWidth: "100%",
                  border: "2px solid",
                  borderColor: performanceColors[selectedEvaluation.performance_rating],
                  borderRadius: 1,
                  bgcolor: performanceColors[selectedEvaluation.performance_rating] + "11",
                }}
              >
                <Stack
                  direction={{ xs: "column", sm: "row" }}
                  spacing={1}
                  alignItems={{ xs: "flex-start", sm: "center" }}
                  justifyContent="space-between"
                >
                  <Stack direction="row" spacing={1.5} alignItems="center">
                    <Box>
                      <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10 }}>
                        {t("dashboard.manager.altitude")}
                      </Typography>
                      <Typography
                        variant="h6"
                        fontWeight={700}
                        sx={{ color: performanceColors[selectedEvaluation.performance_rating], lineHeight: 1 }}
                      >
                        {selectedEvaluation.altitude_percentage}%
                      </Typography>
                    </Box>
                    <Stack spacing={0.25}>
                      <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10 }}>
                        {t("evaluationForm.businessScore")}: <strong>{selectedEvaluation.business_objectives_score}%</strong>
                      </Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10 }}>
                        {t("evaluationForm.peopleScore")}: <strong>{selectedEvaluation.people_objectives_score}%</strong>
                      </Typography>
                    </Stack>
                  </Stack>
                  {previousEvaluation && (
                    <DeltaBadge
                      current={Number(selectedEvaluation.altitude_percentage)}
                      previous={Number(previousEvaluation.altitude_percentage)}
                    />
                  )}
                </Stack>
              </Paper>

              {/* Indices Summary — même structure à 3 zones que la ligne de
                  tableaux juste en dessous (Hard Skills flex:1 / photo
                  170px / Soft Skills flex:1), pour qu'Aptitudes se retrouve
                  au-dessus du tableau Hard Skills et Attitudes au-dessus,
                  à gauche, du tableau Soft Skills. */}
              <Stack direction={{ xs: "column", md: "row" }} spacing={2} sx={{ mb: 1 }}>
                <Box sx={{ flex: 1 }}>
                <Paper
                  sx={{
                    width: "fit-content",
                    maxWidth: "100%",
                    p: 0.5,
                    bgcolor: "#E3F2FD",
                    border: "2px solid #2E5AAC",
                    borderRadius: 1,
                  }}
                >
                  <Typography variant="caption" sx={{ color: "#2E5AAC", fontWeight: 700, fontSize: 10 }}>
                    {t("evaluationForm.aptitudes")}
                  </Typography>
                  <Stack direction="row" spacing={1.5}>
                    <Box>
                      <Typography variant="caption" color="textSecondary" sx={{ fontSize: 9 }}>
                        HSI
                      </Typography>
                      <Typography variant="body2" fontWeight={700} sx={{ color: "#2E5AAC" }}>
                        {selectedEvaluation.hsi}
                      </Typography>
                    </Box>
                    <Box>
                      <Typography variant="caption" color="textSecondary" sx={{ fontSize: 9 }}>
                        HSO
                      </Typography>
                      <Typography variant="body2" fontWeight={700} sx={{ color: "#2E5AAC" }}>
                        {hso !== null ? hso : "—"}
                      </Typography>
                    </Box>
                  </Stack>
                </Paper>
                </Box>
                <Box sx={{ flexShrink: 0, width: { xs: 0, md: 110 } }} />
                <Box sx={{ flex: 1 }}>
                <Paper
                  sx={{
                    width: "fit-content",
                    maxWidth: "100%",
                    p: 0.5,
                    bgcolor: "#F1F8E9",
                    border: "2px solid #3F9142",
                    borderRadius: 1,
                  }}
                >
                  <Typography variant="caption" sx={{ color: "#3F9142", fontWeight: 700, fontSize: 10 }}>
                    {t("evaluationForm.attitudes")}
                  </Typography>
                  <Stack direction="row" spacing={1.5}>
                    <Box>
                      <Typography variant="caption" color="textSecondary" sx={{ fontSize: 9 }}>
                        SSI
                      </Typography>
                      <Typography variant="body2" fontWeight={700} sx={{ color: "#3F9142" }}>
                        {selectedEvaluation.ssi}
                      </Typography>
                    </Box>
                    <Box>
                      <Typography variant="caption" color="textSecondary" sx={{ fontSize: 9 }}>
                        SSO
                      </Typography>
                      <Typography variant="body2" fontWeight={700} sx={{ color: "#3F9142" }}>
                        {sso !== null ? sso : "—"}
                      </Typography>
                    </Box>
                  </Stack>
                </Paper>
                </Box>
              </Stack>

              <Stack direction={{ xs: "column", md: "row" }} spacing={2} alignItems={{ md: "flex-start" }}>
                {renderSkillTable(hardScores, "#2E5AAC", t("evaluationForm.aptitudes"))}
                <Stack alignItems="center" spacing={0.5} sx={{ flexShrink: 0, width: { xs: "100%", md: 110 }, mx: "auto" }}>
                  <Paper elevation={0} sx={{ px: 1, py: 0.15, border: "1px solid", borderColor: "divider", borderRadius: 1 }}>
                    <Typography variant="caption" fontWeight={700} noWrap sx={{ fontSize: 11 }}>
                      {selectedMember.full_name}
                    </Typography>
                  </Paper>
                  <Typography variant="caption" fontWeight={700} textAlign="center" sx={{ color: "text.secondary", fontSize: 9.5 }}>
                    {selectedMember.position}
                  </Typography>
                  {selectedMember.avatar_full_body ? (
                    <Box
                      component="img"
                      src={selectedMember.avatar_full_body}
                      alt={selectedMember.full_name}
                      sx={{ width: "100%", maxWidth: 110, borderRadius: 1, display: "block", mt: 0.5 }}
                    />
                  ) : (
                    <Avatar
                      src={selectedMember.avatar ?? undefined}
                      sx={{ width: 72, height: 72, mt: 0.5, border: "2px solid", borderColor: "divider" }}
                    >
                      {(selectedMember.full_name || selectedMember.email).charAt(0).toUpperCase()}
                    </Avatar>
                  )}
                </Stack>
                {renderSkillTable(softScores, "#3F9142", t("evaluationForm.attitudes"))}
              </Stack>
            </>
          ) : (
            <Typography color="text.secondary">
              {t("evaluations.noEvaluationForPeriod", { name: selectedMember.full_name })}
            </Typography>
          )}
        </Paper>
      )}

      {/* Tiré de l'évaluation ID-3A : retiré avec elle quand cette vue sort du périmètre affiché. */}
      {selectedMember && selectedEvaluation && !scope.viewHidden("evaluations.id3a") && (
        <StrengthsWeaknesses
          evaluationId={selectedEvaluation.id}
          userName={selectedMember.full_name || selectedMember.email}
          avatar={selectedMember.avatar}
          performanceRating={selectedEvaluation.performance_rating}
          readOnly={peerReadOnly}
        />
      )}

      <Dialog open={!!skillDialog} onClose={() => setSkillDialog(null)} fullWidth maxWidth="xs">
        <DialogTitle>{skillDialog?.name}</DialogTitle>
        <DialogContent>
          {skillHistory.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              {t("evaluations.noSkillHistory")}
            </Typography>
          ) : (
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>{t("common.period")}</TableCell>
                  <TableCell align="right">{t("evaluationForm.current")}</TableCell>
                  <TableCell align="right">{t("evaluationForm.objective")}</TableCell>
                  <TableCell align="right">{t("evaluationForm.achieved")}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {skillHistory.map((row, i) => (
                  <TableRow key={i}>
                    <TableCell>{row.period}</TableCell>
                    <TableCell align="right">{Number(row.score.score).toFixed(1)}</TableCell>
                    <TableCell align="right">{row.score.objective_score ? Number(row.score.objective_score).toFixed(1) : "—"}</TableCell>
                    <TableCell align="right">{row.score.achievement_rate ? Number(row.score.achievement_rate).toFixed(1) : "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setSkillDialog(null)}>{t("common.close")}</Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
