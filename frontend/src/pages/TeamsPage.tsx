import { byReportingLine, departmentTree, managedIds } from "@/utils/departments";
import AddOutlinedIcon from "@mui/icons-material/AddOutlined";
import BlockOutlinedIcon from "@mui/icons-material/BlockOutlined";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import LockResetOutlinedIcon from "@mui/icons-material/LockResetOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import PersonRemoveOutlinedIcon from "@mui/icons-material/PersonRemoveOutlined";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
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
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import PageHeader from "@/components/layout/PageHeader";
import ReportButton from "@/components/reports/ReportButton";
import { useNavigate } from "react-router-dom";
import { apiClient } from "@/api/client";
import { useAppSelector } from "@/app/hooks";
import type { Department, Evaluation, Paginated, UserRecord } from "@/api/types";
import StatCard from "@/components/StatCard";
import DepartmentsOverviewTable from "@/components/DepartmentsOverviewTable";
import MemberSummaryDrawer from "@/components/teams/MemberSummaryDrawer";
import TeamsOrgExplorer from "@/components/teams/TeamsOrgExplorer";
import InlineApiError from "@/components/feedback/InlineApiError";
import ValidationSummary from "@/components/feedback/ValidationSummary";
import { describeApiError, type ApiErrorInfo } from "@/utils/apiError";
import { isBlank, useIssues } from "@/utils/validation";
import { performanceColors } from "@/theme";
import { lastEvaluationByUser, ratingForAltitude } from "@/utils/performance";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function TeamsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAppSelector((s) => s.auth);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [members, setMembers] = useState<UserRecord[]>([]);
  const [evaluations, setEvaluations] = useState<Evaluation[]>([]);
  const [deptDialog, setDeptDialog] = useState(false);
  const [memberDialog, setMemberDialog] = useState<Department | null>(null);
  const [memberManager, setMemberManager] = useState<number | "">("");
  const [memberToDelete, setMemberToDelete] = useState<UserRecord | null>(null);
  const [deleteError, setDeleteError] = useState<ApiErrorInfo | null>(null);
  const [memberPhoto, setMemberPhoto] = useState<File | null>(null);
  const photoPreview = useMemo(() => (memberPhoto ? URL.createObjectURL(memberPhoto) : null), [memberPhoto]);
  useEffect(() => () => { if (photoPreview) URL.revokeObjectURL(photoPreview); }, [photoPreview]);
  const [deptName, setDeptName] = useState("");
  const [deptCode, setDeptCode] = useState("");
  // Rattachement : vide = nouvelle direction, renseigné = service de cette direction.
  const [deptParent, setDeptParent] = useState<number | "">("");
  // Modification de la structure d'un service par le CEO : chef et rattachement.
  const [editDept, setEditDept] = useState<Department | null>(null);
  const [editHead, setEditHead] = useState<number | "">("");
  const [editParent, setEditParent] = useState<number | "">("");
  const [editError, setEditError] = useState<ApiErrorInfo | null>(null);
  const [editNotice, setEditNotice] = useState<string | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [memberForm, setMemberForm] = useState({
    email: "",
    password: "",
    first_name: "",
    last_name: "",
    position: "",
  });
  const [loadError, setLoadError] = useState(false);
  // Collaborateur dont le résumé de fiche est ouvert (panneau latéral).
  const [summaryMember, setSummaryMember] = useState<UserRecord | null>(null);
  const deptIssues = useIssues();
  const memberIssues = useIssues();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<ApiErrorInfo | null>(null);
  const [memberToRemove, setMemberToRemove] = useState<{ member: UserRecord; dept: Department } | null>(null);
  // true = tout débloquer, false = tout bloquer, null = pas de confirmation en cours.
  const [bulkTarget, setBulkTarget] = useState<boolean | null>(null);
  const [bulkError, setBulkError] = useState<ApiErrorInfo | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [accountsMenu, setAccountsMenu] = useState<HTMLElement | null>(null);

  function load() {
    setLoadError(false);
    Promise.all([
      apiClient.get<Paginated<Department>>("/departments/", { params: { page_size: 500 } }),
      apiClient.get<Paginated<UserRecord>>("/users/", { params: { page_size: 500 } }),
      apiClient.get<Paginated<Evaluation>>("/evaluations/", { params: { page_size: 500 } }),
    ])
      .then(([deptRes, usersRes, evalRes]) => {
        setDepartments(deptRes.data.results);
        setMembers(usersRes.data.results);
        setEvaluations(evalRes.data.results);
      })
      .catch(() => setLoadError(true));
  }

  useEffect(load, []);

  // Dernière évaluation de chaque membre : reprise de l'ancien tableau du
  // tableau de bord manager, fusionné ici (HSI, SSI, altitude, performance).
  const lastByUser = useMemo(() => lastEvaluationByUser(evaluations), [evaluations]);

  // TAP/TPR/TOPR de l'équipe du manager (rubrique "Mon équipe") — dernière
  // évaluation connue de chaque membre, même définition que côté CEO.
  /** Services de la direction que dirige le manager connecté. */
  // Tout ce qui dépend des départements qu'il dirige, à toute profondeur (sans ces derniers).
  const managedScope = managedIds(departments, user?.id);
  const managerServices = departments.filter((d) => managedScope.has(d.id) && d.manager !== user?.id);

  const teamKpis = useMemo(() => {
    if (user?.role !== "MANAGER") return null;
    const lastByUser = new Map<number, Evaluation>();
    evaluations.forEach((e) => {
      const current = lastByUser.get(e.user);
      if (!current || e.campaign_start_date > current.campaign_start_date) lastByUser.set(e.user, e);
    });
    const altitudes = Array.from(lastByUser.values()).map((e) => Number(e.altitude_percentage));
    if (!altitudes.length) return null;
    return {
      tap: altitudes.reduce((s, v) => s + v, 0) / altitudes.length,
      tpr: (altitudes.filter((v) => v >= 90).length / altitudes.length) * 100,
      topr: (altitudes.filter((v) => v > 100).length / altitudes.length) * 100,
    };
  }, [evaluations, user]);

  async function handleCreateDepartment() {
    const name = deptName.trim();
    const code = deptCode.trim().toUpperCase();
    const sameName = departments.find((d) => d.name.trim().toLowerCase() === name.toLowerCase());
    const sameCode = departments.find((d) => d.code.toUpperCase() === code);
    const parent = deptParent === "" ? undefined : departments.find((d) => d.id === deptParent);
    const ok = deptIssues.check([
      [isBlank(name), t("validation.departments.nameRequired"), "name"],
      [name.length > 255, t("validation.departments.nameTooLong", { count: name.length }), "name"],
      [!isBlank(name) && !!sameName, t("validation.departments.nameDuplicate", { name }), "name"],
      [code === "", t("validation.departments.codeRequired"), "code"],
      [/[\s,;]/.test(deptCode), t("validation.departments.codeInvalidChars"), "code"],
      [code !== "" && !!sameCode, t("validation.departments.codeDuplicate", { code, owner: sameCode?.name }), "code"],
      [deptParent !== "" && !parent, t("validation.departments.parentMissing"), "parent"],
    ]);
    if (!ok) return;
    setSaving(true);
    setSaveError(null);
    try {
      await apiClient.post(
        "/departments/",
        { name, code, parent: deptParent === "" ? null : deptParent },
        { silent: true }
      );
      setDeptDialog(false);
      setDeptName("");
      setDeptCode("");
      setDeptParent("");
      load();
    } catch (err) {
      setSaveError(describeApiError(err));
    } finally {
      setSaving(false);
    }
  }

  function openEditDept(dept: Department) {
    setEditDept(dept);
    setEditHead(dept.manager ?? "");
    setEditParent(dept.parent ?? "");
    setEditError(null);
    setEditNotice(null);
  }

  /** Le service lui-même et tout ce qui en dépend : impossible de s'y rattacher. */
  function subtreeOf(id: number): Set<number> {
    const out = new Set<number>([id]);
    let grew = true;
    while (grew) {
      grew = false;
      departments.forEach((d) => {
        if (d.parent !== null && out.has(d.parent) && !out.has(d.id)) {
          out.add(d.id);
          grew = true;
        }
      });
    }
    return out;
  }

  async function saveEditDept() {
    if (!editDept) return;
    const body: Record<string, number | null> = {};
    if ((editHead === "" ? null : editHead) !== editDept.manager) body.manager = editHead === "" ? null : editHead;
    if ((editParent === "" ? null : editParent) !== editDept.parent) body.parent = editParent === "" ? null : editParent;
    if (Object.keys(body).length === 0) {
      setEditNotice(t("orgStructure.unchanged"));
      return;
    }
    setEditSaving(true);
    setEditError(null);
    try {
      await apiClient.patch(`/departments/${editDept.id}/`, body, { silent: true });
      setActionMessage(t("orgStructure.saved", { name: editDept.name }));
      setEditDept(null);
      load();
    } catch (err) {
      setEditError(describeApiError(err));
    } finally {
      setEditSaving(false);
    }
  }

  function openDeptDialog() {
    deptIssues.clear();
    setSaveError(null);
    setDeptDialog(true);
  }

  function openMemberDialog(dept: Department) {
    memberIssues.clear();
    setSaveError(null);
    setMemberDialog(dept);
    setMemberManager(defaultManagerFor(dept));
    setMemberPhoto(null);
  }

  /** Chefs de la chaîne : celui du service, puis ceux des niveaux au-dessus. */
  function headsAbove(dept: Department): { id: number; name: string; dept: string }[] {
    const out: { id: number; name: string; dept: string }[] = [];
    const seen = new Set<number>();
    for (let d: Department | undefined = dept; d && !seen.has(d.id); d = d.parent !== null ? departments.find((x) => x.id === d!.parent) : undefined) {
      seen.add(d.id);
      if (d.manager !== null && !out.some((o) => o.id === d!.manager)) out.push({ id: d.manager, name: d.manager_name ?? "—", dept: d.name });
    }
    return out;
  }

  function defaultManagerFor(dept: Department): number | "" {
    return headsAbove(dept)[0]?.id ?? "";
  }

  async function handleCreateMember() {
    const email = memberForm.email.trim();
    const duplicate = members.find((m) => m.email.toLowerCase() === email.toLowerCase());
    const ok = memberIssues.check([
      [!memberDialog, t("validation.teams.noTeam")],
      [isBlank(memberForm.first_name), t("validation.teams.firstNameRequired"), "first_name"],
      [isBlank(memberForm.last_name), t("validation.teams.lastNameRequired"), "last_name"],
      [email === "", t("validation.teams.emailRequired"), "email"],
      [email !== "" && !EMAIL_PATTERN.test(email), t("validation.teams.emailInvalid", { email }), "email"],
      [!!duplicate && EMAIL_PATTERN.test(email), t("validation.teams.emailDuplicate", { email, name: duplicate?.full_name || duplicate?.email }), "email"],
      [memberForm.password === "", t("validation.teams.passwordRequired"), "password"],
      [memberForm.password !== "" && memberForm.password.length < 8, t("validation.teams.passwordTooShort", { count: memberForm.password.length }), "password"],
    ]);
    if (!ok || !memberDialog) return;
    setSaving(true);
    setSaveError(null);
    try {
      // Envoi en formulaire multipart : il porte la vignette avec les autres champs.
      const body = new FormData();
      Object.entries({ ...memberForm, email, role: "MEMBER", department: String(memberDialog.id) }).forEach(([k, v]) => body.append(k, v));
      // Responsable direct : sans choix, le serveur prend le chef du service.
      if (memberManager !== "") body.append("manager", String(memberManager));
      if (memberPhoto) body.append("avatar", memberPhoto);
      await apiClient.post("/users/", body, { silent: true });
      setMemberPhoto(null);
      setMemberDialog(null);
      setMemberForm({ email: "", password: "", first_name: "", last_name: "", position: "" });
      load();
    } catch (err) {
      setSaveError(describeApiError(err));
    } finally {
      setSaving(false);
    }
  }

  const canCreateDepartment = user?.role === "COMPANY_ADMIN";
  // Comptes concernés par une action de masse : Managers et Membres, jamais
  // le CEO lui-même (il se couperait l'accès à l'application).
  const bulkScope = useMemo(
    () => members.filter((m) => m.id !== user?.id && (m.role === "MANAGER" || m.role === "MEMBER")),
    [members, user],
  );
  const blockableCount = bulkScope.filter((m) => m.is_active).length;
  const unblockableCount = bulkScope.length - blockableCount;
  /** Organigramme dans l'ordre : chaque département immédiatement suivi de ceux
   * qui en dépendent, à toute profondeur, décalés d'un cran par niveau — la
   * hiérarchie se lit dans la liste elle-même, sans imbriquer d'accordéons. */
  const tree = useMemo(() => departmentTree(departments), [departments]);
  const levelOf = useMemo(() => new Map(tree.map((x) => [x.dept.id, x.level])), [tree]);
  const orderedDepartments = useMemo(() => tree.map((x) => x.dept), [tree]);
  // Comptes de l'entreprise détachés de toute équipe (le CEO lui-même n'a pas
  // de département : on ne garde que les rôles affectables à une équipe).
  const unassignedMembers = useMemo(
    () => members.filter((m) => m.department === null && (m.role === "MEMBER" || m.role === "MANAGER")),
    [members]
  );
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  function canManage(dept: Department, member: UserRecord) {
    if (!user || member.id === user.id) return false;
    if (user.role === "COMPANY_ADMIN") return member.role === "MANAGER" || member.role === "MEMBER";
    // Un directeur gère les collaborateurs de sa direction et de tous les services qui en dépendent.
    if (user.role === "MANAGER") return member.role === "MEMBER" && managedScope.has(dept.id);
    return false;
  }

  async function handleResetPassword(member: UserRecord) {
    await apiClient.post(`/users/${member.id}/reset-password/`);
    setActionMessage(
      t("passwordRequests.resolvedMessage", { name: member.full_name || member.email })
    );
    load();
  }

  /** Retrait d'équipe : on détache le membre (department/manager à null) au
   * lieu de supprimer son compte — l'historique d'évaluations reste rattaché à
   * la personne, et un Company Admin peut la réaffecter depuis la section
   * "Membres sans équipe" plus bas. */
  async function handleRemoveFromTeam() {
    if (!memberToRemove) return;
    const { member } = memberToRemove;
    await apiClient.patch(`/users/${member.id}/`, { department: null, manager: null });
    setMemberToRemove(null);
    setActionMessage(t("teams.removedMessage", { name: member.full_name || member.email }));
    load();
  }

  /** Suppression définitive du compte, après confirmation. */
  async function handleDeleteMember() {
    if (!memberToDelete) return;
    const name = memberToDelete.full_name || memberToDelete.email;
    try {
      await apiClient.delete(`/users/${memberToDelete.id}/`, { silent: true });
      setMemberToDelete(null);
      setActionMessage(t("teams.deletedMessage", { name }));
      load();
    } catch (err) {
      setDeleteError(describeApiError(err));
    }
  }

  async function handleAssignToTeam(member: UserRecord, dept: Department) {
    await apiClient.patch(`/users/${member.id}/`, { department: dept.id, manager: dept.manager });
    setActionMessage(t("teams.assignedMessage", { name: member.full_name || member.email, team: dept.name }));
    load();
  }

  async function handleBulkToggleActive() {
    if (bulkTarget === null) return;
    setBulkBusy(true);
    setBulkError(null);
    try {
      const res = await apiClient.post<{ updated: number }>("/users/bulk-toggle-active/", {
        is_active: bulkTarget,
      });
      setActionMessage(
        t(bulkTarget ? "teams.bulkUnblockedMessage" : "teams.bulkBlockedMessage", {
          count: res.data.updated,
        }),
      );
      setBulkTarget(null);
      load();
    } catch (err) {
      setBulkError(describeApiError(err));
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleToggleActive(member: UserRecord) {
    await apiClient.post(`/users/${member.id}/toggle-active/`);
    load();
  }

  // Personnes sans équipe, à réaffecter : vue « Sans équipe » de l'organigramme.
  const unassignedSection = unassignedMembers.length > 0 ? (
    <Paper elevation={0} sx={{ p: 2, border: "1px solid", borderColor: "divider" }}>
          <Typography variant="subtitle1" fontWeight={700}>
            {t("teams.unassignedTitle")}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {t("teams.unassignedHint")}
          </Typography>
          <Table size="small" sx={{ mt: 1 }}>
            <TableHead>
              <TableRow>
                <TableCell>{t("companies.name")}</TableCell>
                <TableCell>{t("common.position")}</TableCell>
                <TableCell>{t("common.role")}</TableCell>
                <TableCell sx={{ width: 240 }}>{t("teams.assignToTeam")}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {unassignedMembers.map((m) => (
                <TableRow key={m.id} hover>
                  <TableCell>
                    <Stack direction="row" spacing={1.5} alignItems="center">
                      <Avatar src={m.avatar ?? undefined} sx={{ width: 32, height: 32, fontSize: 14, bgcolor: "primary.main" }}>
                        {(m.full_name || m.email).charAt(0).toUpperCase()}
                      </Avatar>
                      <span>{m.full_name || m.email}</span>
                    </Stack>
                  </TableCell>
                  <TableCell>{m.position}</TableCell>
                  <TableCell>{t(`common.roles.${m.role}`)}</TableCell>
                  <TableCell>
                    <TextField
                      select
                      size="small"
                      fullWidth
                      value=""
                      label={t("teams.assignToTeam")}
                      onChange={(e) => {
                        const dept = departments.find((d) => d.id === Number(e.target.value));
                        if (dept) handleAssignToTeam(m, dept);
                      }}
                    >
                      {departments.map((d) => (
                        <MenuItem key={d.id} value={d.id}>
                          {d.name}
                        </MenuItem>
                      ))}
                    </TextField>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
  ) : null;

  return (
    <Stack spacing={3}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={2}>
        <PageHeader title={user?.role === "MANAGER" ? t("nav.myTeam") : t("nav.teams")} />
        {/* Rapport eNPS d'une équipe choisie (anonyme : agrégats de l'équipe, jamais un répondant). */}
        {!canCreateDepartment && (user?.role === "MANAGER" || user?.role === "COMPANY_ADMIN") && <ReportButton kinds={["enps"]} />}
        {canCreateDepartment && (
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap justifyContent="flex-end" sx={{ flex: "1 1 520px", minWidth: 0 }}>
            <ReportButton kinds={["enps"]} />
            {/* Geste d'entreprise : couper (ou rouvrir) l'accès de tous les
              * collaborateurs en une fois, sans passer ligne par ligne. */}
            {/* Actions rares sur les comptes, regroupées pour ne pas côtoyer les gestes courants. */}
            <Button variant="outlined" endIcon={<ExpandMoreIcon />} onClick={(e) => setAccountsMenu(e.currentTarget)}>
              {t("teamsExplorer.accounts")}
            </Button>
            <Menu anchorEl={accountsMenu} open={!!accountsMenu} onClose={() => setAccountsMenu(null)}>
              <MenuItem disabled={blockableCount === 0} onClick={() => { setAccountsMenu(null); setBulkError(null); setBulkTarget(false); }} sx={{ color: "error.main" }}>
                <ListItemIcon><BlockOutlinedIcon fontSize="small" color="error" /></ListItemIcon>
                <ListItemText>{t("teams.blockAll")}</ListItemText>
              </MenuItem>
              <MenuItem disabled={unblockableCount === 0} onClick={() => { setAccountsMenu(null); setBulkError(null); setBulkTarget(true); }}>
                <ListItemIcon><CheckCircleOutlineIcon fontSize="small" color="success" /></ListItemIcon>
                <ListItemText>{t("teams.unblockAll")}</ListItemText>
              </MenuItem>
              <MenuItem onClick={() => { setAccountsMenu(null); navigate("/leadership-stats"); }}>
                <ListItemIcon><EditOutlinedIcon fontSize="small" /></ListItemIcon>
                <ListItemText>{t("leadershipStats.open")}</ListItemText>
              </MenuItem>
            </Menu>
            <Button variant="contained" startIcon={<AddOutlinedIcon />} onClick={openDeptDialog}>
              {t("teamsExplorer.newUnit")}
            </Button>
          </Stack>
        )}
      </Stack>

      {teamKpis && (
        <Stack direction="row" spacing={2} flexWrap="wrap">
          <StatCard label={t("id3aMatrix.tap")} value={`${teamKpis.tap.toFixed(0)}%`} color="#2E8FCB" />
          <StatCard label={t("id3aMatrix.tpr")} value={`${teamKpis.tpr.toFixed(0)}%`} color="#4caf50" />
          <StatCard label={t("id3aMatrix.topr")} value={`${teamKpis.topr.toFixed(0)}%`} color="#0ca30c" />
        </Stack>
      )}

      {/* Côté dirigeant : la liste des départements (déplacée du tableau de bord). */}

      {/* Côté manager d'une direction à services : la consolidation par service (déplacée du tableau de bord). */}
      {user?.role === "MANAGER" && managerServices.length > 0 && (
        <DepartmentsOverviewTable
          departments={managerServices}
          members={members}
          evaluations={evaluations}
          title={t("dashboard.manager.servicesListTitle")}
        />
      )}

      {actionMessage && (
        <Alert severity="success" onClose={() => setActionMessage(null)}>
          {actionMessage}
        </Alert>
      )}

      {loadError && (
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

      {user?.role === "COMPANY_ADMIN" && (
        <TeamsOrgExplorer
          departments={departments}
          members={members}
          lastByUser={lastByUser}
          overview={<DepartmentsOverviewTable departments={departments} members={members} evaluations={evaluations} />}
          unassigned={unassignedSection}
          unassignedCount={unassignedMembers.length}
          canManage={canManage}
          onOpenMember={setSummaryMember}
          onEditDept={openEditDept}
          onAddMember={openMemberDialog}
          onResetPassword={handleResetPassword}
          onRemove={(member, dept) => setMemberToRemove({ member, dept })}
          onToggleActive={handleToggleActive}
          onDelete={(m) => { setDeleteError(null); setMemberToDelete(m); }}
        />
      )}

      {user?.role !== "COMPANY_ADMIN" && orderedDepartments.map((dept) => {
        // Le manager en tête de sa propre équipe, comme repère (ancienne liste
        // du tableau de bord), même s'il n'est pas rattaché au département.
        const headRecord =
          user?.role === "MANAGER" && dept.manager === user.id ? members.find((m) => m.id === user.id) : undefined;
        const teamMembers = byReportingLine([
          ...(headRecord ? [headRecord] : []),
          ...members.filter((m) => m.department === dept.id && m.id !== headRecord?.id),
        ]);
        const levels = new Map(teamMembers.map((m) => [m.id, m.level]));
        const services = departments.filter((d) => d.parent === dept.id);
        return (
          // Côté manager, l'API ne renvoie que son propre département :
          // "Mon équipe" s'ouvre donc directement sur la liste des membres, au
          // lieu d'imposer un clic sur un unique bandeau. Même chose dès qu'il
          // n'y a qu'un département à afficher.
          <Accordion
            key={dept.id}
            elevation={0}
            defaultExpanded={user?.role === "MANAGER" || departments.length === 1}
            // Un service est décalé sous sa direction et porte une bordure de
            // couleur : sa dépendance se voit sans avoir à lire son libellé.
            sx={{
              border: "1px solid",
              borderColor: "divider",
              ...(dept.parent !== null && { // `!important` : la pile parente remet à zéro les marges de ses enfants.
              ml: { xs: "0 !important", sm: `${32 * Math.min(levelOf.get(dept.id) ?? 1, 6)}px !important` }, borderLeft: "3px solid", borderLeftColor: "primary.main" }),
            }}
          >
            <AccordionSummary expandIcon={<ExpandMoreIcon />}>
              <Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap" useFlexGap sx={{ width: "100%" }}>
                <Typography fontWeight={600}>{dept.name}</Typography>
                <Chip
                  size="small"
                  color={dept.parent === null ? "default" : "primary"}
                  variant={dept.parent === null ? "filled" : "outlined"}
                  label={
                    dept.parent === null
                      ? `${t("common.manager")}: ${dept.manager_name ?? "—"}`
                      : `${t("departments.serviceHead")}: ${dept.manager_name ?? "—"}`
                  }
                />
                {dept.parent !== null && dept.parent_name && (
                  <Chip size="small" variant="outlined" label={t("departments.partOf", { name: dept.parent_name })} />
                )}
                {services.length > 0 && (
                  <Chip size="small" color="primary" label={t("departments.serviceCount", { count: services.length })} />
                )}
                <Chip size="small" label={t("teams.memberCount", { count: dept.member_count })} variant="outlined" />
                {user?.role === "COMPANY_ADMIN" && (
                  <Tooltip title={t("orgStructure.editDept")}>
                    <IconButton
                      size="small"
                      aria-label={t("orgStructure.editDept")}
                      sx={{ ml: "auto" }}
                      onClick={(e) => {
                        e.stopPropagation();
                        openEditDept(dept);
                      }}
                      onFocus={(e) => e.stopPropagation()}
                    >
                      <EditOutlinedIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                )}
              </Stack>
            </AccordionSummary>
            <AccordionDetails>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>{t("companies.name")}</TableCell>
                    <TableCell>{t("common.position")}</TableCell>
                    <TableCell align="right">{t("teams.age")}</TableCell>
                    <TableCell align="right">HSI</TableCell>
                    <TableCell align="right">SSI</TableCell>
                    <TableCell align="right">{t("dashboard.manager.altitude")}</TableCell>
                    <TableCell>{t("dashboard.companyAdmin.performance")}</TableCell>
                    <TableCell>{t("common.role")}</TableCell>
                    <TableCell>{t("common.email")}</TableCell>
                    <TableCell>{t("common.status")}</TableCell>
                    <TableCell align="right">{t("common.actions")}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {teamMembers.map((m) => (
                    <TableRow
                      key={m.id}
                      hover
                      sx={{ cursor: "pointer" }}
                      onClick={() => setSummaryMember(m)}
                      tabIndex={0}
                      role="button"
                      aria-label={m.full_name || m.email}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSummaryMember(m);
                        }
                      }}
                    >
                      <TableCell>
                        {/* Décalé sous son chef direct quand celui-ci est dans le même service. */}
                        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ pl: `${Math.min(levels.get(m.id) ?? 0, 6) * 28}px` }}>
                          {(levels.get(m.id) ?? 0) > 0 && <Box component="span" sx={{ color: "text.disabled", mr: -0.5 }}>↳</Box>}
                          <Avatar src={m.avatar ?? undefined} sx={{ width: 32, height: 32, fontSize: 14, bgcolor: "primary.main" }}>
                            {(m.full_name || m.email).charAt(0).toUpperCase()}
                          </Avatar>
                          <span style={{ fontWeight: m.id === headRecord?.id ? 700 : 400 }}>{m.full_name || "—"}</span>
                        </Stack>
                      </TableCell>
                      <TableCell>{m.position}</TableCell>
                      <TableCell align="right">{m.age ?? "—"}</TableCell>
                      {(() => {
                        const ev = lastByUser.get(m.id);
                        const rating = ev ? ratingForAltitude(Number(ev.altitude_percentage)) : null;
                        return (
                          <>
                            <TableCell align="right">{ev?.hsi ?? "—"}</TableCell>
                            <TableCell align="right">{ev?.ssi ?? "—"}</TableCell>
                            <TableCell align="right">
                              {ev && rating ? (
                                <span style={{ color: performanceColors[rating], fontWeight: 600 }}>
                                  {ev.altitude_percentage}%
                                </span>
                              ) : (
                                "—"
                              )}
                            </TableCell>
                            <TableCell>
                              {ev ? (
                                <Chip
                                  size="small"
                                  label={t(`common.performance.${ev.performance_rating}`)}
                                  sx={{
                                    bgcolor: performanceColors[ev.performance_rating] + "22",
                                    color: performanceColors[ev.performance_rating],
                                    fontWeight: 600,
                                  }}
                                />
                              ) : (
                                "—"
                              )}
                            </TableCell>
                          </>
                        );
                      })()}
                      <TableCell>{t(`common.roles.${m.role}`)}</TableCell>
                      <TableCell>{m.email}</TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          label={m.is_active ? t("common.active") : t("common.blocked")}
                          color={m.is_active ? "success" : "default"}
                        />
                      </TableCell>
                      <TableCell align="right">
                        {canManage(dept, m) && (
                          <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                            <Tooltip title={t("teams.resetPasswordTooltip")}>
                              <IconButton
                                size="small"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleResetPassword(m);
                                }}
                              >
                                <LockResetOutlinedIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>
                            <Tooltip title={t("teams.removeFromTeam")}>
                              <IconButton
                                size="small"
                                aria-label={t("teams.removeFromTeam")}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setMemberToRemove({ member: m, dept });
                                }}
                              >
                                <PersonRemoveOutlinedIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>
                            <Tooltip title={m.is_active ? t("teams.block") : t("teams.unblock")}>
                              <IconButton
                                size="small"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleToggleActive(m);
                                }}
                              >
                                {m.is_active ? (
                                  <BlockOutlinedIcon fontSize="small" color="error" />
                                ) : (
                                  <CheckCircleOutlineIcon fontSize="small" color="success" />
                                )}
                              </IconButton>
                            </Tooltip>
                            <Tooltip title={t("teams.deleteMember")}>
                              <IconButton
                                size="small"
                                color="error"
                                aria-label={t("teams.deleteMember")}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDeleteError(null);
                                  setMemberToDelete(m);
                                }}
                              >
                                <DeleteOutlineIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          </Stack>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {/* Le directeur ajoute un collaborateur dans sa direction ou dans n'importe quel service qui en dépend. */}
              {((user?.role === "MANAGER" && managedScope.has(dept.id)) || user?.role === "COMPANY_ADMIN") && (
                <Button
                  size="small"
                  startIcon={<AddOutlinedIcon />}
                  sx={{ mt: 1 }}
                  onClick={() => openMemberDialog(dept)}
                >
                  {t("teams.addMember")}
                </Button>
              )}
            </AccordionDetails>
          </Accordion>
        );
      })}

      {/* Contrepartie du retrait : sans cet écran, un membre détaché
        * n'apparaîtrait plus nulle part et serait impossible à réaffecter. */}
      <Dialog open={bulkTarget !== null} onClose={() => setBulkTarget(null)} fullWidth maxWidth="xs">
        <DialogTitle>{t(bulkTarget ? "teams.bulkUnblockTitle" : "teams.bulkBlockTitle")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2">
              {t(bulkTarget ? "teams.bulkUnblockBody" : "teams.bulkBlockBody", {
                count: bulkTarget ? unblockableCount : blockableCount,
              })}
            </Typography>
            <InlineApiError info={bulkError} onClose={() => setBulkError(null)} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setBulkTarget(null)}>{t("common.cancel")}</Button>
          <Button
            color={bulkTarget ? "primary" : "error"}
            variant="contained"
            disabled={bulkBusy}
            onClick={handleBulkToggleActive}
          >
            {t(bulkTarget ? "teams.unblockAll" : "teams.blockAll")}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={memberToDelete !== null} onClose={() => setMemberToDelete(null)} fullWidth maxWidth="xs">
        <DialogTitle>{t("teams.deleteMember")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2}>
            <Typography>{t("teams.deleteConfirm", { name: memberToDelete?.full_name || memberToDelete?.email })}</Typography>
            <Alert severity="warning">{t("teams.deleteWarning")}</Alert>
            <InlineApiError info={deleteError} onClose={() => setDeleteError(null)} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setMemberToDelete(null)}>{t("common.cancel")}</Button>
          <Button color="error" variant="contained" onClick={handleDeleteMember}>{t("teams.deleteMember")}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={memberToRemove !== null} onClose={() => setMemberToRemove(null)} fullWidth maxWidth="xs">
        <DialogTitle>{t("teams.removeConfirmTitle")}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {t("teams.removeConfirmBody", {
              name: memberToRemove?.member.full_name || memberToRemove?.member.email || "",
              team: memberToRemove?.dept.name ?? "",
            })}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setMemberToRemove(null)}>{t("common.cancel")}</Button>
          <Button color="error" variant="contained" onClick={handleRemoveFromTeam}>
            {t("teams.removeFromTeam")}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={editDept !== null} onClose={() => setEditDept(null)} fullWidth maxWidth="sm">
        <DialogTitle>{t("orgStructure.editTitle", { name: editDept?.name ?? "" })}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <InlineApiError info={editError} onClose={() => setEditError(null)} />
            {editNotice && <Alert severity="info">{editNotice}</Alert>}
            <TextField
              select
              label={t("orgStructure.head")}
              value={editHead}
              onChange={(e) => {
                setEditHead(e.target.value === "" ? "" : Number(e.target.value));
                setEditNotice(null);
              }}
              helperText={t("orgStructure.headHint")}
              fullWidth
            >
              <MenuItem value="">{t("orgStructure.noHead")}</MenuItem>
              {members
                .filter((m) => m.is_active && m.role !== "COMPANY_ADMIN")
                .sort((a, b) => (a.full_name || a.email).localeCompare(b.full_name || b.email))
                .map((m) => (
                  <MenuItem key={m.id} value={m.id}>
                    {m.full_name || m.email}
                    {m.department_name ? ` — ${m.department_name}` : ""}
                  </MenuItem>
                ))}
            </TextField>
            <TextField
              select
              label={t("orgStructure.parent")}
              value={editParent}
              onChange={(e) => {
                setEditParent(e.target.value === "" ? "" : Number(e.target.value));
                setEditNotice(null);
              }}
              helperText={t("orgStructure.parentHint")}
              fullWidth
            >
              <MenuItem value="">{t("orgStructure.noParent")}</MenuItem>
              {editDept &&
                (() => {
                  const blocked = subtreeOf(editDept.id);
                  return tree
                    .filter(({ dept: d }) => !blocked.has(d.id))
                    .map(({ dept: d, level }) => (
                      <MenuItem key={d.id} value={d.id} sx={{ pl: 2 + 2 * level }}>
                        {level > 0 ? `${"— ".repeat(level)}${d.name}` : d.name}
                      </MenuItem>
                    ));
                })()}
            </TextField>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEditDept(null)}>{t("common.cancel")}</Button>
          <Button variant="contained" disabled={editSaving} onClick={saveEditDept}>
            {t("orgStructure.save")}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={deptDialog} onClose={() => setDeptDialog(false)} fullWidth maxWidth="xs">
        <DialogTitle>{t("departments.newDepartment")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              label={t("departments.departmentName")}
              value={deptName}
              onChange={(e) => {
                setDeptName(e.target.value);
                deptIssues.clear();
              }}
              error={deptIssues.has("name")}
              helperText={deptIssues.messageFor("name")}
              autoFocus
              fullWidth
            />
            <TextField
              label={t("departments.code")}
              value={deptCode}
              onChange={(e) => {
                setDeptCode(e.target.value.toUpperCase().slice(0, 4));
                deptIssues.clear();
              }}
              error={deptIssues.has("code")}
              helperText={deptIssues.messageFor("code") ?? t("departments.codeHelper")}
              fullWidth
            />
            {/* Une direction se crée sans rattachement ; choisir une direction
              * ici crée un service à l'intérieur de celle-ci. */}
            <TextField
              select
              label={t("departments.parent")}
              value={deptParent}
              onChange={(e) => {
                setDeptParent(e.target.value === "" ? "" : Number(e.target.value));
                deptIssues.clear();
              }}
              error={deptIssues.has("parent")}
              helperText={deptIssues.messageFor("parent") ?? t("departments.parentHelper")}
              fullWidth
            >
              <MenuItem value="">{t("departments.noParent")}</MenuItem>
              {tree.map(({ dept: d, level }) => (
                <MenuItem key={d.id} value={d.id} sx={{ pl: 2 + 2 * level }}>
                  {level > 0 ? `${"— ".repeat(level)}${d.name}` : d.name}
                </MenuItem>
              ))}
            </TextField>
            <ValidationSummary issues={deptIssues.issues} onClose={deptIssues.clear} />
            <InlineApiError info={saveError} onClose={() => setSaveError(null)} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeptDialog(false)}>{t("common.cancel")}</Button>
          <Button variant="contained" onClick={handleCreateDepartment} disabled={saving}>
            {t("common.create")}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!memberDialog} onClose={() => setMemberDialog(null)} fullWidth maxWidth="xs">
        <DialogTitle>
          {t("teams.addMember")} — {memberDialog?.name}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {/* Vignette : photo affichée partout où apparaît le collaborateur. */}
            <Stack direction="row" spacing={2} alignItems="center">
              <Avatar src={photoPreview ?? undefined} sx={{ width: 64, height: 64 }} />
              <Stack spacing={0.5} alignItems="flex-start">
                <Button component="label" size="small" variant="outlined">
                  {t(memberPhoto ? "teams.photoChange" : "teams.photoAdd")}
                  <input
                    hidden
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => {
                      const file = e.target.files?.[0] ?? null;
                      e.target.value = "";
                      memberIssues.clear();
                      if (file && !/^image\/(jpeg|png|webp)$/.test(file.type)) {
                        memberIssues.check([[true, t("teams.photoType", { name: file.name }), "avatar"]]);
                        return;
                      }
                      if (file && file.size > 5 * 1024 * 1024) {
                        memberIssues.check([[true, t("teams.photoSize", { size: (file.size / 1024 / 1024).toFixed(1) }), "avatar"]]);
                        return;
                      }
                      setMemberPhoto(file);
                    }}
                  />
                </Button>
                {memberPhoto ? (
                  <Button size="small" color="inherit" onClick={() => setMemberPhoto(null)}>{t("teams.photoRemove")}</Button>
                ) : (
                  <Typography variant="caption" color="text.secondary">{t("teams.photoHelper")}</Typography>
                )}
              </Stack>
            </Stack>
            <TextField
              label={t("common.firstName")}
              value={memberForm.first_name}
              onChange={(e) => {
                setMemberForm({ ...memberForm, first_name: e.target.value });
                memberIssues.clear();
              }}
              error={memberIssues.has("first_name")}
              helperText={memberIssues.messageFor("first_name")}
              fullWidth
            />
            <TextField
              label={t("common.lastName")}
              value={memberForm.last_name}
              onChange={(e) => {
                setMemberForm({ ...memberForm, last_name: e.target.value });
                memberIssues.clear();
              }}
              error={memberIssues.has("last_name")}
              helperText={memberIssues.messageFor("last_name")}
              fullWidth
            />
            <TextField
              label={t("common.position")}
              value={memberForm.position}
              onChange={(e) => {
                setMemberForm({ ...memberForm, position: e.target.value });
                memberIssues.clear();
              }}
              fullWidth
            />
            <TextField
              label={t("common.email")}
              type="email"
              value={memberForm.email}
              onChange={(e) => {
                setMemberForm({ ...memberForm, email: e.target.value });
                memberIssues.clear();
              }}
              error={memberIssues.has("email")}
              helperText={memberIssues.messageFor("email")}
              fullWidth
            />
            <TextField
              label={t("teams.temporaryPassword")}
              type="password"
              value={memberForm.password}
              onChange={(e) => {
                setMemberForm({ ...memberForm, password: e.target.value });
                memberIssues.clear();
              }}
              error={memberIssues.has("password")}
              helperText={memberIssues.messageFor("password")}
              fullWidth
            />
            {memberDialog && (
              <TextField
                select
                label={t("teams.directManager")}
                value={memberManager}
                onChange={(e) => setMemberManager(e.target.value === "" ? "" : Number(e.target.value))}
                helperText={t("teams.directManagerHelper")}
                fullWidth
              >
                {headsAbove(memberDialog).map((h) => (
                  <MenuItem key={h.id} value={h.id}>
                    {h.name} — {h.dept}
                  </MenuItem>
                ))}
                {members
                  .filter((m) => m.department === memberDialog.id && m.is_active && !headsAbove(memberDialog).some((h) => h.id === m.id))
                  .map((m) => (
                    <MenuItem key={m.id} value={m.id}>
                      {m.full_name || m.email}{m.position ? ` — ${m.position}` : ""}
                    </MenuItem>
                  ))}
              </TextField>
            )}
            <ValidationSummary issues={memberIssues.issues} onClose={memberIssues.clear} />
            <InlineApiError info={saveError} onClose={() => setSaveError(null)} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setMemberDialog(null)}>{t("common.cancel")}</Button>
          <Button variant="contained" onClick={handleCreateMember} disabled={saving}>
            {t("common.add")}
          </Button>
        </DialogActions>
      </Dialog>
      <MemberSummaryDrawer
        member={summaryMember}
        evaluations={evaluations}
        canEvaluate={
          (user?.role === "MANAGER" || user?.role === "COMPANY_ADMIN") && summaryMember?.id !== user?.id
        }
        onResetPassword={
          summaryMember && departments.some((d) => d.id === summaryMember.department && canManage(d, summaryMember))
            ? async (m) => {
                await apiClient.post(`/users/${m.id}/reset-password/`, undefined, { silent: true });
                load();
              }
            : undefined
        }
        reports={summaryMember ? members.filter((m) => m.manager === summaryMember.id && m.id !== summaryMember.id) : []}
        onOpenMember={setSummaryMember}
        colleagues={members}
        onReassign={
          summaryMember && departments.some((d) => d.id === summaryMember.department && canManage(d, summaryMember))
            ? async (m, department, manager) => {
                await apiClient.patch(`/users/${m.id}/`, { department, ...(manager !== null && { manager }) }, { silent: true });
                load();
              }
            : undefined
        }
        onAppointHead={
          user?.role === "COMPANY_ADMIN" && summaryMember && summaryMember.role !== "COMPANY_ADMIN"
            ? async (m, department) => {
                await apiClient.post(`/users/${m.id}/appoint-head/`, { department }, { silent: true });
                load();
              }
            : undefined
        }
        onClose={() => setSummaryMember(null)}
      />
    </Stack>
  );
}
