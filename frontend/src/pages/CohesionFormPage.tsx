import AddOutlinedIcon from "@mui/icons-material/AddOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import {
  Alert,
  ToggleButton,
  ToggleButtonGroup,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  LinearProgress,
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
import PageHeader from "@/components/layout/PageHeader";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { apiClient } from "@/api/client";
import { usePeerDirection } from "@/app/peerDirection";
import { DecimalField } from "@/components/inputs/DecimalField";
import { BoardPeriodBar } from "@/components/teamBoard/BoardPieces";
import TeamRelationshipBoard from "@/components/teamBoard/TeamRelationshipBoard";
import PsychologicalSafetyBoard from "@/components/teamBoard/PsychologicalSafetyBoard";
import EnpsBoard from "@/components/enps/EnpsBoard";
import LeadershipRelationsPanel from "@/components/teamBoard/LeadershipRelationsPanel";
import CohesionOpinionBoard from "@/components/teamBoard/CohesionOpinionBoard";
import CohesionSurveyPage from "@/pages/CohesionSurveyPage";
import { useDisplayScope } from "@/utils/displayScope";
import TeamStrengthsBoard from "@/components/teamBoard/TeamStrengthsBoard";
import { today as boardToday, useTeamBoard } from "@/features/teamBoard";
import { useAppSelector } from "@/app/hooks";
import type {
  ActionPlan,
  CohesionAggregate,
  CohesionDirectionResult,
  Department,
  EvaluationCampaign,
  Paginated,
  TeamCohesionAnalysis,
  TeamRelationship,
  UserRecord,
} from "@/api/types";
import { cohesionColor } from "@/theme";
import { useCohesionCriteria } from "@/utils/cohesionCriteria";
import ValidationSummary from "@/components/feedback/ValidationSummary";
import ReportButton from "@/components/reports/ReportButton";
import { isBlank, isRealDate, toNumber, useIssues } from "@/utils/validation";

type PlanStatus = ActionPlan["status"];
const PLAN_STATUSES: PlanStatus[] = ["TODO", "IN_PROGRESS", "DONE"];
// Statuts : gris "à faire", bleu "en cours", vert "terminé" — repris de la
// page Plans d'action pour que le même statut se lise pareil partout.
const STATUS_COLOR: Record<PlanStatus, string> = {
  TODO: "#898781",
  IN_PROGRESS: "#2E8FCB",
  DONE: "#2E7D32",
};

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

const ICE_COLOR = "#2E8FCB";
const OCE_COLOR = "#eb6834";
const TIERS = [1, 2, 3, 4, 5];
/** Bleu clair du bandeau titre et de la colonne "Critères de cohésion" — les
 * entêtes de paliers, eux, gardent la couleur du barème 1-5. */
// Cases à fond clair imposé : leur texte doit l'être aussi, sinon il hérite du
// thème et vire au blanc sur fond crème en mode sombre.
const LIGHT_CELL_TEXT = "#20242e";
const HEADER_BLUE = "#dbe4ee";
const HEADER_TEXT = "#243747";

interface CriterionRow {
  criterion: string;
  /** `null` tant que personne n'a noté ce critère. Le défaut était 3, ce qui
   *  affichait dix pastilles « Moyen » présélectionnées sur une fiche vierge :
   *  l'écran donnait à lire une évaluation là où il n'y en avait aucune. */
  score: number | null;
  objective_score: number | null;
  achieved_score: number | null;
}

function sixMonthsFromNow(): string {
  const d = new Date();
  d.setMonth(d.getMonth() + 6);
  return d.toISOString().slice(0, 10);
}

const TIER_LABELS = ["cohesion.legend.1", "cohesion.legend.2", "cohesion.legend.3", "cohesion.legend.4", "cohesion.legend.5"];

/** Encadré valeur (ICE/OCE/Réalisé) — reprend le style "case Excel" de la
 * fiche ID-PMC de référence : boîte bordée avec la valeur en grand. */
function ValueBox({ label, value, bg, suffix, hint }: { label: string; value: number | string | null; bg?: string; suffix?: string; hint?: string }) {
  return (
    <Stack direction="row" spacing={1} alignItems="center">
      <Box>
        <Typography variant="subtitle2" fontWeight={700} lineHeight={1.2}>
          {label}
        </Typography>
        {hint && <Typography sx={{ fontSize: 10.5, color: "text.secondary", lineHeight: 1.2, maxWidth: 130 }}>{hint}</Typography>}
      </Box>
      <Box
        sx={{
          minWidth: 64,
          px: 1.5,
          py: 0.5,
          border: "1px solid",
          borderColor: "divider",
          borderRadius: 1,
          bgcolor: bg ?? "background.paper",
          textAlign: "center",
        }}
      >
        <Typography variant="h6" fontWeight={700}>
          {value !== null ? `${typeof value === "number" ? value.toFixed(1) : value}${suffix ?? ""}` : "—"}
        </Typography>
      </Box>
    </Stack>
  );
}

/** Pastille ovale sélectionnable — une par palier (1 à 5), colorée quand
 * sélectionnée ; sinon blanche avec un léger pourtour gris, comme la case
 * TOTAL — reprend les boutons de la fiche Excel ID-PMC. */
function ScoreOval({
  selected,
  majority,
  color,
  onClick,
  ariaLabel,
}: {
  selected: boolean;
  /** Palier que les collaborateurs ont le plus choisi. Marqué d'un pourtour
   *  épais plutôt que d'un aplat : sur la fiche d'une direction, l'aplat est
   *  déjà pris par la note de l'encadrant, et confondre les deux ferait lire
   *  un avis d'équipe comme une saisie. */
  majority?: boolean;
  color: string;
  onClick: () => void;
  ariaLabel: string;
}) {
  const filled = selected || (majority && !selected);
  return (
    <Box
      component="button"
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      aria-pressed={selected}
      sx={{
        width: 40,
        height: 24,
        borderRadius: 12,
        border: majority ? "3px solid" : "1px solid",
        borderColor: selected || majority ? color : "divider",
        cursor: "pointer",
        bgcolor: filled ? color : "background.paper",
        opacity: majority && !selected ? 0.85 : 1,
        transition: "background-color 0.15s",
        "&:hover": { bgcolor: filled ? color : "action.hover" },
      }}
    />
  );
}

/** Option du sélecteur d'équipe : le CEO et ses directeurs, considérés comme
 *  une équipe à part entière. Le comité de direction porte le stockage — c'est
 *  le département dont le CEO est le manager — mais sa composition affichée est
 *  calculée : le CEO, puis ceux qui dirigent une direction. */
const DIRECTORS_TEAM = "__directors__";
/** L'entreprise entière, jugée par tous ses collaborateurs. Ce n'est pas la
 *  moyenne de ses directions : on peut trouver sa propre direction soudée et
 *  l'organisation cloisonnée, et c'est cette lecture-là que l'option ouvre. */
const ORGANISATION = "__organisation__";

export default function CohesionFormPage() {
  const { t } = useTranslation();
  const { user } = useAppSelector((s) => s.auth);
  const isCompanyAdmin = user?.role === "COMPANY_ADMIN";
  const scope = useDisplayScope();
  const { readOnly: peerReadOnly } = usePeerDirection();

  const [departments, setDepartments] = useState<Department[]>([]);
  const [teamId, setTeamId] = useState<number | "">("");
  // Trois lectures d'une même équipe, dans l'ordre où elles se travaillent :
  // la cohésion mesurée, la dynamique relationnelle qui l'explique, puis les
  // forces et faiblesses qui s'en déduisent.
  const VIEW_KEYS = { cohesion: "cohesion.sheet", relationship: "cohesion.relationship", strengths: "cohesion.strengths", opinion: "cohesion.opinion", psi: "cohesion.psi", enps: "cohesion.enps" } as const;
  // La page s'ouvre sur la première vue que le périmètre affiché de l'entreprise laisse en place.
  const [view, setView] = useState<"cohesion" | "strengths" | "relationship" | "opinion" | "psi" | "enps">(
    () => {
      // Lien direct depuis le tableau de bord : /cohesion?view=psi, si la vue est affichée.
      const asked = new URLSearchParams(window.location.search).get("view") as keyof typeof VIEW_KEYS | null;
      if (asked && asked in VIEW_KEYS && !scope.viewHidden(VIEW_KEYS[asked])) return asked;
      return (["cohesion", "relationship", "strengths", "opinion", "psi", "enps"] as const).find((v) => !scope.viewHidden(VIEW_KEYS[v])) ?? "cohesion";
    }
  );
  const [aggregate, setAggregate] = useState<CohesionAggregate | null>(null);
  // Campagne et indices affichés par les vues PSI et eNPS (elles ont leur propre sélecteur de campagne).
  const [psiSelection, setPsiSelection] = useState<{ campaignId: number | ""; text: string } | null>(null);
  const [enpsSelection, setEnpsSelection] = useState<{ campaignId: number | ""; text: string } | null>(null);
  // La fiche se lit désormais par campagne : une campagne borne une période,
  // et tout avis déposé dans cette fenêtre lui appartient. Les collaborateurs
  // n'ont donc pas à répondre tous le même jour pour être comptés ensemble.
  const [campaigns, setCampaigns] = useState<EvaluationCampaign[]>([]);
  const [campaignId, setCampaignId] = useState<number | "">("");
  const [sheetOpinion, setSheetOpinion] = useState<CohesionDirectionResult | null>(null);
  const [orgView, setOrgView] = useState(false);
  // Un encadrant note sa propre équipe sur la fiche, et donne aussi — comme
  // tout collaborateur — son avis sur l'organisation entière. Le dirigeant,
  // lui, ne note pas l'organisation : il en lit le résultat.
  const [ownOrgOpinion, setOwnOrgOpinion] = useState(false);
  const [teamMembers, setTeamMembers] = useState<UserRecord[]>([]);
  // Vue « Tous les directeurs » : la planche reste celle du comité de
  // direction, seule sa composition change.
  const [directorsView, setDirectorsView] = useState(false);
  // Dynamique relationnelle : l'équipe du directeur, ou le comité de direction (directeurs entre eux et avec le CEO).
  const [relScope, setRelScope] = useState<"team" | "committee">("team");
  const [teamRelationships, setTeamRelationships] = useState<TeamRelationship[]>([]);
  const board = useTeamBoard(teamId);
  // La fiche d'une direction la nomme, pas l'entreprise ; "Tous les
  // directeurs" et l'organisation gardent l'entreprise (pas de nom fourni).
  const currentDepartmentName = departments.find((d) => d.id === teamId)?.name;
  const criteria = useCohesionCriteria(orgView || directorsView ? undefined : currentDepartmentName);
  const [rows, setRows] = useState<CriterionRow[]>(
    criteria.map((c) => ({ criterion: c, score: null, objective_score: null, achieved_score: null }))
  );
  const [history, setHistory] = useState<TeamCohesionAnalysis[]>([]);
  // Analyse consultée : "" = nouvelle saisie, sinon une analyse déjà enregistrée.
  const [viewedAnalysisId, setViewedAnalysisId] = useState<number | "">("");
  const [saved, setSaved] = useState(false);
  const [provisioning, setProvisioning] = useState(false);
  const [plans, setPlans] = useState<ActionPlan[]>([]);
  const [planDialog, setPlanDialog] = useState(false);
  // Une action a deux personnes : celle qui en répond et celle qu'elle vise.
  // Le champ libre « responsable » laissait les deux dans la même case, sans
  // qu'on sache jamais laquelle était nommée.
  const [planForm, setPlanForm] = useState({
    priority: "",
    objective: "",
    due_date: "",
    responsible: "",
    target_user: "" as number | "",
  });
  const [planToDelete, setPlanToDelete] = useState<ActionPlan | null>(null);
  const [planSaving, setPlanSaving] = useState(false);
  const sheetCheck = useIssues();
  const planCheck = useIssues();

  // Les avis agrégés : une seule requête, le serveur ayant déjà fait le calcul
  // et appliqué le seuil de publication.
  // Les avis agrégés, bornés à la campagne choisie. Sans cette borne, les avis
  // retenus étaient les derniers de chacun tandis que la note du directeur
  // était celle de sa fiche la plus récente : l'écart comparait alors deux
  // exercices distants de plusieurs mois, et affichait des écarts de deux
  // points qui ne voulaient rien dire.
  useEffect(() => {
    if (view !== "opinion" || campaignId === "") return;
    setAggregate(null);
    apiClient
      .get<CohesionAggregate>("/cohesion-responses/aggregate/", { params: { campaign: campaignId } })
      .then((r) => setAggregate(r.data))
      // Le refus est déjà expliqué par la notification : l'écran affiche simplement un résultat vide.
      .catch(() => setAggregate({ directions: [], company_score: null }));
  }, [view, campaignId]);

  useEffect(() => {
    apiClient
      .get<Paginated<EvaluationCampaign>>("/evaluation-campaigns/", { params: { page_size: 500 } })
      .then((r) => {
        const sorted = [...r.data.results].sort((a, b) => a.start_date.localeCompare(b.start_date));
        setCampaigns(sorted);
        if (sorted.length) setCampaignId((prev) => (prev === "" ? sorted[sorted.length - 1].id : prev));
      })
      .catch(() => undefined);
  }, []);

  // Avis des collaborateurs pour la direction et la campagne affichées : c'est
  // ce qui met, en face de la note de l'encadrant, ce que son équipe a répondu.
  useEffect(() => {
    if (campaignId === "" || (!orgView && teamId === "")) {
      setSheetOpinion(null);
      return;
    }
    apiClient
      .get<CohesionAggregate>("/cohesion-responses/aggregate/", {
        params: orgView ? { campaign: campaignId } : { team: teamId, campaign: campaignId },
      })
      .then((r) => setSheetOpinion(orgView ? r.data.organisation ?? null : r.data.directions[0] ?? null))
      .catch(() => setSheetOpinion(null));
  }, [teamId, campaignId, orgView]);

  // Changer de campagne, c'est changer d'exercice : on affiche la fiche que
  // l'encadrant a enregistrée dans cette fenêtre, ou une fiche vierge s'il n'y
  // en a pas encore.
  useEffect(() => {
    if (campaignId === "") return;
    const campaign = campaigns.find((c) => c.id === campaignId);
    if (!campaign) return;
    const inWindow = history.find(
      (h) => h.date >= campaign.start_date && h.date <= campaign.effective_end_date
    );
    showAnalysis(inWindow ? inWindow.id : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaignId, history, campaigns]);

  useEffect(() => {
    apiClient.get<Paginated<Department>>("/departments/", { params: { page_size: 500 } }).then((r) => {
      setDepartments(r.data.results);
      // L'encadrant arrive sur sa propre équipe, il n'en a qu'une. Le CEO,
      // lui, en a autant que de directions : en choisir une à sa place, c'était
      // lui présenter une fiche vide en lui laissant croire qu'elle était
      // renseignée. Il choisit.
      if (!isCompanyAdmin && r.data.results.length >= 1) {
        setTeamId(r.data.results[0].id);
      }
    }).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // Changer d'équipe repart d'une fiche vierge — sans ce reset, les scores
    // saisis (mais non enregistrés) pour l'équipe précédente restaient
    // affichés et risquaient d'être soumis par erreur pour la nouvelle équipe.
    setRows(criteria.map((c) => ({ criterion: c, score: null, objective_score: null, achieved_score: null })));
    setSaved(false);
    sheetCheck.clear();
    setViewedAnalysisId("");
    if (!teamId) {
      setHistory([]);
      setPlans([]);
      return;
    }
    apiClient
      .get<Paginated<TeamCohesionAnalysis>>("/cohesion-analyses/", { params: { team: teamId } })
      .then((r) => setHistory(r.data.results))
      .catch(() => undefined);
    apiClient
      .get<Paginated<ActionPlan>>("/action-plans/", { params: { team: teamId } })
      .then((r) => setPlans(r.data.results))
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamId]);

  /** Consultation d'une analyse antérieure : ses notes remplissent la grille,
   * en lecture seule — la fiche sert alors d'archive de la période choisie,
   * sans risque d'écraser une mesure passée. */
  function showAnalysis(id: number | "") {
    setViewedAnalysisId(id);
    setSaved(false);
    sheetCheck.clear();
    if (id === "") {
      setRows(criteria.map((c) => ({ criterion: c, score: null, objective_score: null, achieved_score: null })));
      return;
    }
    const analysis = history.find((h) => h.id === id);
    if (!analysis) return;
    setRows(
      criteria.map((criterion, index) => {
        // Rapprochement par texte, puis par rang. Le libellé d'un critère est
        // sa clé de stockage : le jour où il change — il nomme désormais
        // l'entreprise — les fiches déjà enregistrées cesseraient d'être
        // reconnues et se rouvriraient vierges. Le rang, lui, ne bouge pas.
        // Le numéro du critère passe avant tout : l'entreprise a pu réécrire
        // ses libellés depuis l'enregistrement de la fiche.
        const saved =
          analysis.criterion_scores.find((cs) => cs.criterion_index === index + 1) ??
          analysis.criterion_scores.find((cs) => cs.criterion === criterion) ??
          analysis.criterion_scores[index];
        return {
          criterion,
          score: saved ? Number(saved.score) : 3,
          objective_score: saved?.objective_score != null ? Number(saved.objective_score) : null,
          achieved_score: saved?.achieved_score != null ? Number(saved.achieved_score) : null,
        };
      })
    );
  }

  useEffect(() => {
    if (teamId === "") {
      setTeamMembers([]);
      setTeamRelationships([]);
      return;
    }
    if (directorsView) {
      // Un directeur n'est pas *membre* du comité : il appartient à sa propre
      // direction et n'est rattaché au CEO que par son responsable
      // hiérarchique. Lire les membres du département ne donnerait donc que
      // l'équipe rapprochée du CEO, jamais ses directeurs.
      //
      // Le critère retenu est ce rattachement hiérarchique. S'y ajoutent ceux
      // qui dirigent une direction, au cas où le lien n'aurait pas été saisi :
      // les deux conventions coexistent selon le paramétrage de l'entreprise,
      // et aucun directeur ne doit manquer à la planche.
      Promise.all([
        apiClient.get<Paginated<UserRecord>>("/users/", { params: { role: "MANAGER", page_size: 200 } }),
        apiClient.get<Paginated<UserRecord>>("/users/", { params: { role: "COMPANY_ADMIN", page_size: 50 } }),
      ]).then(([managers, admins]) => {
        const headsOfDirection = new Set(
          departments.filter((d) => d.parent === null).map((d) => d.manager)
        );
        // Quand l'entreprise a fixé elle-même sa ligne dirigeante
        // (`leadership_rank`, celle de l'« Aperçu de l'Équipe Dirigeante »),
        // c'est elle qui entoure le dirigeant, dans le même ordre — y compris
        // les managers qui reportent à un co-dirigeant et non au dirigeant.
        const ranked = managers.data.results
          .filter((m) => m.leadership_rank != null)
          .sort((a, b) => a.leadership_rank! - b.leadership_rank!);
        const directors = ranked.length
          ? ranked
          : managers.data.results.filter((m) => m.manager === user?.id || headsOfDirection.has(m.id));
        const ceo = admins.data.results.find((a) => a.id === user?.id);
        setTeamMembers(ceo ? [ceo, ...directors] : directors);
      }).catch(() => undefined);
    } else {
      apiClient
        .get<Paginated<UserRecord>>("/users/", { params: { department: teamId, page_size: 200 } })
        .then((r) => setTeamMembers(r.data.results))
        .catch(() => undefined);
    }
    loadRelationships();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamId, directorsView, departments]);

  /** Relit les relations : la matrice de saisie écrit directement en base. */
  function loadRelationships() {
    if (teamId === "") return;
    apiClient
      .get<Paginated<TeamRelationship>>("/team-relationships/", { params: { team: teamId, page_size: 500 } })
      .then((r) => setTeamRelationships(r.data.results))
      .catch(() => undefined);
  }

  // La fiche se remplit par l'encadrant de l'équipe. Côté CEO elle se consulte :
  // la note de la direction vient de son directeur, et l'avis des équipes de
  // leurs réponses — il n'y a rien que le CEO ait à y saisir. La grille est
  // donc figée pour lui, faute de quoi il cliquerait des pastilles sans avoir
  // de quoi les enregistrer.
  const readOnly = viewedAnalysisId !== "" || isCompanyAdmin || peerReadOnly;
  // Une planche archivée se relit ; seule la saisie courante s'édite, et
  // seulement par le CEO ou l'encadrant de l'équipe.
  const canEditBoard = (isCompanyAdmin || user?.role === "MANAGER") && board.draft !== null && !peerReadOnly;

  // Le comité de direction : le département dont le CEO est le manager. Il
  // porte la planche « Tous les directeurs ».
  const ownTeam = isCompanyAdmin ? departments.find((d) => d.manager === user!.id) : undefined;
  const ownTeamExists = !isCompanyAdmin || Boolean(ownTeam);
  const selectedDept = departments.find((d) => d.id === teamId);
  /**
   * Avis de l'équipe sur un critère : la moyenne, et le nombre de réponses qui
   * la porte. Rien n'est renvoyé tant que la direction n'a pas atteint le seuil
   * de publication — la moyenne de deux personnes désignerait ses auteurs.
   */
  /** L'avis agrégé d'un critère : par son numéro, puis par son libellé. */
  function findOpinion(criterion: string) {
    if (!sheetOpinion) return null;
    const index = criteria.indexOf(criterion) + 1;
    return (
      sheetOpinion.criteria.find((c) => index > 0 && c.index === index) ??
      sheetOpinion.criteria.find((c) => c.criterion === criterion) ??
      null
    );
  }

  function opinionEntry(criterion: string) {
    if (!sheetOpinion || !sheetOpinion.published) return null;
    return findOpinion(criterion);
  }

  /** Palier le plus souvent choisi par les collaborateurs, ou `null` tant que
   *  le seuil de publication n'est pas atteint. */
  function majorityFor(criterion: string): number | null {
    return opinionEntry(criterion)?.mode ?? null;
  }

  /**
   * Ce que porte la colonne « Note » : la note de l'encadrant, ou — quand il
   * n'y en a aucune sur la fiche — la moyenne des avis des collaborateurs.
   *
   * Une fiche d'organisation n'a pas de grille : l'entreprise n'a pas
   * d'encadrant qui la note, et la colonne restait vide sur ses dix lignes. La
   * moyenne des avis y est alors la seule note qui existe.
   *
   * La bascule se décide sur la fiche entière et non ligne par ligne : sinon,
   * un encadrant en train de remplir sa grille verrait chaque ligne changer de
   * sens sous sa souris, et les deux colonnes se réorganiser à chaque clic. Le
   * seul basculement a lieu à sa première note, moment où la fiche devient
   * bien la sienne.
   */
  const hasOwnNotes = rows.some((r) => r.score !== null);

  function noteFor(row: CriterionRow): { value: number; digits: number; fromOpinion: boolean } | null {
    if (hasOwnNotes) {
      return row.score !== null ? { value: row.score, digits: 1, fromOpinion: false } : null;
    }
    const entry = opinionEntry(row.criterion);
    if (entry && entry.score !== null) return { value: entry.score, digits: 2, fromOpinion: true };
    return null;
  }

  /** `meanShownElsewhere` : la colonne « Note » affiche déjà la moyenne de ce
   *  critère, il n'y a pas lieu de la répéter ici — cette colonne-ci garde
   *  alors ce qu'elle est seule à dire, les pourcentages. */
  function opinionFor(criterion: string, meanShownElsewhere = false) {
    if (!sheetOpinion || !sheetOpinion.published) {
      return (
        <Typography variant="caption" sx={{ color: "text.disabled" }}>
          {sheetOpinion ? t("cohesion.opinionTooFew", { min: sheetOpinion.min_respondents }) : "—"}
        </Typography>
      );
    }
    const entry = findOpinion(criterion);
    if (!entry || entry.score === null) return <Typography variant="caption">—</Typography>;
    const low = entry.low_share !== null && entry.low_share > 0.2;
    return (
      <Stack spacing={0} alignItems="center">
        {/* La note la plus choisie en premier : c'est une réponse que des gens
            ont réellement donnée. La moyenne la suit, en plus petit — elle
            situe le niveau mais peut désigner une valeur que personne n'a
            exprimée, comme un 3 obtenu de 1 et de 5 à parts égales. */}
        {entry.mode !== null && (
          <Stack direction="row" spacing={0.5} alignItems="baseline">
            <Typography sx={{ fontWeight: 800, fontSize: 20, color: cohesionColor(entry.mode) }}>
              {entry.mode}
            </Typography>
            {entry.mode_share !== null && (
              <Typography variant="caption" sx={{ color: "text.secondary" }}>
                {Math.round(entry.mode_share * 100)} %
              </Typography>
            )}
          </Stack>
        )}
        {!meanShownElsewhere && (
          <Typography variant="caption" sx={{ color: LIGHT_CELL_TEXT }}>
            {t("cohesion.opinionMean", { value: entry.score.toFixed(2) })}
          </Typography>
        )}
        <Typography variant="caption" sx={{ color: low ? "#c62828" : "text.secondary" }}>
          {low
            ? t("cohesion.opinionLow", { share: Math.round((entry.low_share as number) * 100) })
            : t("cohesion.opinionAnswers", { count: entry.answers })}
        </Typography>
      </Stack>
    );
  }

  const boardTeamName = directorsView ? t("cohesion.allDirectors") : selectedDept?.name ?? "";

  async function handleProvisionOwnTeam() {
    if (!user) return;
    setProvisioning(true);
    try {
      const r = await apiClient.post<Department>("/departments/", {
        name: t("cohesion.ceoTeamName"),
        code: "DIR",
        manager: user.id,
      });
      setDepartments((prev) => [...prev, r.data]);
      setTeamId(r.data.id);
    } catch {
      // Le motif du refus est donné par la notification ; rien n'a été créé.
    } finally {
      setProvisioning(false);
    }
  }

  // Sur les seuls critères notés : diviser par dix alors que trois sont
  // renseignés donnerait un indice artificiellement bas.
  const scoredValues = rows.map((r) => r.score).filter((v): v is number => v !== null);
  const ice = scoredValues.length ? scoredValues.reduce((a, b) => a + b, 0) / scoredValues.length : null;
  const objectiveValues = rows.map((r) => r.objective_score).filter((v): v is number => v !== null);
  const oce = objectiveValues.length ? objectiveValues.reduce((a, b) => a + b, 0) / objectiveValues.length : null;
  const achievedValues = rows.map((r) => r.achieved_score).filter((v): v is number => v !== null);
  const achieved = achievedValues.length ? achievedValues.reduce((a, b) => a + b, 0) / achievedValues.length : null;
  const tco = achieved !== null && oce ? Math.round((achieved / oce) * 1000) / 10 : null;
  // Sans fiche d'encadrant (une direction sans directeur, ou pas encore remplie),
  // l'ICE de l'en-tête reprend la moyenne des avis des collaborateurs dès que
  // le seuil de publication est atteint, au lieu de rester vide.
  // Fiche de la période pour le rapport : celle consultée, sinon la plus récente
  // enregistrée dans la campagne choisie.
  const selectedCampaign = campaigns.find((c) => c.id === campaignId);
  const periodAnalysis =
    (viewedAnalysisId !== "" ? history.find((h) => h.id === viewedAnalysisId) : undefined) ??
    (selectedCampaign
      ? [...history]
          .filter((h) => h.date >= selectedCampaign.start_date && h.date <= selectedCampaign.effective_end_date)
          .sort((a, b) => b.date.localeCompare(a.date))[0]
      : undefined);
  const periodIndices = (() => {
    if (!periodAnalysis) return null;
    const ach = periodAnalysis.criterion_scores
      .map((c) => c.achieved_score)
      .filter((v): v is number => v !== null && v !== undefined)
      .map(Number);
    const achievedAvg = ach.length ? ach.reduce((a, b) => a + b, 0) / ach.length : null;
    const o = Number(periodAnalysis.oce_score) || null;
    return {
      ice: Number(periodAnalysis.ice_score),
      oce: o,
      achieved: achievedAvg,
      tco: achievedAvg !== null && o ? Math.round((achievedAvg / o) * 1000) / 10 : null,
    };
  })();
  // Vues qui lisent une planche d'équipe datée : le rapport reprend cette planche et la campagne qui la contient.
  const boardView = (view === "relationship" && relScope === "team") || view === "strengths";
  const boardDate = board.dates.find((d) => d.id === board.currentId)?.date;
  const teamLabel = `${t("cohesion.team")} : ${
    orgView || directorsView ? user?.company_name ?? "—" : departments.find((d) => d.id === teamId)?.name ?? "—"
  }`;
  const fmt1 = (v: number | null) => (v === null ? "—" : v.toFixed(1));
  const reportSummary = [
    `${t("cohesion.team")} : ${departments.find((d) => d.id === teamId)?.name ?? "—"}`,
    `${t("cohesion.campaign")} : ${selectedCampaign?.name ?? "—"}`,
    `${t("cohesion.headcount")} : ${departments.find((d) => d.id === teamId)?.member_count ?? "—"}`,
    periodIndices
      ? `ICE ${fmt1(periodIndices.ice)} · ${t("cohesion.oceLabel")} ${fmt1(periodIndices.oce)} · ${t("cohesion.achievedLabel")} ${fmt1(periodIndices.achieved)} · ${t("cohesion.rateLabel")} ${periodIndices.tco === null ? "—" : `${periodIndices.tco} %`}`
      : t("reports.noSheetForPeriod"),
  ].join(" · ");
  const opinionIce = !orgView && sheetOpinion?.published && sheetOpinion.score != null ? sheetOpinion.score : null;
  const iceFromOpinion = ice === null && opinionIce !== null;

  function updateRow(i: number, patch: Partial<CriterionRow>) {
    setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
    setSaved(false);
    sheetCheck.clear();
  }

  async function handleSubmit() {
    if (!teamId) return;
    const day = today();
    const campaign = campaigns.find((c) => c.id === campaignId);
    const rules = [
      orgView && ([true, t("validation.cohesionSheet.orgReadOnly")] as const),
      // Sans note, une ligne n'est pas envoyée : son OCE ou son Réalisé serait perdu en silence.
      ...rows.map(
        (r, i) =>
          r.score === null &&
          r.objective_score !== null &&
          ([true, t("validation.cohesionSheet.oceWithoutScore", { n: i + 1, criterion: r.criterion })] as const)
      ),
      ...rows.map(
        (r, i) =>
          r.score === null &&
          r.achieved_score !== null &&
          ([true, t("validation.cohesionSheet.achievedWithoutScore", { n: i + 1, criterion: r.criterion })] as const)
      ),
      [!rows.some((r) => r.score !== null), t("validation.cohesionSheet.noScore")] as const,
      ...rows.map(
        (r, i) =>
          r.score !== null &&
          (!Number.isInteger(r.score) || r.score < 1 || r.score > 5) &&
          ([true, t("validation.cohesionSheet.scoreRange", { n: i + 1, value: r.score })] as const)
      ),
      ...rows.map((r, i) => {
        const v = r.objective_score === null ? NaN : toNumber(r.objective_score);
        return (
          r.objective_score !== null &&
          (Number.isNaN(v) || v < 1 || v > 5) &&
          ([true, t("validation.cohesionSheet.oceRange", { n: i + 1, value: String(r.objective_score).replace(".", ",") })] as const)
        );
      }),
      ...rows.map((r, i) => {
        const v = r.achieved_score === null ? NaN : toNumber(r.achieved_score);
        return (
          r.achieved_score !== null &&
          (Number.isNaN(v) || v < 1 || v > 5) &&
          ([true, t("validation.cohesionSheet.achievedRange", { n: i + 1, value: String(r.achieved_score).replace(".", ",") })] as const)
        );
      }),
      // La fiche est datée du jour : hors de la fenêtre de la campagne affichée, elle n'y apparaîtrait pas.
      campaign &&
        (day < campaign.start_date || day > campaign.effective_end_date) &&
        ([
          true,
          t("validation.cohesionSheet.outsideCampaign", {
            campaign: campaign.name,
            start: campaign.start_date,
            end: campaign.effective_end_date,
            today: day,
          }),
        ] as const),
    ];
    if (!sheetCheck.check(rules)) return;
    try {
      await apiClient.post("/cohesion-analyses/", {
        team: teamId,
        date: day,
        criterion_scores: rows
          .filter((r): r is CriterionRow & { score: number } => r.score !== null)
          .map((r) => ({
            criterion: r.criterion,
            criterion_index: criteria.indexOf(r.criterion) + 1 || null,
            score: r.score,
            objective_score: r.objective_score,
            achieved_score: r.achieved_score,
          })),
      });
    } catch {
      // Le motif du refus est donné par la notification ; la fiche reste non enregistrée.
      setSaved(false);
      return;
    }
    setSaved(true);
    try {
      const r = await apiClient.get<Paginated<TeamCohesionAnalysis>>("/cohesion-analyses/", { params: { team: teamId } });
      setHistory(r.data.results);
    } catch {
      // La fiche est enregistrée : seul l'historique n'a pas pu être relu.
    }
  }

  async function handleCreatePlan() {
    if (!teamId) return;
    const day = today();
    const due = planForm.due_date;
    const proceed = planCheck.check([
      [isBlank(planForm.priority), t("validation.actionPlan.priorityRequired"), "priority"],
      [planForm.priority.length > 255, t("validation.actionPlan.priorityTooLong", { count: planForm.priority.length }), "priority"],
      [isBlank(planForm.objective), t("validation.actionPlan.objectiveRequired"), "objective"],
      [due !== "" && !isRealDate(due), t("validation.actionPlan.dueInvalid"), "due_date"],
      [isRealDate(due) && due < day, t("validation.actionPlan.duePast", { date: due }), "due_date"],
      [isRealDate(due) && due > sixMonthsFromNow(), t("validation.actionPlan.dueTooFar", { max: sixMonthsFromNow() }), "due_date"],
    ]);
    if (!proceed) return;
    setPlanSaving(true);
    try {
      await apiClient.post("/action-plans/", {
        team: teamId,
        category: "SOFT_SKILLS",
        status: "TODO",
        ...planForm,
        // Vide = l'action concerne toute l'équipe.
        target_user: planForm.target_user === "" ? null : planForm.target_user,
        due_date: planForm.due_date || null,
      });
      setPlanDialog(false);
      setPlanForm({ priority: "", objective: "", due_date: "", responsible: "", target_user: "" });
      planCheck.clear();
      await reloadPlans();
    } catch {
      // Le motif du refus est donné par la notification ; le formulaire reste ouvert pour être corrigé.
    } finally {
      setPlanSaving(false);
    }
  }

  async function reloadPlans() {
    if (!teamId) return;
    try {
      const r = await apiClient.get<Paginated<ActionPlan>>("/action-plans/", { params: { team: teamId } });
      setPlans(r.data.results);
    } catch {
      // Le motif est donné par la notification ; la liste affichée reste celle d'avant.
    }
  }

  /** Statut modifiable directement dans le tableau : l'écriture est optimiste
   * puis rejouée depuis l'API, pour que la barre d'avancement suive le clic
   * sans attendre l'aller-retour réseau. */
  async function handleStatusChange(plan: ActionPlan, status: PlanStatus) {
    setPlans((prev) => prev.map((p) => (p.id === plan.id ? { ...p, status } : p)));
    try {
      await apiClient.patch(`/action-plans/${plan.id}/`, { status });
    } catch {
      // Le changement optimiste est annulé par le rechargement ci-dessous ; la notification dit pourquoi.
    } finally {
      await reloadPlans();
    }
  }

  async function handleDeletePlan() {
    if (!planToDelete) return;
    try {
      await apiClient.delete(`/action-plans/${planToDelete.id}/`);
      setPlanToDelete(null);
      await reloadPlans();
    } catch {
      // L'action reste dans le plan : la notification explique pourquoi elle n'a pas été supprimée.
    }
  }

  /** Actions de cohésion de l'équipe : les lignes de la grille du Plan de
   * développement du manager (order renseigné) partagent la même table et le
   * même département — elles n'ont rien à faire dans ce plan-ci. Les actions
   * non terminées remontent en tête, puis les échéances les plus proches. */
  const cohesionPlans = useMemo(() => {
    const rank: Record<PlanStatus, number> = { TODO: 0, IN_PROGRESS: 1, DONE: 2 };
    return plans
      .filter((p) => p.order === null)
      .sort(
        (a, b) =>
          rank[a.status] - rank[b.status] ||
          (a.due_date ?? "9999-12-31").localeCompare(b.due_date ?? "9999-12-31")
      );
  }, [plans]);

  const doneCount = cohesionPlans.filter((p) => p.status === "DONE").length;
  const overdueCount = cohesionPlans.filter((p) => p.status !== "DONE" && p.due_date !== null && p.due_date < today()).length;

  const chartData = useMemo(
    () =>
      [...history]
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((h) => ({
          period: h.date,
          [t("cohesion.iceLabel")]: Number(h.ice_score),
          [t("cohesion.oceLabel")]: Number(h.oce_score),
        })),
    [history, t]
  );

  return (
    <Stack spacing={3} maxWidth={1180}>
      {/* Titre de page aligné sur les autres rubriques (Référentiel, Matrice
       * ID-3A) : le bandeau centré faisait doublon avec l'entête du tableau
       * des critères, juste en dessous. */}
      <PageHeader
        title={t("nav.cohesion")}
        view={t(
          view === "cohesion"
            ? "cohesion.viewSheet"
            : view === "strengths"
              ? "cohesion.viewStrengths"
              : view === "opinion"
                ? "cohesion.viewOpinion"
                : view === "psi"
                  ? "cohesion.viewPsi"
                  : view === "enps"
                    ? "enps.tab"
                    : "cohesion.viewRelationship"
        )}
        subtitle={t("cohesion.subtitle")}
      />

      <Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap" useFlexGap className="pmc-no-print">
        <ToggleButtonGroup
          size="small"
          exclusive
          value={view}
          onChange={(_, v) => v && setView(v)}
          sx={{
            height: 40,
            "& .MuiToggleButton-root": { px: 2, fontWeight: 700, borderColor: "primary.main", color: "primary.main" },
            "& .MuiToggleButton-root.Mui-selected, & .MuiToggleButton-root.Mui-selected:hover": { bgcolor: "primary.main", color: "#fff !important" },
          }}
        >
          {!scope.viewHidden("cohesion.sheet") && <ToggleButton value="cohesion">{t("cohesion.viewSheet")}</ToggleButton>}
          {!scope.viewHidden("cohesion.relationship") && <ToggleButton value="relationship">{t("cohesion.viewRelationship")}</ToggleButton>}
          {!scope.viewHidden("cohesion.strengths") && <ToggleButton value="strengths">{t("cohesion.viewStrengths")}</ToggleButton>}
          {!scope.viewHidden("cohesion.opinion") && <ToggleButton value="opinion">{t("cohesion.viewOpinion")}</ToggleButton>}
          {!scope.viewHidden("cohesion.psi") && <ToggleButton value="psi">{t("cohesion.viewPsi")}</ToggleButton>}
          {!scope.viewHidden("cohesion.enps") && <ToggleButton value="enps" sx={{ textTransform: "none" }}>{t("enps.tab")}</ToggleButton>}
        </ToggleButtonGroup>

        {/* Rapports PDF de la rubrique : cohésion, dynamique relationnelle, forces & faiblesses, PSI, Team Performance ID. */}
        <ReportButton
          kinds={["cohesion", "relational", "strengths", "psi", "enps", "team_id"]}
          defaultKind={view === "relationship" ? "relational" : view === "strengths" ? "strengths" : view === "psi" ? "psi" : view === "enps" ? "enps" : "cohesion"}
          defaultTeam={orgView || directorsView ? "" : teamId}
          defaultCampaign={
            view === "psi" && psiSelection
              ? psiSelection.campaignId
              : view === "enps" && enpsSelection
                ? enpsSelection.campaignId
                : boardView && boardDate
                  ? ""
                  : campaignId
          }
          defaultDate={boardView ? boardDate : undefined}
          defaultGroup={view === "relationship" && relScope === "committee" ? "committee" : directorsView ? "directors" : undefined}
          extraParams={(kind) =>
            boardView && board.currentId !== "" && (kind === "relational" || kind === "strengths" || kind === "team_id")
              ? { board: board.currentId }
              : {}
          }
          cohesionAnalysis={periodAnalysis?.id ?? ""}
          pageSummary={
            view === "psi" && psiSelection
              ? { kind: "psi", text: `${teamLabel} · ${psiSelection.text}` }
              : view === "enps" && enpsSelection
                ? { kind: "enps", text: `${teamLabel} · ${enpsSelection.text}` }
                : { kind: "cohesion", text: reportSummary }
          }
        />

        {/* La campagne borne la vue des avis comme elle borne la fiche : les
          * deux côtés de la comparaison doivent venir du même exercice. */}
        {view === "opinion" && campaigns.length > 0 && (
          <TextField
            select
            size="small"
            label={t("cohesion.campaign")}
            value={campaignId}
            onChange={(e) => setCampaignId(Number(e.target.value))}
            sx={{ minWidth: 240 }}
          >
            {[...campaigns]
              .sort((a, b) => b.start_date.localeCompare(a.start_date))
              .map((c) => (
                <MenuItem key={c.id} value={c.id}>
                  {c.name}
                </MenuItem>
              ))}
          </TextField>
        )}

        {/* L'équipe se choisit dans toutes les vues : la fiche de cohésion a
          * son propre sélecteur plus bas, les planches utilisent celui-ci. */}
        {view === "relationship" && (isCompanyAdmin || user?.role === "MANAGER") && !peerReadOnly && (
          <ToggleButtonGroup size="small" exclusive color="primary" value={relScope} onChange={(_, v) => v && setRelScope(v)} sx={{ height: 40 }}>
            <ToggleButton value="team" sx={{ fontWeight: 700, textTransform: "none", px: 2 }}>{t("committee.scopeTeam")}</ToggleButton>
            <ToggleButton value="committee" sx={{ fontWeight: 700, textTransform: "none", px: 2 }}>{t("committee.scopeCommittee", { company: user?.company_name ?? "" })}</ToggleButton>
          </ToggleButtonGroup>
        )}

        {view !== "cohesion" && view !== "opinion" && !(view === "relationship" && relScope === "committee") && (
          <TextField
            select
            size="small"
            label={t("cohesion.team")}
            value={orgView ? ORGANISATION : directorsView ? DIRECTORS_TEAM : teamId}
            onChange={(e) => {
              const v = e.target.value;
              setOrgView(v === ORGANISATION);
              if (v === DIRECTORS_TEAM) {
                setDirectorsView(true);
                if (ownTeam) setTeamId(ownTeam.id);
              } else if (v !== ORGANISATION) {
                setDirectorsView(false);
                setTeamId(Number(v));
              }
            }}
            sx={{ minWidth: 260 }}
          >
            {isCompanyAdmin && <MenuItem value={DIRECTORS_TEAM}>{t("cohesion.allDirectors")}</MenuItem>}
            {isCompanyAdmin && (
              <MenuItem value={ORGANISATION}>
                {t("cohesion.organisationOption", { company: user?.company_name ?? "" })}
              </MenuItem>
            )}
            {departments.map((d) => (
              <MenuItem key={d.id} value={d.id}>
                {d.name}
              </MenuItem>
            ))}
          </TextField>
        )}
      </Stack>

      {view === "opinion" && <CohesionOpinionBoard data={aggregate} />}
      {/* Pour le PSI, l'entreprise se lit de deux façons : sous son nom, la
        * lecture d'ensemble (indice global et quatre dimensions) ; sous « Tous
        * les directeurs », la comparaison des directions entre elles — les
        * directeurs répondent chacun dans leur direction. */}
      {view === "psi" && <PsychologicalSafetyBoard teamId={teamId} orgView={orgView || directorsView} byDirection={directorsView} onSelection={setPsiSelection} />}
      {view === "enps" && <EnpsBoard teamId={teamId} orgView={orgView || directorsView} onSelection={setEnpsSelection} />}

      {view === "relationship" && relScope === "committee" && <LeadershipRelationsPanel />}

      {view !== "cohesion" && view !== "opinion" && view !== "psi" && view !== "enps" && !(view === "relationship" && relScope === "committee") && !(directorsView && !ownTeam) && (
        <Stack spacing={2}>
          <BoardPeriodBar
            dates={board.dates}
            currentId={board.currentId}
            onSelect={board.select}
            onNew={() => board.startNew(boardToday())}
            onSave={board.save}
            dirty={board.dirty}
            saving={board.saving}
            canEdit={canEditBoard}
          />
          <ValidationSummary issues={board.issues} onClose={board.clearIssues} />
          {board.error === "duplicate" && <Alert severity="warning">{t("teamBoard.duplicateDate")}</Alert>}
          {board.error === "save" && <Alert severity="error">{t("teamBoard.saveFailed")}</Alert>}
          {board.draft && board.draft.id !== 0 && !canEditBoard && (
            <Alert severity="info">{t("teamBoard.readOnlyHint")}</Alert>
          )}
          {view === "strengths" ? (
            <TeamStrengthsBoard
              board={board.draft}
              patch={board.patch}
              readOnly={!canEditBoard}
              teamName={boardTeamName}
              teamSize={teamMembers.length}
            />
          ) : (
            <TeamRelationshipBoard
              board={board.draft}
              patch={board.patch}
              readOnly={!canEditBoard}
              members={teamMembers}
              relationships={teamRelationships}
              teamName={boardTeamName}
              iceScore={history.length ? Number(history[0].ice_score) : null}
              teamId={teamId === "" ? 0 : teamId}
              managerId={departments.find((d) => d.id === teamId)?.manager ?? null}
              onRelationshipsChanged={loadRelationships}
            />
          )}
        </Stack>
      )}

      {(view === "cohesion" || directorsView) && isCompanyAdmin && !ownTeamExists && (
        <Alert
          severity="info"
          action={
            <Button color="inherit" size="small" onClick={handleProvisionOwnTeam} disabled={provisioning}>
              {t("cohesion.provisionOwnTeam")}
            </Button>
          }
        >
          {t("cohesion.provisionHint")}
        </Alert>
      )}

      {view === "cohesion" && user?.role === "MANAGER" && !peerReadOnly && (
        <ToggleButtonGroup
          size="small"
          exclusive
          color="primary"
          value={ownOrgOpinion ? "organisation" : "team"}
          onChange={(_, v) => v && setOwnOrgOpinion(v === "organisation")}
          sx={{ alignSelf: "flex-start", "& .MuiToggleButton-root": { px: 2, fontWeight: 700, textTransform: "none" } }}
        >
          <ToggleButton value="team">{t("cohesion.sheetMyTeam")}</ToggleButton>
          <ToggleButton value="organisation">{t("cohesion.sheetOrganisation", { company: user?.company_name ?? "" })}</ToggleButton>
        </ToggleButtonGroup>
      )}
      {view === "cohesion" && user?.role === "MANAGER" && ownOrgOpinion && <CohesionSurveyPage scope="ORGANISATION" embedded />}

      {view === "cohesion" && !(user?.role === "MANAGER" && ownOrgOpinion) && (
      <>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" flexWrap="wrap" gap={3}>
        <Stack spacing={1.5}>
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography variant="subtitle2" fontWeight={700} sx={{ minWidth: 90 }}>
              {t("cohesion.team")}
            </Typography>
            <TextField
              select
              value={orgView ? ORGANISATION : directorsView ? DIRECTORS_TEAM : teamId}
              onChange={(e) => {
                const v = e.target.value;
                setOrgView(v === ORGANISATION);
                if (v === DIRECTORS_TEAM) {
                  setDirectorsView(true);
                  if (ownTeam) setTeamId(ownTeam.id);
                } else if (v !== ORGANISATION) {
                  setDirectorsView(false);
                  setTeamId(Number(v));
                }
                setSaved(false);
              }}
              size="small"
              sx={{ minWidth: 260 }}
            >
              {isCompanyAdmin && <MenuItem value={DIRECTORS_TEAM}>{t("cohesion.allDirectors")}</MenuItem>}
              {isCompanyAdmin && (
                <MenuItem value={ORGANISATION}>
                  {t("cohesion.organisationOption", { company: user?.company_name ?? "" })}
                </MenuItem>
              )}
              {departments.map((d) => (
                <MenuItem key={d.id} value={d.id}>
                  {d.name}
                </MenuItem>
              ))}
            </TextField>
          </Stack>
          {/* Campagne : la cohésion se mesure à chaque exercice, et c'est la
            * campagne qui le nomme. Elle remplace la date isolée — deux
            * exercices se comparent par leur nom, pas par le jour où
            * l'encadrant a rempli sa fiche. */}
          {campaigns.length > 0 && (
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="subtitle2" fontWeight={700} sx={{ minWidth: 90 }}>
                {t("cohesion.campaign")}
              </Typography>
              <TextField
                select
                size="small"
                value={campaignId}
                onChange={(e) => setCampaignId(Number(e.target.value))}
                sx={{ minWidth: 260 }}
              >
                {[...campaigns]
                  .sort((a, b) => b.start_date.localeCompare(a.start_date))
                  .map((c) => (
                    <MenuItem key={c.id} value={c.id}>
                      {c.name}
                    </MenuItem>
                  ))}
              </TextField>
            </Stack>
          )}
          {selectedDept && (
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="subtitle2" fontWeight={700} sx={{ minWidth: 90 }}>
                {t("cohesion.headcount")}
              </Typography>
              <Box sx={{ px: 1.5, py: 0.5, border: "1px solid", borderColor: "divider", borderRadius: 1, minWidth: 60, textAlign: "center" }}>
                <Typography variant="body2" fontWeight={700}>
                  {selectedDept.member_count}
                </Typography>
              </Box>
            </Stack>
          )}
        </Stack>

        {/* Les indices s'affichent aussi pour l'organisation. Ils étaient
            conditionnés au choix d'une direction, si bien que la vue
            organisation — où aucune direction n'est sélectionnée — les perdait
            en route. */}
        {(teamId || orgView) && (
          <Stack alignItems={{ xs: "flex-start", sm: "flex-end" }} spacing={1}>
            <Stack direction="row" spacing={3} flexWrap="wrap">
              {/* En vue organisation, les indices viennent des avis agrégés
                  et non de la grille — le CEO n'a pas de fiche à remplir pour
                  l'entreprise, ce sont ses collaborateurs qui la notent. */}
              <ValueBox
                label={t("cohesion.iceLabel")}
                value={orgView ? sheetOpinion?.score ?? null : ice ?? opinionIce}
              />
              <ValueBox
                label={t("cohesion.oceLabel")}
                value={orgView ? sheetOpinion?.oce ?? null : oce}
                bg="#fff4c2"
              />
              {orgView ? (
                /* « Réalisé » et « TCO » se lisent sur la grille de
                   l'encadrant, qui n'existe pas pour l'entreprise. À leur
                   place, ce qui dit vraiment le poids de l'indice : combien de
                   collaborateurs l'ont formé. */
                <ValueBox
                  label={t("cohesion.respondentsLabel")}
                  value={
                    sheetOpinion
                      ? `${sheetOpinion.respondents}/${sheetOpinion.headcount ?? "?"}`
                      : null
                  }
                  bg="#dbeeff"
                />
              ) : (
                <>
                  <ValueBox label={t("cohesion.achievedLabel")} value={achieved} bg="#dbeeff" />
                  {/* Le pourcentage seul : taux de réalisation de l'objectif (Réalisé ÷ TCO). */}
                  <ValueBox label={t("cohesion.rateLabel")} value={tco} suffix="%" />
                </>
              )}
            </Stack>
            {iceFromOpinion && sheetOpinion && (
              <Typography variant="caption" color="text.secondary" sx={{ maxWidth: 420, textAlign: { sm: "right" } }}>
                {t("cohesion.iceFromOpinion", { respondents: sheetOpinion.respondents, headcount: sheetOpinion.headcount ?? "?" })}
              </Typography>
            )}
          </Stack>
        )}
      </Stack>

      {/* Aucune direction choisie : on le dit, plutôt que de laisser un écran
          nu qu'on prendrait pour un chargement. */}
      {!teamId && !orgView && <Alert severity="info">{t("cohesion.pickTeamFirst")}</Alert>}

      {(teamId || orgView) && (
        <>
          {/* Le bandeau « vous consultez une fiche archivée » ne concerne que
              la relecture d'un exercice passé par son encadrant — pas le CEO,
              pour qui la fiche est de toute façon en lecture seule et qui n'a
              pas de nouvelle saisie à ouvrir. */}
          {viewedAnalysisId !== "" && !isCompanyAdmin && (
            <Alert severity="info" action={<Button size="small" variant="contained" color="secondary" onClick={() => showAnalysis("")}>{t("cohesion.newEntry")}</Button>}>
              {t("cohesion.viewingArchive", { date: history.find((h) => h.id === viewedAnalysisId)?.date ?? "" })}
            </Alert>
          )}

          <Paper elevation={0} sx={{ border: "1px solid", borderColor: "divider" }}>
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ width: "30%", bgcolor: HEADER_BLUE, color: HEADER_TEXT, fontWeight: 700, fontSize: 12 }}>
                      {t("cohesion.criterionCol")}
                    </TableCell>
                    {/* Entêtes de paliers à la couleur du barème 1-5 : c'est le
                     * code couleur de la fiche ID-PMC, repris aussi par la
                     * pastille sélectionnée de chaque ligne. */}
                    {TIERS.map((tier) => (
                      <TableCell
                        key={tier}
                        align="center"
                        sx={{ bgcolor: cohesionColor(tier), color: "#fff", fontWeight: 700, fontSize: 11, lineHeight: 1.2, minWidth: 72 }}
                      >
                        {t(TIER_LABELS[tier - 1]).toUpperCase()}
                        <br />
                        {tier}
                      </TableCell>
                    ))}
                    <TableCell align="center" sx={{ fontWeight: 700, fontSize: 12 }}>
                      {t("cohesion.totalCol")}
                    </TableCell>
                    <TableCell align="center" sx={{ fontWeight: 700, fontSize: 12, bgcolor: "#fff4c2", color: LIGHT_CELL_TEXT }}>
                      {t("cohesion.oceCol")}
                    </TableCell>
                    <TableCell align="center" sx={{ fontWeight: 700, fontSize: 12, bgcolor: "#dbeeff", color: LIGHT_CELL_TEXT }}>
                      {t("cohesion.achievedCol")}
                    </TableCell>
                    {/* Ce que l'équipe a répondu, en face de ce que l'encadrant
                        a noté. C'est la confrontation des deux regards qui fait
                        la valeur de la fiche — les avoir sur deux écrans
                        séparés revenait à ne jamais les comparer. */}
                    <TableCell align="center" sx={{ fontWeight: 700, fontSize: 12, bgcolor: "#e8f3e2", color: LIGHT_CELL_TEXT, minWidth: 110 }}>
                      {t("cohesion.teamOpinionCol")}
                    </TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((row, i) => (
                    <TableRow key={i}>
                      <TableCell>
                        <Typography variant="body2">
                          {i + 1}. {row.criterion}
                        </Typography>
                      </TableCell>
                      {TIERS.map((tier) => (
                        <TableCell key={tier} align="center">
                          <ScoreOval
                            selected={row.score === tier}
                            majority={majorityFor(row.criterion) === tier}
                            color={cohesionColor(tier)}
                            onClick={() => !readOnly && updateRow(i, { score: tier })}
                            ariaLabel={`${row.criterion} — ${tier}`}
                          />
                        </TableCell>
                      ))}
                      <TableCell align="center">
                        {(() => {
                          const note = noteFor(row);
                          return (
                            <Box sx={{ px: 1, py: 0.25, border: "1px solid", borderColor: "divider", borderRadius: 1 }}>
                              <Typography
                                variant="body2"
                                fontWeight={700}
                                sx={note?.fromOpinion ? { color: cohesionColor(note.value) } : undefined}
                              >
                                {note ? note.value.toFixed(note.digits) : "—"}
                              </Typography>
                            </Box>
                          );
                        })()}
                      </TableCell>
                      <TableCell align="center" sx={{ bgcolor: "#fffaf0", color: LIGHT_CELL_TEXT }}>
                        {/* Saisie libre plutôt qu'une liste de cinq entiers :
                            l'OCE accepte une décimale, comme l'indice Forces &
                            Faiblesses (même composant, mêmes bornes 1-5). */}
                        <DecimalField
                          value={row.objective_score ?? null}
                          onChange={(v) => updateRow(i, { objective_score: v === "" ? null : v })}
                          placeholder={t("cohesion.unset")}
                          min={1}
                          max={5}
                          decimals={1}
                          disabled={readOnly}
                          width={64}
                          sx={{ bgcolor: "#fff4c2", borderRadius: 1, "& .MuiInputBase-input": { color: LIGHT_CELL_TEXT } }}
                        />
                      </TableCell>
                      <TableCell align="center" sx={{ bgcolor: "#f5faff", color: LIGHT_CELL_TEXT }}>
                        <DecimalField
                          value={row.achieved_score ?? null}
                          onChange={(v) => updateRow(i, { achieved_score: v === "" ? null : v })}
                          placeholder={t("cohesion.unset")}
                          min={1}
                          max={5}
                          decimals={1}
                          disabled={readOnly}
                          width={64}
                          sx={{ bgcolor: "#dbeeff", borderRadius: 1, "& .MuiInputBase-input": { color: LIGHT_CELL_TEXT } }}
                        />
                      </TableCell>
                      <TableCell align="center" sx={{ bgcolor: "#f4faf0", color: LIGHT_CELL_TEXT }}>
                        {opinionFor(row.criterion, !hasOwnNotes)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>

          <ValidationSummary issues={sheetCheck.issues} onClose={sheetCheck.clear} />
          {!isCompanyAdmin && (
            <Stack direction="row" justifyContent="flex-end">
              <Button variant="contained" onClick={handleSubmit} disabled={!teamId || readOnly}>
                {t("cohesion.save")}
              </Button>
            </Stack>
          )}
          {saved && (
            <Alert severity="success" onClose={() => setSaved(false)}>
              {t("cohesion.saved")}
            </Alert>
          )}

          {history.length > 0 && (
            <>
              <Paper elevation={0} sx={{ border: "1px solid", borderColor: "divider" }}>
                <TableContainer>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>{t("cohesion.date")}</TableCell>
                        <TableCell align="right">{t("cohesion.iceLabel")}</TableCell>
                        <TableCell align="right">{t("cohesion.oceLabel")}</TableCell>
                        <TableCell align="right">{t("cohesion.achievedLabel")}</TableCell>
                        <TableCell align="right">{t("cohesion.rateLabel")}</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {history.map((h) => (
                        <TableRow key={h.id} hover>
                          <TableCell>{h.date}</TableCell>
                          <TableCell align="right">{Number(h.ice_score).toFixed(1)}</TableCell>
                          <TableCell align="right">{Number(h.oce_score).toFixed(1)}</TableCell>
                          <TableCell align="right">{h.achieved_score ?? "—"}</TableCell>
                          <TableCell align="right">{h.tco !== null ? `${h.tco}%` : "—"}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Paper>

              {chartData.length > 1 && (
                <Paper elevation={0} sx={{ p: 2, border: "1px solid", borderColor: "divider" }}>
                  <Typography variant="subtitle2" sx={{ mb: 1 }}>
                    {t("cohesion.chartTitle")}
                  </Typography>
                  {/* Graphe volontairement plus étroit que la fiche (70 %) et
                    * plus haut : des barres resserrées se comparent mieux à la
                    * verticale qu'étalées sur toute la largeur. */}
                  <ResponsiveContainer width="70%" height={190}>
                    <BarChart
                      data={chartData}
                      margin={{ top: 10, right: 20, bottom: 0, left: 0 }}
                      // Écart entre les périodes réduit (défaut : 10 %) et
                      // barres bornées, pour qu'elles ne s'élargissent pas en
                      // récupérant la place gagnée.
                      barCategoryGap="5%"
                      barGap={2}
                    >
                      <CartesianGrid stroke="#e1e0d9" vertical={false} />
                      <XAxis dataKey="period" tick={{ fill: "#898781", fontSize: 12 }} />
                      <YAxis domain={[0, 5]} tick={{ fill: "#898781", fontSize: 12 }} />
                      <RechartsTooltip />
                      <Legend />
                      <Bar dataKey={t("cohesion.iceLabel")} fill={ICE_COLOR} radius={[4, 4, 0, 0]} maxBarSize={26} />
                      <Bar dataKey={t("cohesion.oceLabel")} fill={OCE_COLOR} radius={[4, 4, 0, 0]} maxBarSize={26} />
                    </BarChart>
                  </ResponsiveContainer>
                </Paper>
              )}
            </>
          )}

          <Paper elevation={0} sx={{ p: 2.5, border: "1px solid", borderColor: "divider" }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
              <Typography variant="subtitle1" fontWeight={700}>
                {t("cohesion.actionPlanTitle")}
              </Typography>
              <Button size="small" startIcon={<AddOutlinedIcon />} onClick={() => setPlanDialog(true)}>
                {t("actionPlans.newAction")}
              </Button>
            </Stack>
            {cohesionPlans.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {t("cohesion.noActionPlan")}
              </Typography>
            ) : (
              <>
                {/* Avancement du plan : c'est ce qu'on vient chercher en
                  * premier sur un plan d'action, avant le détail ligne à ligne. */}
                <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 1.5 }}>
                  <Box sx={{ flex: 1, minWidth: 120 }}>
                    <LinearProgress
                      variant="determinate"
                      value={(doneCount / cohesionPlans.length) * 100}
                      sx={{ height: 8, borderRadius: 4, "& .MuiLinearProgress-bar": { bgcolor: STATUS_COLOR.DONE } }}
                    />
                  </Box>
                  <Typography variant="caption" fontWeight={700} color="text.secondary">
                    {t("actionPlans.progressDone", { done: doneCount, total: cohesionPlans.length })}
                  </Typography>
                  {overdueCount > 0 && (
                    <Chip size="small" label={`${overdueCount} ${t("actionPlans.overdue").toLowerCase()}`} color="error" variant="outlined" />
                  )}
                </Stack>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>{t("actionPlans.priority")}</TableCell>
                      <TableCell sx={{ width: 130 }}>{t("actionPlans.responsible")}</TableCell>
                      <TableCell sx={{ width: 130 }}>{t("actionPlans.targetUser")}</TableCell>
                      <TableCell sx={{ width: 130 }}>{t("actionPlans.dueDate")}</TableCell>
                      <TableCell sx={{ width: 150 }}>{t("common.status")}</TableCell>
                      <TableCell sx={{ width: 44 }} />
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {cohesionPlans.map((p) => {
                      const overdue = p.status !== "DONE" && p.due_date !== null && p.due_date < today();
                      return (
                        <TableRow key={p.id} hover>
                          <TableCell>
                            <Typography
                              variant="body2"
                              fontWeight={600}
                              sx={p.status === "DONE" ? { textDecoration: "line-through", color: "text.secondary" } : undefined}
                            >
                              {p.priority}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                              {p.objective}
                            </Typography>
                          </TableCell>
                          <TableCell>
                            <Typography variant="body2">{p.responsible || "—"}</Typography>
                          </TableCell>
                          <TableCell>
                            <Typography variant="body2">{p.target_user_name ?? t("actionPlans.wholeTeam")}</Typography>
                          </TableCell>
                          <TableCell>
                            <Stack direction="row" spacing={0.5} alignItems="center">
                              <Typography variant="body2" color={overdue ? "error.main" : undefined} fontWeight={overdue ? 700 : undefined}>
                                {p.due_date ?? "—"}
                              </Typography>
                              {overdue && <Chip size="small" label={t("actionPlans.overdue")} color="error" variant="outlined" />}
                            </Stack>
                          </TableCell>
                          <TableCell>
                            <TextField
                              select
                              size="small"
                              value={p.status}
                              onChange={(e) => handleStatusChange(p, e.target.value as PlanStatus)}
                              sx={{
                                minWidth: 130,
                                "& .MuiInputBase-input": { fontSize: 12, fontWeight: 700, color: STATUS_COLOR[p.status], py: 0.5 },
                              }}
                            >
                              {PLAN_STATUSES.map((status) => (
                                <MenuItem key={status} value={status} sx={{ fontSize: 12, fontWeight: 700, color: STATUS_COLOR[status] }}>
                                  {t(`actionPlans.status.${status}`)}
                                </MenuItem>
                              ))}
                            </TextField>
                          </TableCell>
                          <TableCell>
                            <IconButton size="small" aria-label={t("actionPlans.deleteAction")} onClick={() => setPlanToDelete(p)}>
                              <DeleteOutlineIcon fontSize="small" />
                            </IconButton>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </>
            )}
          </Paper>
        </>
      )}

      <Dialog
        open={planDialog}
        onClose={() => {
          setPlanDialog(false);
          planCheck.clear();
        }}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle>{t("cohesion.actionPlanTitle")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="caption" color="text.secondary">
              {t("cohesion.actionPlanHorizon")}
            </Typography>
            <TextField
              label={t("actionPlans.priorityLabel")}
              value={planForm.priority}
              onChange={(e) => {
                setPlanForm({ ...planForm, priority: e.target.value });
                planCheck.clear();
              }}
              error={planCheck.has("priority")}
              helperText={planCheck.messageFor("priority")}
              fullWidth
            />
            <TextField
              label={t("actionPlans.actionToTake")}
              value={planForm.objective}
              onChange={(e) => {
                setPlanForm({ ...planForm, objective: e.target.value });
                planCheck.clear();
              }}
              error={planCheck.has("objective")}
              helperText={planCheck.messageFor("objective")}
              multiline
              minRows={2}
              fullWidth
            />
            {/* Qui répond de l'action, et qui elle vise. */}
            <TextField
              select
              label={t("actionPlans.responsible")}
              value={planForm.responsible}
              onChange={(e) => setPlanForm({ ...planForm, responsible: e.target.value })}
              helperText={t("actionPlans.responsibleHelper")}
              fullWidth
            >
              {teamMembers.map((m) => (
                <MenuItem key={m.id} value={m.full_name || m.email}>
                  {m.full_name || m.email}
                  {m.position ? ` — ${m.position}` : ""}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              label={t("actionPlans.targetUser")}
              value={planForm.target_user}
              onChange={(e) =>
                setPlanForm({ ...planForm, target_user: e.target.value === "" ? "" : Number(e.target.value) })
              }
              helperText={t("actionPlans.targetHelper")}
              fullWidth
            >
              <MenuItem value="">{t("actionPlans.wholeTeam")}</MenuItem>
              {teamMembers.map((m) => (
                <MenuItem key={m.id} value={m.id}>
                  {m.full_name || m.email}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              label={t("actionPlans.dueDate")}
              type="date"
              value={planForm.due_date}
              onChange={(e) => {
                setPlanForm({ ...planForm, due_date: e.target.value });
                planCheck.clear();
              }}
              error={planCheck.has("due_date")}
              helperText={planCheck.messageFor("due_date")}
              InputLabelProps={{ shrink: true }}
              inputProps={{ max: sixMonthsFromNow() }}
              fullWidth
            />
            <ValidationSummary issues={planCheck.issues} onClose={planCheck.clear} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() => {
              setPlanDialog(false);
              planCheck.clear();
            }}
          >
            {t("common.cancel")}
          </Button>
          <Button variant="contained" onClick={handleCreatePlan} disabled={planSaving}>
            {t("common.create")}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Suppression confirmée : l'action disparaît définitivement du plan. */}
      <Dialog open={planToDelete !== null} onClose={() => setPlanToDelete(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{t("actionPlans.deleteConfirmTitle")}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {t("actionPlans.deleteConfirmBody", { priority: planToDelete?.priority ?? "" })}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPlanToDelete(null)}>{t("common.cancel")}</Button>
          <Button color="error" variant="contained" onClick={handleDeletePlan}>
            {t("common.delete")}
          </Button>
        </DialogActions>
      </Dialog>
      </>
      )}
    </Stack>
  );
}
