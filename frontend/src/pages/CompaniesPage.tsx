import AddOutlinedIcon from "@mui/icons-material/AddOutlined";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import BlockOutlinedIcon from "@mui/icons-material/BlockOutlined";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import ManageAccountsOutlinedIcon from "@mui/icons-material/ManageAccountsOutlined";
import ShieldOutlinedIcon from "@mui/icons-material/ShieldOutlined";
import ThreeSixtyOutlinedIcon from "@mui/icons-material/ThreeSixtyOutlined";
import FactCheckOutlinedIcon from "@mui/icons-material/FactCheckOutlined";
import ImageOutlinedIcon from "@mui/icons-material/ImageOutlined";
import UpgradeOutlinedIcon from "@mui/icons-material/UpgradeOutlined";
import {
  Alert,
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
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useEffect, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import PageHeader from "@/components/layout/PageHeader";
import { useNavigate } from "react-router-dom";
import { apiClient } from "@/api/client";
import type { Company, Paginated, Plan } from "@/api/types";
import CompanyAccountsDialog from "@/components/CompanyAccountsDialog";
import CompanyTwoFactorDialog from "@/components/CompanyTwoFactorDialog";
import CompanyFeedbackFrameworkDialog from "@/components/CompanyFeedbackFrameworkDialog";
import InlineApiError from "@/components/feedback/InlineApiError";
import ValidationSummary from "@/components/feedback/ValidationSummary";
import { describeApiError, type ApiErrorInfo } from "@/utils/apiError";
import { isBlank, useIssues } from "@/utils/validation";

const PLAN_COLOR: Record<Plan, "default" | "info" | "success"> = {
  DEMO: "default",
  STANDARD: "info",
  PREMIUM: "success",
};

const PLAN_ORDER: Plan[] = ["DEMO", "STANDARD", "PREMIUM"];

const emptyForm = {
  name: "",
  sector: "",
  employee_count: 0,
  plan: "DEMO" as Plan,
  admin_first_name: "",
  admin_last_name: "",
};

function nextPlan(current: Plan): Plan {
  const idx = PLAN_ORDER.indexOf(current);
  return PLAN_ORDER[Math.min(idx + 1, PLAN_ORDER.length - 1)];
}

export default function CompaniesPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [credentials, setCredentials] = useState<Company | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [planDialogCompany, setPlanDialogCompany] = useState<Company | null>(null);
  const [selectedPlan, setSelectedPlan] = useState<Plan>("DEMO");
  const [deleteDialogCompany, setDeleteDialogCompany] = useState<Company | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [accountsCompany, setAccountsCompany] = useState<Company | null>(null);
  const [twoFactorCompany, setTwoFactorCompany] = useState<Company | null>(null);
  const [frameworkCompany, setFrameworkCompany] = useState<Company | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [creating, setCreating] = useState(false);
  // Logo choisi à la création (facultatif) : envoyé juste après la création.
  const [newLogo, setNewLogo] = useState<File | null>(null);
  const [newLogoPreview, setNewLogoPreview] = useState<string | null>(null);
  const [newLogoError, setNewLogoError] = useState<string | null>(null);
  const [logoWarning, setLogoWarning] = useState<string | null>(null);

  function pickLogo(file: File | undefined) {
    setNewLogoError(null);
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type)) {
      setNewLogoError(t("branding.badType", { type: file.type || file.name.split(".").pop() }));
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setNewLogoError(t("branding.tooBig", { size: (file.size / 1024 / 1024).toFixed(1) }));
      return;
    }
    if (newLogoPreview) URL.revokeObjectURL(newLogoPreview);
    setNewLogo(file);
    setNewLogoPreview(URL.createObjectURL(file));
  }

  function clearLogo() {
    if (newLogoPreview) URL.revokeObjectURL(newLogoPreview);
    setNewLogo(null);
    setNewLogoPreview(null);
    setNewLogoError(null);
  }
  const [createError, setCreateError] = useState<ApiErrorInfo | null>(null);
  const { issues, check, clear, has, messageFor } = useIssues();

  function load() {
    setLoadError(false);
    apiClient
      .get<Paginated<Company>>("/companies/")
      .then((r) => setCompanies(r.data.results))
      .catch(() => setLoadError(true));
  }

  useEffect(load, []);

  function openCreateDialog() {
    clear();
    setCreateError(null);
    setOpen(true);
  }

  async function handleCreate() {
    const name = form.name.trim();
    const first = form.admin_first_name.trim();
    const last = form.admin_last_name.trim();
    const ok = check([
      [isBlank(name), t("validation.companies.nameRequired"), "name"],
      [name.length > 255, t("validation.companies.nameTooLong", { count: name.length }), "name"],
      [!Number.isInteger(form.employee_count) || form.employee_count < 0, t("validation.companies.employeeCountInvalid"), "employee_count"],
      [(first === "") !== (last === ""), t("validation.companies.adminNamesBoth"), first === "" ? "admin_first_name" : "admin_last_name"],
    ]);
    if (!ok) return;
    setCreating(true);
    setCreateError(null);
    try {
      const { data } = await apiClient.post<Company>(
        "/companies/",
        { ...form, name, admin_first_name: first, admin_last_name: last },
        { silent: true }
      );
      setLogoWarning(null);
      if (newLogo) {
        const body = new FormData();
        body.append("logo", newLogo);
        try {
          await apiClient.post(`/companies/${data.id}/logo/`, body, { silent: true });
        } catch (err: any) {
          const detail = err?.response?.data?.logo;
          setLogoWarning(`${t("companies.logoNotSaved")} ${Array.isArray(detail) ? detail.join(" ") : ""}`.trim());
        }
      }
      setOpen(false);
      setForm(emptyForm);
      clearLogo();
      setCredentials(data);
      load();
    } catch (err) {
      setCreateError(describeApiError(err));
    } finally {
      setCreating(false);
    }
  }

  async function handleToggleCompanyActive(company: Company) {
    await apiClient.post(`/companies/${company.id}/toggle-active/`);
    setActionMessage(
      t(company.is_active ? "companies.blockedMessage" : "companies.unblockedMessage", {
        name: company.name,
      })
    );
    load();
  }

  function openPlanDialog(company: Company) {
    setPlanDialogCompany(company);
    setSelectedPlan(nextPlan(company.plan));
  }

  async function handleChangePlan() {
    if (!planDialogCompany) return;
    await apiClient.patch(`/companies/${planDialogCompany.id}/`, { plan: selectedPlan });
    setActionMessage(
      t("companies.planChanged", {
        name: planDialogCompany.name,
        plan: t(`common.plans.${selectedPlan}`),
      })
    );
    setPlanDialogCompany(null);
    load();
  }

  function stopRowClick(e: MouseEvent) {
    e.stopPropagation();
  }

  function openDeleteDialog(company: Company) {
    setDeleteDialogCompany(company);
    setDeleteConfirmText("");
  }

  async function handleDeleteCompany() {
    if (!deleteDialogCompany || deleteConfirmText !== deleteDialogCompany.name) return;
    setDeleting(true);
    try {
      await apiClient.delete(`/companies/${deleteDialogCompany.id}/`);
      setActionMessage(t("companies.deletedMessage", { name: deleteDialogCompany.name }));
      setDeleteDialogCompany(null);
      load();
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Stack spacing={3}>
      <Stack direction="row" justifyContent="space-between" alignItems="center">
        <PageHeader title={t("companies.title")} />
        <Button variant="contained" startIcon={<AddOutlinedIcon />} onClick={openCreateDialog}>
          {t("companies.newCompany")}
        </Button>
      </Stack>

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

      <Typography variant="caption" color="text.secondary">
        {t("companies.clickHint")}
      </Typography>

      <Paper elevation={0} sx={{ border: "1px solid", borderColor: "divider" }}>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>{t("companies.name")}</TableCell>
                <TableCell>{t("companies.plan")}</TableCell>
                <TableCell>{t("companies.ceoAdmin")}</TableCell>
                <TableCell align="right">{t("companies.users")}</TableCell>
                <TableCell>{t("common.status")}</TableCell>
                <TableCell align="right">{t("common.actions")}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {companies.map((c) => (
                <TableRow
                  key={c.id}
                  hover
                  sx={{ cursor: "pointer" }}
                  onClick={() => navigate(`/companies/${c.id}/departments`)}
                  tabIndex={0}
                  role="button"
                  aria-label={c.name}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      navigate(`/companies/${c.id}/departments`);
                    }
                  }}
                >
                  <TableCell>
                    <Stack direction="row" spacing={1.5} alignItems="center">
                      <Box
                        sx={{ width: 44, height: 32, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 1, border: "1px solid", borderColor: c.logo ? "transparent" : "divider" }}
                      >
                        {c.logo ? (
                          <Box component="img" src={c.logo} alt="" sx={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }} />
                        ) : (
                          <ImageOutlinedIcon fontSize="small" sx={{ color: "text.disabled" }} />
                        )}
                      </Box>
                      <Box>
                        <Typography variant="body2" fontWeight={600}>
                          {c.name}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {c.sector}
                        </Typography>
                      </Box>
                    </Stack>
                  </TableCell>
                  <TableCell>
                    <Chip size="small" label={t(`common.plans.${c.plan}`)} color={PLAN_COLOR[c.plan]} />
                  </TableCell>
                  <TableCell>
                    {c.admin_email ? (
                      <>
                        <Typography variant="body2">
                          {c.admin_first_name} {c.admin_last_name}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {c.admin_login} ·{" "}
                          {c.admin_is_active ? t("common.active") : t("common.blocked")}
                          {c.admin_must_change_password ? ` · ${t("companies.mustChangePassword")}` : ""}
                        </Typography>
                      </>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell align="right">{c.user_count}</TableCell>
                  <TableCell>
                    <Chip
                      size="small"
                      label={c.is_active ? t("common.active") : t("common.inactive")}
                      color={c.is_active ? "success" : "default"}
                    />
                  </TableCell>
                  <TableCell align="right" onClick={stopRowClick}>
                    <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                      <Tooltip title={t("companies.accounts.tooltip")}>
                        <IconButton size="small" onClick={() => setAccountsCompany(c)}>
                          <ManageAccountsOutlinedIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title={t("twoFactor.admin.tooltip")}>
                        <IconButton
                          size="small"
                          color={c.two_factor_enabled ? "success" : "default"}
                          onClick={() => setTwoFactorCompany(c)}
                        >
                          <ShieldOutlinedIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title={t("feedback360.admin.tooltip")}>
                        <IconButton
                          size="small"
                          color={c.feedback360_framework === "sunu" ? "primary" : "default"}
                          onClick={() => setFrameworkCompany(c)}
                        >
                          <ThreeSixtyOutlinedIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title={t("displayScope.tooltip")}>
                        <IconButton size="small" onClick={() => navigate(`/companies/${c.id}/display`)}>
                          <VisibilityOutlinedIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title={t("cohesionCriteriaAdmin.tooltip")}>
                        <IconButton
                          size="small"
                          color={c.cohesion_criteria?.some((x) => x.trim()) ? "primary" : "default"}
                          onClick={() => navigate(`/cohesion-criteria/${c.id}`)}
                        >
                          <FactCheckOutlinedIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title={t("companies.changePlanTooltip")}>
                        <IconButton size="small" onClick={() => openPlanDialog(c)}>
                          <UpgradeOutlinedIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip
                        title={
                          c.is_active
                            ? c.is_compliant
                              ? t("companies.compliantBlockTooltip")
                              : t("companies.nonCompliantBlockTooltip")
                            : t("companies.unblockTooltip")
                        }
                      >
                        <IconButton size="small" onClick={() => handleToggleCompanyActive(c)}>
                          {c.is_compliant ? (
                            <CheckCircleOutlineIcon fontSize="small" color="success" />
                          ) : (
                            <BlockOutlinedIcon fontSize="small" color="error" />
                          )}
                        </IconButton>
                      </Tooltip>
                      <Tooltip title={t("companies.deleteTooltip")}>
                        <IconButton size="small" onClick={() => openDeleteDialog(c)}>
                          <DeleteOutlineIcon fontSize="small" color="error" />
                        </IconButton>
                      </Tooltip>
                    </Stack>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>{t("companies.newCompany")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              label={t("companies.companyName")}
              value={form.name}
              onChange={(e) => {
                setForm({ ...form, name: e.target.value });
                clear();
              }}
              error={has("name")}
              helperText={messageFor("name")}
              autoFocus
              fullWidth
            />
            <TextField
              label={t("companies.sector")}
              value={form.sector}
              onChange={(e) => setForm({ ...form, sector: e.target.value })}
              fullWidth
            />
            <TextField
              label={t("companies.employeeCount")}
              type="number"
              value={form.employee_count}
              onChange={(e) => {
                setForm({ ...form, employee_count: e.target.value === "" ? 0 : Number(e.target.value) });
                clear();
              }}
              error={has("employee_count")}
              helperText={messageFor("employee_count")}
              inputProps={{ min: 0, step: 1 }}
              fullWidth
            />
            <TextField
              select
              label={t("companies.plan")}
              value={form.plan}
              onChange={(e) => setForm({ ...form, plan: e.target.value as Plan })}
              fullWidth
            >
              {PLAN_ORDER.map((p) => (
                <MenuItem key={p} value={p}>
                  {t(`common.plans.${p}`)}
                </MenuItem>
              ))}
            </TextField>
            <Typography variant="subtitle2" sx={{ pt: 1 }}>
              {t("companies.ceoAdmin")}
            </Typography>
            <Stack direction="row" spacing={2}>
              <TextField
                label={t("common.firstName")}
                value={form.admin_first_name}
                onChange={(e) => {
                  setForm({ ...form, admin_first_name: e.target.value });
                  clear();
                }}
                error={has("admin_first_name")}
                fullWidth
              />
              <TextField
                label={t("common.lastName")}
                value={form.admin_last_name}
                onChange={(e) => {
                  setForm({ ...form, admin_last_name: e.target.value });
                  clear();
                }}
                error={has("admin_last_name")}
                fullWidth
              />
            </Stack>
            <Stack spacing={1}>
              <Typography variant="body2" fontWeight={600}>
                {t("companies.logoOptional")}
              </Typography>
              <Stack direction="row" spacing={1.5} alignItems="center">
                <Box
                  sx={{ width: 120, height: 60, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", border: "1px dashed", borderColor: "divider", borderRadius: 1.5, p: 0.75 }}
                >
                  {newLogoPreview ? (
                    <Box component="img" src={newLogoPreview} alt="" sx={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }} />
                  ) : (
                    <ImageOutlinedIcon sx={{ color: "text.disabled" }} />
                  )}
                </Box>
                <Button component="label" size="small" variant="outlined">
                  {t(newLogo ? "branding.replace" : "branding.upload")}
                  <input hidden type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => { pickLogo(e.target.files?.[0]); e.target.value = ""; }} />
                </Button>
                {newLogo && (
                  <Button size="small" color="inherit" onClick={clearLogo}>
                    {t("companies.logoClear")}
                  </Button>
                )}
              </Stack>
              <Typography variant="caption" color="text.secondary">
                {t("branding.formats")}
              </Typography>
              {newLogoError && <Alert severity="error">{newLogoError}</Alert>}
            </Stack>
            <Typography variant="caption" color="text.secondary">
              {t("companies.creationHint")}
            </Typography>
            <ValidationSummary issues={issues} onClose={clear} />
            <InlineApiError info={createError} onClose={() => setCreateError(null)} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>{t("common.cancel")}</Button>
          <Button variant="contained" onClick={handleCreate} disabled={creating}>
            {t("common.create")}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!credentials} onClose={() => setCredentials(null)} fullWidth maxWidth="xs">
        <DialogTitle>{t("companies.created")}</DialogTitle>
        <DialogContent>
          <Stack spacing={1.5}>
            <Typography variant="body2">
              {t("companies.createdSummary", {
                name: credentials?.name,
                plan: credentials?.plan_features?.label,
              })}
            </Typography>
            {logoWarning && <Alert severity="warning">{logoWarning}</Alert>}
            {credentials?.admin_email && (
              <Alert severity="info">
                {t("companies.ceoAccessLogin")} <strong>{credentials.admin_login}</strong>
                <br />
                {t("companies.defaultPassword")} <strong>123456</strong> ({t("companies.mustChangeOnFirstLogin")})
              </Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCredentials(null)}>{t("common.close")}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!planDialogCompany} onClose={() => setPlanDialogCompany(null)} fullWidth maxWidth="xs">
        <DialogTitle>
          {t("companies.changePlan")} — {planDialogCompany?.name}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {t("companies.currentPlan")}{" "}
              <strong>{planDialogCompany && t(`common.plans.${planDialogCompany.plan}`)}</strong>
            </Typography>
            <TextField
              select
              label={t("companies.newPlan")}
              value={selectedPlan}
              onChange={(e) => setSelectedPlan(e.target.value as Plan)}
              error={!!planDialogCompany && selectedPlan === planDialogCompany.plan}
              helperText={
                planDialogCompany && selectedPlan === planDialogCompany.plan ? t("validation.companies.planSame") : undefined
              }
              fullWidth
            >
              {PLAN_ORDER.map((p) => (
                <MenuItem key={p} value={p}>
                  {t(`common.plans.${p}`)}
                </MenuItem>
              ))}
            </TextField>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPlanDialogCompany(null)}>{t("common.cancel")}</Button>
          <Button
            variant="contained"
            onClick={handleChangePlan}
            disabled={!!planDialogCompany && selectedPlan === planDialogCompany.plan}
          >
            {t("common.confirm")}
          </Button>
        </DialogActions>
      </Dialog>

      <CompanyAccountsDialog
        company={accountsCompany}
        onClose={() => setAccountsCompany(null)}
        onDone={(message) => {
          setAccountsCompany(null);
          setActionMessage(message);
          load();
        }}
      />

      <CompanyFeedbackFrameworkDialog
        company={frameworkCompany}
        onClose={() => setFrameworkCompany(null)}
        onDone={(message) => {
          setFrameworkCompany(null);
          setActionMessage(message);
          load();
        }}
      />

      <CompanyTwoFactorDialog
        company={twoFactorCompany}
        onClose={() => {
          setTwoFactorCompany(null);
          load();
        }}
        onDone={(message) => {
          setActionMessage(message);
          load();
        }}
      />

      <Dialog open={!!deleteDialogCompany} onClose={() => setDeleteDialogCompany(null)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ color: "error.main" }}>{t("companies.deleteTitle")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Alert severity="error">{t("companies.deleteWarning", { name: deleteDialogCompany?.name })}</Alert>
            <Typography variant="body2">
              {t("companies.deleteConfirmPrompt", { name: deleteDialogCompany?.name })}
            </Typography>
            <TextField
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              error={deleteConfirmText !== "" && deleteConfirmText !== deleteDialogCompany?.name}
              helperText={
                deleteConfirmText !== "" && deleteConfirmText !== deleteDialogCompany?.name
                  ? t("validation.companies.deleteMismatch", { name: deleteDialogCompany?.name })
                  : undefined
              }
              placeholder={deleteDialogCompany?.name}
              autoFocus
              fullWidth
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteDialogCompany(null)}>{t("common.cancel")}</Button>
          <Button
            variant="contained"
            color="error"
            onClick={handleDeleteCompany}
            disabled={deleting || !deleteDialogCompany || deleteConfirmText !== deleteDialogCompany.name}
          >
            {t("companies.deleteConfirmButton")}
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
