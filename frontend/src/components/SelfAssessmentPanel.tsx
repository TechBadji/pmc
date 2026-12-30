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
  Typography,
} from "@mui/material";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiClient } from "@/api/client";
import type {
  EmployeeSelfAssessment,
  Evaluation,
  EvaluationCampaign,
  Paginated,
  PerformanceObjective,
  SkillItem,
  SkillMatrix,
  UserRecord,
} from "@/api/types";
import { DecimalField } from "@/components/inputs/DecimalField";
import ValidationSummary from "@/components/feedback/ValidationSummary";
import PerformanceScaleLegend from "@/components/PerformanceScaleLegend";
import SkillLevelGuide from "@/components/SkillLevelGuide";
import SkillScaleLegend from "@/components/SkillScaleLegend";
import { HARD_SKILLS_COLOR, SOFT_SKILLS_COLOR, performanceColors } from "@/theme";
import { ratingForAltitude } from "@/utils/performance";
import { apiMessage, fmtNum, outOfRange } from "@/utils/evaluationValidation";
import { skillScoreLabel, type SkillScaleKind } from "@/utils/skillScale";
import { useIssues } from "@/utils/validation";

type Values = Record<string, number | "">;

const GAP_UP = "#0ca30c";
const GAP_DOWN = "#d03b3b";

function weighted(items: SkillItem[], values: Record<string, number | "" | undefined>): number | null {
  let sum = 0;
  let w = 0;
  for (const it of items) {
    const v = values[String(it.id)];
    if (typeof v !== "number") continue;
    const wt = Number(it.weight) || 1;
    sum += v * wt;
    w += wt;
  }
  return w ? sum / w : null;
}

function Gap({ value }: { value: number | null }) {
  if (value === null) return <>—</>;
  const r = Math.round(value * 10) / 10;
  return (
    <Box component="span" sx={{ fontWeight: 700, color: r > 0 ? GAP_UP : r < 0 ? GAP_DOWN : "text.secondary" }}>
      {r > 0 ? "+" : r < 0 ? "−" : ""}
      {fmtNum(Math.abs(r))}
    </Box>
  );
}

/**
 * Auto-évaluation du collaborateur : il se note sur les compétences de son
 * référentiel et estime son réalisé sur les objectifs fixés, puis soumet à
 * son manager. La note finale est l'évaluation que le manager saisit après
 * l'entretien ; elle s'affiche ici en regard, avec l'écart.
 *
 * Un collaborateur remplit la sienne ; un manager ou le CEO lit celle des
 * personnes de son périmètre, sans pouvoir la modifier.
 */
export default function SelfAssessmentPanel({
  people,
  campaigns,
  evaluations,
  selfMode,
  currentUserId,
  me,
  canSelf = true,
}: {
  people: UserRecord[];
  campaigns: EvaluationCampaign[];
  evaluations: Evaluation[];
  selfMode: boolean;
  currentUserId: number | undefined;
  /** Le compte connecté : un manager s'auto-évalue lui aussi (il est le collaborateur de son directeur). */
  me?: Pick<UserRecord, "id" | "full_name" | "position" | "department" | "avatar"> | null;
  /** Faux pour le CEO, qui n'a pas de manager au-dessus de lui. */
  canSelf?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { issues, check, clear } = useIssues();
  const sortedCampaigns = useMemo(() => [...campaigns].sort((a, b) => b.start_date.localeCompare(a.start_date)), [campaigns]);
  const [campaignId, setCampaignId] = useState<number | "">("");
  const [personId, setPersonId] = useState<number | "">(canSelf && currentUserId ? currentUserId : "");
  const [matrices, setMatrices] = useState<SkillMatrix[]>([]);
  const [objectives, setObjectives] = useState<PerformanceObjective[]>([]);
  const [record, setRecord] = useState<EmployeeSelfAssessment | null>(null);
  const [skillValues, setSkillValues] = useState<Values>({});
  const [objectiveValues, setObjectiveValues] = useState<Values>({});
  const [comment, setComment] = useState("");
  const [businessScore, setBusinessScore] = useState<number | "">("");
  const [peopleScore, setPeopleScore] = useState<number | "">("");
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ severity: "success" | "error"; text: string } | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    if (campaignId === "" && sortedCampaigns.length) setCampaignId(sortedCampaigns[0].id);
  }, [sortedCampaigns, campaignId]);
  useEffect(() => {
    if (canSelf && currentUserId) setPersonId((prev) => (prev === "" ? currentUserId : prev));
  }, [canSelf, currentUserId]);
  // Moi-même d'abord (s'il s'auto-évalue), puis les personnes de son périmètre, en lecture.
  const others = useMemo(
    () => (selfMode ? [] : [...people].filter((p) => p.id !== currentUserId).sort((a, b) => a.full_name.localeCompare(b.full_name))),
    [people, selfMode, currentUserId]
  );
  useEffect(() => {
    apiClient
      .get<Paginated<SkillMatrix>>("/skill-matrices/", { params: { page_size: 500 } })
      .then((r) => setMatrices(r.data.results))
      .catch(() => setLoadError(true));
  }, []);
  // Lecture seule (directeur, CEO) : première personne de l'équipe ouverte d'office.
  useEffect(() => {
    if (!canSelf && personId === "" && others.length > 0) setPersonId(others[0].id);
  }, [canSelf, personId, others]);

  const person = (personId === currentUserId && me ? (me as UserRecord) : null) ?? people.find((p) => p.id === personId) ?? null;
  const campaign = campaigns.find((c) => c.id === campaignId) ?? null;
  const evaluation = evaluations.find((e) => e.user === personId && e.campaign === campaignId) ?? null;
  const previousEvaluation = useMemo(() => {
    if (!campaign) return null;
    return (
      evaluations
        .filter((e) => e.user === personId && e.campaign_start_date < campaign.start_date)
        .sort((a, b) => b.campaign_start_date.localeCompare(a.campaign_start_date))[0] ?? null
    );
  }, [evaluations, personId, campaign]);

  // Même règle que le formulaire d'évaluation : référentiel du poste, à défaut celui du département.
  const findMatrix = (type: "HARD" | "SOFT") =>
    person
      ? matrices.find((m) => m.name === person.position && m.type === type) ??
        matrices.find((m) => m.department === person.department && m.type === type) ??
        null
      : null;
  const hardItems = findMatrix("HARD")?.items ?? [];
  const softItems = findMatrix("SOFT")?.items ?? [];

  useEffect(() => {
    setMessage(null);
    clear();
    if (personId === "" || campaignId === "") return;
    setLoading(true);
    setLoadError(false);
    const objectivesReq = evaluation
      ? apiClient.get<Paginated<PerformanceObjective>>("/performance-objectives/", { params: { evaluation: evaluation.id, page_size: 200 } })
      : Promise.resolve({ data: { results: [] as PerformanceObjective[] } });
    Promise.all([
      apiClient.get<Paginated<EmployeeSelfAssessment>>("/self-assessments/", { params: { user: personId, campaign: campaignId } }),
      objectivesReq,
    ])
      .then(([sa, obj]) => {
        const found = sa.data.results[0] ?? null;
        setRecord(found);
        setSkillValues(found ? { ...found.skill_scores } : {});
        setObjectiveValues(found ? { ...found.objective_scores } : {});
        setComment(found?.comment ?? "");
        setBusinessScore(found?.business_score != null ? Number(found.business_score) : "");
        setPeopleScore(found?.people_score != null ? Number(found.people_score) : "");
        setObjectives([...(obj.data.results as PerformanceObjective[])].sort((a, b) => a.category.localeCompare(b.category) || a.order - b.order));
      })
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personId, campaignId, evaluation?.id]);

  const selfAltitude = businessScore === "" || peopleScore === "" ? null : Math.round(((businessScore + peopleScore) / 2) * 10) / 10;
  const ownSheet = canSelf && personId !== "" && personId === currentUserId;
  const locked = !!record?.submitted_at || !!campaign?.is_closed;
  const editable = ownSheet && !locked;

  const finalScores: Record<string, number> = {};
  const targetScores: Record<string, number> = {};
  evaluation?.skill_scores.forEach((s) => {
    finalScores[String(s.skill_item)] = Number(s.score);
    if (s.objective_score !== null) targetScores[String(s.skill_item)] = Number(s.objective_score);
  });
  previousEvaluation?.skill_scores.forEach((s) => {
    if (targetScores[String(s.skill_item)] === undefined && s.objective_score !== null) targetScores[String(s.skill_item)] = Number(s.objective_score);
  });
  const hasFinal = !!evaluation && evaluation.skill_scores.length > 0;

  function validate(forSubmit: boolean): boolean {
    const items = [...hardItems, ...softItems];
    return check([
      ...items.map((it): [boolean, string, string] => [outOfRange(skillValues[String(it.id)], 1, 5), t("validation.selfAssessment.scoreRange", { name: it.name }), `skill:${it.id}`]),
      ...objectives.map((o): [boolean, string, string] => [
        typeof objectiveValues[String(o.id)] === "number" && (objectiveValues[String(o.id)] as number) < 0,
        t("validation.selfAssessment.objectiveNegative", { name: o.label || o.indicator }),
        `objective:${o.id}`,
      ]),
      [outOfRange(businessScore, 0, 200), t("validation.selfAssessment.rateRange", { name: t("evaluationForm.businessScore") }), "business"],
      [outOfRange(peopleScore, 0, 200), t("validation.selfAssessment.rateRange", { name: t("evaluationForm.peopleScore") }), "people"],
      [forSubmit && businessScore === "", t("validation.selfAssessment.rateRequired", { name: t("evaluationForm.businessScore") }), "business"],
      [forSubmit && peopleScore === "", t("validation.selfAssessment.rateRequired", { name: t("evaluationForm.peopleScore") }), "people"],
      [comment.length > 4000, t("validation.selfAssessment.commentTooLong", { count: comment.length }), "comment"],
      ...(forSubmit
        ? items.map((it): [boolean, string, string] => [typeof skillValues[String(it.id)] !== "number", t("validation.selfAssessment.scoreRequired", { name: it.name }), `skill:${it.id}`])
        : []),
    ]);
  }

  function clean(values: Values): Record<string, number> {
    const out: Record<string, number> = {};
    Object.entries(values).forEach(([k, v]) => {
      if (typeof v === "number") out[k] = v;
    });
    return out;
  }

  async function save(): Promise<EmployeeSelfAssessment | null> {
    const payload = { campaign: campaignId, skill_scores: clean(skillValues), objective_scores: clean(objectiveValues), comment,
      business_score: businessScore === "" ? null : businessScore, people_score: peopleScore === "" ? null : peopleScore };
    const res = record
      ? await apiClient.patch<EmployeeSelfAssessment>(`/self-assessments/${record.id}/`, payload, { silent: true })
      : await apiClient.post<EmployeeSelfAssessment>("/self-assessments/", payload, { silent: true });
    setRecord(res.data);
    return res.data;
  }

  async function onSave() {
    setMessage(null);
    if (!validate(false)) return;
    setSaving(true);
    try {
      await save();
      setMessage({ severity: "success", text: t("selfAssessment.saved") });
    } catch (err) {
      setMessage({ severity: "error", text: apiMessage(err) });
    } finally {
      setSaving(false);
    }
  }

  async function onSubmit() {
    setConfirmOpen(false);
    setMessage(null);
    if (!validate(true)) return;
    setSaving(true);
    try {
      const saved = await save();
      if (saved) {
        const res = await apiClient.post<EmployeeSelfAssessment>(`/self-assessments/${saved.id}/submit/`, {}, { silent: true });
        setRecord(res.data);
      }
      setMessage({ severity: "success", text: t("selfAssessment.submittedOk") });
    } catch (err) {
      setMessage({ severity: "error", text: apiMessage(err) });
    } finally {
      setSaving(false);
    }
  }

  async function onReopen() {
    if (!record) return;
    setMessage(null);
    setSaving(true);
    try {
      const res = await apiClient.post<EmployeeSelfAssessment>(`/self-assessments/${record.id}/reopen/`, {}, { silent: true });
      setRecord(res.data);
      setMessage({ severity: "success", text: t("selfAssessment.reopenedOk") });
    } catch (err) {
      setMessage({ severity: "error", text: apiMessage(err) });
    } finally {
      setSaving(false);
    }
  }

  const dateFmt = (iso: string) => new Date(iso).toLocaleDateString(i18n.language === "en" ? "en-GB" : "fr-FR");

  function skillCard(items: SkillItem[], color: string, title: string, indexLabel: string, kind: SkillScaleKind) {
    const selfIdx = weighted(items, skillValues);
    const targetIdx = weighted(items, targetScores);
    const finalIdx = hasFinal ? weighted(items, finalScores) : null;
    return (
      <Paper elevation={0} sx={{ flex: 1, minWidth: 0, border: "1px solid", borderColor: "divider", overflow: "hidden" }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ px: 2, py: 1.25, bgcolor: color }}>
          <Typography sx={{ color: "#fff", fontWeight: 700 }}>{title}</Typography>
          <Stack direction="row" spacing={1}>
            <Chip size="small" label={`${indexLabel} ${selfIdx === null ? "—" : fmtNum(Math.round(selfIdx * 100) / 100)}`} sx={{ bgcolor: "rgba(255,255,255,0.2)", color: "#fff", fontWeight: 700 }} />
            <Chip size="small" label={`${indexLabel === "HSI" ? "HSO" : "SSO"} ${targetIdx === null ? "—" : fmtNum(Math.round(targetIdx * 100) / 100)}`} sx={{ bgcolor: "rgba(255,255,255,0.2)", color: "#fff", fontWeight: 700 }} />
            {finalIdx !== null && (
              <Chip size="small" label={`${t("selfAssessment.colFinal")} ${fmtNum(Math.round(finalIdx * 100) / 100)}`} sx={{ bgcolor: "rgba(255,255,255,0.35)", color: "#fff", fontWeight: 700 }} />
            )}
          </Stack>
        </Stack>
        <SkillScaleLegend kind={kind} color={color} />
        {items.some((it) => it.level_descriptors?.length === 5) && (
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", px: 1.5, py: 0.75, borderBottom: "1px solid", borderColor: "divider" }}>
            {t("skillScale.guideHint")}
          </Typography>
        )}
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>{t("selfAssessment.colSkill")}</TableCell>
                <TableCell align="center">{t("evaluationForm.current")}</TableCell>
                <TableCell align="center">{t("evaluationForm.objective")}</TableCell>
                {hasFinal && <TableCell align="center">{t("selfAssessment.colFinal")}</TableCell>}
                {hasFinal && <TableCell align="center" title={t("selfAssessment.gapHint")}>{t("selfAssessment.colGap")}</TableCell>}
              </TableRow>
            </TableHead>
            <TableBody>
              {[...items].sort((a, b) => a.order - b.order).map((item, i) => {
                const key = String(item.id);
                const self = skillValues[key];
                const fin = finalScores[key];
                const target = targetScores[key];
                return (
                  <TableRow key={item.id} hover>
                    <TableCell>
                      {i + 1}. {item.name}
                      {item.level_descriptors?.length === 5 && (
                        <SkillLevelGuide name={item.name} descriptors={item.level_descriptors} kind={kind} color={color} score={self} />
                      )}
                      {item.description && (
                        <Typography variant="caption" color="text.secondary" sx={{ display: "block", lineHeight: 1.3, mt: 0.25, whiteSpace: "pre-line" }}>
                          {item.description}
                        </Typography>
                      )}
                      {skillScoreLabel(t, kind, self) && (
                        <Typography variant="caption" sx={{ display: "block", color, fontWeight: 500, fontSize: 11.5, mt: 0.25 }}>
                          {fmtNum(Number(self))} — {skillScoreLabel(t, kind, self, true)}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell align="center">
                      {editable ? (
                        <DecimalField
                          value={self ?? ""}
                          onChange={(v) => {
                            clear();
                            setSkillValues((prev) => ({ ...prev, [key]: v }));
                          }}
                          error={issues.some((x) => x.field === `skill:${item.id}`) || outOfRange(self, 1, 5)}
                          width={54}
                          decimals={1}
                          ariaLabel={item.name}
                        />
                      ) : typeof self === "number" ? (
                        <strong>{fmtNum(self)}</strong>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell align="center">{target === undefined ? "—" : fmtNum(target)}</TableCell>
                    {hasFinal && <TableCell align="center">{fin === undefined ? "—" : <strong>{fmtNum(fin)}</strong>}</TableCell>}
                    {hasFinal && (
                      <TableCell align="center">
                        <Gap value={fin !== undefined && typeof self === "number" ? fin - self : null} />
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>
    );
  }

  const status = record?.submitted_at
    ? { label: t("selfAssessment.submitted", { date: dateFmt(record.submitted_at) }), color: "success" as const }
    : record
      ? { label: t("selfAssessment.draft"), color: "warning" as const }
      : { label: t("selfAssessment.notStarted"), color: "default" as const };

  return (
    <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">
        {ownSheet ? t("selfAssessment.subtitle") : t("selfAssessment.subtitleManager")}
      </Typography>

      {/* Qui, quand — comme le formulaire du manager */}
      <Paper elevation={0} sx={{ p: 2.5, border: "1px solid", borderColor: "divider" }}>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={2} alignItems={{ sm: "center" }} flexWrap="wrap" useFlexGap>
          <TextField select size="small" label={t("dashboard.manager.member")} value={personId} onChange={(e) => setPersonId(Number(e.target.value))} sx={{ minWidth: 260 }}>
            {canSelf && me && <MenuItem value={me.id}>{t("selfAssessment.myself", { name: me.full_name })}</MenuItem>}
            {others.map((p) => (
              <MenuItem key={p.id} value={p.id}>{p.full_name}{p.position ? ` — ${p.position}` : ""}</MenuItem>
            ))}
          </TextField>
          <TextField select size="small" label={t("evaluationCampaigns.selectCampaign")} value={campaignId} onChange={(e) => setCampaignId(Number(e.target.value))} sx={{ minWidth: 240 }}>
            {sortedCampaigns.map((c) => (
              <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>
            ))}
          </TextField>
          {person && campaign && (
            <>
              <Chip label={status.label} color={status.color} variant="outlined" sx={{ fontWeight: 600 }} />
              <Chip label={hasFinal ? t("selfAssessment.finalReady") : t("selfAssessment.finalPending")} variant="outlined" color={hasFinal ? "success" : "default"} />
            </>
          )}
          <Box sx={{ flexGrow: 1 }} />
          {person && (
            <Avatar src={person.avatar ?? undefined} sx={{ width: 64, height: 64, fontSize: 24, bgcolor: "primary.main" }}>
              {person.full_name.charAt(0).toUpperCase()}
            </Avatar>
          )}
        </Stack>
      </Paper>

      {loadError && <Alert severity="error">{t("common.loadError")}</Alert>}
      <PerformanceScaleLegend />

      {person && campaign && !loading && (
        <>
          {ownSheet && record?.submitted_at && (
            <Alert
              severity="info"
              action={!campaign.is_closed && (
                <Button color="inherit" size="small" onClick={onReopen} disabled={saving}>{t("selfAssessment.reopen")}</Button>
              )}
            >
              {t("selfAssessment.locked")}
            </Alert>
          )}
          {ownSheet && !record?.submitted_at && campaign.is_closed && <Alert severity="warning">{t("selfAssessment.closed")}</Alert>}
          {!ownSheet && !record && <Alert severity="info">{t("selfAssessment.none")}</Alert>}

          {/* Objectifs globaux + aperçu Altitude — comme le formulaire du manager */}
          <Paper elevation={0} sx={{ p: 2.5, border: "1px solid", borderColor: "divider" }}>
            <Stack direction={{ xs: "column", md: "row" }} spacing={3} alignItems={{ md: "center" }}>
              <Stack direction="row" spacing={2}>
                {([["business", t("evaluationForm.businessScore"), businessScore, setBusinessScore], ["people", t("evaluationForm.peopleScore"), peopleScore, setPeopleScore]] as const).map(([field, label, value, setter]) =>
                  editable ? (
                    <DecimalField key={field} label={label} value={value}
                      onChange={(v) => { clear(); setter(v); }}
                      error={issues.some((x) => x.field === field) || outOfRange(value, 0, 200)}
                      sx={{ maxWidth: 200 }} />
                  ) : (
                    <Box key={field}>
                      <Typography variant="caption" color="text.secondary">{label}</Typography>
                      <Typography variant="h6" fontWeight={700}>{value === "" ? "—" : `${fmtNum(value)} %`}</Typography>
                    </Box>
                  )
                )}
              </Stack>
              <Box sx={{ flexGrow: 1 }} />
              {selfAltitude !== null && (
                <Stack direction="row" spacing={1.5} alignItems="center">
                  <Box sx={{ textAlign: "right" }}>
                    <Typography variant="caption" color="text.secondary">{t("dashboard.manager.altitude")}</Typography>
                    <Typography variant="h5" fontWeight={700} sx={{ color: performanceColors[ratingForAltitude(selfAltitude)], lineHeight: 1 }}>{fmtNum(selfAltitude)}%</Typography>
                  </Box>
                  <Chip label={t(`common.performance.${ratingForAltitude(selfAltitude)}`)}
                    sx={{ bgcolor: performanceColors[ratingForAltitude(selfAltitude)] + "22", color: performanceColors[ratingForAltitude(selfAltitude)], fontWeight: 600 }} />
                </Stack>
              )}
              {hasFinal && evaluation && (
                <Box sx={{ textAlign: "right", pl: 2, borderLeft: "1px solid", borderColor: "divider" }}>
                  <Typography variant="caption" color="text.secondary">{t("selfAssessment.colFinal")}</Typography>
                  <Typography variant="h5" fontWeight={700} sx={{ color: performanceColors[ratingForAltitude(Number(evaluation.altitude_percentage))], lineHeight: 1 }}>
                    {fmtNum(Number(evaluation.altitude_percentage))}%
                  </Typography>
                </Box>
              )}
            </Stack>
          </Paper>

          {hardItems.length + softItems.length === 0 ? (
            <Alert severity="warning">{t("selfAssessment.noMatrix")}</Alert>
          ) : (
            <Stack direction={{ xs: "column", lg: "row" }} spacing={2} alignItems="flex-start">
              {hardItems.length > 0 && skillCard(hardItems, HARD_SKILLS_COLOR, t("evaluationForm.aptitudes"), "HSI", "hard")}
              {softItems.length > 0 && skillCard(softItems, SOFT_SKILLS_COLOR, t("evaluationForm.attitudes"), "SSI", "soft")}
            </Stack>
          )}

          {editable ? (
            <TextField
              label={t("selfAssessment.comment")}
              value={comment}
              onChange={(e) => {
                clear();
                setComment(e.target.value);
              }}
              error={issues.some((x) => x.field === "comment")}
              helperText={`${comment.length} / 4000`}
              multiline
              minRows={3}
              fullWidth
            />
          ) : (
            record?.comment && (
              <Paper elevation={0} sx={{ p: 2, border: "1px solid", borderColor: "divider" }}>
                <Typography variant="caption" fontWeight={700}>{ownSheet ? t("selfAssessment.comment") : t("selfAssessment.commentOther")}</Typography>
                <Typography variant="body2" sx={{ whiteSpace: "pre-line" }}>{record.comment}</Typography>
              </Paper>
            )
          )}

          <ValidationSummary issues={issues} onClose={clear} />
          {message && <Alert severity={message.severity}>{message.text}</Alert>}

          {editable && (
            <Stack direction="row" spacing={1.5} justifyContent="flex-end">
              <Button variant="outlined" onClick={onSave} disabled={saving}>{t("selfAssessment.save")}</Button>
              <Button variant="contained" onClick={() => validate(true) && setConfirmOpen(true)} disabled={saving}>{t("selfAssessment.submit")}</Button>
            </Stack>
          )}
        </>
      )}

      <Dialog open={confirmOpen} onClose={() => setConfirmOpen(false)}>
        <DialogTitle>{t("selfAssessment.submitConfirmTitle")}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">{t("selfAssessment.submitConfirm")}</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmOpen(false)}>{t("common.cancel")}</Button>
          <Button variant="contained" onClick={onSubmit}>{t("selfAssessment.submit")}</Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
