import { Alert, Avatar, Box, ButtonBase, Chip, Stack, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { apiClient, PASSIVE_HEADERS } from "@/api/client";
import type { AuditLog, Company, Paginated } from "@/api/types";
import { DISPLAY, HeroFigure, INK, INK_SOFT, NUM, Panel } from "@/components/CeoIndicators";
import { presenceInstance } from "@/utils/presence";

type Account = { user: number; name: string; company: string; avatar: string | null; instances: unknown[] };
type Presence = { window_minutes: number; people: number; instances: number; companies: number; accounts: Account[] };

const quiet = { silent: true, headers: PASSIVE_HEADERS } as const;

/** Tableau de bord du super admin : l'état de la plateforme en un coup d'œil. */
export default function SuperAdminDashboard() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [companies, setCompanies] = useState<Company[] | null>(null);
  const [presence, setPresence] = useState<Presence | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    apiClient
      .get<Paginated<Company>>("/companies/", { params: { page_size: 200 } })
      .then((r) => setCompanies(r.data.results))
      .catch(() => setLoadError(true));
    apiClient.get<Presence>("/presence/", { params: { instance: presenceInstance() }, ...quiet }).then((r) => setPresence(r.data)).catch(() => {});
    apiClient
      .get<{ count: number }>("/password-reset-requests/", { params: { resolved: false, page_size: 1 }, ...quiet })
      .then((r) => setPending(r.data.count))
      .catch(() => {});
    apiClient.get<Paginated<AuditLog>>("/audit-logs/", { params: { page_size: 6 }, ...quiet }).then((r) => setLogs(r.data.results)).catch(() => {});
  }, []);

  const list = companies ?? [];
  const active = list.filter((c) => c.is_active).length;
  const users = list.reduce((s, c) => s + c.user_count, 0);
  const sorted = [...list].sort((a, b) => Number(b.is_active) - Number(a.is_active) || b.user_count - a.user_count);
  const maxUsers = Math.max(1, ...list.map((c) => c.user_count));
  const online = presence?.people ?? 0;
  const time = (iso: string) =>
    new Date(iso).toLocaleString(i18n.language, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

  return (
    <Stack spacing={2}>
      {loadError && <Alert severity="error">{t("common.loadError")}</Alert>}

      <Box sx={{ bgcolor: INK, color: "#fff", borderRadius: 3, px: { xs: 2.5, md: 4 }, py: { xs: 2.5, md: 3 } }}>
        <Stack direction={{ xs: "column", md: "row" }} spacing={{ xs: 2.5, md: 4 }} alignItems={{ md: "center" }}>
          <ButtonBase onClick={() => navigate("/presence")} sx={{ borderRadius: 2, justifyContent: "flex-start", textAlign: "left", p: 1, "&:hover": { bgcolor: "rgba(255,255,255,0.06)" }, "&:focus-visible": { outline: "2px solid #fff" } }}>
            <Stack direction="row" spacing={2.5} alignItems="center">
              <Box sx={{ position: "relative", width: 14, height: 14, flexShrink: 0 }}>
                <Box sx={{ position: "absolute", inset: 0, borderRadius: "50%", bgcolor: online ? "#7fdc8a" : "rgba(255,255,255,0.3)" }} />
              </Box>
              <Box>
                <Typography sx={{ fontFamily: DISPLAY, fontWeight: 800, fontSize: 64, lineHeight: 1, ...NUM }}>{presence ? online : "—"}</Typography>
                <Typography sx={{ fontFamily: DISPLAY, fontWeight: 800, fontSize: 22, lineHeight: 1.2, mt: 0.5 }}>{t("superAdminIndicators.online", { count: online })}</Typography>
                <Typography variant="body2" sx={{ color: INK_SOFT, mt: 0.5 }}>
                  {presence
                    ? t("superAdminIndicators.onlineDetail", { instances: presence.instances, companies: presence.companies, minutes: presence.window_minutes })
                    : t("superAdminIndicators.onlineUnknown")}
                </Typography>
              </Box>
            </Stack>
          </ButtonBase>
          <Box sx={{ flex: 1, display: "grid", gap: 1, rowGap: 1.5, gridTemplateColumns: { xs: "1fr 1fr", sm: "repeat(3, 1fr)" }, borderLeft: { md: "1px solid rgba(255,255,255,0.14)" }, pl: { md: 3 } }}>
            <HeroFigure
              label={t("superAdminIndicators.companies")}
              value={companies ? `${active} / ${list.length}` : "—"}
              detail={t("superAdminIndicators.companiesDetail", { count: list.length - active })}
              onClick={() => navigate("/companies")}
            />
            <HeroFigure
              label={t("superAdminIndicators.accounts")}
              value={companies ? users.toLocaleString(i18n.language) : "—"}
              detail={t("superAdminIndicators.accountsDetail")}
              onClick={() => navigate("/platform-users")}
            />
            <HeroFigure
              label={t("superAdminIndicators.resets")}
              value={pending === null ? "—" : String(pending)}
              color={pending ? "#ffc078" : undefined}
              detail={pending ? t("superAdminIndicators.resetsPending") : t("superAdminIndicators.resetsNone")}
              onClick={() => navigate("/password-requests")}
            />
          </Box>
        </Stack>
      </Box>

      <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", md: "repeat(2, 1fr)" } }}>
        <Panel title={t("superAdminIndicators.onlineTitle")} onOpen={() => navigate("/presence")}>
          {!presence || presence.accounts.length === 0 ? (
            <Typography variant="body2" color="text.secondary">{t("superAdminIndicators.nobodyOnline")}</Typography>
          ) : (
            <Stack spacing={1}>
              {presence.accounts.slice(0, 6).map((a) => (
                <Stack key={a.user} direction="row" spacing={1.5} alignItems="center">
                  <Avatar src={a.avatar ?? undefined} sx={{ width: 30, height: 30, fontSize: 13 }}>{a.name.charAt(0)}</Avatar>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" fontWeight={600} noWrap>{a.name}</Typography>
                    <Typography variant="caption" color="text.secondary" noWrap>{a.company || t("superAdminIndicators.platform")}</Typography>
                  </Box>
                  <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: "nowrap" }}>
                    {t("superAdminIndicators.instances", { count: a.instances.length })}
                  </Typography>
                </Stack>
              ))}
              {presence.accounts.length > 6 && (
                <Typography variant="caption" color="text.secondary">{t("superAdminIndicators.more", { count: presence.accounts.length - 6 })}</Typography>
              )}
            </Stack>
          )}
        </Panel>

        <Panel title={t("superAdminIndicators.activityTitle")} onOpen={() => navigate("/logs")}>
          {logs.length === 0 ? (
            <Typography variant="body2" color="text.secondary">{t("superAdminIndicators.noActivity")}</Typography>
          ) : (
            <Stack spacing={1.25}>
              {logs.map((l) => (
                <Stack key={l.id} direction="row" spacing={1.5} alignItems="baseline">
                  <Typography variant="caption" color="text.secondary" sx={{ width: 92, flexShrink: 0, ...NUM }}>{time(l.created_at)}</Typography>
                  <Typography variant="body2" sx={{ minWidth: 0, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
                    <b>{l.actor_name || t("superAdminIndicators.system")}</b> {l.description}
                    {l.company_name && <Typography component="span" variant="caption" color="text.secondary"> — {l.company_name}</Typography>}
                  </Typography>
                </Stack>
              ))}
            </Stack>
          )}
        </Panel>
        <Panel title={t("superAdminIndicators.companiesTitle")} span={2} onOpen={() => navigate("/companies")}>
          {sorted.length === 0 ? (
            <Typography variant="body2" color="text.secondary">{t("superAdminIndicators.noCompany")}</Typography>
          ) : (
            <Stack spacing={0.25}>
              {sorted.map((c) => (
                <ButtonBase
                  key={c.id}
                  onClick={() => navigate(`/companies/${c.id}/departments`)}
                  sx={{ display: "flex", gap: 2, alignItems: "center", px: 1, py: 0.75, borderRadius: 1, textAlign: "left", opacity: c.is_active ? 1 : 0.55, "&:hover": { bgcolor: "action.hover" } }}
                >
                  <Avatar src={c.logo ?? undefined} variant="rounded" sx={{ width: 28, height: 28, fontSize: 13, bgcolor: INK }}>{c.name.charAt(0)}</Avatar>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" fontWeight={600} noWrap>{c.name}</Typography>
                    <Typography variant="caption" color="text.secondary" noWrap>
                      {t(`common.plans.${c.plan}`)} · {t("superAdminIndicators.departments", { count: c.department_count })}
                    </Typography>
                  </Box>
                  {!c.is_active && <Chip size="small" label={t("superAdminIndicators.inactive")} />}
                  {c.is_active && c.admin_must_change_password && (
                    <Chip size="small" color="warning" variant="outlined" label={t("superAdminIndicators.adminNotStarted")} />
                  )}
                  <Box sx={{ width: { xs: 60, sm: 160 }, height: 6, borderRadius: 3, bgcolor: "action.hover", flexShrink: 0 }}>
                    <Box sx={{ width: `${(c.user_count / maxUsers) * 100}%`, height: "100%", borderRadius: 3, bgcolor: "primary.main" }} />
                  </Box>
                  <Typography variant="body2" fontWeight={700} sx={{ width: 100, textAlign: "right", whiteSpace: "nowrap", ...NUM }}>
                    {t("superAdminIndicators.accountsCount", { count: c.user_count })}
                  </Typography>
                </ButtonBase>
              ))}
            </Stack>
          )}
        </Panel>

      </Box>
    </Stack>
  );
}
