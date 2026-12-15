import AssignmentOutlinedIcon from "@mui/icons-material/AssignmentOutlined";
import BusinessOutlinedIcon from "@mui/icons-material/BusinessOutlined";
import DashboardOutlinedIcon from "@mui/icons-material/DashboardOutlined";
import EventOutlinedIcon from "@mui/icons-material/EventOutlined";
import GroupsOutlinedIcon from "@mui/icons-material/GroupsOutlined";
import HistoryOutlinedIcon from "@mui/icons-material/HistoryOutlined";
import HubOutlinedIcon from "@mui/icons-material/HubOutlined";
import InsightsOutlinedIcon from "@mui/icons-material/InsightsOutlined";
import SensorsOutlinedIcon from "@mui/icons-material/SensorsOutlined";
import DevicesOutlinedIcon from "@mui/icons-material/DevicesOutlined";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import FolderZipOutlinedIcon from "@mui/icons-material/FolderZipOutlined";
import LockResetOutlinedIcon from "@mui/icons-material/LockResetOutlined";
import LogoutOutlinedIcon from "@mui/icons-material/LogoutOutlined";
import ImageOutlinedIcon from "@mui/icons-material/ImageOutlined";
import PersonOutlineIcon from "@mui/icons-material/PersonOutline";
import SettingsOutlinedIcon from "@mui/icons-material/SettingsOutlined";
import ScatterPlotOutlinedIcon from "@mui/icons-material/ScatterPlotOutlined";
import SchoolOutlinedIcon from "@mui/icons-material/SchoolOutlined";
import UploadFileOutlinedIcon from "@mui/icons-material/UploadFileOutlined";
import {
  AppBar,
  Avatar,
  Badge,
  Box,
  ButtonBase,
  Chip,
  Divider,
  Drawer,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Menu,
  MenuItem,
  Collapse,
  Stack,
  Toolbar,
  Typography,
} from "@mui/material";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import { apiClient, PASSIVE_HEADERS } from "@/api/client";
import { useAppDispatch, useAppSelector } from "@/app/hooks";
import { DEFAULT_BRANDING, HEADER_LOGO_HEIGHT } from "@/utils/branding";
import { UnsavedChangesProvider, type UnsavedGuard } from "@/app/unsavedChanges";
import { logout } from "@/features/auth/authSlice";
import { useDisplayScope } from "@/utils/displayScope";
import { leavePresence, pingPresence, PRESENCE_PING_MS } from "@/utils/presence";
import { useSessionActivity } from "@/utils/sessionActivity";
import SessionExpiryWatcher from "@/components/sessions/SessionExpiryWatcher";
import { NAV_BY_ROLE, type NavItem } from "./navConfig";

const PENDING_RESET_POLL_MS = 20000;

const DRAWER_WIDTH = 260;
// Chemin sentinelle : une déconnexion en attente de confirmation.
const LOGOUT_PATH = "__logout__";

const ICONS: Record<NavItem["icon"], React.ReactNode> = {
  dashboard: <DashboardOutlinedIcon />,
  event: <EventOutlinedIcon />,
  business: <BusinessOutlinedIcon />,
  groups: <GroupsOutlinedIcon />,
  hub: <HubOutlinedIcon />,
  insights: <InsightsOutlinedIcon />,
  scatterPlot: <ScatterPlotOutlinedIcon />,
  assignment: <AssignmentOutlinedIcon />,
  person: <PersonOutlineIcon />,
  school: <SchoolOutlinedIcon />,
  upload: <UploadFileOutlinedIcon />,
  lockReset: <LockResetOutlinedIcon />,
  history: <HistoryOutlinedIcon />,
  online: <SensorsOutlinedIcon />,
  devices: <DevicesOutlinedIcon />,
  image: <ImageOutlinedIcon />,
  archive: <FolderZipOutlinedIcon />,
  visibility: <VisibilityOutlinedIcon />,
};

export default function AppLayout() {
  const { t } = useTranslation();
  const { user } = useAppSelector((s) => s.auth);
  // Logo de l'entreprise et endroits où il s'affiche (réglés par le super admin).
  const companyLogo = user?.company_logo ?? null;
  const branding = { ...DEFAULT_BRANDING, ...(user?.company_branding ?? {}) };
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [pendingResetCount, setPendingResetCount] = useState(0);
  const canSeeResetRequests = user?.role === "COMPANY_ADMIN" || user?.role === "SUPER_ADMIN";

  // Session : prolongée tant que l'utilisateur interagit (saisie longue sans
  // enregistrement), jamais par un onglet laissé ouvert.
  useSessionActivity(Boolean(user));

  // Présence : cet onglet se signale tant qu'il est ouvert et connecté (lu par
  // le super administrateur dans « Connexions »).
  useEffect(() => {
    if (!user) return;
    void pingPresence();
    const interval = setInterval(() => void pingPresence(), PRESENCE_PING_MS);
    return () => clearInterval(interval);
  }, [user?.id]);

  useEffect(() => {
    if (!canSeeResetRequests) return;
    function fetchCount() {
      apiClient
        .get<{ count: number }>("/password-reset-requests/", {
          params: { resolved: false, page_size: 1 },
          headers: PASSIVE_HEADERS,
          silent: true, // pastille décorative rafraîchie en boucle : un échec passager n'a rien à annoncer
        })
        .then((r) => setPendingResetCount(r.data.count))
        .catch(() => {});
    }
    fetchCount();
    const interval = setInterval(fetchCount, PENDING_RESET_POLL_MS);
    return () => clearInterval(interval);
  }, [canSeeResetRequests]);

  if (!user) return null;
  // L'avis sur sa direction n'a de destinataire que si l'on en a une : les
  // collaborateurs rattachés directement à l'entreprise n'ont que l'avis sur
  // l'organisation, et l'entrée de menu ne menait pour eux qu'à un message
  // d'indisponibilité.
  // S'y ajoute le périmètre affiché de l'entreprise : une démonstration sur
  // quelques rubriques retire les autres du menu. La page « Cohésion d'équipe »
  // du collaborateur ne tient que deux vues : elle disparaît avec elles.
  const scope = useDisplayScope();
  const items = NAV_BY_ROLE[user.role].filter(
    (item) =>
      (item.path !== "/cohesion-survey" || Boolean(user.department)) &&
      scope.navShown(item.path)
  );

  function handleLogout() {
    setMenuAnchor(null);
    // La déconnexion perd les saisies en cours au même titre qu'un changement
    // de page : elle passe donc par la même confirmation.
    if (guardRef.current?.dirty) {
      setPendingPath(LOGOUT_PATH);
      return;
    }
    // La présence est retirée avant de fermer la session : après, la requête
    // serait refusée.
    void leavePresence().finally(() => {
      dispatch(logout());
      navigate("/login", { replace: true });
    });
  }

  // Le changement de page attend que le menu soit refermé : ces pages se
  // chargent à la demande, et le chargement suspendait l'animation de
  // fermeture, qui ne s'achevait jamais. Le calque transparent du menu restait
  // alors posé sur toute la page et avalait chaque clic.
  const menuTargetRef = useRef<string | null>(null);

  function handleProfile() {
    menuTargetRef.current = "/profile";
    setMenuAnchor(null);
  }

  function handleSettings() {
    menuTargetRef.current = "/settings";
    setMenuAnchor(null);
  }

  function handleMenuExited() {
    const path = menuTargetRef.current;
    menuTargetRef.current = null;
    if (path) requestNavigation(path);
  }

  // Garde "modifications non enregistrées" : la page en cours d'édition se
  // déclare ici, et tout départ passe par requestNavigation.
  const guardRef = useRef<UnsavedGuard | null>(null);
  const [pendingPath, setPendingPath] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const register = useCallback((guard: UnsavedGuard | null) => {
    guardRef.current = guard;
  }, []);

  function requestNavigation(path: string) {
    if (guardRef.current?.dirty) {
      setPendingPath(path);
      return;
    }
    navigate(path);
  }

  function goTo(path: string | null) {
    if (!path) return;
    if (path === LOGOUT_PATH) {
      void leavePresence().finally(() => {
        dispatch(logout());
        navigate("/login", { replace: true });
      });
      return;
    }
    navigate(path);
  }

  function leaveWithoutSaving() {
    const path = pendingPath;
    guardRef.current = null;
    setPendingPath(null);
    goTo(path);
  }

  async function saveThenLeave() {
    const path = pendingPath;
    setLeaving(true);
    try {
      await guardRef.current?.save?.();
      guardRef.current = null;
      setPendingPath(null);
      goTo(path);
    } finally {
      setLeaving(false);
    }
  }

  function renderItem(item: NavItem) {
    return (
            <ListItemButton
              key={item.path}
              component={Link}
              to={item.path}
              selected={location.pathname === item.path || (item.path !== "/" && location.pathname.startsWith(`${item.path}/`))}
              onClick={(e) => {
                if (guardRef.current?.dirty) {
                  e.preventDefault();
                  setPendingPath(item.path);
                }
              }}
              sx={{ borderRadius: 2, mb: 0.5 }}
            >
              <ListItemIcon sx={{ minWidth: 40 }}>
                {item.icon === "lockReset" && pendingResetCount > 0 ? (
                  <Badge
                    badgeContent={pendingResetCount}
                    color="error"
                    sx={{
                      "& .MuiBadge-badge": {
                        animation: "pmc-pulse 1.1s ease-in-out infinite",
                      },
                      "@keyframes pmc-pulse": {
                        "0%": { transform: "scale(1)", opacity: 1 },
                        "50%": { transform: "scale(1.35)", opacity: 0.7 },
                        "100%": { transform: "scale(1)", opacity: 1 },
                      },
                    }}
                  >
                    {ICONS[item.icon]}
                  </Badge>
                ) : (
                  ICONS[item.icon]
                )}
              </ListItemIcon>
              <ListItemText primary={t(item.labelKey)} />
            </ListItemButton>
    );
  }

  return (
    <Box sx={{ display: "flex" }}>
      <Drawer
        variant="permanent"
        sx={{
          width: DRAWER_WIDTH,
          flexShrink: 0,
          "& .MuiDrawer-paper": { width: DRAWER_WIDTH, boxSizing: "border-box", borderRight: "1px solid", borderColor: "divider" },
        }}
      >
        <Toolbar>
          <Box component="img" src="/pmc-logo.png" alt="ID-PMC" sx={{ height: 40 }} />
        </Toolbar>
        {companyLogo && branding.sidebar && (
          <Box sx={{ px: 2.5, pb: 1.5, display: "flex", justifyContent: "flex-start" }}>
            <Box component="img" src={companyLogo} alt={user.company_name ?? ""} sx={{ maxHeight: 44, maxWidth: "100%", objectFit: "contain" }} />
          </Box>
        )}
        <Divider />
        <List sx={{ px: 1, pt: 1 }}>
          {items.map((item) => {
            if (!item.children) return renderItem(item);
            const childActive = item.children.some((c) => c.path === location.pathname);
            const open = openGroups[item.path] ?? childActive;
            return (
              <Box key={item.path}>
                <ListItemButton
                  onClick={() => setOpenGroups((g) => ({ ...g, [item.path]: !open }))}
                  sx={{ borderRadius: 2, mb: 0.5 }}
                >
                  <ListItemIcon sx={{ minWidth: 40 }}>{ICONS[item.icon]}</ListItemIcon>
                  <ListItemText primary={t(item.labelKey)} primaryTypographyProps={{ fontWeight: childActive ? 700 : undefined }} />
                  <ExpandMoreIcon sx={{ transform: open ? "rotate(180deg)" : "none", transition: "transform .2s" }} />
                </ListItemButton>
                <Collapse in={open} unmountOnExit>
                  <List disablePadding sx={{ pl: 3 }}>
                    {item.children.map((c) => renderItem(c))}
                  </List>
                </Collapse>
              </Box>
            );
          })}
        </List>
      </Drawer>

      <Box sx={{ flexGrow: 1, display: "flex", flexDirection: "column", minHeight: "100vh", minWidth: 0 }}>
        <AppBar
          position="sticky"
          color="inherit"
          sx={{ borderBottom: "1px solid", borderColor: "divider" }}
        >
          <Toolbar sx={{ justifyContent: "space-between" }}>
            <Stack direction="row" spacing={1.75} alignItems="center" sx={{ minWidth: 0 }}>
              {companyLogo && branding.header && (
                <Box
                  component="img"
                  src={companyLogo}
                  alt={user.company_name ?? ""}
                  sx={{ height: HEADER_LOGO_HEIGHT[branding.header_size], maxWidth: { xs: 110, sm: 200 }, objectFit: "contain", flexShrink: 0 }}
                />
              )}
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="subtitle1" fontWeight={600} noWrap>
                  {user.company_name ?? t("common.roles.SUPER_ADMIN")}
                </Typography>
                <Chip size="small" label={t(`common.roles.${user.role}`)} color="primary" variant="outlined" />
              </Box>
            </Stack>
            <ButtonBase
              onClick={(e) => setMenuAnchor(e.currentTarget)}
              sx={{ display: "flex", alignItems: "center", gap: 1.5, p: 0.5, borderRadius: 2 }}
            >
              <Box sx={{ textAlign: "right" }}>
                <Typography variant="body2" fontWeight={600}>
                  {user.full_name || user.email}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {user.position}
                </Typography>
              </Box>
              <Avatar
                key={user.avatar ?? "no-avatar"}
                src={user.avatar ?? undefined}
                alt={(user.full_name || user.email).charAt(0).toUpperCase()}
                sx={{ bgcolor: "primary.main" }}
              >
                {(user.full_name || user.email).charAt(0).toUpperCase()}
              </Avatar>
            </ButtonBase>
            <Menu anchorEl={menuAnchor} open={!!menuAnchor} onClose={() => setMenuAnchor(null)} TransitionProps={{ onExited: handleMenuExited }}>
              <MenuItem onClick={handleProfile}>
                <PersonOutlineIcon fontSize="small" sx={{ mr: 1.5 }} />
                {t("nav.myProfile")}
              </MenuItem>
              {user.role === "COMPANY_ADMIN" && (
                <MenuItem onClick={handleSettings}>
                  <SettingsOutlinedIcon fontSize="small" sx={{ mr: 1.5 }} />
                  {t("nav.settings")}
                </MenuItem>
              )}
              <MenuItem onClick={handleLogout}>
                <LogoutOutlinedIcon fontSize="small" sx={{ mr: 1.5 }} />
                {t("common.logout")}
              </MenuItem>
            </Menu>
          </Toolbar>
        </AppBar>
        <Box component="main" sx={{ flexGrow: 1, p: 3 }}>
          {/* En-tête des fiches imprimées : masqué à l'écran, affiché par
              `PrintStyles` à l'impression, quand l'entreprise l'a choisi. */}
          {companyLogo && branding.print && (
            <Box className="pmc-print-brand" sx={{ display: "none", alignItems: "center", gap: 2, mb: 1.5, pb: 1, borderBottom: "1px solid #ddd" }}>
              <Box component="img" src={companyLogo} alt={user.company_name ?? ""} sx={{ height: 36, maxWidth: 180, objectFit: "contain" }} />
              <Typography variant="subtitle2" fontWeight={700}>
                {user.company_name}
              </Typography>
            </Box>
          )}
          <UnsavedChangesProvider value={{ register }}>
            <Outlet />
          </UnsavedChangesProvider>
        </Box>

        <SessionExpiryWatcher getGuard={() => guardRef.current} onLogout={handleLogout} />

        <Dialog open={pendingPath !== null} onClose={() => setPendingPath(null)} maxWidth="xs" fullWidth>
          <DialogTitle>{t("common.unsavedTitle")}</DialogTitle>
          <DialogContent>
            <Typography variant="body2">{t("common.unsavedBody")}</Typography>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setPendingPath(null)} disabled={leaving}>
              {t("common.cancel")}
            </Button>
            <Button color="error" onClick={leaveWithoutSaving} disabled={leaving}>
              {t("common.leaveWithoutSaving")}
            </Button>
            <Button variant="contained" onClick={saveThenLeave} disabled={leaving}>
              {t("common.saveAndLeave")}
            </Button>
          </DialogActions>
        </Dialog>
      </Box>
    </Box>
  );
}
