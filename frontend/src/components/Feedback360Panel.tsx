import {
  Alert,
  Avatar,
  Box,
  Button,
  Chip,
  Collapse,
  LinearProgress,
  MenuItem,
  Paper,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from "@mui/material";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import KeyboardArrowRightIcon from "@mui/icons-material/KeyboardArrowRight";
import PictureAsPdfIcon from "@mui/icons-material/PictureAsPdf";
import { Fragment, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer, Legend } from "recharts";
import { apiClient } from "@/api/client";
import { useAppSelector } from "@/app/hooks";
import type { EvaluationCampaign, Feedback360, FeedbackFramework, FeedbackGroup, FeedbackRelation, Paginated, UserRecord } from "@/api/types";

const MIN_GROUP = 2;
const TEXT_KEYS = ["text_a", "text_b", "text_c"] as const;
const SCORE_COLORS: Record<number, string> = { 0: "#CFCBD2", 1: "#C62828", 2: "#F0883E", 3: "#E3CF3F", 4: "#6CD46C", 5: "#169B48" };
const RELATION_COLORS: Record<FeedbackRelation, string> = { SELF: "#5F9EA0", REPORT: "#D9599B", PEER: "#C9A04C", MANAGER: "#4A86C8" };

type Ratings = Record<string, number>;

function fmt(v: number | null | undefined) {
  return v == null ? "–" : v.toFixed(1).replace(".", ",");
}

function ScoreChip({ value }: { value: number | null | undefined }) {
  const bg = value == null ? SCORE_COLORS[0] : SCORE_COLORS[Math.max(1, Math.min(5, Math.round(value)))];
  const dark = value == null || [3, 4].includes(Math.round(value));
  return (
    <Box component="span" sx={{ display: "inline-block", minWidth: 44, px: 1, py: 0.25, borderRadius: 1, bgcolor: bg, color: dark ? "#2D3748" : "#fff", fontWeight: 800, fontSize: 13, textAlign: "center" }}>
      {fmt(value)}
    </Box>
  );
}

/** 360° Feedback : questionnaire du référentiel de l'entreprise (servi par
 * l'API), avis reçus agrégés par catégorie d'observateurs et rapport PDF. */
export default function Feedback360Panel() {
  const { t } = useTranslation();
  const { user } = useAppSelector((s) => s.auth);
  const [tab, setTab] = useState(0);
  const [framework, setFramework] = useState<FeedbackFramework | null>(null);
  const [campaigns, setCampaigns] = useState<EvaluationCampaign[]>([]);
  const [campaignId, setCampaignId] = useState<number | "">("");
  const [people, setPeople] = useState<UserRecord[]>([]);
  const [loadError, setLoadError] = useState(false);

  // --- avis reçus
  const [viewedId, setViewedId] = useState<number | "">(user?.id ?? "");
  const [groups, setGroups] = useState<FeedbackGroup[]>([]);
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [reportBusy, setReportBusy] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  // --- avis donné
  const [mine, setMine] = useState<Feedback360[]>([]);
  const [subjectId, setSubjectId] = useState<number | "">("");
  const [step, setStep] = useState(0);
  const [ratings, setRatings] = useState<Ratings>({});
  const [overall, setOverall] = useState<number | null>(null);
  const [strengths, setStrengths] = useState<string[]>([]);
  const [improvements, setImprovements] = useState<string[]>([]);
  const [texts, setTexts] = useState<[string, string, string]>(["", "", ""]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showMissing, setShowMissing] = useState(false);

  const campaign = campaigns.find((c) => c.id === campaignId) ?? null;
  const canPickViewed = user?.role === "COMPANY_ADMIN" || user?.role === "MANAGER";

  useEffect(() => {
    Promise.all([
      apiClient.get<FeedbackFramework>("/feedback-360/framework/"),
      apiClient.get<Paginated<EvaluationCampaign>>("/evaluation-campaigns/", { params: { page_size: 200 } }),
      apiClient.get<Paginated<UserRecord>>("/users/", { params: { page_size: 500 } }),
    ])
      .then(([f, c, u]) => {
        setFramework(f.data);
        const sorted = [...c.data.results].sort((a, b) => b.start_date.localeCompare(a.start_date));
        setCampaigns(sorted);
        setPeople(u.data.results);
        setCampaignId((sorted.find((x) => !x.is_closed) ?? sorted[0])?.id ?? "");
      })
      .catch(() => setLoadError(true));
  }, []);

  useEffect(() => {
    if (campaignId === "" || viewedId === "") return;
    apiClient
      .get<{ groups: FeedbackGroup[] }>("/feedback-360/received/", { params: { campaign: campaignId, kind: "FEEDBACK", subject: viewedId } })
      .then((r) => setGroups(r.data.groups))
      .catch(() => setLoadError(true));
  }, [campaignId, viewedId]);

  useEffect(() => {
    if (campaignId === "") return;
    apiClient
      .get<Paginated<Feedback360>>("/feedback-360/", { params: { campaign: campaignId, kind: "FEEDBACK", page_size: 500 } })
      .then((r) => setMine(r.data.results))
      .catch(() => setLoadError(true));
  }, [campaignId]);

  // Seuls les avis saisis avec le référentiel actuel se rouvrent (les anciens à 6 notes restent en base).
  const existing = useMemo(() => mine.find((f) => f.subject === subjectId && f.answers && typeof f.answers === "object" && "ratings" in f.answers) ?? null, [mine, subjectId]);
  useEffect(() => {
    const a = (existing?.answers ?? {}) as Record<string, unknown>;
    setRatings((a.ratings as Ratings) ?? {});
    setOverall((a.overall as number) ?? null);
    setStrengths((a.strengths as string[]) ?? []);
    setImprovements((a.improvements as string[]) ?? []);
    setTexts(existing ? [existing.text_a, existing.text_b, existing.text_c] : ["", "", ""]);
    setStep(0);
    setSaved(false);
    setShowMissing(false);
    setError(null);
  }, [existing, subjectId]);

  const allItems = useMemo(() => (framework ? framework.groups.flatMap((g) => g.items) : []), [framework]);
  const labelOf = (key: string) => allItems.find((i) => i.key === key)?.label ?? key;
  const picks = framework?.picks ?? 3;
  const readOnly = !!campaign?.is_closed;
  const nGroups = framework?.groups.length ?? 0;
  // Étapes : 0 performance générale, 1..n familles, n+1 atouts/axes, n+2 commentaires.
  const steps = framework ? [t("feedback360.stepOverall"), ...framework.groups.map((g) => g.label), t("feedback360.stepPicks"), t("feedback360.stepComments")] : [];
  const stepDone = (i: number) => {
    if (!framework) return false;
    if (i === 0) return overall !== null;
    if (i <= nGroups) return framework.groups[i - 1].items.every((it) => ratings[it.key] !== undefined);
    if (i === nGroups + 1) return strengths.length === picks && improvements.length === picks;
    return true;
  };
  const rated = allItems.filter((it) => ratings[it.key] !== undefined).length;

  function touch() {
    setSaved(false);
  }

  function togglePick(list: string[], setList: (v: string[]) => void, other: string[], key: string) {
    if (readOnly) return;
    if (list.includes(key)) setList(list.filter((k) => k !== key));
    else if (!other.includes(key) && list.length < picks) setList([...list, key]);
    touch();
  }

  async function handleSave() {
    setError(null);
    if (campaignId === "" || subjectId === "") {
      setError(t("feedback360.pickPerson"));
      return;
    }
    const firstMissing = steps.findIndex((_s, i) => !stepDone(i));
    if (firstMissing !== -1) {
      setShowMissing(true);
      setStep(firstMissing);
      setError(t("feedback360.incompleteStep", { step: steps[firstMissing] }));
      return;
    }
    setSaving(true);
    try {
      const body = {
        campaign: campaignId,
        subject: subjectId,
        kind: "FEEDBACK",
        scores: [],
        answers: { ratings, overall, strengths, improvements },
        text_a: texts[0],
        text_b: texts[1],
        text_c: texts[2],
      };
      const r = existing ? await apiClient.put<Feedback360>(`/feedback-360/${existing.id}/`, body) : await apiClient.post<Feedback360>("/feedback-360/", body);
      setMine((prev) => [r.data, ...prev.filter((x) => x.id !== r.data.id)]);
      setSaved(true);
    } catch (err: any) {
      const d = err?.response?.data;
      const detail = d && typeof d === "object" ? Object.values(d).flat().join(" ") : "";
      setError(detail || t("feedback360.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function downloadReport() {
    setReportError(null);
    setReportBusy(true);
    try {
      const r = await apiClient.get("/feedback-360/feedback-report/", { params: { campaign: campaignId, subject: viewedId }, responseType: "blob", silent: true });
      const header = String(r.headers["content-disposition"] ?? "");
      const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header)?.[1];
      const filename = encoded ? decodeURIComponent(encoded) : "rapport-360-feedback.pdf";
      const url = window.URL.createObjectURL(new Blob([r.data], { type: "application/pdf" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err: any) {
      let detail = "";
      try {
        const text = await (err?.response?.data as Blob).text();
        const d = JSON.parse(text);
        detail = Object.values(d).flat().join(" ");
      } catch {
        /* réponse illisible : message générique */
      }
      setReportError(detail || t("feedback360.reportFailed"));
    } finally {
      setReportBusy(false);
    }
  }

  const subject = people.find((p) => p.id === subjectId) ?? (subjectId === user?.id ? (user as unknown as UserRecord) : null);
  const nameOf = (p: UserRecord) => p.full_name || p.email;
  const shown = groups.filter((g) => g.published);
  const others = shown.filter((g) => g.relation !== "SELF");
  const citations = (field: "strengths" | "improvements") => {
    const totals: Record<string, number> = {};
    others.forEach((g) => Object.entries(g[field] ?? {}).forEach(([k, n]) => (totals[k] = (totals[k] ?? 0) + n)));
    return Object.entries(totals).sort((a, b) => b[1] - a[1]);
  };

  function RatingRow({ itemKey, label, question }: { itemKey: string; label: string; question: string }) {
    const value = itemKey === "overall" ? overall : ratings[itemKey];
    const missing = showMissing && (value === undefined || value === null);
    return (
      <Paper variant="outlined" sx={{ p: 1.5, borderColor: missing ? "error.main" : undefined, bgcolor: missing ? "rgba(178,63,63,0.05)" : undefined }}>
        <Stack direction={{ xs: "column", md: "row" }} spacing={1.5} alignItems={{ md: "center" }} justifyContent="space-between">
          <Box sx={{ flex: 1 }}>
            <Typography fontWeight={800}>{label}</Typography>
            <Typography variant="body2" color="text.secondary">
              {question}
            </Typography>
          </Box>
          <ToggleButtonGroup
            exclusive
            size="small"
            value={value ?? null}
            disabled={readOnly}
            onChange={(_, v) => {
              if (v === null) return;
              if (itemKey === "overall") setOverall(v);
              else setRatings((prev) => ({ ...prev, [itemKey]: v }));
              touch();
            }}
          >
            {(framework?.scale ?? []).map((s) => (
              <Tooltip key={s.value} title={`${s.label} — ${s.hint}`}>
                <ToggleButton
                  value={s.value}
                  sx={{
                    minWidth: s.value === 0 ? 56 : 40,
                    fontWeight: 800,
                    "&.Mui-selected, &.Mui-selected:hover": { bgcolor: SCORE_COLORS[s.value], color: [0, 3, 4].includes(s.value) ? "#2D3748" : "#fff" },
                  }}
                >
                  {s.value === 0 ? t("feedback360.notObserved") : s.value}
                </ToggleButton>
              </Tooltip>
            ))}
          </ToggleButtonGroup>
        </Stack>
      </Paper>
    );
  }

  return (
    <Stack spacing={2.5}>
      <Typography variant="body2" color="text.secondary">
        {t(framework?.key === "sunu" ? "feedback360.sunuSubtitle" : "feedback360.feedbackSubtitle", { count: framework?.count ?? 42 })}
      </Typography>
      {loadError && <Alert severity="error">{t("feedback360.loadFailed")}</Alert>}
      <TextField select size="small" label={t("feedback360.campaign")} value={campaignId} onChange={(e) => setCampaignId(Number(e.target.value))} sx={{ width: 280 }}>
        {campaigns.map((c) => (
          <MenuItem key={c.id} value={c.id}>
            {c.name}
          </MenuItem>
        ))}
      </TextField>

      <Tabs value={tab} onChange={(_, v) => setTab(v)}>
        <Tab label={t("feedback360.tabReceived")} />
        <Tab label={t("feedback360.tabGive")} />
      </Tabs>

      {tab === 0 && framework && (
        <Stack spacing={2}>
          <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
            {canPickViewed && (
              <TextField select size="small" label={t("feedback360.person")} value={viewedId} onChange={(e) => setViewedId(Number(e.target.value))} sx={{ width: 320 }}>
                {user && <MenuItem value={user.id}>{t("feedback360.me")}</MenuItem>}
                {people
                  .filter((p) => p.id !== user?.id)
                  .map((p) => (
                    <MenuItem key={p.id} value={p.id}>
                      {nameOf(p)}
                    </MenuItem>
                  ))}
              </TextField>
            )}
            {shown.length > 0 && (
              <Button variant="outlined" startIcon={<PictureAsPdfIcon />} onClick={downloadReport} disabled={reportBusy}>
                {reportBusy ? t("feedback360.reportBusy") : t("feedback360.report")}
              </Button>
            )}
          </Stack>
          {reportError && <Alert severity="error">{reportError}</Alert>}
          {groups.length === 0 && !loadError && <Alert severity="info">{t("feedback360.noneReceived")}</Alert>}
          {groups
            .filter((g) => !g.published)
            .map((g) => (
              <Alert key={g.relation} severity="info">
                {t(`feedback360.relation.${g.relation}`)} — {t("feedback360.hidden", { min: MIN_GROUP, n: g.count })}
              </Alert>
            ))}

          {shown.length > 0 && (
            <>
              <Paper variant="outlined" sx={{ overflow: "auto" }}>
                <Table size="small">
                  <TableHead>
                    <TableRow sx={{ bgcolor: "primary.main" }}>
                      <TableCell sx={{ color: "#fff", fontWeight: 700 }}>{t("feedback360.competency")}</TableCell>
                      {shown.map((g) => (
                        <TableCell key={g.relation} align="center" sx={{ color: "#fff", fontWeight: 700 }}>
                          {t(`feedback360.relation.${g.relation}`)}
                          <Typography variant="caption" display="block" sx={{ opacity: 0.85 }}>
                            {t("feedback360.count", { n: g.count })}
                          </Typography>
                        </TableCell>
                      ))}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 800 }}>{framework.overall.label}</TableCell>
                      {shown.map((g) => (
                        <TableCell key={g.relation} align="center">
                          <ScoreChip value={g.overall} />
                        </TableCell>
                      ))}
                    </TableRow>
                    {framework.groups.map((fg) => (
                      <Fragment key={fg.key}>
                        <TableRow hover sx={{ cursor: "pointer" }} onClick={() => setOpenGroup(openGroup === fg.key ? null : fg.key)}>
                          <TableCell sx={{ fontWeight: 800 }}>
                            <Stack direction="row" alignItems="center" spacing={0.5}>
                              {openGroup === fg.key ? <KeyboardArrowDownIcon fontSize="small" /> : <KeyboardArrowRightIcon fontSize="small" />}
                              <span>{fg.label}</span>
                            </Stack>
                          </TableCell>
                          {shown.map((g) => (
                            <TableCell key={g.relation} align="center">
                              <ScoreChip value={g.groups?.[fg.key]} />
                            </TableCell>
                          ))}
                        </TableRow>
                        <TableRow>
                          <TableCell colSpan={shown.length + 1} sx={{ p: 0, borderBottom: openGroup === fg.key ? undefined : "none" }}>
                            <Collapse in={openGroup === fg.key} unmountOnExit>
                              <Box sx={{ p: 2, bgcolor: "action.hover" }}>
                                <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                                  {fg.description}
                                </Typography>
                                <Box sx={{ height: 300, maxWidth: 560 }}>
                                  <ResponsiveContainer>
                                    <RadarChart data={fg.items.map((it) => ({ label: it.label, ...Object.fromEntries(shown.map((g) => [g.relation, g.items?.[it.key] ?? 0])) }))}>
                                      <PolarGrid />
                                      <PolarAngleAxis dataKey="label" tick={{ fontSize: 11 }} />
                                      <PolarRadiusAxis domain={[0, 5]} tickCount={6} tick={{ fontSize: 10 }} />
                                      {shown.map((g) => (
                                        <Radar key={g.relation} name={t(`feedback360.relation.${g.relation}`)} dataKey={g.relation} stroke={RELATION_COLORS[g.relation]} fill={RELATION_COLORS[g.relation]} fillOpacity={0.12} />
                                      ))}
                                      <Legend />
                                    </RadarChart>
                                  </ResponsiveContainer>
                                </Box>
                              </Box>
                            </Collapse>
                          </TableCell>
                        </TableRow>
                        {openGroup === fg.key &&
                          fg.items.map((it) => (
                            <TableRow key={it.key} sx={{ bgcolor: "action.hover" }}>
                              <TableCell sx={{ pl: 5 }}>
                                <Typography variant="body2" fontWeight={700}>
                                  {it.label}
                                </Typography>
                                <Typography variant="caption" color="text.secondary">
                                  {it.question}
                                </Typography>
                              </TableCell>
                              {shown.map((g) => (
                                <TableCell key={g.relation} align="center">
                                  <ScoreChip value={g.items?.[it.key]} />
                                </TableCell>
                              ))}
                            </TableRow>
                          ))}
                      </Fragment>
                    ))}
                  </TableBody>
                </Table>
              </Paper>

              <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" }, gap: 2 }}>
                {(["strengths", "improvements"] as const).map((field) => (
                  <Paper key={field} variant="outlined" sx={{ p: 2 }}>
                    <Typography fontWeight={800} sx={{ mb: 1 }}>
                      {t(`feedback360.${field}`)}
                    </Typography>
                    {citations(field).length === 0 ? (
                      <Typography variant="body2" color="text.secondary">
                        —
                      </Typography>
                    ) : (
                      <Stack direction="row" flexWrap="wrap" gap={1}>
                        {citations(field).map(([k, n]) => (
                          <Chip key={k} label={`${labelOf(k)} · ${n}`} color={field === "strengths" ? "success" : "warning"} variant={n > 1 ? "filled" : "outlined"} />
                        ))}
                      </Stack>
                    )}
                  </Paper>
                ))}
              </Box>

              <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", lg: "repeat(2, minmax(0, 1fr))" }, gap: 2 }}>
                {shown.map((g) => (
                  <Paper key={g.relation} variant="outlined" sx={{ overflow: "hidden" }}>
                    <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ bgcolor: RELATION_COLORS[g.relation], color: "#fff", px: 2, py: 1 }}>
                      <Typography fontWeight={800}>{t(`feedback360.relation.${g.relation}`)}</Typography>
                      <Chip size="small" label={t("feedback360.count", { n: g.count })} sx={{ bgcolor: "rgba(255,255,255,.25)", color: "#fff", fontWeight: 700 }} />
                    </Stack>
                    <Box sx={{ p: 1.5 }}>
                      {(g.comments ?? []).length === 0 ? (
                        <Typography variant="body2" color="text.secondary">
                          {t("feedback360.noComment")}
                        </Typography>
                      ) : (
                        <Stack spacing={1.25}>
                          {(g.comments ?? []).map((c, i) => (
                            <Box key={i} sx={{ p: 1.25, borderRadius: 1, bgcolor: "action.hover" }}>
                              <Stack spacing={0.75}>
                                {TEXT_KEYS.map((k, j) =>
                                  c[k] ? (
                                    <Box key={k}>
                                      <Typography variant="caption" fontWeight={800} color="primary" sx={{ textTransform: "uppercase", letterSpacing: 0.4 }}>
                                        {framework.questions[j]?.label}
                                      </Typography>
                                      <Typography variant="body2" sx={{ lineHeight: 1.5 }}>
                                        {c[k]}
                                      </Typography>
                                    </Box>
                                  ) : null
                                )}
                              </Stack>
                            </Box>
                          ))}
                        </Stack>
                      )}
                    </Box>
                  </Paper>
                ))}
              </Box>
            </>
          )}
        </Stack>
      )}

      {tab === 1 && framework && (
        <Stack spacing={2} maxWidth={980}>
          <TextField select size="small" label={t("feedback360.person")} value={subjectId} onChange={(e) => setSubjectId(Number(e.target.value))} sx={{ width: 320 }}>
            {user && <MenuItem value={user.id}>{t("feedback360.me")}</MenuItem>}
            {people
              .filter((p) => p.id !== user?.id)
              .map((p) => (
                <MenuItem key={p.id} value={p.id}>
                  {nameOf(p)}
                </MenuItem>
              ))}
          </TextField>
          {subjectId === "" && <Alert severity="info">{t("feedback360.pickPerson")}</Alert>}
          {readOnly && <Alert severity="info">{t("feedback360.closed")}</Alert>}
          {existing && <Alert severity="info">{t("feedback360.existing")}</Alert>}

          {subjectId !== "" && (
            <>
              {subject && (
                <Paper variant="outlined" sx={{ p: 1.5, display: "flex", alignItems: "center", gap: 1.5, flexWrap: "wrap", borderLeft: "4px solid", borderLeftColor: "primary.main" }}>
                  <Avatar src={subject.avatar ?? undefined} sx={{ width: 44, height: 44 }}>
                    {nameOf(subject).charAt(0).toUpperCase()}
                  </Avatar>
                  <Box sx={{ flex: 1, minWidth: 180 }}>
                    <Typography fontWeight={800}>{subjectId === user?.id ? t("feedback360.me") : nameOf(subject)}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {subject.position}
                    </Typography>
                  </Box>
                  <Box sx={{ minWidth: 200 }}>
                    <Typography variant="caption" color="text.secondary">
                      {t("feedback360.progress", { done: rated, total: allItems.length })}
                    </Typography>
                    <LinearProgress variant="determinate" value={(100 * rated) / Math.max(1, allItems.length)} sx={{ height: 6, borderRadius: 3 }} />
                  </Box>
                  <Chip size="small" variant="outlined" color={existing ? "info" : "default"} label={t(existing ? "feedback360.statusGiven" : "feedback360.statusNew")} />
                </Paper>
              )}

              <Stack direction="row" flexWrap="wrap" gap={1}>
                {steps.map((label, i) => (
                  <Chip
                    key={label}
                    label={`${i + 1}. ${label}`}
                    onClick={() => setStep(i)}
                    color={step === i ? "primary" : stepDone(i) ? "success" : showMissing ? "error" : "default"}
                    variant={step === i ? "filled" : "outlined"}
                  />
                ))}
              </Stack>

              {subjectId === user?.id && <Alert severity="info">{t("feedback360.selfHint")}</Alert>}

              {step === 0 && <RatingRow itemKey="overall" label={framework.overall.label} question={framework.overall.question} />}
              {step >= 1 && step <= nGroups && (
                <Stack spacing={1.25}>
                  <Box>
                    <Typography variant="h6" fontWeight={800}>
                      {framework.groups[step - 1].label}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {framework.groups[step - 1].description}
                    </Typography>
                  </Box>
                  {framework.groups[step - 1].items.map((it) => (
                    <RatingRow key={it.key} itemKey={it.key} label={it.label} question={it.question} />
                  ))}
                </Stack>
              )}
              {step === nGroups + 1 && (
                <Stack spacing={2}>
                  {(
                    [
                      ["strengths", strengths, setStrengths, improvements, "success"],
                      ["improvements", improvements, setImprovements, strengths, "warning"],
                    ] as const
                  ).map(([field, list, setList, other, color]) => (
                    <Paper key={field} variant="outlined" sx={{ p: 2, borderColor: showMissing && list.length !== picks ? "error.main" : undefined }}>
                      <Typography fontWeight={800}>{t(`feedback360.pick.${field}`, { n: picks })}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {t("feedback360.pickCount", { done: list.length, n: picks })}
                      </Typography>
                      {framework.groups.map((fg) => (
                        <Box key={fg.key} sx={{ mt: 1.25 }}>
                          <Typography variant="caption" fontWeight={800} color="text.secondary" sx={{ textTransform: "uppercase" }}>
                            {fg.label}
                          </Typography>
                          <Stack direction="row" flexWrap="wrap" gap={0.75} sx={{ mt: 0.5 }}>
                            {fg.items.map((it) => {
                              const on = list.includes(it.key);
                              const blocked = !on && (other.includes(it.key) || list.length >= picks);
                              return (
                                <Chip
                                  key={it.key}
                                  label={it.label}
                                  size="small"
                                  color={on ? color : "default"}
                                  variant={on ? "filled" : "outlined"}
                                  disabled={readOnly || blocked}
                                  onClick={() => togglePick([...list], setList as (v: string[]) => void, [...other], it.key)}
                                />
                              );
                            })}
                          </Stack>
                        </Box>
                      ))}
                    </Paper>
                  ))}
                </Stack>
              )}
              {step === nGroups + 2 &&
                framework.questions.map((q, i) => (
                  <TextField
                    key={q.key}
                    label={q.label}
                    helperText={q.hint}
                    multiline
                    minRows={3}
                    value={texts[i]}
                    disabled={readOnly}
                    inputProps={{ maxLength: 1000 }}
                    onChange={(e) => {
                      setTexts((prev) => prev.map((x, j) => (j === i ? e.target.value : x)) as [string, string, string]);
                      touch();
                    }}
                  />
                ))}

              {error && <Alert severity="error">{error}</Alert>}
              {saved && <Alert severity="success">{t("feedback360.saved")}</Alert>}
              <Stack direction="row" justifyContent="space-between">
                <Button disabled={step === 0} onClick={() => setStep(step - 1)}>
                  {t("feedback360.previous")}
                </Button>
                {step < steps.length - 1 ? (
                  <Button variant="outlined" onClick={() => setStep(step + 1)}>
                    {t("feedback360.next")}
                  </Button>
                ) : (
                  !readOnly && (
                    <Button variant="contained" onClick={handleSave} disabled={saving}>
                      {existing ? t("feedback360.update") : t("feedback360.save")}
                    </Button>
                  )
                )}
              </Stack>
            </>
          )}
        </Stack>
      )}
    </Stack>
  );
}
