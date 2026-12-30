import {
  Alert,
  Box,
  Chip,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiClient } from "@/api/client";
import type { EvaluationCampaign, Paginated } from "@/api/types";
import { ENPS_COLORS, enpsCategory, enpsReading, type EnpsCategory, type EnpsResults, type EnpsSummary } from "@/utils/enps";
import { useAppSelector } from "@/app/hooks";
import { usePeerDirection } from "@/app/peerDirection";
import EnpsPage from "@/pages/EnpsPage";
import EnpsDirectionsChart from "./EnpsDirectionsChart";
import EnpsScaleLegend from "./EnpsScaleLegend";

const CATEGORIES: { key: EnpsCategory; label: string }[] = [
  { key: "promoter", label: "enps.promoters" },
  { key: "passive", label: "enps.passives" },
  { key: "detractor", label: "enps.detractors" },
];

function signed(v: number) {
  return `${v > 0 ? "+" : ""}${v}`;
}

/** Résultats eNPS pour le CEO et l'encadrement : à l'échelle de l'entreprise
 *  (avec le détail par direction) ou d'une direction. */
export default function EnpsBoard({
  teamId,
  orgView,
  onSelection,
}: {
  teamId: number | "";
  orgView: boolean;
  /** Campagne choisie et indices affichés, repris par le bouton de rapport de la page. */
  onSelection?: (selection: { campaignId: number | ""; text: string }) => void;
}) {
  const { t } = useTranslation();
  const [campaigns, setCampaigns] = useState<EvaluationCampaign[]>([]);
  const [campaignId, setCampaignId] = useState<number | "">("");
  const [data, setData] = useState<EnpsResults | null>(null);
  const [error, setError] = useState(false);
  const { user } = useAppSelector((st) => st.auth);
  const { readOnly: peerReadOnly } = usePeerDirection();
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    apiClient
      .get<Paginated<EvaluationCampaign>>("/evaluation-campaigns/", { params: { page_size: 200 } })
      .then((r) => {
        const sorted = [...r.data.results].sort((a, b) => b.start_date.localeCompare(a.start_date));
        setCampaigns(sorted);
        setCampaignId((prev) => (prev === "" ? sorted[0]?.id ?? "" : prev));
      })
      .catch(() => setError(true));
  }, []);

  useEffect(() => {
    if (campaignId === "") return;
    setError(false);
    setData(null);
    apiClient
      .get<EnpsResults>("/enps-responses/results/", {
        params: { campaign: campaignId, ...(!orgView && teamId !== "" ? { team: teamId } : {}) },
      })
      .then((r) => setData(r.data))
      .catch(() => setError(true));
  }, [campaignId, teamId, orgView, reloadKey]);

  // Sans équipe choisie, l'entreprise entière (et le détail par direction).
  const wholeCompany = orgView || teamId === "";
  const summary: EnpsSummary | undefined = wholeCompany
    ? data?.company ?? (data?.teams.length === 1 ? data.teams[0] : undefined)
    : data?.teams.find((x) => x.team === teamId);

  useEffect(() => {
    if (!onSelection) return;
    const camp = campaigns.find((c) => c.id === campaignId);
    const parts = [`${t("cohesion.campaign")} : ${camp?.name ?? "—"}`];
    if (summary) {
      parts.push(`${t("cohesion.headcount")} : ${summary.headcount}`, `${t("reports.respondents")} : ${summary.respondents}`);
      parts.push(
        summary.published && summary.enps != null && summary.percentages
          ? `eNPS ${summary.enps > 0 ? "+" : ""}${summary.enps} · ${t("reports.enpsSplit", {
              promoters: Math.round(summary.percentages.promoter),
              passives: Math.round(summary.percentages.passive),
              detractors: Math.round(summary.percentages.detractor),
            })}`
          : t("reports.notPublished", { min: summary.min_respondents })
      );
    }
    onSelection({ campaignId, text: parts.join(" · ") });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaignId, campaigns, summary]);

  return (
    <Stack spacing={2.5}>
      {/* Le directeur répond lui-même : le formulaire de la campagne en cours vient en tête, les résultats suivent. */}
      {user?.role === "MANAGER" && !peerReadOnly && (
        <Paper elevation={0} className="pmc-no-print" sx={{ p: { xs: 2, md: 3 }, border: "1px solid", borderColor: "divider" }}>
          <EnpsPage onSaved={() => setReloadKey((k) => k + 1)} />
        </Paper>
      )}
      <Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap" useFlexGap>
        <TextField
          select
          size="small"
          label={t("enps.campaign")}
          value={campaignId}
          onChange={(e) => setCampaignId(Number(e.target.value))}
          sx={{ minWidth: 240 }}
        >
          {campaigns.map((c) => (
            <MenuItem key={c.id} value={c.id}>
              {c.name}
            </MenuItem>
          ))}
        </TextField>
      </Stack>

      {error && <Alert severity="error">{t("enps.loadFailed")}</Alert>}

      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", lg: "minmax(0, 1.4fr) minmax(0, 1fr)" }, gap: 2.5, alignItems: "start" }}>
        <Stack spacing={2.5}>
          {summary && <SummaryCard summary={summary} />}
        </Stack>
        <EnpsScaleLegend />
      </Box>
      {wholeCompany && data && data.teams.length > 1 && <EnpsDirectionsChart teams={data.teams} company={data.company} />}
      {summary?.published && <Comments summary={summary} />}
      {summary?.published && <KeepLeave summary={summary} />}
    </Stack>
  );
}

function SummaryCard({ summary }: { summary: EnpsSummary }) {
  const { t } = useTranslation();
  if (!summary.respondents) {
    return <Alert severity="info">{t("enps.noData")}</Alert>;
  }
  if ((summary as { withheld?: boolean }).withheld) {
    return <Alert severity="info">{t("enps.withheld")}</Alert>;
  }
  if (!summary.published || summary.enps === undefined || !summary.percentages || !summary.distribution) {
    return <Alert severity="info">{t("enps.notPublished", { n: summary.respondents, min: summary.min_respondents })}</Alert>;
  }
  const reading = enpsReading(summary.enps);
  const maxCount = Math.max(1, ...summary.distribution);
  return (
    <Paper elevation={0} sx={{ p: { xs: 2, md: 3 }, border: "1px solid", borderColor: "divider" }}>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={3} alignItems={{ sm: "center" }}>
        <Box sx={{ textAlign: "center", minWidth: 160 }}>
          <Typography variant="overline" color="text.secondary" fontWeight={700} sx={{ textTransform: "none" }}>
            {t("enps.score")}
          </Typography>
          <Typography sx={{ fontSize: 56, fontWeight: 800, lineHeight: 1, color: reading.color }}>{signed(summary.enps)}</Typography>
          <Chip size="small" label={t(`enps.reading.${reading.key}`)} sx={{ mt: 1, bgcolor: alpha(reading.color, 0.15), color: reading.color, fontWeight: 700 }} />
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Box sx={{ display: "flex", height: 28, borderRadius: 1, overflow: "hidden" }}>
            {CATEGORIES.map((c) =>
              summary.percentages![c.key] > 0 ? (
                <Tooltip key={c.key} title={`${t(c.label)} : ${summary.counts![c.key]}`}>
                  <Box
                    sx={{
                      width: `${summary.percentages![c.key]}%`,
                      bgcolor: ENPS_COLORS[c.key],
                      color: "#fff",
                      fontSize: 12,
                      fontWeight: 700,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                    }}
                  >
                    {summary.percentages![c.key] >= 8 ? `${Math.round(summary.percentages![c.key])} %` : ""}
                  </Box>
                </Tooltip>
              ) : null,
            )}
          </Box>
          <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
            {CATEGORIES.map((c) => (
              <Stack key={c.key} direction="row" spacing={0.75} alignItems="center">
                <Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: ENPS_COLORS[c.key] }} />
                <Typography variant="body2">
                  {t(c.label)} <b>{summary.percentages![c.key].toLocaleString("fr-FR")} %</b> ({summary.counts![c.key]})
                </Typography>
              </Stack>
            ))}
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {t("enps.respondents", { n: summary.respondents, headcount: summary.headcount })} ·{" "}
            {t("enps.average", { value: summary.average?.toLocaleString("fr-FR") })}
          </Typography>
        </Box>
      </Stack>

      <Typography variant="subtitle2" fontWeight={700} sx={{ mt: 3, mb: 1 }}>
        {t("enps.distribution")}
      </Typography>
      <Box sx={{ display: "grid", gridTemplateColumns: "repeat(11, minmax(0, 1fr))", gap: 0.75, alignItems: "end", height: 140 }}>
        {summary.distribution.map((count, n) => (
          <Stack key={n} alignItems="center" justifyContent="flex-end" sx={{ height: "100%" }}>
            <Typography variant="caption" fontWeight={700}>
              {count || ""}
            </Typography>
            <Box
              sx={{
                width: "100%",
                height: `${(count / maxCount) * 100}px`,
                minHeight: count ? 4 : 0,
                bgcolor: ENPS_COLORS[enpsCategory(n)],
                borderRadius: "4px 4px 0 0",
              }}
            />
          </Stack>
        ))}
        {summary.distribution.map((_, n) => (
          <Typography key={`l-${n}`} variant="caption" textAlign="center" fontWeight={700} sx={{ color: ENPS_COLORS[enpsCategory(n)] }}>
            {n}
          </Typography>
        ))}
      </Box>
    </Paper>
  );
}

function Comments({ summary }: { summary: EnpsSummary }) {
  const { t } = useTranslation();
  const comments = summary.comments ?? [];
  return (
    <Paper elevation={0} sx={{ p: { xs: 2, md: 3 }, border: "1px solid", borderColor: "divider" }}>
      <Typography variant="subtitle1" fontWeight={800}>
        {t("enps.comments")}
      </Typography>
      <Typography variant="caption" color="text.secondary">
        {t("enps.commentsHelp")}
      </Typography>
      <Stack spacing={2} sx={{ mt: 2 }}>
        {CATEGORIES.map((c) => {
          const list = comments.filter((x) => x.category === c.key);
          return (
            <Box key={c.key}>
              <Typography variant="subtitle2" fontWeight={800} sx={{ color: ENPS_COLORS[c.key], mb: 0.75 }}>
                {t(c.label)} ({list.length})
              </Typography>
              {list.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  {t("enps.noComment")}
                </Typography>
              ) : (
                <Stack spacing={0.75}>
                  {list.map((x, i) => (
                    <Stack key={i} direction="row" spacing={1.25} alignItems="flex-start">
                      <Box
                        sx={{
                          flexShrink: 0,
                          width: 28,
                          height: 24,
                          borderRadius: 1,
                          bgcolor: ENPS_COLORS[c.key],
                          color: "#fff",
                          fontWeight: 800,
                          fontSize: 13,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        {x.score}
                      </Box>
                      <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>
                        {x.text}
                      </Typography>
                    </Stack>
                  ))}
                </Stack>
              )}
            </Box>
          );
        })}
      </Stack>
    </Paper>
  );
}

function KeepLeave({ summary }: { summary: EnpsSummary }) {
  const { t } = useTranslation();
  /** Réponses identiques regroupées (casse et espaces ignorés), les plus fréquentes d'abord. */
  const grouped = (items: string[]) => {
    const map = new Map<string, { text: string; count: number }>();
    items.forEach((text) => {
      const k = text.trim().toLowerCase().replace(/\s+/g, " ");
      const g = map.get(k);
      if (g) g.count += 1;
      else map.set(k, { text: text.trim(), count: 1 });
    });
    return [...map.values()].sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));
  };
  const columns = [
    { key: "keep", title: "enps.keepTitle", help: "enps.keepHelp", items: summary.keep ?? [], color: ENPS_COLORS.promoter, mark: "+" },
    { key: "leave", title: "enps.leaveTitle", help: "enps.leaveHelp", items: summary.leave ?? [], color: ENPS_COLORS.detractor, mark: "−" },
  ];
  return (
    <Box>
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 1 }}>
        {t("enps.keepLeaveHelp")}
      </Typography>
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" }, gap: 2.5 }}>
        {columns.map((c) => (
          <Paper key={c.key} elevation={0} sx={{ p: { xs: 2, md: 3 }, border: "1px solid", borderColor: "divider", borderTop: `4px solid ${c.color}` }}>
            <Typography variant="subtitle1" fontWeight={800}>
              {t(c.title)} ({c.items.length})
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {t(c.help)}
            </Typography>
            {c.items.length === 0 ? (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                {t("enps.noKeepLeave")}
              </Typography>
            ) : (
              <Stack spacing={0.75} sx={{ mt: 1.5 }}>
                {grouped(c.items).map(({ text, count }, i) => (
                  <Stack key={i} direction="row" spacing={1.25} alignItems="flex-start">
                    <Box
                      sx={{
                        flexShrink: 0,
                        width: 20,
                        height: 20,
                        borderRadius: "50%",
                        bgcolor: c.color,
                        color: "#fff",
                        fontWeight: 800,
                        fontSize: 14,
                        lineHeight: "20px",
                        textAlign: "center",
                      }}
                    >
                      {c.mark}
                    </Box>
                    <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", flex: 1 }}>
                      {text}
                    </Typography>
                    {count > 1 && (
                      <Tooltip title={t("enps.sameAnswers", { count })}>
                        <Box
                          sx={{
                            flexShrink: 0,
                            px: 1,
                            borderRadius: 5,
                            bgcolor: alpha(c.color, 0.12),
                            color: c.color,
                            fontWeight: 800,
                            fontSize: 12,
                            lineHeight: "20px",
                          }}
                        >
                          × {count}
                        </Box>
                      </Tooltip>
                    )}
                  </Stack>
                ))}
              </Stack>
            )}
          </Paper>
        ))}
      </Box>
    </Box>
  );
}
