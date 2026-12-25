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
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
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
const MODEL_TEXT_KEYS = ["text_a", "text_b", "text_c"];
const SUNU_RED = "#BC1C3C";
const DIRECTION_COLORS: Record<string, string> = { more: "#1757AC", keep: "#9DB8D9", less: "#C0392B" };
const SCORE_COLORS: Record<number, string> = { 0: "#CFCBD2", 1: "#C62828", 2: "#F0883E", 3: "#E3CF3F", 4: "#6CD46C", 5: "#169B48" };
const RELATION_COLORS: Record<FeedbackRelation, string> = { SELF: "#5F9EA0", REPORT: "#D9599B", PEER: "#C9A04C", MANAGER: "#4A86C8" };

type Ratings = Record<string, number>;
type Step = { kind: "context" | "snapshot" | "group" | "picks" | "comments"; label: string; groups?: FeedbackFramework["groups"] };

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
  const [viewFw, setViewFw] = useState<FeedbackFramework | null>(null);
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [reportBusy, setReportBusy] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  // --- avis donné
  const [mine, setMine] = useState<Feedback360[]>([]);
  const [subjectId, setSubjectId] = useState<number | "">("");
  const [step, setStep] = useState(0);
  const [ratings, setRatings] = useState<Ratings>({});
  const [formFw, setFormFw] = useState<FeedbackFramework | null>(null);
  const [snapshot, setSnapshot] = useState<Record<string, number>>({});
  const [directions, setDirections] = useState<Record<string, string>>({});
  const [context, setContext] = useState<Record<string, string>>({});
  const [strengths, setStrengths] = useState<string[]>([]);
  const [improvements, setImprovements] = useState<string[]>([]);
  const [texts, setTexts] = useState<Record<string, string>>({});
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
      .get<{ groups: FeedbackGroup[]; framework_detail?: FeedbackFramework }>("/feedback-360/received/", { params: { campaign: campaignId, kind: "FEEDBACK", subject: viewedId } })
      .then((r) => {
        setGroups(r.data.groups);
        setViewFw(r.data.framework_detail ?? null);
      })
      .catch(() => setLoadError(true));
  }, [campaignId, viewedId]);

  useEffect(() => {
    if (campaignId === "") return;
    apiClient
      .get<Paginated<Feedback360>>("/feedback-360/", { params: { campaign: campaignId, kind: "FEEDBACK", page_size: 500 } })
      .then((r) => setMine(r.data.results))
      .catch(() => setLoadError(true));
  }, [campaignId]);

  // Le questionnaire dépend de la personne évaluée (modules Manager et Dirigeant du référentiel v2).
  useEffect(() => {
    if (subjectId === "") return;
    setFormFw(null);
    apiClient
      .get<FeedbackFramework>("/feedback-360/framework/", { params: { subject: subjectId } })
      .then((r) => setFormFw(r.data))
      .catch(() => setLoadError(true));
  }, [subjectId]);

  // Seuls les avis saisis avec le référentiel actuel se rouvrent .
  const existing = useMemo(() => mine.find((f) => f.subject === subjectId && f.answers && typeof f.answers === "object" && "ratings" in f.answers) ?? null, [mine, subjectId]);
  useEffect(() => {
    const a = (existing?.answers ?? {}) as Record<string, unknown>;
    setRatings((a.ratings as Ratings) ?? {});
    setSnapshot((a.snapshot as Record<string, number>) ?? {});
    setDirections((a.directions as Record<string, string>) ?? {});
    setContext((a.context as Record<string, string>) ?? {});
    setStrengths((a.strengths as string[]) ?? []);
    setImprovements((a.improvements as string[]) ?? []);
    setTexts(existing ? { text_a: existing.text_a, text_b: existing.text_b, text_c: existing.text_c, ...((a.texts as Record<string, string>) ?? {}) } : {});
    setStep(0);
    setSaved(false);
    setShowMissing(false);
    setError(null);
  }, [existing, subjectId]);

  const fw = formFw ?? framework;
  const shownFw = viewFw ?? framework;
  const allItems = useMemo(() => (fw ? fw.groups.flatMap((g) => g.items) : []), [fw]);
  const viewItems = useMemo(() => (shownFw ? shownFw.groups.flatMap((g) => g.items) : []), [shownFw]);
  const labelOf = (key: string) => viewItems.find((i) => i.key === key)?.label ?? key;
  const picks = fw?.picks ?? 3;
  const labelOfForm = (key: string) => allItems.find((i) => i.key === key)?.label ?? key;
  const readOnly = !!campaign?.is_closed;
  const isSelf = subjectId === user?.id;
  // Étapes : contexte (sauf auto-évaluation), instantané, une par rubrique, la rubrique CAP (SUNU) d'un seul tenant, atouts/axes, commentaires.
  const capGroups = fw?.groups.filter((g) => g.rubric === "cap") ?? [];
  const steps: Step[] = fw
    ? [
        ...(isSelf ? [] : [{ kind: "context", label: t("feedback360.stepContext") } as Step]),
        { kind: "snapshot", label: t("feedback360.stepSnapshot") },
        ...fw.groups.filter((g) => !g.rubric).map((g) => ({ kind: "group", label: g.label, groups: [g] }) as Step),
        ...(capGroups.length ? [{ kind: "group", label: t("feedback360.stepCap"), groups: capGroups } as Step] : []),
        { kind: "picks", label: t("feedback360.stepPicks") },
        { kind: "comments", label: t("feedback360.stepComments") },
      ]
    : [];
  const stepDone = (i: number) => {
    const st = steps[i];
    if (!fw || !st) return false;
    if (st.kind === "context") return fw.context.every((c) => !!context[c.key]);
    if (st.kind === "snapshot") return fw.snapshot.every((q) => snapshot[q.key] !== undefined);
    if (st.kind === "group") return st.groups!.every((g) => !!directions[g.key] && g.items.every((it) => ratings[it.key] !== undefined));
    if (st.kind === "picks") return strengths.length === picks && improvements.length === picks;
    return true;
  };
  const stepCount = (i: number): [number, number] => {
    const st = steps[i];
    if (!fw || !st) return [0, 0];
    if (st.kind === "context") return [fw.context.filter((c) => !!context[c.key]).length, fw.context.length];
    if (st.kind === "snapshot") return [fw.snapshot.filter((q) => snapshot[q.key] !== undefined).length, fw.snapshot.length];
    if (st.kind === "group") {
      const gs = st.groups!;
      const done = gs.reduce((n, g) => n + g.items.filter((it) => ratings[it.key] !== undefined).length + (directions[g.key] ? 1 : 0), 0);
      return [done, gs.reduce((n, g) => n + g.items.length + 1, 0)];
    }
    if (st.kind === "picks") return [strengths.length + improvements.length, 2 * picks];
    return [fw.questions.filter((q) => (texts[q.key] ?? "").trim()).length, fw.questions.length];
  };
  const current = steps[step];
  const capStep = current?.groups?.[0]?.rubric === "cap";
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
      setError(t("feedback360.incompleteStep", { step: steps[firstMissing].label }));
      return;
    }
    setSaving(true);
    try {
      const body = {
        campaign: campaignId,
        subject: subjectId,
        kind: "FEEDBACK",
        answers: {
          ratings: Object.fromEntries(allItems.map((it) => [it.key, ratings[it.key]])),
          strengths,
          improvements,
          snapshot,
          directions: Object.fromEntries(fw!.groups.map((g) => [g.key, directions[g.key]])),
          ...(isSelf ? {} : { context }),
          texts: Object.fromEntries(fw!.questions.filter((q) => !MODEL_TEXT_KEYS.includes(q.key)).map((q) => [q.key, texts[q.key] ?? ""])),
        },
        text_a: texts.text_a ?? "",
        text_b: texts.text_b ?? "",
        text_c: texts.text_c ?? "",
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
    const value = ratings[itemKey];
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
              setRatings((prev) => ({ ...prev, [itemKey]: v }));
              touch();
            }}
          >
            {(fw?.scale ?? []).map((s) => (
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
        {t(framework?.key === "sunu" ? "feedback360.sunuSubtitle" : "feedback360.v2Subtitle", { count: framework?.count ?? 24 })}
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

      {tab === 0 && shownFw && (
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
                      <TableCell sx={{ fontWeight: 800 }}>{shownFw.overall.label}</TableCell>
                      {shown.map((g) => (
                        <TableCell key={g.relation} align="center">
                          <ScoreChip value={g.overall} />
                        </TableCell>
                      ))}
                    </TableRow>
                    {shownFw.groups.map((fg) => (
                      <Fragment key={fg.key}>
                        <TableRow hover sx={{ cursor: "pointer" }} onClick={() => setOpenGroup(openGroup === fg.key ? null : fg.key)}>
                          <TableCell sx={{ fontWeight: 800 }}>
                            <Stack direction="row" alignItems="center" spacing={0.5}>
                              {openGroup === fg.key ? <KeyboardArrowDownIcon fontSize="small" /> : <KeyboardArrowRightIcon fontSize="small" />}
                              <span>{fg.label}</span>
                              {fg.module && <Chip size="small" variant="outlined" label={t("feedback360.moduleBadge", { name: fg.label })} />}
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

              {shownFw.values.length > 0 && shown.some((g) => g.sunu?.attitude != null) && (
                <Paper variant="outlined" sx={{ overflow: "auto", borderTop: `3px solid ${SUNU_RED}` }}>
                  <Box sx={{ p: 2, pb: 1 }}>
                    <Typography fontWeight={800}>{t("feedback360.sunuTitle")}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {t("feedback360.sunuIntro")}
                    </Typography>
                  </Box>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell />
                        {shown.map((g) => (
                          <TableCell key={g.relation} align="center" sx={{ fontWeight: 700 }}>
                            {t(`feedback360.relation.${g.relation}`)}
                          </TableCell>
                        ))}
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {[
                        { key: "attitude", label: t("feedback360.sunuAttitude"), level: 0 },
                        ...shownFw.groups.filter((g) => g.rubric === "cap").map((g) => ({ key: g.key, label: g.label, level: 1 })),
                        { key: "values_mean", label: t("feedback360.sunuValues"), level: 1 },
                        ...shownFw.values.map((v) => ({ ...v, level: 2 })),
                      ].map((row) => (
                        <TableRow key={row.key} sx={row.level === 0 ? { bgcolor: "action.hover" } : undefined}>
                          <TableCell sx={{ fontWeight: row.level === 0 ? 800 : row.level === 1 ? 700 : 400, pl: row.level === 2 ? 5 : 2 }}>{row.label}</TableCell>
                          {shown.map((g) => {
                            const pct = g.sunu?.pct[row.key];
                            return (
                              <TableCell key={g.relation} align="center" sx={{ fontWeight: row.level === 0 ? 800 : 500, color: pct != null && pct < 100 ? "error.main" : undefined }}>
                                {pct == null ? "–" : `${pct} %`}
                              </TableCell>
                            );
                          })}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Paper>
              )}

              <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" }, gap: 2 }}>
                <Paper variant="outlined" sx={{ p: 2 }}>
                  <Typography fontWeight={800} sx={{ mb: 1 }}>
                    {t("feedback360.snapshotTitle")}
                  </Typography>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell />
                        {shown.map((g) => (
                          <TableCell key={g.relation} align="center" sx={{ fontWeight: 700 }}>
                            {t(`feedback360.relation.${g.relation}`)}
                          </TableCell>
                        ))}
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {shownFw.snapshot.map((q) => (
                        <TableRow key={q.key}>
                          <TableCell>
                            <Tooltip title={q.question}>
                              <Typography variant="body2" fontWeight={700}>
                                {q.label}
                              </Typography>
                            </Tooltip>
                          </TableCell>
                          {shown.map((g) => (
                            <TableCell key={g.relation} align="center">
                              <ScoreChip value={g.snapshot?.[q.key]} />
                            </TableCell>
                          ))}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Paper>
                <Paper variant="outlined" sx={{ p: 2 }}>
                  <Typography fontWeight={800} sx={{ mb: 1 }}>
                    {t("feedback360.directionsTitle")}
                  </Typography>
                  <Stack spacing={1}>
                    {shownFw.groups.map((fg) => {
                      const c = { more: 0, keep: 0, less: 0 };
                      others.forEach((g) => {
                        const d = g.directions?.[fg.key];
                        if (d) (["more", "keep", "less"] as const).forEach((k) => (c[k] += d[k] ?? 0));
                      });
                      const total = c.more + c.keep + c.less;
                      if (!total) return null;
                      const pct = (n: number) => Math.round((100 * n) / total);
                      return (
                        <Box key={fg.key}>
                          <Typography variant="caption" fontWeight={700}>
                            {fg.label}
                          </Typography>
                          <Tooltip title={t("feedback360.directionShare", { more: pct(c.more), keep: pct(c.keep), less: pct(c.less) })}>
                            <Box sx={{ display: "flex", height: 12, borderRadius: 1, overflow: "hidden", gap: "2px" }}>
                              {(["more", "keep", "less"] as const).map((k) =>
                                c[k] ? <Box key={k} sx={{ flex: c[k], bgcolor: DIRECTION_COLORS[k] }} /> : null
                              )}
                            </Box>
                          </Tooltip>
                        </Box>
                      );
                    })}
                    <Stack direction="row" spacing={2}>
                      {shownFw.directions.map((d) => (
                        <Stack key={d.value} direction="row" spacing={0.5} alignItems="center">
                          <Box sx={{ width: 10, height: 10, borderRadius: 0.5, bgcolor: DIRECTION_COLORS[d.value] }} />
                          <Typography variant="caption">{d.label}</Typography>
                        </Stack>
                      ))}
                    </Stack>
                  </Stack>
                </Paper>
              </Box>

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
                                {shownFw.questions.map((q) =>
                                  c[q.key] ? (
                                    <Box key={q.key}>
                                      <Typography variant="caption" fontWeight={800} color="primary" sx={{ textTransform: "uppercase", letterSpacing: 0.4 }}>
                                        {q.label}
                                      </Typography>
                                      <Typography variant="body2" sx={{ lineHeight: 1.5 }}>
                                        {c[q.key]}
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

      {tab === 1 && fw && (
        <Stack spacing={2} maxWidth={1180}>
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

              <Box sx={{ display: "flex", flexDirection: { xs: "column", md: "row" }, gap: 2.5, alignItems: "flex-start" }}>
              <Paper
                variant="outlined"
                component="nav"
                sx={{ width: { xs: "100%", md: 280 }, flexShrink: 0, position: { md: "sticky" }, top: { md: 80 }, p: 1, maxHeight: { md: "calc(100vh - 100px)" }, overflowY: "auto" }}
              >
                <Typography variant="caption" fontWeight={800} color="text.secondary" sx={{ px: 1, textTransform: "uppercase", letterSpacing: 0.5 }}>
                  {t("feedback360.rubricsNav")}
                </Typography>
                {steps.map((st, i) => {
                  const [d, n] = stepCount(i);
                  const done = stepDone(i);
                  const active = step === i;
                  const late = showMissing && !done;
                  return (
                    <Box
                      key={`${st.kind}-${st.label}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => setStep(i)}
                      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setStep(i)}
                      sx={{
                        mt: 0.5,
                        px: 1,
                        py: 0.9,
                        borderRadius: 1.5,
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        gap: 1.25,
                        bgcolor: active ? "primary.main" : "transparent",
                        color: active ? "primary.contrastText" : late ? "error.main" : "text.primary",
                        "&:hover": { bgcolor: active ? "primary.main" : "action.hover" },
                        transition: "background-color 150ms ease-out",
                      }}
                    >
                      {done && !active ? (
                        <CheckCircleIcon sx={{ fontSize: 24, color: "success.main" }} />
                      ) : (
                        <Box
                          sx={{
                            width: 24,
                            height: 24,
                            borderRadius: "50%",
                            flexShrink: 0,
                            display: "grid",
                            placeItems: "center",
                            fontSize: 12,
                            fontWeight: 800,
                            border: "2px solid",
                            borderColor: active ? "primary.contrastText" : late ? "error.main" : "divider",
                          }}
                        >
                          {i + 1}
                        </Box>
                      )}
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="body2" fontWeight={active ? 800 : 600} sx={{ lineHeight: 1.25 }}>
                          {st.label}
                        </Typography>
                        {n > 0 && st.kind !== "comments" && (
                          <LinearProgress
                            variant="determinate"
                            value={(100 * d) / n}
                            color={done ? "success" : "primary"}
                            sx={{ mt: 0.5, height: 3, borderRadius: 2, bgcolor: active ? "rgba(255,255,255,0.3)" : undefined }}
                          />
                        )}
                      </Box>
                      {n > 0 && (
                        <Typography variant="caption" fontWeight={700} sx={{ opacity: 0.8, fontVariantNumeric: "tabular-nums" }}>
                          {d}/{n}
                        </Typography>
                      )}
                    </Box>
                  );
                })}
              </Paper>

              <Stack spacing={2} sx={{ flex: 1, minWidth: 0, width: "100%" }}>
              <Typography variant="overline" color="text.secondary" sx={{ lineHeight: 1.5 }}>
                {t("feedback360.stepOf", { n: step + 1, total: steps.length })} · {current?.label}
              </Typography>
              {subjectId === user?.id && <Alert severity="info">{t("feedback360.selfHint")}</Alert>}

              {current?.kind === "context" && (
                <Stack spacing={1.5}>
                  <Typography variant="body2" color="text.secondary">
                    {t("feedback360.contextIntro")}
                  </Typography>
                  {fw.context.map((c) => (
                    <Paper key={c.key} variant="outlined" sx={{ p: 1.5, borderColor: showMissing && !context[c.key] ? "error.main" : undefined }}>
                      <Typography fontWeight={800} sx={{ mb: 1 }}>
                        {c.question}
                      </Typography>
                      <ToggleButtonGroup
                        exclusive
                        size="small"
                        value={context[c.key] ?? null}
                        disabled={readOnly}
                        onChange={(_, v) => {
                          if (v === null) return;
                          setContext((prev) => ({ ...prev, [c.key]: v }));
                          touch();
                        }}
                        sx={{ flexWrap: "wrap" }}
                      >
                        {c.options.map((o) => (
                          <ToggleButton key={o.value} value={o.value} sx={{ textTransform: "none", fontWeight: 700 }}>
                            {o.label}
                          </ToggleButton>
                        ))}
                      </ToggleButtonGroup>
                    </Paper>
                  ))}
                </Stack>
              )}
              {current?.kind === "snapshot" && (
                <Stack spacing={1.25}>
                  <Typography variant="body2" color="text.secondary">
                    {t("feedback360.snapshotIntro")}
                  </Typography>
                  {fw.snapshot.map((q) => {
                    const missing = showMissing && snapshot[q.key] === undefined;
                    return (
                      <Paper key={q.key} variant="outlined" sx={{ p: 1.5, borderColor: missing ? "error.main" : undefined }}>
                        <Stack direction={{ xs: "column", md: "row" }} spacing={1.5} alignItems={{ md: "center" }} justifyContent="space-between">
                          <Box sx={{ flex: 1 }}>
                            <Typography fontWeight={800}>{q.label}</Typography>
                            <Typography variant="body2" color="text.secondary">
                              {q.question}
                            </Typography>
                          </Box>
                          <ToggleButtonGroup
                            exclusive
                            size="small"
                            value={snapshot[q.key] ?? null}
                            disabled={readOnly}
                            onChange={(_, v) => {
                              if (v === null) return;
                              setSnapshot((prev) => ({ ...prev, [q.key]: v }));
                              touch();
                            }}
                          >
                            {fw.snapshot_scale.map((o) => (
                              <Tooltip key={o.value} title={o.label}>
                                <ToggleButton
                                  value={o.value}
                                  sx={{ minWidth: 40, fontWeight: 800, "&.Mui-selected, &.Mui-selected:hover": { bgcolor: SCORE_COLORS[o.value], color: [3, 4].includes(o.value) ? "#2D3748" : "#fff" } }}
                                >
                                  {o.value}
                                </ToggleButton>
                              </Tooltip>
                            ))}
                          </ToggleButtonGroup>
                        </Stack>
                      </Paper>
                    );
                  })}
                </Stack>
              )}
              {current?.kind === "group" && capStep && (
                <Box sx={{ borderLeft: `4px solid ${SUNU_RED}`, pl: 1.5 }}>
                  <Typography variant="h6" fontWeight={800}>
                    {t("feedback360.stepCap")}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {t("feedback360.capIntro")}
                  </Typography>
                </Box>
              )}
              {current?.kind === "group" && current.groups?.map((group) => (
                <Stack key={group.key} spacing={1.25}>
                  <Box>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Typography variant="h6" fontWeight={800}>
                        {group.label}
                      </Typography>
                      {group.module && <Chip size="small" color="primary" variant="outlined" label={t("feedback360.moduleBadge", { name: group.label })} />}
                    </Stack>
                    <Typography variant="body2" color="text.secondary">
                      {group.description}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {t("feedback360.scaleLegend")} {fw.scale.filter((x) => x.value > 0).map((x) => `${x.value} = ${x.label.toLowerCase()}`).join(" · ")}
                    </Typography>
                  </Box>
                  {group.items.map((it) => (
                    <RatingRow key={it.key} itemKey={it.key} label={it.label} question={it.question} />
                  ))}
                  <Paper
                    variant="outlined"
                    sx={{ p: 1.5, bgcolor: "action.hover", borderColor: showMissing && !directions[group.key] ? "error.main" : undefined }}
                  >
                    <Stack direction={{ xs: "column", md: "row" }} spacing={1.5} alignItems={{ md: "center" }} justifyContent="space-between">
                      <Typography fontWeight={800}>{t("feedback360.directionQuestion")}</Typography>
                      <ToggleButtonGroup
                        exclusive
                        size="small"
                        value={directions[group.key] ?? null}
                        disabled={readOnly}
                        onChange={(_, v) => {
                          if (v === null) return;
                          setDirections((prev) => ({ ...prev, [group.key]: v }));
                          touch();
                        }}
                      >
                        {fw.directions.map((d) => (
                          <ToggleButton
                            key={d.value}
                            value={d.value}
                            sx={{ textTransform: "none", fontWeight: 700, "&.Mui-selected, &.Mui-selected:hover": { bgcolor: DIRECTION_COLORS[d.value], color: d.value === "keep" ? "#2D3748" : "#fff" } }}
                          >
                            {d.label}
                          </ToggleButton>
                        ))}
                      </ToggleButtonGroup>
                    </Stack>
                  </Paper>
                </Stack>
              ))}
              {current?.kind === "picks" && (
                <Stack spacing={2.5}>
                  <Typography variant="body2" color="text.secondary">
                    {t("feedback360.picksIntro", { n: picks })}
                  </Typography>
                  <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" }, gap: 2 }}>
                    {(
                      [
                        ["strengths", strengths, setStrengths, improvements, "#169B48"],
                        ["improvements", improvements, setImprovements, strengths, "#D9822B"],
                      ] as const
                    ).map(([field, list, setList, other, accent]) => (
                      <Paper
                        key={field}
                        variant="outlined"
                        sx={{ p: 2, borderTop: `4px solid ${accent}`, borderColor: showMissing && list.length !== picks ? "error.main" : undefined, borderTopColor: accent }}
                      >
                        <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 1.5 }}>
                          <Typography fontWeight={800} sx={{ textTransform: "uppercase", letterSpacing: 0.6, fontSize: 13 }}>
                            {t(`feedback360.pickTitle.${field}`)}
                          </Typography>
                          <Typography variant="caption" fontWeight={800} sx={{ color: list.length === picks ? accent : "text.secondary", fontVariantNumeric: "tabular-nums" }}>
                            {list.length}/{picks}
                          </Typography>
                        </Stack>
                        <Stack spacing={1}>
                          {Array.from({ length: picks }).map((_, idx) => {
                            const key = list[idx];
                            return (
                              <Box
                                key={idx}
                                sx={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 1.25,
                                  minHeight: 44,
                                  px: 1.25,
                                  borderRadius: 1,
                                  border: "1px",
                                  borderStyle: key ? "solid" : "dashed",
                                  borderColor: key ? accent : "divider",
                                  bgcolor: key ? `${accent}14` : "transparent",
                                }}
                              >
                                <Typography sx={{ fontWeight: 800, fontSize: 20, color: key ? accent : "text.disabled", width: 22, fontVariantNumeric: "tabular-nums" }}>{idx + 1}</Typography>
                                <Typography variant="body2" sx={{ flex: 1, fontWeight: key ? 700 : 400, color: key ? "text.primary" : "text.disabled" }}>
                                  {key ? labelOfForm(key) : t("feedback360.pickEmpty")}
                                </Typography>
                                {key && !readOnly && (
                                  <Button size="small" color="inherit" sx={{ minWidth: 0, px: 1, color: "text.secondary" }} onClick={() => togglePick([...list], setList as (v: string[]) => void, [...other], key)}>
                                    ✕
                                  </Button>
                                )}
                              </Box>
                            );
                          })}
                        </Stack>
                      </Paper>
                    ))}
                  </Box>

                  <Paper variant="outlined" sx={{ overflow: "hidden" }}>
                    <Box sx={{ display: "grid", gridTemplateColumns: "1fr 96px 96px", alignItems: "center", px: 2, py: 1, bgcolor: "#1F2A44", color: "#fff" }}>
                      <Typography variant="caption" fontWeight={800} sx={{ textTransform: "uppercase", letterSpacing: 0.6 }}>
                        {t("feedback360.pickBehaviour")}
                      </Typography>
                      <Typography variant="caption" fontWeight={800} textAlign="center" sx={{ textTransform: "uppercase", letterSpacing: 0.6 }}>
                        {t("feedback360.pickStrength")}
                      </Typography>
                      <Typography variant="caption" fontWeight={800} textAlign="center" sx={{ textTransform: "uppercase", letterSpacing: 0.6 }}>
                        {t("feedback360.pickImprovement")}
                      </Typography>
                    </Box>
                    {fw.groups.map((fg) => (
                      <Box key={fg.key}>
                        <Box sx={{ px: 2, py: 0.75, bgcolor: "action.hover", borderTop: "1px solid", borderColor: "divider" }}>
                          <Typography variant="caption" fontWeight={800} color="text.secondary" sx={{ textTransform: "uppercase", letterSpacing: 0.6 }}>
                            {fg.label}
                          </Typography>
                        </Box>
                        {fg.items.map((it) => {
                          const isS = strengths.includes(it.key);
                          const isI = improvements.includes(it.key);
                          const cell = (on: boolean, field: "s" | "i") => {
                            const accent = field === "s" ? "#169B48" : "#D9822B";
                            const list = field === "s" ? strengths : improvements;
                            const other = field === "s" ? improvements : strengths;
                            const blocked = !on && (other.includes(it.key) || list.length >= picks);
                            return (
                              <Box sx={{ display: "flex", justifyContent: "center" }}>
                                <Button
                                  size="small"
                                  variant={on ? "contained" : "outlined"}
                                  disabled={readOnly || blocked}
                                  onClick={() =>
                                    field === "s"
                                      ? togglePick([...strengths], setStrengths, [...improvements], it.key)
                                      : togglePick([...improvements], setImprovements, [...strengths], it.key)
                                  }
                                  sx={{
                                    minWidth: 64,
                                    textTransform: "none",
                                    fontWeight: 700,
                                    borderColor: on ? accent : "divider",
                                    color: on ? "#fff" : "text.secondary",
                                    bgcolor: on ? accent : "transparent",
                                    "&:hover": { bgcolor: on ? accent : `${accent}14`, borderColor: accent },
                                  }}
                                >
                                  {on ? `#${list.indexOf(it.key) + 1}` : "+"}
                                </Button>
                              </Box>
                            );
                          };
                          return (
                            <Box
                              key={it.key}
                              sx={{
                                display: "grid",
                                gridTemplateColumns: "1fr 96px 96px",
                                alignItems: "center",
                                px: 2,
                                py: 0.75,
                                borderTop: "1px solid",
                                borderColor: "divider",
                                bgcolor: isS ? "#169B480D" : isI ? "#D9822B0D" : undefined,
                              }}
                            >
                              <Typography variant="body2" fontWeight={isS || isI ? 700 : 400}>
                                {it.label}
                              </Typography>
                              {cell(isS, "s")}
                              {cell(isI, "i")}
                            </Box>
                          );
                        })}
                      </Box>
                    ))}
                  </Paper>
                </Stack>
              )}
              {current?.kind === "comments" &&
                fw.questions.map((q) => (
                  <TextField
                    key={q.key}
                    label={q.label}
                    helperText={q.hint}
                    multiline
                    minRows={3}
                    value={texts[q.key] ?? ""}
                    disabled={readOnly}
                    inputProps={{ maxLength: 1000 }}
                    onChange={(e) => {
                      setTexts((prev) => ({ ...prev, [q.key]: e.target.value }));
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
              </Stack>
              </Box>
            </>
          )}
        </Stack>
      )}
    </Stack>
  );
}
