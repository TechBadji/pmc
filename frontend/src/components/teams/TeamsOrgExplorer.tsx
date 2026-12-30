import AddOutlinedIcon from "@mui/icons-material/AddOutlined";
import ApartmentOutlinedIcon from "@mui/icons-material/ApartmentOutlined";
import BlockOutlinedIcon from "@mui/icons-material/BlockOutlined";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import LockResetOutlinedIcon from "@mui/icons-material/LockResetOutlined";
import MoreHorizIcon from "@mui/icons-material/MoreHoriz";
import PersonOffOutlinedIcon from "@mui/icons-material/PersonOffOutlined";
import PersonRemoveOutlinedIcon from "@mui/icons-material/PersonRemoveOutlined";
import SearchIcon from "@mui/icons-material/Search";
import {
  Alert,
  Avatar,
  Box,
  Button,
  Chip,
  IconButton,
  InputAdornment,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Department, Evaluation, UserRecord } from "@/api/types";
import { performanceColors } from "@/theme";
import { byReportingLine, departmentTree } from "@/utils/departments";
import { ratingForAltitude } from "@/utils/performance";

type Selection = { kind: "org" } | { kind: "dept"; id: number } | { kind: "unassigned" };

const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/**
 * Rubrique Équipes du CEO : l'organigramme à gauche (directions, services,
 * effectifs), la fiche de l'unité choisie à droite. Une recherche trouve une
 * personne ou un service dans toute l'entreprise ; les actions sur une
 * personne sont regroupées dans son menu « ⋯ ».
 */
export default function TeamsOrgExplorer({
  departments,
  members,
  lastByUser,
  overview,
  unassigned,
  unassignedCount,
  canManage,
  onOpenMember,
  onEditDept,
  onAddMember,
  onResetPassword,
  onRemove,
  onToggleActive,
  onDelete,
}: {
  departments: Department[];
  members: UserRecord[];
  lastByUser: Map<number, Evaluation>;
  /** Vue « Toute l'organisation » : le tableau de synthèse par direction. */
  overview: ReactNode;
  /** Vue « Sans équipe » : la liste des personnes à affecter. */
  unassigned: ReactNode;
  unassignedCount: number;
  canManage: (dept: Department, member: UserRecord) => boolean;
  onOpenMember: (m: UserRecord) => void;
  onEditDept: (d: Department) => void;
  onAddMember: (d: Department) => void;
  onResetPassword: (m: UserRecord) => void;
  onRemove: (m: UserRecord, d: Department) => void;
  onToggleActive: (m: UserRecord) => void;
  onDelete: (m: UserRecord) => void;
}) {
  const { t } = useTranslation();
  const [selection, setSelection] = useState<Selection>({ kind: "org" });
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [menu, setMenu] = useState<{ anchor: HTMLElement; member: UserRecord; dept: Department } | null>(null);

  const tree = useMemo(() => departmentTree(departments), [departments]);
  const byId = useMemo(() => new Map(departments.map((d) => [d.id, d])), [departments]);
  const childrenOf = useMemo(() => {
    const map = new Map<number, number[]>();
    departments.forEach((d) => {
      if (d.parent !== null) map.set(d.parent, [...(map.get(d.parent) ?? []), d.id]);
    });
    return map;
  }, [departments]);
  const subtree = (id: number): Set<number> => {
    const out = new Set<number>([id]);
    const stack = [id];
    while (stack.length) (childrenOf.get(stack.pop()!) ?? []).forEach((c) => { if (!out.has(c)) { out.add(c); stack.push(c); } });
    return out;
  };
  /** Effectif d'une unité, services compris. */
  const headcount = useMemo(() => {
    const direct = new Map<number, number>();
    members.forEach((m) => { if (m.department !== null) direct.set(m.department, (direct.get(m.department) ?? 0) + 1); });
    const total = new Map<number, number>();
    const count = (id: number): number => {
      if (total.has(id)) return total.get(id)!;
      const n = (direct.get(id) ?? 0) + (childrenOf.get(id) ?? []).reduce((s, c) => s + count(c), 0);
      total.set(id, n);
      return n;
    };
    departments.forEach((d) => count(d.id));
    return total;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [members, departments, childrenOf]);

  // Ascendants repliés : une ligne est masquée si l'un de ses parents est replié.
  const hiddenByCollapse = (d: Department) => {
    for (let p = d.parent; p !== null; p = byId.get(p)?.parent ?? null) if (collapsed.has(p)) return true;
    return false;
  };

  const q = norm(query.trim());
  const peopleHits = q.length >= 2
    ? members.filter((m) => norm(`${m.full_name} ${m.position ?? ""} ${m.email}`).includes(q)).slice(0, 30)
    : [];
  const deptHits = q.length >= 2 ? new Set(departments.filter((d) => norm(d.name).includes(q)).map((d) => d.id)) : null;

  const kpis = (people: UserRecord[]) => {
    const alts = people.map((m) => lastByUser.get(m.id)).filter(Boolean).map((e) => Number(e!.altitude_percentage));
    if (!alts.length) return null;
    return {
      tap: alts.reduce((s, v) => s + v, 0) / alts.length,
      tpr: (alts.filter((v) => v >= 90).length / alts.length) * 100,
      topr: (alts.filter((v) => v > 100).length / alts.length) * 100,
      n: alts.length,
    };
  };

  function select(sel: Selection) {
    setSelection(sel);
    setQuery("");
  }

  function personRow(m: UserRecord & { level?: number }, dept: Department | null, isHead = false) {
    const ev = lastByUser.get(m.id);
    const alt = ev ? Number(ev.altitude_percentage) : null;
    const rating = alt !== null ? ratingForAltitude(alt) : null;
    return (
      <Stack
        key={m.id}
        direction="row"
        spacing={1.5}
        alignItems="center"
        role="button"
        tabIndex={0}
        onClick={() => onOpenMember(m)}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpenMember(m); } }}
        sx={{ px: 1.5, py: 1, pl: 1.5 + Math.min(m.level ?? 0, 5) * 2.5, borderBottom: "1px solid", borderColor: "divider", cursor: "pointer", "&:hover": { bgcolor: "action.hover" }, opacity: m.is_active ? 1 : 0.6 }}
      >
        {(m.level ?? 0) > 0 && <Box component="span" sx={{ color: "text.disabled", mr: -0.5 }}>↳</Box>}
        <Avatar src={m.avatar ?? undefined} sx={{ width: 36, height: 36, fontSize: 15, bgcolor: "primary.main", border: rating ? `2px solid ${performanceColors[rating]}` : undefined }}>
          {(m.full_name || m.email).charAt(0).toUpperCase()}
        </Avatar>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Stack direction="row" spacing={0.75} alignItems="center">
            <Typography variant="body2" fontWeight={isHead ? 700 : 600} noWrap>{m.full_name || m.email}</Typography>
            {isHead && <Chip size="small" label={t("teamsExplorer.head")} sx={{ height: 18, fontSize: 10.5 }} color="primary" />}
            {!m.is_active && <Chip size="small" label={t("common.blocked")} sx={{ height: 18, fontSize: 10.5 }} />}
          </Stack>
          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: "block" }}>
            {m.position || "—"}{dept === null && m.department_name ? ` · ${m.department_name}` : ""}
          </Typography>
        </Box>
        <Box sx={{ textAlign: "right", minWidth: 96 }}>
          {rating ? (
            <>
              <Typography variant="body2" fontWeight={700} sx={{ color: performanceColors[rating], lineHeight: 1.1 }}>{Math.round(alt!)}%</Typography>
              <Typography variant="caption" sx={{ color: performanceColors[rating] }}>{t(`common.performanceShort.${rating}`)}</Typography>
            </>
          ) : (
            <Typography variant="caption" color="text.disabled">{t("teamsExplorer.notEvaluated")}</Typography>
          )}
        </Box>
        {dept && canManage(dept, m) ? (
          <IconButton size="small" aria-label={t("common.actions")} onClick={(e) => { e.stopPropagation(); setMenu({ anchor: e.currentTarget, member: m, dept }); }}>
            <MoreHorizIcon fontSize="small" />
          </IconButton>
        ) : (
          <Box sx={{ width: 34 }} />
        )}
      </Stack>
    );
  }

  function kpiStrip(people: UserRecord[]) {
    const k = kpis(people);
    if (!k) return null;
    return (
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        {([["TAP", k.tap, "#2E8FCB", t("id3aMatrix.tap")], ["TPR", k.tpr, "#4caf50", t("id3aMatrix.tpr")], ["TOPR", k.topr, "#0ca30c", t("id3aMatrix.topr")]] as const).map(([label, v, c, tip]) => (
          <Tooltip key={label} title={tip}>
            <Box sx={{ px: 1.5, py: 0.75, borderRadius: 1.5, border: "1px solid", borderColor: "divider", borderLeft: `4px solid ${c}`, minWidth: 92 }}>
              <Typography variant="caption" color="text.secondary">{label}</Typography>
              <Typography fontWeight={800} sx={{ color: c, lineHeight: 1.1 }}>{Math.round(v)}%</Typography>
            </Box>
          </Tooltip>
        ))}
        <Typography variant="caption" color="text.secondary" sx={{ alignSelf: "flex-end" }}>{t("teamsExplorer.basedOn", { count: k.n })}</Typography>
      </Stack>
    );
  }

  function deptPanel(dept: Department) {
    const ids = subtree(dept.id);
    const direct = byReportingLine(members.filter((m) => m.department === dept.id));
    const head = members.find((m) => m.id === dept.manager);
    const ordered = head && head.department === dept.id ? [direct.find((m) => m.id === head.id)!, ...direct.filter((m) => m.id !== head.id)] : direct;
    const services = (childrenOf.get(dept.id) ?? []).map((id) => byId.get(id)!).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
    const parent = dept.parent !== null ? byId.get(dept.parent) : null;
    const everyone = members.filter((m) => m.department !== null && ids.has(m.department));
    return (
      <Stack spacing={2}>
        <Stack direction="row" spacing={1} alignItems="flex-start">
          <Box sx={{ flex: 1, minWidth: 0 }}>
            {parent && (
              <Typography variant="caption" color="text.secondary" component="div">
                <Box component="span" role="link" tabIndex={0} onClick={() => select({ kind: "dept", id: parent.id })} sx={{ cursor: "pointer", "&:hover": { textDecoration: "underline" } }}>{parent.name}</Box> ›
              </Typography>
            )}
            <Typography variant="h6" fontWeight={800} sx={{ lineHeight: 1.2 }}>{dept.name}</Typography>
            <Typography variant="body2" color="text.secondary">
              {dept.parent === null ? t("common.manager") : t("departments.serviceHead")} : <strong>{dept.manager_name ?? t("teamsExplorer.vacant")}</strong>
              {" · "}{t("teamsExplorer.people", { count: headcount.get(dept.id) ?? 0 })}
              {services.length > 0 && <> · {t("departments.serviceCount", { count: services.length })}</>}
            </Typography>
          </Box>
          <Button size="small" variant="outlined" startIcon={<EditOutlinedIcon />} onClick={() => onEditDept(dept)}>{t("teamsExplorer.editStructure")}</Button>
          <Button size="small" variant="contained" startIcon={<AddOutlinedIcon />} onClick={() => onAddMember(dept)}>{t("teamsExplorer.addPerson")}</Button>
        </Stack>
        {kpiStrip(everyone)}
        {services.length > 0 && (
          <Box>
            <Typography variant="overline" color="text.secondary">{t("teamsExplorer.services")}</Typography>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              {services.map((s) => (
                <Chip key={s.id} icon={<ApartmentOutlinedIcon />} label={`${s.name} · ${headcount.get(s.id) ?? 0}`} onClick={() => select({ kind: "dept", id: s.id })} variant="outlined" />
              ))}
            </Stack>
          </Box>
        )}
        <Box>
          <Typography variant="overline" color="text.secondary">{t("teamsExplorer.directMembers", { count: ordered.length })}</Typography>
          <Paper elevation={0} sx={{ border: "1px solid", borderColor: "divider", overflow: "hidden" }}>
            {ordered.length === 0 ? (
              <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>{t("teamsExplorer.empty")}</Typography>
            ) : (
              ordered.map((m) => personRow(m, dept, m.id === dept.manager))
            )}
          </Paper>
        </Box>
      </Stack>
    );
  }

  const selectedDept = selection.kind === "dept" ? byId.get(selection.id) ?? null : null;

  return (
    <Stack spacing={2}>
      {unassignedCount > 0 && selection.kind !== "unassigned" && (
        <Alert severity="warning" icon={<PersonOffOutlinedIcon />}
          action={<Button color="inherit" size="small" onClick={() => select({ kind: "unassigned" })}>{t("teamsExplorer.assign")}</Button>}>
          {t("teamsExplorer.unassignedBanner", { count: unassignedCount })}
        </Alert>
      )}
      <Stack direction={{ xs: "column", md: "row" }} spacing={2} alignItems="flex-start">
        {/* Organigramme */}
        <Paper elevation={0} sx={{ width: { xs: "100%", md: 320 }, flexShrink: 0, border: "1px solid", borderColor: "divider", position: { md: "sticky" }, top: { md: 80 }, maxHeight: { md: "calc(100vh - 110px)" }, display: "flex", flexDirection: "column" }}>
          <Box sx={{ p: 1.5, borderBottom: "1px solid", borderColor: "divider" }}>
            <TextField
              size="small"
              fullWidth
              placeholder={t("teamsExplorer.search")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
            />
          </Box>
          <Box sx={{ overflowY: "auto", py: 0.5 }}>
            <TreeRow label={t("teamsExplorer.wholeOrg")} count={members.filter((m) => m.department !== null).length} level={0} selected={selection.kind === "org"} onClick={() => select({ kind: "org" })} bold />
            {tree.map(({ dept, level }) => {
              if (deptHits ? !deptHits.has(dept.id) : hiddenByCollapse(dept)) return null;
              const hasChildren = (childrenOf.get(dept.id) ?? []).length > 0;
              return (
                <TreeRow
                  key={dept.id}
                  label={dept.name}
                  sub={dept.manager_name ?? t("teamsExplorer.vacant")}
                  count={headcount.get(dept.id) ?? 0}
                  level={deptHits ? 1 : level + 1}
                  selected={selection.kind === "dept" && selection.id === dept.id}
                  expanded={hasChildren && !deptHits ? !collapsed.has(dept.id) : undefined}
                  onToggle={() => setCollapsed((prev) => { const next = new Set(prev); if (next.has(dept.id)) next.delete(dept.id); else next.add(dept.id); return next; })}
                  onClick={() => select({ kind: "dept", id: dept.id })}
                  bold={dept.parent === null}
                />
              );
            })}
            {unassignedCount > 0 && (
              <TreeRow label={t("teamsExplorer.unassigned")} count={unassignedCount} level={0} selected={selection.kind === "unassigned"} onClick={() => select({ kind: "unassigned" })} warn />
            )}
          </Box>
        </Paper>

        {/* Fiche de l'unité choisie, ou résultats de recherche */}
        <Paper elevation={0} sx={{ flex: 1, minWidth: 0, width: "100%", p: 2.5, border: "1px solid", borderColor: "divider" }}>
          {q.length >= 2 ? (
            <Stack spacing={1}>
              <Typography variant="subtitle1" fontWeight={700}>{t("teamsExplorer.results", { count: peopleHits.length })}</Typography>
              {peopleHits.length === 0 ? (
                <Typography variant="body2" color="text.secondary">{t("teamsExplorer.noResult")}</Typography>
              ) : (
                <Paper elevation={0} sx={{ border: "1px solid", borderColor: "divider", overflow: "hidden" }}>
                  {peopleHits.map((m) => {
                    const dept = m.department !== null ? byId.get(m.department) ?? null : null;
                    return personRow(m, null, dept?.manager === m.id);
                  })}
                </Paper>
              )}
            </Stack>
          ) : selection.kind === "unassigned" ? (
            unassigned
          ) : selectedDept ? (
            deptPanel(selectedDept)
          ) : (
            <Stack spacing={2}>
              <Typography variant="h6" fontWeight={800}>{t("teamsExplorer.wholeOrg")}</Typography>
              {kpiStrip(members.filter((m) => m.department !== null))}
              <Typography variant="body2" color="text.secondary">{t("teamsExplorer.orgHint")}</Typography>
              {overview}
            </Stack>
          )}
        </Paper>
      </Stack>

      <Menu anchorEl={menu?.anchor ?? null} open={!!menu} onClose={() => setMenu(null)}>
        {menu && [
          <MenuItem key="reset" onClick={() => { onResetPassword(menu.member); setMenu(null); }}>
            <ListItemIcon><LockResetOutlinedIcon fontSize="small" /></ListItemIcon>
            <ListItemText>{t("teams.resetPasswordTooltip")}</ListItemText>
          </MenuItem>,
          <MenuItem key="remove" onClick={() => { onRemove(menu.member, menu.dept); setMenu(null); }}>
            <ListItemIcon><PersonRemoveOutlinedIcon fontSize="small" /></ListItemIcon>
            <ListItemText>{t("teams.removeFromTeam")}</ListItemText>
          </MenuItem>,
          <MenuItem key="toggle" onClick={() => { onToggleActive(menu.member); setMenu(null); }}>
            <ListItemIcon>{menu.member.is_active ? <BlockOutlinedIcon fontSize="small" color="error" /> : <CheckCircleOutlineIcon fontSize="small" color="success" />}</ListItemIcon>
            <ListItemText>{menu.member.is_active ? t("teams.block") : t("teams.unblock")}</ListItemText>
          </MenuItem>,
          <MenuItem key="delete" onClick={() => { onDelete(menu.member); setMenu(null); }} sx={{ color: "error.main" }}>
            <ListItemIcon><DeleteOutlineIcon fontSize="small" color="error" /></ListItemIcon>
            <ListItemText>{t("teams.deleteMember")}</ListItemText>
          </MenuItem>,
        ]}
      </Menu>
    </Stack>
  );
}

function TreeRow({ label, sub, count, level, selected, expanded, onToggle, onClick, bold, warn }: {
  label: string;
  sub?: string;
  count: number;
  level: number;
  selected: boolean;
  expanded?: boolean;
  onToggle?: () => void;
  onClick: () => void;
  bold?: boolean;
  warn?: boolean;
}) {
  return (
    <Stack
      direction="row"
      alignItems="center"
      role="button"
      tabIndex={0}
      aria-current={selected ? "true" : undefined}
      onClick={onClick}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick(); } }}
      sx={{
        pl: 0.5 + level * 1.75, pr: 1.5, py: 0.6, mx: 0.75, borderRadius: 1, cursor: "pointer",
        bgcolor: selected ? "primary.main" : "transparent",
        color: selected ? "primary.contrastText" : warn ? "warning.dark" : "text.primary",
        "&:hover": { bgcolor: selected ? "primary.main" : "action.hover" },
      }}
    >
      <Box sx={{ width: 26, flexShrink: 0, display: "grid", placeItems: "center" }}>
        {expanded !== undefined && (
          <IconButton size="small" sx={{ p: 0.25, color: "inherit" }} onClick={(e) => { e.stopPropagation(); onToggle?.(); }} aria-label={expanded ? "−" : "+"}>
            {expanded ? <ExpandMoreIcon fontSize="small" /> : <ChevronRightIcon fontSize="small" />}
          </IconButton>
        )}
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" fontWeight={bold ? 700 : 500} noWrap>{label}</Typography>
        {sub && <Typography variant="caption" noWrap sx={{ display: "block", opacity: 0.75, lineHeight: 1.2 }}>{sub}</Typography>}
      </Box>
      <Typography variant="caption" fontWeight={700} sx={{ ml: 1, opacity: 0.85 }}>{count}</Typography>
    </Stack>
  );
}
