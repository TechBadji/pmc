import PictureAsPdfOutlinedIcon from "@mui/icons-material/PictureAsPdfOutlined";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { apiClient } from "@/api/client";
import { useAppSelector } from "@/app/hooks";
import type { Department, EvaluationCampaign, Paginated, PerformanceRating, UserRecord } from "@/api/types";

const RATING_ORDER: PerformanceRating[] = ["OUTSTANDING", "GOOD", "AVERAGE", "LOW", "VERY_LOW"];

export type ReportKind = "cohesion" | "relational" | "psi" | "enps" | "strengths" | "team_id" | "id3a" | "ninebox" | "tpd" | "person_id";

type Scope = "org" | "group" | "team" | "person";
export type Group = "leadership" | "directors" | "service_heads" | "committee";
/** Périmètres acceptés par chaque rapport — mêmes règles que le serveur
 * (`report_views.KINDS`). Les rapports fondés sur des avis anonymes ne
 * descendent pas à la personne. */
const SCOPES: Record<ReportKind, Scope[]> = {
  cohesion: ["org", "team"],
  relational: ["org", "group", "team"],
  psi: ["org", "team"],
  enps: ["org", "team"],
  strengths: ["org", "group", "team"],
  team_id: ["team"],
  id3a: ["org", "group", "team", "person"],
  ninebox: ["org", "group", "team", "person"],
  tpd: ["org", "group", "team", "person"],
  person_id: ["person"],
};
const GROUPS: Group[] = ["leadership", "directors", "service_heads", "committee"];
interface ReportJob {
  id: number;
  status: "PENDING" | "READY" | "FAILED";
  filename: string;
  error: string;
  ai_written: boolean;
}
const ORGANISATION = "org";
const PERSON = "person";
/** Valeur du sélecteur de périmètre : "org", "person", "g:<groupe>" ou l'id d'une direction. */
type Perimeter = typeof ORGANISATION | typeof PERSON | `g:${Group}` | number | "";

/**
 * Bouton « Générer un rapport » commun à toutes les rubriques : chaque page
 * passe la liste des rapports qui la concernent (`kinds`), et le serveur
 * (`/api/reports/pdf/`) applique les mêmes droits que l'écran. Le composant
 * charge lui-même campagnes, directions et personnes à l'ouverture.
 */
export default function ReportButton({
  kinds,
  defaultKind,
  defaultTeam = "",
  defaultCampaign = "",
  defaultSubject = "",
  cohesionAnalysis = "",
  pageSummary,
  pageFilters,
  defaultGroup,
  defaultDate,
  extraParams,
  defaultCompare = "",
  defaultRatings = [],
}: {
  kinds: ReportKind[];
  defaultKind?: ReportKind;
  defaultTeam?: number | "";
  defaultCampaign?: number | "";
  defaultSubject?: number | "";
  /** Fiche de cohésion affichée à l'écran : le rapport de cohésion en reprend les indices
   * tant que l'équipe et la campagne du dialogue restent celles de la page. */
  cohesionAnalysis?: number | "";
  /** Rappel des filtres et indices de la page pour un type de rapport, affiché dans le dialogue. */
  pageSummary?: { kind: ReportKind; text: string };
  /** Rappel des filtres de la page, valable pour tous les rapports proposés. */
  pageFilters?: string;
  /** Groupe choisi dans la page (équipe dirigeante, directeurs…), pour le dirigeant. */
  defaultGroup?: Group;
  /** Date de la planche consultée : la campagne qui la contient est présélectionnée. */
  defaultDate?: string;
  /** Filtres supplémentaires de la page selon le rapport (paliers, comparaison, planche…),
   * envoyés tant que le périmètre et la campagne restent ceux de la page. */
  extraParams?: (kind: ReportKind) => Record<string, string | number | undefined>;
  /** Période de comparaison choisie dans la page (ID-3A, 9 Box : « comparer avec » ;
   * ID-TPD : départ de la trajectoire). Modifiable dans le dialogue et toujours envoyée. */
  defaultCompare?: number | "";
  /** Paliers de performance retenus dans la page (rapports de talents) : modifiables
   * dans le dialogue et toujours envoyés ; vide = tous les paliers. */
  defaultRatings?: PerformanceRating[];
}) {
  const { t } = useTranslation();
  const user = useAppSelector((s) => s.auth.user);
  const isCompanyAdmin = user?.role === "COMPANY_ADMIN";
  const isMember = user?.role === "MEMBER";
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<ReportKind>(defaultKind ?? kinds[0]);
  const [campaigns, setCampaigns] = useState<EvaluationCampaign[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [people, setPeople] = useState<UserRecord[]>([]);
  const [perimeter, setPerimeter] = useState<Perimeter>("");
  const [subject, setSubject] = useState<number | "">("");
  const [campaignId, setCampaignId] = useState<number | "">("");
  const [compareId, setCompareId] = useState<number | "">("");
  const [compareNotice, setCompareNotice] = useState<string | null>(null);
  const [ratings, setRatings] = useState<PerformanceRating[]>([]);
  // Périmètre et campagne tels que repris de la page : tant qu'ils ne changent pas, les filtres de la page s'appliquent.
  const [pageCampaign, setPageCampaign] = useState<number | "">("");
  const [pagePerimeter, setPagePerimeter] = useState<Perimeter | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function openDialog() {
    setError(null);
    setDone(null);
    const startKind = defaultKind && kinds.includes(defaultKind) ? defaultKind : kinds[0];
    setKind(startKind);
    setOpen(true);
    const [c, d, p] = await Promise.all([
      apiClient.get<Paginated<EvaluationCampaign>>("/evaluation-campaigns/", { params: { page_size: 500 }, silent: true }).catch(() => null),
      isMember ? null : apiClient.get<Paginated<Department>>("/departments/", { params: { page_size: 500 }, silent: true }).catch(() => null),
      isMember || !kinds.some((k) => SCOPES[k].includes("person")) ? null : apiClient.get<Paginated<UserRecord>>("/users/", { params: { page_size: 500 }, silent: true }).catch(() => null),
    ]);
    const sorted = [...(c?.data.results ?? [])].sort((a, b) => b.start_date.localeCompare(a.start_date));
    const depts = d?.data.results ?? [];
    setCampaigns(sorted);
    setDepartments(depts);
    setPeople([...(p?.data.results ?? [])].sort((a, b) => (a.full_name ?? "").localeCompare(b.full_name ?? "")));
    const byDate = defaultDate
      ? sorted.find((x) => x.start_date <= defaultDate && defaultDate <= (x.effective_end_date || x.end_date))
      : undefined;
    const startCampaign = defaultCampaign !== "" ? defaultCampaign : byDate?.id ?? sorted[0]?.id ?? "";
    setCampaignId(startCampaign);
    setPageCampaign(startCampaign);
    setCompareId(defaultCompare !== "" && defaultCompare !== startCampaign ? defaultCompare : "");
    setCompareNotice(null);
    setRatings(defaultRatings);
    const ownTeam = depts.find((x) => x.manager === user?.id)?.id ?? depts[0]?.id ?? "";
    let startPerimeter = initialPerimeter(startKind, defaultTeam !== "" ? defaultTeam : ownTeam, depts);
    setSubject(defaultSubject !== "" ? defaultSubject : isMember ? user?.id ?? "" : "");
    // Une personne choisie dans la page : le rapport porte sur elle quand il le permet ; sinon le groupe choisi.
    if (defaultSubject !== "" && SCOPES[startKind].includes("person")) startPerimeter = PERSON;
    else if (defaultGroup && isCompanyAdmin && SCOPES[startKind].includes("group")) startPerimeter = `g:${defaultGroup}`;
    setPerimeter(startPerimeter);
    setPagePerimeter(startPerimeter);
  }

  function initialPerimeter(k: ReportKind, team: number | "", depts: Department[]): Perimeter {
    const scopes = SCOPES[k];
    if (scopes.length === 1 && scopes[0] === "person") return PERSON;
    // Pour le dirigeant, sa propre équipe (présélectionnée par la page) n'est pas un choix : l'organisation l'est.
    const ownTeam = depts.find((d) => d.id === team)?.manager === user?.id;
    if (team !== "" && scopes.includes("team") && !(isCompanyAdmin && ownTeam && scopes.includes("org"))) return team;
    if (isCompanyAdmin && scopes.includes("org")) return ORGANISATION;
    return scopes.includes("team") ? depts[0]?.id ?? "" : PERSON;
  }

  /** Le périmètre choisi reste s'il convient au nouveau rapport ; sinon on prend le premier qui convient. */
  function changeKind(next: ReportKind) {
    setKind(next);
    const scopes = SCOPES[next];
    const current: Scope | null =
      perimeter === ORGANISATION ? "org" : perimeter === PERSON ? "person" : typeof perimeter === "number" ? "team" : perimeter ? "group" : null;
    // Le comité n'existe que pour la Dynamique relationnelle.
    const committeeLost = perimeter === "g:committee" && next !== "relational";
    if (!current || !scopes.includes(current) || committeeLost) setPerimeter(initialPerimeter(next, typeof perimeter === "number" ? perimeter : "", departments));
  }

  /** Directions puis leurs services, en retrait. */
  const orderedDepartments = [...departments.filter((d) => d.parent === null)]
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((d) => [d, ...departments.filter((x) => x.parent === d.id).sort((a, b) => a.name.localeCompare(b.name))]);
  const orphanServices = departments.filter((d) => d.parent !== null && !departments.some((x) => x.id === d.parent));
  const hasServices = departments.some((d) => d.parent !== null);

  /** La comparaison ne vaut que pour l'ID-3A, le 9 Box et l'ID-TPD ; l'ID-3A se compare
   *  dans les deux sens, les autres seulement avec une campagne antérieure. */
  const comparable = kind === "id3a" || kind === "ninebox" || kind === "tpd";
  const selectedCampaign = campaigns.find((c) => c.id === campaignId);
  const compareChoices = campaigns.filter(
    (c) => c.id !== campaignId && (kind === "id3a" || !selectedCampaign || c.start_date < selectedCampaign.start_date)
  );
  const compareValid = compareId !== "" && compareChoices.some((c) => c.id === compareId);

  function changeCampaign(next: number) {
    setCampaignId(next);
    const nextStart = campaigns.find((c) => c.id === next)?.start_date;
    const old = campaigns.find((c) => c.id === compareId);
    if (old && (old.id === next || (kind !== "id3a" && nextStart && old.start_date >= nextStart))) {
      setCompareId("");
      setCompareNotice(t("reports.compareReset", { name: old.name }));
    } else setCompareNotice(null);
  }

  /** Rappel tenu à jour : la campagne et la comparaison réellement choisies, puis les autres filtres de la page. */
  const liveRecall = [
    selectedCampaign ? `${t("reports.filter.campaign")} : ${selectedCampaign.name}` : "",
    comparable && compareValid ? `${t(kind === "tpd" ? "reports.since" : "reports.compareWith")} : ${campaigns.find((c) => c.id === compareId)?.name}` : "",
    perimeter === PERSON && subject !== "" ? `${t("reports.filter.person")} : ${people.find((p) => p.id === subject)?.full_name ?? "—"}` : "",
    comparable && ratings.length ? `${t("reports.ratings")} : ${RATING_ORDER.filter((r) => ratings.includes(r)).map((r) => t(`common.performance.${r}`)).join(", ")}` : "",
    pageFilters ?? "",
  ].filter(Boolean).join(" · ");

  async function generate() {
    setError(null);
    const bySubject = perimeter === PERSON;
    if (campaignId === "") return setError(t("reports.pickCampaign"));
    if (bySubject && subject === "" && !isMember) return setError(t("reports.pickPerson"));
    if (perimeter === "") return setError(t("reports.pickTeam"));
    setBusy(true);
    try {
      const target = bySubject
        ? subject === ""
          ? {}
          : { subject }
        : perimeter === ORGANISATION
          ? {}
          : typeof perimeter === "string"
            ? { group: perimeter.slice(2) }
            : { team: perimeter };
      // Production en arrière-plan : la rédaction de la synthèse par Claude prend une à deux minutes.
      const samePage = campaignId === pageCampaign && (pagePerimeter === null || perimeter === pagePerimeter);
      const extra = samePage && extraParams ? extraParams(kind) : {};
      // La période de comparaison est un champ du dialogue : envoyée quel que soit le périmètre.
      const compareParam = {
        ...(comparable && compareValid ? (kind === "tpd" ? { since: compareId } : { compare: compareId }) : {}),
        ...(comparable && ratings.length ? { ratings: ratings.join(",") } : {}),
      };
      const useSheet = kind === "cohesion" && cohesionAnalysis !== "" && perimeter === defaultTeam && campaignId === defaultCampaign;
      const started = await apiClient.post<ReportJob>(
        "/reports/jobs/",
        { campaign: campaignId, kind, ...target, ...(useSheet ? { analysis: cohesionAnalysis } : {}), ...extra, ...compareParam },
        { silent: true }
      );
      let job = started.data;
      const deadline = Date.now() + 6 * 60 * 1000;
      while (job.status === "PENDING" && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        job = (await apiClient.get<ReportJob>(`/reports/jobs/${job.id}/`, { silent: true })).data;
      }
      if (job.status !== "READY") {
        setError(job.error || t("reports.failed"));
        return;
      }
      const r = await apiClient.get(`/reports/jobs/${job.id}/download/`, { responseType: "blob", silent: true });
      const filename = job.filename || "rapport.pdf";
      const url = window.URL.createObjectURL(new Blob([r.data], { type: "application/pdf" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      setDone(filename);
      setOpen(false);
    } catch (err: any) {
      // La réponse d'erreur arrive elle aussi sous forme de fichier : on la relit pour en donner le motif.
      let detail = "";
      try {
        const raw = err?.response?.data;
        const body = raw instanceof Blob ? JSON.parse(await raw.text()) : raw ?? {};
        detail = Object.entries(body)
          .filter(([key]) => key !== "code")
          .map(([, value]) => value)
          .flat()
          .join(" ");
      } catch {
        detail = "";
      }
      setError(detail || t("reports.failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="contained" startIcon={<PictureAsPdfOutlinedIcon />} onClick={openDialog} sx={{ height: 40, whiteSpace: "nowrap" }}>
        {t("reports.open")}
      </Button>
      {done && (
        <Alert severity="success" onClose={() => setDone(null)} sx={{ width: "100%" }}>
          {t("reports.done", { file: done })}
        </Alert>
      )}
      <Dialog open={open} onClose={() => !busy && setOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle sx={{ fontWeight: 800 }}>{t("reports.title")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 0.5 }}>
            <Typography variant="body2" color="text.secondary">
              {t("reports.intro")}
            </Typography>
            {liveRecall && !(pageSummary && kind === pageSummary.kind) && (
              <Alert severity="info" icon={false}>
                <Typography variant="body2" fontWeight={700}>{t("reports.pageFilters")}</Typography>
                <Typography variant="body2">{liveRecall}</Typography>
              </Alert>
            )}
            {pageSummary && kind === pageSummary.kind && perimeter === defaultTeam && campaignId === defaultCampaign && (
              <Alert severity="info" icon={false}>
                <Typography variant="body2" fontWeight={700}>{t("reports.cohesionFilters")}</Typography>
                <Typography variant="body2">{pageSummary.text}</Typography>
              </Alert>
            )}
            {kinds.length > 1 && (
              <RadioGroup value={kind} onChange={(e) => changeKind(e.target.value as ReportKind)}>
                {kinds.map((k) => (
                  <FormControlLabel
                    key={k}
                    value={k}
                    control={<Radio />}
                    label={
                      <Box sx={{ py: 0.5 }}>
                        <Typography fontWeight={700}>{t(`reports.kind.${k}`)}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          {t(`reports.hint.${k}`)}
                        </Typography>
                      </Box>
                    }
                  />
                ))}
              </RadioGroup>
            )}
            {kinds.length === 1 && (
              <Box>
                <Typography fontWeight={700}>{t(`reports.kind.${kind}`)}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {t(`reports.hint.${kind}`)}
                </Typography>
              </Box>
            )}
            {!(kind === "person_id" && isMember) && SCOPES[kind].join() !== "person" && (
              <TextField
                select
                size="small"
                label={t("reports.perimeter")}
                value={perimeter}
                onChange={(e) => {
                  const v = e.target.value as string | number;
                  setPerimeter(v === ORGANISATION || v === PERSON || (typeof v === "string" && v.startsWith("g:")) ? (v as Perimeter) : Number(v));
                }}
              >
                {isCompanyAdmin && SCOPES[kind].includes("org") && (
                  <MenuItem value={ORGANISATION}>
                    {/* Dynamique relationnelle : mêmes libellés que le filtre Équipe de la page. */}
                    {kind === "relational" ? user?.company_name ?? "" : t("reports.organisation", { company: user?.company_name ?? "" })}
                  </MenuItem>
                )}
                {isCompanyAdmin &&
                  SCOPES[kind].includes("group") &&
                  // Dynamique relationnelle : la planche « Tous les directeurs » et le comité, comme à l'écran.
                  GROUPS.filter((g) => (g !== "service_heads" || hasServices) && (kind === "relational" ? g === "directors" || g === "committee" : g !== "committee")).map((g) => (
                    <MenuItem key={g} value={`g:${g}`}>
                      {/* Comité : regards croisés du comité de direction (onglet « Comité » de la page). */}
                      {g === "committee" ? t("committee.scopeCommittee", { company: user?.company_name ?? "" }) : t(`reports.group.${g}`)}
                    </MenuItem>
                  ))}
                {SCOPES[kind].includes("team") &&
                  [...orderedDepartments, ...orphanServices].map((d) => (
                    <MenuItem key={d.id} value={d.id} sx={d.parent !== null ? { pl: 4, fontSize: 14 } : undefined}>
                      {d.manager === user?.id && isCompanyAdmin && kind !== "relational" ? t("reports.ownTeam", { name: d.name }) : d.name}
                    </MenuItem>
                  ))}
                {SCOPES[kind].includes("person") && <MenuItem value={PERSON}>{t("reports.onePerson")}</MenuItem>}
              </TextField>
            )}
            {perimeter === PERSON && !isMember && (
              <TextField select size="small" label={t("reports.person")} value={subject} onChange={(e) => setSubject(Number(e.target.value))}>
                {people.map((p) => (
                  <MenuItem key={p.id} value={p.id}>
                    {p.full_name}
                    {p.position ? ` — ${p.position}` : ""}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <TextField select size="small" label={t("reports.campaign")} value={campaignId} onChange={(e) => changeCampaign(Number(e.target.value))}>
              {campaigns.map((c) => (
                <MenuItem key={c.id} value={c.id}>
                  {c.name}
                </MenuItem>
              ))}
            </TextField>
            {comparable && (
              <TextField
                select
                size="small"
                label={t(kind === "tpd" ? "reports.since" : "reports.compareWith")}
                value={compareValid ? compareId : ""}
                onChange={(e) => {
                  setCompareNotice(null);
                  setCompareId(e.target.value === "" ? "" : Number(e.target.value));
                }}
                helperText={compareNotice ?? undefined}
                SelectProps={{ displayEmpty: true }}
                InputLabelProps={{ shrink: true }}
              >
                <MenuItem value="">{t("reports.noCompare")}</MenuItem>
                {compareChoices.map((c) => (
                  <MenuItem key={c.id} value={c.id}>
                    {c.name}
                  </MenuItem>
                ))}
              </TextField>
            )}
            {comparable && (
              <TextField
                select
                size="small"
                label={t("reports.ratings")}
                value={ratings}
                onChange={(e) => {
                  const v = e.target.value as unknown as PerformanceRating[] | string;
                  setRatings(typeof v === "string" ? (v.split(",") as PerformanceRating[]) : v);
                }}
                SelectProps={{
                  multiple: true,
                  displayEmpty: true,
                  renderValue: (sel) =>
                    (sel as PerformanceRating[]).length
                      ? RATING_ORDER.filter((r) => (sel as PerformanceRating[]).includes(r)).map((r) => t(`common.performance.${r}`)).join(", ")
                      : t("reports.allRatings"),
                }}
                InputLabelProps={{ shrink: true }}
              >
                {RATING_ORDER.map((r) => (
                  <MenuItem key={r} value={r}>
                    <Checkbox size="small" checked={ratings.includes(r)} sx={{ p: 0.5, mr: 1 }} />
                    {t(`common.performance.${r}`)}
                  </MenuItem>
                ))}
              </TextField>
            )}
            {busy && (
              <Alert severity="info" icon={<CircularProgress size={18} />}>
                {t("reports.writing")}
              </Alert>
            )}
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setOpen(false)} disabled={busy}>
            {t("reports.cancel")}
          </Button>
          <Button variant="contained" onClick={generate} disabled={busy} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <PictureAsPdfOutlinedIcon />}>
            {t(busy ? "reports.busy" : "reports.generate")}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
