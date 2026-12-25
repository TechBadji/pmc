import ArrowForwardRoundedIcon from "@mui/icons-material/ArrowForwardRounded";
import CloseFullscreenRoundedIcon from "@mui/icons-material/CloseFullscreenRounded";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import DragIndicatorRoundedIcon from "@mui/icons-material/DragIndicatorRounded";
import OpenInFullRoundedIcon from "@mui/icons-material/OpenInFullRounded";
import RestartAltRoundedIcon from "@mui/icons-material/RestartAltRounded";
import { Avatar, Box, ButtonBase, Chip, IconButton, Paper, Stack, Tooltip, Typography } from "@mui/material";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { apiClient } from "@/api/client";
import type {
  CohesionAggregate,
  Department,
  Evaluation,
  EvaluationCampaign,
  Paginated,
  PerformanceProfile,
  PsiResults,
  TeamRelationship,
  UserRecord,
} from "@/api/types";
import { useAppSelector } from "@/app/hooks";
import { useDisplayScope } from "@/utils/displayScope";
import { RELATION_COLORS, TeamSpiderGraph } from "@/components/teamBoard/BoardPieces";
import { performanceColors } from "@/theme";
import { ENPS_COLORS, enpsCategory, enpsReading, type EnpsResults } from "@/utils/enps";
import { GLOBAL_READING_COLORS, globalReading } from "@/utils/psychologicalSafety";
import { average, ratingForAltitude } from "@/utils/performance";
import { leadershipLine } from "@/utils/leadership";

/* Planche de synthèse du dirigeant : une tuile par rubrique, dans l'ordre de la
 * maquette (équipe, performance, efficacité, puis climat, puis talents). Style
 * cabinet : fond blanc, filet bleu nuit, chiffres en tabulaires, une seule
 * couleur d'accent par tuile, et un « Voir plus » au même endroit partout. */

// Teintes lues dans des variables posées par la planche : elles suivent le thème clair ou sombre.
const INK = "var(--rb-ink)";
const MUTED = "var(--rb-muted)";
const LINE = "var(--rb-line)";
const NIGHT = "#0F2A44";
const ACCENT = "#2F6BFF";
const NUM = { fontVariantNumeric: "tabular-nums" } as const;
const GOOD = "#2E9E44";
const WARN = "#E3A008";
const BAD = "#D7263D";

const NINE_BOX_COLOR: Record<string, string> = {
  "22": "#4A9A52", "21": "#17A89E", "12": "#17A89E", "20": "#D9B42C", "11": "#2E7FC1",
  "02": "#2E7FC1", "10": "#F28C28", "01": "#F28C28", "00": "#B23F3F",
};

type Quality = TeamRelationship["quality"];
interface CommitteePayload {
  members: { id: number; full_name: string; login: string; position: string; role: string; avatar: string | null }[];
  ratings: { rater: number; to_user: number; quality: Quality }[];
}

/* Disposition propre à chaque dirigeant, gardée dans le navigateur : ordre des
 * tuiles, tuiles agrandies (toute la largeur), tuiles fermées. */
const TILE_IDS = ["team", "performance", "matrix", "cohesion", "relationship", "psi", "enps", "id3a", "tpd", "ninebox"] as const;
type TileId = (typeof TILE_IDS)[number];
interface Layout { order: TileId[]; wide: TileId[]; closed: TileId[] }
const DEFAULT_LAYOUT: Layout = { order: [...TILE_IDS], wide: [], closed: [] };

function loadLayout(key: string): Layout {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? "null") as Partial<Layout> | null;
    if (!raw) return DEFAULT_LAYOUT;
    const known = (list: unknown): TileId[] => (Array.isArray(list) ? list.filter((x): x is TileId => TILE_IDS.includes(x as TileId)) : []);
    const order = known(raw.order);
    // Une tuile ajoutée depuis la dernière visite prend sa place par défaut, à la fin.
    TILE_IDS.forEach((id) => { if (!order.includes(id)) order.push(id); });
    return { order, wide: known(raw.wide), closed: known(raw.closed) };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

interface BoardCtx {
  layout: Layout;
  dragging: TileId | null;
  startDrag: (id: TileId) => void;
  dragOver: (id: TileId) => void;
  endDrag: () => void;
  toggleWide: (id: TileId) => void;
  close: (id: TileId) => void;
}
const BoardContext = createContext<BoardCtx | null>(null);

function TileAction({ title, onClick, children }: { title: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip title={title}>
      <IconButton size="small" onClick={onClick} aria-label={title} sx={{ color: MUTED, "&:hover": { color: INK, bgcolor: "action.hover" } }}>
        {children}
      </IconButton>
    </Tooltip>
  );
}

function Tile({ id, title, to, span, show = true, children }: { id: TileId; title: string; to?: string; span: { md: number; lg: number }; show?: boolean; children: ReactNode }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const board = useContext(BoardContext)!;
  // Le glisser ne part que de la poignée : un clic dans le contenu reste un clic.
  const [armed, setArmed] = useState(false);
  if (!show || board.layout.closed.includes(id)) return null;
  const wide = board.layout.wide.includes(id);
  const isDragged = board.dragging === id;
  return (
    <Paper
      elevation={0}
      draggable={armed}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", id);
        board.startDrag(id);
      }}
      onDragOver={(e) => {
        if (!board.dragging) return;
        e.preventDefault();
        board.dragOver(id);
      }}
      onDrop={(e) => e.preventDefault()}
      onDragEnd={() => {
        setArmed(false);
        board.endDrag();
      }}
      sx={{
        order: board.layout.order.indexOf(id),
        gridColumn: wide ? "span 12" : { xs: "span 12", md: `span ${span.md}`, lg: `span ${span.lg}` },
        opacity: isDragged ? 0.45 : 1,
        outline: board.dragging && !isDragged ? `1px dashed ${LINE}` : "none",
        position: "relative",
        p: 2.25,
        pt: 2,
        borderRadius: 3,
        border: `1px solid ${LINE}`,
        bgcolor: "background.paper",
        display: "flex",
        flexDirection: "column",
        minWidth: 0,
        boxShadow: "0 1px 2px rgba(15,42,68,0.04), 0 8px 24px -12px rgba(15,42,68,0.12)",
        transition: "box-shadow 200ms ease, transform 200ms ease",
        "@media (hover: hover)": {
          "&:hover": { boxShadow: "0 1px 2px rgba(15,42,68,0.06), 0 14px 32px -14px rgba(15,42,68,0.22)" },
          "&:hover .rb-actions": { opacity: 1 },
        },
      }}
    >
      <Box sx={{ mb: 1.5 }}>
        <Box sx={{ width: 28, height: 3, borderRadius: 2, bgcolor: ACCENT, mb: 1.25 }} />
        <Typography sx={{ fontWeight: 700, fontSize: 17, letterSpacing: "-0.01em", color: INK }}>{title}</Typography>
        {/* Commandes dans le coin, discrètes tant que la tuile n'est pas survolée : le titre garde toute la largeur. */}
        <Stack
          className="rb-actions"
          direction="row"
          sx={{ position: "absolute", top: 6, right: 6, opacity: 0.55, transition: "opacity 150ms ease", "&:focus-within": { opacity: 1 } }}
        >
          <Tooltip title={t("rubricsBoard.layout.move")}>
            <Box
              onMouseDown={() => setArmed(true)}
              onMouseUp={() => setArmed(false)}
              aria-label={t("rubricsBoard.layout.move")}
              sx={{ display: "flex", alignItems: "center", px: 0.5, color: MUTED, cursor: "grab", borderRadius: 1, "&:hover": { color: INK, bgcolor: "action.hover" }, "&:active": { cursor: "grabbing" } }}
            >
              <DragIndicatorRoundedIcon fontSize="small" />
            </Box>
          </Tooltip>
          <TileAction title={t(wide ? "rubricsBoard.layout.shrink" : "rubricsBoard.layout.expand")} onClick={() => board.toggleWide(id)}>
            {wide ? <CloseFullscreenRoundedIcon sx={{ fontSize: 17 }} /> : <OpenInFullRoundedIcon sx={{ fontSize: 17 }} />}
          </TileAction>
          <TileAction title={t("rubricsBoard.layout.close")} onClick={() => board.close(id)}>
            <CloseRoundedIcon sx={{ fontSize: 18 }} />
          </TileAction>
        </Stack>
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>{children}</Box>
      {to && (
        <Stack direction="row" justifyContent="flex-end" sx={{ mt: 1.5 }}>
          <ButtonBase
            onClick={() => navigate(to)}
            sx={{
              gap: 0.5, px: 1, py: 0.4, borderRadius: 1.5, fontSize: 13, fontWeight: 600, color: ACCENT,
              transition: "background-color 150ms ease, transform 120ms ease",
              "&:hover": { bgcolor: "rgba(47,107,255,0.08)" },
              "&:active": { transform: "scale(0.97)" },
              "&:focus-visible": { outline: `2px solid ${ACCENT}` },
              "& svg": { transition: "transform 150ms ease" },
              "&:hover svg": { transform: "translateX(2px)" },
            }}
          >
            {t("rubricsBoard.seeMore")}
            <ArrowForwardRoundedIcon sx={{ fontSize: 16 }} />
          </ButtonBase>
        </Stack>
      )}
    </Paper>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <Stack alignItems="center" justifyContent="center" sx={{ height: "100%", minHeight: 120, color: MUTED }}>
      <Typography variant="body2">{text}</Typography>
    </Stack>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ py: 0.75, borderBottom: `1px solid ${LINE}`, "&:last-of-type": { borderBottom: 0 } }}>
      <Typography variant="body2" sx={{ color: MUTED }}>{label}</Typography>
      <Typography variant="body2" sx={{ fontWeight: 700, color: INK, textAlign: "right", ...NUM }}>{value}</Typography>
    </Stack>
  );
}

function Ring({ value, size = 150 }: { value: number; size?: number }) {
  const stroke = 12;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const frac = Math.max(0, Math.min(value, 125)) / 125;
  const rating = ratingForAltitude(value);
  const color = rating === "AVERAGE" ? "#c9c6bc" : performanceColors[rating];
  return (
    <Box sx={{ position: "relative", width: size, height: size, flexShrink: 0 }}>
      <svg width={size} height={size} role="img" aria-label={`${value.toFixed(0)} %`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={`${frac * c} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </svg>
      <Stack sx={{ position: "absolute", inset: 0 }} alignItems="center" justifyContent="center">
        <Typography sx={{ fontWeight: 800, fontSize: size * 0.27, lineHeight: 1, color: "#fff", ...NUM }}>
          {value.toFixed(0)}<Box component="span" sx={{ fontSize: "0.5em", ml: 0.25 }}>%</Box>
        </Typography>
      </Stack>
    </Box>
  );
}

/** Courbe Réalisé / Objectif par campagne, étiquettes en pastilles comme sur la maquette. */
function TrendChart({ points, targetLabel, actualLabel }: { points: { label: string; actual: number }[]; targetLabel: string; actualLabel: string }) {
  const W = 320, H = 150, padX = 28, top = 26, bottom = 30;
  const values = [...points.map((p) => p.actual), 100];
  const lo = Math.min(...values) - 8, hi = Math.max(...values) + 8;
  const x = (i: number) => (points.length === 1 ? W / 2 : padX + (i * (W - 2 * padX)) / (points.length - 1));
  const y = (v: number) => top + ((hi - v) / (hi - lo)) * (H - top - bottom);
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(p.actual)}`).join(" ");
  return (
    <Box>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: "block", maxHeight: 170 }} role="img">
        <line x1={padX - 14} x2={W - padX + 14} y1={y(100)} y2={y(100)} stroke={BAD} strokeWidth={2} />
        <path d={path} fill="none" stroke={ACCENT} strokeWidth={2.5} strokeLinejoin="round" />
        {points.map((p, i) => {
          const above = p.actual < 100;
          const py = y(p.actual);
          return (
            <g key={p.label}>
              <circle cx={x(i)} cy={py} r={4} fill="#fff" stroke={ACCENT} strokeWidth={2} />
              <rect x={x(i) - 17} y={above ? py + 7 : py - 25} width={34} height={18} rx={9} fill="#fff" stroke={ACCENT} />
              <text x={x(i)} y={above ? py + 20 : py - 12} textAnchor="middle" fontSize={11} fontWeight={800} style={{ ...NUM, fill: NIGHT }}>{p.actual.toFixed(0)}</text>
              <text x={x(i)} y={H - 8} textAnchor="middle" fontSize={11} fontWeight={700} style={{ ...NUM, fill: INK }}>{p.label}</text>
            </g>
          );
        })}
      </svg>
      <Stack direction="row" spacing={2} justifyContent="center" sx={{ mt: 0.25 }}>
        {[{ c: BAD, l: targetLabel }, { c: ACCENT, l: actualLabel }].map((k) => (
          <Stack key={k.l} direction="row" spacing={0.75} alignItems="center">
            <Box sx={{ width: 16, height: 3, bgcolor: k.c, borderRadius: 2 }} />
            <Typography variant="caption" sx={{ color: MUTED, fontWeight: 600 }}>{k.l}</Typography>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}

interface Placed { id: number; name: string; avatar: string | null; x: number; y: number; color: string; detail?: string }

/** Photo qui grossit au survol, au-dessus de ses voisines. */
const ZOOM_ON_HOVER = { cursor: "pointer", transition: "transform 160ms cubic-bezier(0.2, 0, 0, 1), box-shadow 160ms ease", "@media (prefers-reduced-motion: reduce)": { transition: "none" } } as const;

function PersonTip({ name, detail }: { name: string; detail?: string }) {
  return (
    <Box sx={{ py: 0.25 }}>
      <Typography sx={{ fontSize: 13, fontWeight: 700 }}>{name}</Typography>
      {detail && <Typography sx={{ fontSize: 12, opacity: 0.85 }}>{detail}</Typography>}
    </Box>
  );
}

/** Nuage de vignettes dans un repère à quatre quadrants. */
function Scatter({ people, xLabel, yLabel, splitX, splitY, height = 190, avatar = 22 }: { people: Placed[]; xLabel: string; yLabel: string; splitX: number; splitY: number; height?: number; avatar?: number }) {
  return (
    <Stack direction="row" spacing={0.5} sx={{ height }}>
      <Typography sx={{ writingMode: "vertical-rl", transform: "rotate(180deg)", fontSize: 10, fontWeight: 700, color: MUTED, textAlign: "center", letterSpacing: "0.04em" }}>{yLabel}</Typography>
      <Stack sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ position: "relative", flex: 1, borderLeft: `1px solid ${MUTED}`, borderBottom: `1px solid ${MUTED}`, bgcolor: "var(--rb-plot)", borderRadius: "0 6px 0 0" }}>
          <Box sx={{ position: "absolute", left: `${splitX * 100}%`, top: 0, bottom: 0, borderLeft: `1px dashed ${MUTED}`, opacity: 0.5 }} />
          <Box sx={{ position: "absolute", top: `${(1 - splitY) * 100}%`, left: 0, right: 0, borderTop: `1px dashed ${MUTED}`, opacity: 0.5 }} />
          {people.map((p) => (
            <Tooltip key={p.id} title={<PersonTip name={p.name} detail={p.detail} />} placement="top" arrow>
              <Avatar
                src={p.avatar ?? undefined}
                sx={{
                  ...ZOOM_ON_HOVER,
                  position: "absolute", left: `${p.x * 100}%`, top: `${(1 - p.y) * 100}%`, transform: "translate(-50%, -50%)",
                  width: avatar, height: avatar, fontSize: avatar * 0.45, border: `2px solid ${p.color}`, boxShadow: "0 1px 3px rgba(0,0,0,0.25)",
                  "&:hover": { transform: `translate(-50%, -50%) scale(${Math.max(3, 84 / avatar)})`, zIndex: 30, borderWidth: 1, boxShadow: "0 0 0 2px #fff, 0 10px 28px rgba(0,0,0,0.4)" },
                }}
              >
                {p.name.slice(0, 1)}
              </Avatar>
            </Tooltip>
          ))}
        </Box>
        <Typography sx={{ fontSize: 10, fontWeight: 700, color: MUTED, textAlign: "center", mt: 0.5, letterSpacing: "0.04em" }}>{xLabel}</Typography>
      </Stack>
    </Stack>
  );
}

const clamp01 = (v: number, inset = 0.06) => Math.min(1 - inset, Math.max(inset, v));
const fmt = (v: number, d = 1) => v.toFixed(d).replace(".", ",");

export default function CeoRubricsBoard({ members, evaluations }: { departments?: Department[]; members: UserRecord[]; evaluations: Evaluation[] }) {
  const { t } = useTranslation();
  const user = useAppSelector((s) => s.auth.user);
  const layoutKey = `ceoRubricsBoard:${user?.id ?? "anon"}`;
  const [layout, setLayout] = useState<Layout>(() => loadLayout(layoutKey));
  const [dragging, setDragging] = useState<TileId | null>(null);
  const lastSwap = useRef<TileId | null>(null);
  useEffect(() => {
    localStorage.setItem(layoutKey, JSON.stringify(layout));
  }, [layout, layoutKey]);
  const board: BoardCtx = {
    layout,
    dragging,
    startDrag: (id) => { setDragging(id); lastSwap.current = null; },
    // La tuile tirée prend la place de celle qu'elle survole ; les autres glissent d'un cran.
    dragOver: (target) => {
      if (!dragging || target === dragging || lastSwap.current === target) return;
      lastSwap.current = target;
      setLayout((l) => {
        const order = l.order.filter((x) => x !== dragging);
        const at = order.indexOf(target);
        const from = l.order.indexOf(dragging);
        order.splice(from < l.order.indexOf(target) ? at + 1 : at, 0, dragging);
        return { ...l, order };
      });
    },
    endDrag: () => { setDragging(null); lastSwap.current = null; },
    toggleWide: (id) => setLayout((l) => ({ ...l, wide: l.wide.includes(id) ? l.wide.filter((x) => x !== id) : [...l.wide, id] })),
    close: (id) => setLayout((l) => ({ ...l, closed: [...l.closed, id], wide: l.wide.filter((x) => x !== id) })),
  };
  const wide = (id: TileId) => layout.wide.includes(id);
  const reopen = (id: TileId) => setLayout((l) => ({ ...l, closed: l.closed.filter((x) => x !== id) }));
  const customised = JSON.stringify(layout) !== JSON.stringify(DEFAULT_LAYOUT);
  // Une démonstration limitée à quelques rubriques ne montre que leurs tuiles.
  const scope = useDisplayScope();
  const shows = (path: string, view?: Parameters<typeof scope.viewHidden>[0]) => scope.navShown(path) && !(view && scope.viewHidden(view));
  const [profiles, setProfiles] = useState<PerformanceProfile[]>([]);
  const [cohesion, setCohesion] = useState<CohesionAggregate | null>(null);
  const [committee, setCommittee] = useState<CommitteePayload | null>(null);
  const [surveyCampaigns, setSurveyCampaigns] = useState<EvaluationCampaign[]>([]);
  const [psi, setPsi] = useState<PsiResults | null>(null);
  const [psiBefore, setPsiBefore] = useState<PsiResults | null>(null);
  const [enps, setEnps] = useState<EnpsResults | null>(null);

  useEffect(() => {
    apiClient.get<Paginated<PerformanceProfile>>("/performance-profiles/", { params: { page_size: 1000 }, silent: true }).then((r) => setProfiles(r.data.results)).catch(() => setProfiles([]));
    apiClient.get<CohesionAggregate>("/cohesion-responses/aggregate/", { silent: true }).then((r) => setCohesion(r.data)).catch(() => setCohesion(null));
    apiClient.get<CommitteePayload>("/leadership-relationships/", { silent: true }).then((r) => setCommittee(r.data)).catch(() => setCommittee(null));
    apiClient
      .get<Paginated<EvaluationCampaign>>("/evaluation-campaigns/", { params: { page_size: 500 }, silent: true })
      .then((r) => {
        const today = new Date().toISOString().slice(0, 10);
        setSurveyCampaigns(r.data.results.filter((c) => c.start_date <= today).sort((a, b) => b.start_date.localeCompare(a.start_date)));
      })
      .catch(() => setSurveyCampaigns([]));
  }, []);

  const surveyNow = surveyCampaigns[0];
  const surveyBefore = surveyCampaigns[1];
  useEffect(() => {
    if (!surveyNow) return;
    apiClient.get<PsiResults>("/psychological-safety-responses/results/", { params: { campaign: surveyNow.id }, silent: true }).then((r) => setPsi(r.data)).catch(() => setPsi(null));
    apiClient.get<EnpsResults>("/enps-responses/results/", { params: { campaign: surveyNow.id }, silent: true }).then((r) => setEnps(r.data)).catch(() => setEnps(null));
    if (surveyBefore)
      apiClient.get<PsiResults>("/psychological-safety-responses/results/", { params: { campaign: surveyBefore.id }, silent: true }).then((r) => setPsiBefore(r.data)).catch(() => setPsiBefore(null));
  }, [surveyNow?.id, surveyBefore?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Campagnes d'évaluation connues, de la plus ancienne à la plus récente.
  const campaigns = useMemo(() => {
    const byId = new Map<number, { id: number; name: string; start: string }>();
    evaluations.forEach((e) => byId.set(e.campaign, { id: e.campaign, name: e.campaign_name, start: e.campaign_start_date }));
    return [...byId.values()].sort((a, b) => a.start.localeCompare(b.start));
  }, [evaluations]);
  const current = campaigns[campaigns.length - 1];
  const previous = campaigns[campaigns.length - 2];

  const population = members.filter((m) => m.is_active && m.role !== "COMPANY_ADMIN" && m.role !== "SUPER_ADMIN");
  const inScope = new Set(population.map((m) => m.id));
  const now = current ? evaluations.filter((e) => e.campaign === current.id && inScope.has(e.user)) : [];
  const beforeByUser = new Map(
    previous ? evaluations.filter((e) => e.campaign === previous.id).map((e) => [e.user, Number(e.altitude_percentage)] as const) : []
  );

  // --- Équipe ---
  const everyone = members.filter((m) => m.is_active && m.role !== "SUPER_ADMIN");
  const genderOf = new Map(profiles.map((p) => [p.user, (p.gender ?? "").trim().toLowerCase()]));
  const women = everyone.filter((m) => /^(f|femme|female|w|woman)/.test(genderOf.get(m.id) ?? "")).length;
  const men = everyone.filter((m) => /^(h|homme|m|male|man)/.test(genderOf.get(m.id) ?? "")).length;
  const avgOf = (vals: (number | null)[]) => {
    const v = vals.filter((x): x is number => x !== null && x !== undefined);
    return v.length ? Math.round(average(v)) : null;
  };
  const years = (n: number | null) => (n === null ? "—" : t("rubricsBoard.team.years", { n }));

  // --- Performance ---
  const altitudes = now.map((e) => Number(e.altitude_percentage));
  const pme = average(altitudes);
  const rpe = altitudes.length ? Math.round((altitudes.filter((v) => v >= 90).length / altitudes.length) * 100) : 0;
  const topr = altitudes.length ? Math.round((altitudes.filter((v) => v > 100).length / altitudes.length) * 100) : 0;
  const trend = campaigns.slice(-4).map((c) => {
    const evs = evaluations.filter((e) => e.campaign === c.id && inScope.has(e.user));
    const year = c.start.slice(0, 4);
    const sameYear = campaigns.slice(-4).filter((x) => x.start.slice(0, 4) === year).length > 1;
    return { label: sameYear ? c.name.slice(0, 10) : year, actual: average(evs.map((e) => Number(e.altitude_percentage))) };
  });

  // --- Efficacité × efficience (1 à 5) ---
  const efficacy = 1 + (Math.min(Math.max(pme, 0), 125) / 125) * 4;
  const efficiency = average(now.map((e) => (Number(e.hsi) + Number(e.ssi)) / 2));
  // Sigle de l'entreprise pour le point de la matrice : initiales des mots significatifs.
  const words = (user?.company_name ?? "").split(/[\s—–-]+/).filter((w) => w.length > 2 || /^[A-Z0-9]+$/.test(w));
  const shortName = (words.length > 1 ? words.map((w) => w[0]).join("") : words[0] ?? "—").toUpperCase().slice(0, 6);

  // --- Cohésion ---
  const cohScore = cohesion?.organisation?.published && cohesion.organisation.score != null ? cohesion.organisation.score : cohesion?.company_score ?? null;
  const cohRows = (cohesion?.directions ?? []).filter((d) => d.published && d.score != null).sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, 5);
  const scoreColor = (s: number) => (s >= 4 ? GOOD : s >= 3 ? WARN : BAD);

  // --- Comité de direction : les deux avis de chaque binôme, la toile colore chaque moitié du lien ---
  const cm = committee?.members ?? [];
  const cmIds = new Set(cm.map((m) => m.id));
  const links: TeamRelationship[] = (committee?.ratings ?? [])
    .filter((r) => r.quality && cmIds.has(r.rater) && cmIds.has(r.to_user))
    .map((r) => ({ id: r.rater * 100000 + r.to_user, team: 0, from_user: r.rater, from_user_name: "", to_user: r.to_user, to_user_name: "", quality: r.quality }));
  const graphMembers = cm.map((m) => ({ ...m, email: m.login, first_name: "", last_name: "" })) as unknown as UserRecord[];
  const ceoId = cm.find((m) => m.role === "COMPANY_ADMIN")?.id ?? null;

  // --- PSI ---
  const psiCo = psi?.company;
  const psiScore = psiCo?.published && psiCo.global != null ? psiCo.global : null;
  const psiPrev = psiBefore?.company?.published && psiBefore.company.global != null ? psiBefore.company.global : null;
  const psiDelta = psiScore !== null && psiPrev !== null ? psiScore - psiPrev : null;
  const psiPos = psiScore === null ? 0 : ((psiScore - 1) / 4) * 100;

  // --- eNPS ---
  const en = enps?.company;
  const enScore = en?.published && en.enps != null ? en.enps : null;
  const dist = en?.distribution ?? [];
  const distMax = Math.max(1, ...dist);

  // --- Talents : progression relative vs campagne précédente de la même personne ---
  // ID-3A, ID-TPD et 9 Box : sur le tableau de bord, seuls les directeurs (même ligne que l'Aperçu de l'Équipe Dirigeante).
  const directorIds = new Set(
    leadershipLine(members.filter((m) => m.is_active), members.find((m) => m.role === "COMPANY_ADMIN")?.id).directors.map((m) => m.id)
  );
  const nowDirectors = now.filter((e) => directorIds.has(e.user));
  const talents = nowDirectors.map((e) => {
    const perf = Number(e.altitude_percentage);
    const prev = beforeByUser.get(e.user);
    return { e, perf, prog: prev ? Math.round(((perf - prev) / prev) * 1000) / 10 : null };
  });
  const id3a: Placed[] = nowDirectors.map((e) => ({
    id: e.user, name: e.user_name, avatar: e.user_avatar,
    x: clamp01((Number(e.ssi) - 1) / 4), y: clamp01((Number(e.hsi) - 1) / 4),
    color: performanceColors[ratingForAltitude(Number(e.altitude_percentage))],
    detail: `HSI ${fmt(Number(e.hsi))} · SSI ${fmt(Number(e.ssi))} · ${Number(e.altitude_percentage).toFixed(0)} %`,
  }));
  const tpd: Placed[] = talents
    .filter((x) => x.prog !== null)
    .map((x) => ({
      id: x.e.user, name: x.e.user_name, avatar: x.e.user_avatar,
      x: clamp01((Math.min(125, Math.max(50, x.perf)) - 50) / 75), y: clamp01((Math.min(30, Math.max(-30, x.prog!)) + 30) / 60),
      color: performanceColors[ratingForAltitude(x.perf)],
      detail: `${x.perf.toFixed(0)} % · ${x.prog! >= 0 ? "+" : ""}${fmt(x.prog!)} %`,
    }));
  const boxOf = (perf: number, prog: number) => `${perf < 75 ? 0 : perf < 90 ? 1 : 2}${prog <= 0 ? 0 : prog < 6 ? 1 : 2}`;
  const boxes = new Map<string, typeof talents>();
  talents.filter((x) => x.prog !== null).forEach((x) => {
    const k = boxOf(x.perf, x.prog!);
    boxes.set(k, [...(boxes.get(k) ?? []), x]);
  });

  const hasEvals = now.length > 0;
  const noData = t("rubricsBoard.noData");
  const notPub = (s?: { respondents: number; min_respondents: number }) => (s ? t("rubricsBoard.notPublished", { n: s.respondents, min: s.min_respondents }) : noData);

  const closedShown = layout.closed;
  return (
    <BoardContext.Provider value={board}>
    {(closedShown.length > 0 || customised) && (
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
        {closedShown.length > 0 && (
          <Typography variant="body2" sx={{ color: "text.secondary", fontWeight: 600 }}>{t("rubricsBoard.layout.closedTiles")}</Typography>
        )}
        {closedShown.map((id) => (
          <Chip key={id} size="small" variant="outlined" label={t(`rubricsBoard.${id}.title`)} onClick={() => reopen(id)} onDelete={() => reopen(id)} deleteIcon={<OpenInFullRoundedIcon />} />
        ))}
        {customised && (
          <ButtonBase onClick={() => setLayout(DEFAULT_LAYOUT)} sx={{ gap: 0.5, ml: "auto", px: 1, py: 0.4, borderRadius: 1.5, fontSize: 13, fontWeight: 600, color: ACCENT, "&:hover": { bgcolor: "rgba(47,107,255,0.08)" } }}>
            <RestartAltRoundedIcon sx={{ fontSize: 17 }} />
            {t("rubricsBoard.layout.reset")}
          </ButtonBase>
        )}
      </Stack>
    )}
    <Box
      sx={(theme) => ({
        display: "grid", gap: 2, gridTemplateColumns: "repeat(12, minmax(0, 1fr))",
        "--rb-ink": theme.palette.mode === "dark" ? "#E8EEF5" : NIGHT,
        "--rb-muted": theme.palette.mode === "dark" ? "#9AA8B8" : "#5B6B7C",
        "--rb-line": theme.palette.mode === "dark" ? "rgba(255,255,255,0.12)" : "#E3E8EE",
        "--rb-plot": theme.palette.mode === "dark" ? "rgba(255,255,255,0.04)" : "#F7F9FB",
      })}
    >
      {/* Équipe */}
      <Tile id="team" title={t("rubricsBoard.team.title")} to="/teams" span={{ md: 6, lg: 3 }}>
        <Row label={t("rubricsBoard.team.name")} value={user?.company_name ?? "—"} />
        <Row
          label={t("rubricsBoard.team.headcount")}
          value={
            <>
              {everyone.length}
              {women + men > 0 && (
                <Box component="span" sx={{ color: MUTED, fontWeight: 600, ml: 1 }}>
                  {t("rubricsBoard.team.women")} : {women} · {t("rubricsBoard.team.men")} : {men}
                </Box>
              )}
            </>
          }
        />
        <Row label={t("rubricsBoard.team.age")} value={years(avgOf(everyone.map((m) => m.age)))} />
        <Row label={t("rubricsBoard.team.seniority")} value={years(avgOf(everyone.map((m) => m.years_in_company)))} />
        <Row label={t("rubricsBoard.team.experience")} value={years(avgOf(everyone.map((m) => m.total_experience_years)))} />
      </Tile>

      {/* Performance */}
      <Tile id="performance" title={t("rubricsBoard.performance.title")} to="/directors-performance-review" span={{ md: 12, lg: 6 }} show={shows("/evaluations")}>
        {!hasEvals ? (
          <Empty text={noData} />
        ) : (
          <Box sx={{ display: "grid", gap: 2, alignItems: "center", gridTemplateColumns: { xs: "1fr", sm: "auto minmax(0, 1fr)", xl: "auto minmax(0, 1fr) 170px" } }}>
            <Box sx={{ bgcolor: NIGHT, borderRadius: 2.5, p: 2, display: "flex", justifyContent: "center" }}>
              <Ring value={pme} />
            </Box>
            <Box sx={{ border: `1px solid ${LINE}`, borderRadius: 2.5, p: 1 }}>
              <TrendChart points={trend} targetLabel={t("rubricsBoard.performance.target")} actualLabel={t("rubricsBoard.performance.actual")} />
            </Box>
            <Stack spacing={1.25} sx={{ gridColumn: { sm: "1 / -1", xl: "auto" } }} direction={{ xs: "column", sm: "row", xl: "column" }}>
              {([
                ["pme", `${pme.toFixed(0)} %`],
                ["rpe", `${rpe} %`],
                ["topr", `${topr} %`],
              ] as const).map(([k, v]) => (
                <Box key={k} sx={{ flex: 1 }}>
                  <Stack direction="row" alignItems="baseline" spacing={1}>
                    <Typography sx={{ fontWeight: 800, color: INK, fontSize: 13 }}>{t(`rubricsBoard.performance.${k}`)}</Typography>
                    <Typography sx={{ fontWeight: 800, color: ACCENT, fontSize: 18, ...NUM }}>{v}</Typography>
                  </Stack>
                  <Typography variant="caption" sx={{ color: MUTED, lineHeight: 1.3, display: "block" }}>{t(`rubricsBoard.performance.${k}Label`)}</Typography>
                </Box>
              ))}
            </Stack>
          </Box>
        )}
      </Tile>

      {/* Efficacité × efficience */}
      <Tile id="matrix" title={t("rubricsBoard.matrix.title")} span={{ md: 6, lg: 3 }} show={shows("/evaluations")}>
        {!hasEvals ? (
          <Empty text={noData} />
        ) : (
          <Tooltip title={t("rubricsBoard.matrix.hint")} placement="top">
            <Stack direction="row" spacing={0.5}>
              <Typography sx={{ writingMode: "vertical-rl", transform: "rotate(180deg)", fontSize: 10, fontWeight: 800, color: INK, textAlign: "center", letterSpacing: "0.06em" }}>
                {t("rubricsBoard.matrix.efficiency").toUpperCase()}
              </Typography>
              <Box sx={{ flex: 1 }}>
                <Box sx={{ position: "relative", display: "grid", gridTemplateColumns: "1fr 1fr", gap: "3px", aspectRatio: "1.25" }}>
                  {([["slow", "#D9534F"], ["thrive", "#2E8B57"], ["sudden", "#C0392B"], ["survive", "#E8B923"]] as const).map(([k, c]) => (
                    <Stack key={k} alignItems="center" justifyContent="center" sx={{ bgcolor: c, borderRadius: 1.5, color: "#fff", px: 0.5 }}>
                      <Typography sx={{ fontWeight: 800, fontSize: 13, textAlign: "center", lineHeight: 1.1 }}>{t(`rubricsBoard.matrix.${k}`)}</Typography>
                    </Stack>
                  ))}
                  <Box
                    sx={{
                      position: "absolute", left: `${((efficacy - 1) / 4) * 100}%`, top: `${(1 - (efficiency - 1) / 4) * 100}%`, transform: "translate(-50%, -50%)",
                      width: 54, height: 54, borderRadius: "50%", bgcolor: "#fff", border: `2px solid ${NIGHT}`, boxShadow: "0 4px 12px rgba(0,0,0,0.3)",
                      display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
                    }}
                  >
                    <Typography sx={{ fontSize: 10, fontWeight: 800, color: NIGHT, lineHeight: 1, maxWidth: 48, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{shortName}</Typography>
                    <Typography sx={{ fontSize: 9, color: MUTED, ...NUM }}>{fmt(efficacy)} × {fmt(efficiency)}</Typography>
                  </Box>
                </Box>
                <Typography sx={{ fontSize: 10, fontWeight: 800, color: INK, textAlign: "center", mt: 0.75, letterSpacing: "0.06em" }}>
                  {t("rubricsBoard.matrix.efficacy").toUpperCase()}
                </Typography>
              </Box>
            </Stack>
          </Tooltip>
        )}
      </Tile>

      {/* Cohésion */}
      <Tile id="cohesion" title={t("rubricsBoard.cohesion.title")} to="/cohesion?view=cohesion" span={{ md: 6, lg: 3 }} show={shows("/cohesion", "cohesion.sheet")}>
        {cohScore === null ? (
          <Empty text={noData} />
        ) : (
          <Stack spacing={1.25}>
            <Stack direction="row" alignItems="baseline" spacing={0.5}>
              <Typography sx={{ fontWeight: 800, fontSize: 40, lineHeight: 1, color: scoreColor(cohScore), ...NUM }}>{fmt(cohScore, 2)}</Typography>
              <Typography sx={{ color: MUTED, fontWeight: 700 }}>/5</Typography>
            </Stack>
            <Box sx={{ height: 6, borderRadius: 3, bgcolor: LINE, overflow: "hidden" }}>
              <Box sx={{ width: `${(cohScore / 5) * 100}%`, height: "100%", bgcolor: scoreColor(cohScore), borderRadius: 3 }} />
            </Box>
            {cohRows.length > 0 && (
              <Box>
                <Typography variant="caption" sx={{ color: MUTED, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.06em" }}>{t("rubricsBoard.cohesion.byDirection")}</Typography>
                {cohRows.map((d) => (
                  <Stack key={d.team} direction="row" alignItems="center" spacing={1} sx={{ mt: 0.5 }}>
                    <Typography variant="caption" noWrap sx={{ flex: 1, minWidth: 0, color: INK }} title={d.team_name}>{d.team_name}</Typography>
                    <Box sx={{ width: 60, height: 5, borderRadius: 3, bgcolor: LINE }}>
                      <Box sx={{ width: `${((d.score ?? 0) / 5) * 100}%`, height: "100%", borderRadius: 3, bgcolor: scoreColor(d.score ?? 0) }} />
                    </Box>
                    <Typography variant="caption" sx={{ fontWeight: 800, width: 28, textAlign: "right", color: INK, ...NUM }}>{fmt(d.score ?? 0)}</Typography>
                  </Stack>
                ))}
              </Box>
            )}
          </Stack>
        )}
      </Tile>

      {/* Dynamique relationnelle */}
      <Tile id="relationship" title={t("rubricsBoard.relationship.title")} to="/cohesion?view=relationship" span={{ md: 6, lg: 3 }} show={shows("/cohesion", "cohesion.relationship")}>
        {links.length === 0 ? (
          <Empty text={t("rubricsBoard.relationship.empty")} />
        ) : (
          <Stack alignItems="center">
            <Box sx={{ width: "100%", maxWidth: wide("relationship") ? 520 : 260, "& svg": { width: "100%", height: "auto" } }}>
              <TeamSpiderGraph members={graphMembers} relationships={links} centerId={ceoId} size={wide("relationship") ? 520 : 260} showLegend={false} />
            </Box>
            <Stack direction="row" spacing={1.25} flexWrap="wrap" justifyContent="center" useFlexGap>
              {(Object.keys(RELATION_COLORS) as Quality[]).map((q) => (
                <Stack key={q} direction="row" spacing={0.5} alignItems="center">
                  <Box sx={{ width: 12, height: 3, bgcolor: RELATION_COLORS[q], borderRadius: 2 }} />
                  <Typography sx={{ fontSize: 10, color: MUTED }}>{t(`committee.quality.${q}`)}</Typography>
                </Stack>
              ))}
              <Stack direction="row" spacing={0.5} alignItems="center">
                <Box sx={{ width: 7, height: 7, transform: "rotate(45deg)", border: "1.5px solid #1f2a37", bgcolor: "#fff" }} />
                <Typography sx={{ fontSize: 10, color: MUTED }}>{t("teamBoard.asym.legendShort")}</Typography>
              </Stack>
            </Stack>
          </Stack>
        )}
      </Tile>

      {/* Sécurité psychologique */}
      <Tile id="psi" title={t("rubricsBoard.psi.title")} to="/cohesion?view=psi" span={{ md: 6, lg: 3 }} show={shows("/cohesion", "cohesion.psi")}>
        {psiScore === null ? (
          <Empty text={psiCo ? notPub(psiCo) : noData} />
        ) : (
          <Stack spacing={1.25}>
            <Typography variant="caption" sx={{ color: MUTED, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.06em" }}>{t("rubricsBoard.psi.global")}</Typography>
            <Stack direction="row" alignItems="baseline" spacing={0.5} sx={{ mt: "0 !important" }}>
              <Typography sx={{ fontWeight: 800, fontSize: 40, lineHeight: 1, color: INK, ...NUM }}>{fmt(psiScore, 2)}</Typography>
              <Typography sx={{ color: MUTED, fontWeight: 700 }}>/5</Typography>
            </Stack>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Box sx={{ px: 1, py: 0.2, borderRadius: 5, bgcolor: `${GLOBAL_READING_COLORS[globalReading(psiScore)]}22`, color: GLOBAL_READING_COLORS[globalReading(psiScore)], fontSize: 12, fontWeight: 800 }}>
                {t(`rubricsBoard.psi.reading.${globalReading(psiScore)}`)}
              </Box>
              {psiDelta !== null && surveyBefore && (
                <Typography sx={{ fontSize: 12, fontWeight: 700, color: psiDelta >= 0 ? GOOD : BAD, ...NUM }}>
                  {psiDelta >= 0 ? "▲" : "▼"} {fmt(Math.abs(psiDelta), 2)} {t("rubricsBoard.psi.vs", { campaign: surveyBefore.name })}
                </Typography>
              )}
            </Stack>
            <Box>
              <Typography variant="caption" sx={{ color: MUTED, fontWeight: 700 }}>{t("rubricsBoard.psi.position")}</Typography>
              <Box sx={{ position: "relative", mt: 1.25 }}>
                <Box sx={{ display: "flex", height: 6, borderRadius: 3, overflow: "hidden", gap: "2px" }}>
                  <Box sx={{ flex: 2.1, bgcolor: GLOBAL_READING_COLORS.fragile }} />
                  <Box sx={{ flex: 0.9, bgcolor: GLOBAL_READING_COLORS.improvable }} />
                  <Box sx={{ flex: 1, bgcolor: GLOBAL_READING_COLORS.solid }} />
                </Box>
                <Box sx={{ position: "absolute", top: -9, left: `${psiPos}%`, transform: "translateX(-50%)", width: 0, height: 0, borderLeft: "5px solid transparent", borderRight: "5px solid transparent", borderTop: `7px solid ${INK}` }} />
              </Box>
            </Box>
            <Box>
              <Stack direction="row" justifyContent="space-between">
                <Typography variant="caption" sx={{ color: MUTED, fontWeight: 700 }}>{t("rubricsBoard.psi.participation")}</Typography>
                <Typography variant="caption" sx={{ color: MUTED, ...NUM }}>{t("rubricsBoard.psi.respondents", { n: psiCo!.respondents, total: psiCo!.headcount })}</Typography>
              </Stack>
              <Stack direction="row" alignItems="center" spacing={1}>
                <Typography sx={{ fontWeight: 800, color: INK, ...NUM }}>{psiCo!.headcount ? Math.round((psiCo!.respondents / psiCo!.headcount) * 100) : 0} %</Typography>
                <Box sx={{ flex: 1, height: 4, borderRadius: 2, bgcolor: LINE }}>
                  <Box sx={{ width: `${psiCo!.headcount ? (psiCo!.respondents / psiCo!.headcount) * 100 : 0}%`, height: "100%", borderRadius: 2, bgcolor: INK }} />
                </Box>
              </Stack>
            </Box>
          </Stack>
        )}
      </Tile>

      {/* eNPS */}
      <Tile id="enps" title={t("rubricsBoard.enps.title")} to="/cohesion?view=enps" span={{ md: 6, lg: 3 }} show={shows("/cohesion", "cohesion.enps")}>
        {enScore === null || !en?.percentages ? (
          <Empty text={en ? notPub(en) : noData} />
        ) : (
          <Stack spacing={1.25}>
            <Stack direction="row" spacing={1.5} alignItems="center">
              <Stack alignItems="center" sx={{ minWidth: 64 }}>
                <Typography sx={{ fontWeight: 800, fontSize: 36, lineHeight: 1, color: enpsReading(enScore).color, ...NUM }}>
                  {enScore > 0 ? "+" : ""}{enScore}
                </Typography>
                <Box sx={{ mt: 0.5, px: 0.75, borderRadius: 5, bgcolor: `${enpsReading(enScore).color}22`, color: enpsReading(enScore).color, fontSize: 11, fontWeight: 800 }}>
                  {t(`rubricsBoard.enps.reading.${enpsReading(enScore).key}`)}
                </Box>
              </Stack>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Box sx={{ display: "flex", height: 16, borderRadius: 1, overflow: "hidden" }}>
                  {(["promoter", "passive", "detractor"] as const).map((k) =>
                    en.percentages![k] > 0 ? (
                      <Box key={k} sx={{ flex: en.percentages![k], bgcolor: ENPS_COLORS[k], color: "#fff", fontSize: 10, fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", ...NUM }}>
                        {Math.round(en.percentages![k])} %
                      </Box>
                    ) : null
                  )}
                </Box>
                <Stack spacing={0.25} sx={{ mt: 0.75 }}>
                  {([["promoter", "promoters"], ["passive", "passives"], ["detractor", "detractors"]] as const).map(([k, l]) => (
                    <Stack key={k} direction="row" spacing={0.75} alignItems="center">
                      <Box sx={{ width: 7, height: 7, borderRadius: "50%", bgcolor: ENPS_COLORS[k] }} />
                      <Typography sx={{ fontSize: 11, color: INK, ...NUM }}>
                        {t(`rubricsBoard.enps.${l}`)} {fmt(en.percentages![k])} % ({en.counts?.[k] ?? 0})
                      </Typography>
                    </Stack>
                  ))}
                </Stack>
              </Box>
            </Stack>
            {dist.length === 11 && (
              <Box>
                <Typography variant="caption" sx={{ color: MUTED, fontWeight: 700 }}>{t("rubricsBoard.enps.distribution")}</Typography>
                <Box sx={{ display: "grid", gridTemplateColumns: "repeat(11, 1fr)", gap: "3px", alignItems: "end", height: 64, mt: 0.5 }}>
                  {dist.map((n, score) => (
                    <Tooltip key={score} title={`${score} : ${n}`}>
                      <Box sx={{ height: `${(n / distMax) * 100}%`, minHeight: n ? 3 : 1, bgcolor: n ? ENPS_COLORS[enpsCategory(score)] : LINE, borderRadius: "3px 3px 0 0" }} />
                    </Tooltip>
                  ))}
                </Box>
                <Box sx={{ display: "grid", gridTemplateColumns: "repeat(11, 1fr)", gap: "3px", mt: 0.25 }}>
                  {dist.map((_, score) => (
                    <Typography key={score} sx={{ fontSize: 9, textAlign: "center", color: ENPS_COLORS[enpsCategory(score)], fontWeight: 700 }}>{score}</Typography>
                  ))}
                </Box>
              </Box>
            )}
            <Typography variant="caption" sx={{ color: MUTED, ...NUM }}>
              {t("rubricsBoard.enps.summary", { n: en.respondents, total: en.headcount, avg: en.average != null ? fmt(en.average) : "—" })}
            </Typography>
          </Stack>
        )}
      </Tile>

      {/* ID-3A */}
      <Tile id="id3a" title={t("rubricsBoard.id3a.title")} to="/id3a-matrix" span={{ md: 6, lg: 4 }} show={shows("/id3a-matrix", "matrix.matrix")}>
        {id3a.length === 0 ? (
          <Empty text={noData} />
        ) : (
          <Box sx={{ display: "grid", gap: 1.5, gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "center" }}>
            <Scatter people={id3a} xLabel={t("rubricsBoard.id3a.attitudes").toUpperCase()} yLabel={t("rubricsBoard.id3a.aptitudes").toUpperCase()} splitX={0.5} splitY={0.5} height={wide("id3a") ? 440 : 190} avatar={wide("id3a") ? 34 : 22} />
            <Stack spacing={1}>
              {([["pme", `${pme.toFixed(0)} %`], ["rpe", `${rpe} %`], ["topr", `${topr} %`]] as const).map(([k, v]) => (
                <Box key={k}>
                  <Typography sx={{ fontSize: 11, fontWeight: 800, color: MUTED }}>{t(`rubricsBoard.performance.${k}`)}</Typography>
                  <Typography sx={{ fontSize: 16, fontWeight: 800, color: INK, ...NUM }}>{v}</Typography>
                </Box>
              ))}
            </Stack>
          </Box>
        )}
      </Tile>

      {/* ID-TPD */}
      <Tile id="tpd" title={t("rubricsBoard.tpd.title")} to="/talents-dashboard" span={{ md: 6, lg: 4 }} show={shows("/talents-dashboard", "talents.trajectory")}>
        {tpd.length === 0 ? (
          <Empty text={noData} />
        ) : (
          <Scatter people={tpd} xLabel={t("rubricsBoard.tpd.performance").toUpperCase()} yLabel={t("rubricsBoard.tpd.progression").toUpperCase()} splitX={(90 - 50) / 75} splitY={0.5} height={wide("tpd") ? 440 : 190} avatar={wide("tpd") ? 34 : 22} />
        )}
      </Tile>

      {/* 9 Box */}
      <Tile id="ninebox" title={t("rubricsBoard.ninebox.title")} to="/talents-dashboard" span={{ md: 12, lg: 4 }} show={shows("/talents-dashboard", "talents.boxes")}>
        {tpd.length === 0 ? (
          <Empty text={noData} />
        ) : (
          <Stack direction="row" spacing={0.5}>
            <Typography sx={{ writingMode: "vertical-rl", transform: "rotate(180deg)", fontSize: 10, fontWeight: 700, color: MUTED, textAlign: "center", letterSpacing: "0.04em" }}>
              {t("rubricsBoard.ninebox.progression").toUpperCase()}
            </Typography>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: "3px" }}>
                {["2", "1", "0"].flatMap((row) =>
                  ["0", "1", "2"].map((col) => {
                    const k = `${col}${row}`;
                    const list = boxes.get(k) ?? [];
                    const color = NINE_BOX_COLOR[k];
                    return (
                      <Box key={k}>
                        <Box sx={{ position: "relative", minHeight: wide("ninebox") ? 96 : 58, borderRadius: 1, bgcolor: `${color}1A`, borderTop: `3px solid ${color}`, p: 0.5, "&:hover": { zIndex: 5 } }}>
                          <Typography sx={{ fontSize: 9, fontWeight: 700, color: INK, lineHeight: 1.15, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {t(`talents.box.${k}.title`)}
                          </Typography>
                          <Stack direction="row" flexWrap="wrap" sx={{ mt: 0.5, pr: 2.5, rowGap: "2px", "& > * + *": { ml: "-6px" } }}>
                            {list.slice(0, wide("ninebox") ? 14 : 4).map((x) => (
                              <Tooltip key={x.e.user} title={<PersonTip name={x.e.user_name} detail={`${x.perf.toFixed(0)} % · ${x.prog! >= 0 ? "+" : ""}${fmt(x.prog!)} %`} />} placement="top" arrow>
                                <Avatar
                                  src={x.e.user_avatar ?? undefined}
                                  sx={{ ...ZOOM_ON_HOVER, position: "relative", width: wide("ninebox") ? 30 : 18, height: wide("ninebox") ? 30 : 18, fontSize: 9, border: "1.5px solid #fff", "&:hover": { transform: `scale(${wide("ninebox") ? 2.8 : 4.6})`, zIndex: 30, borderWidth: "0.5px", boxShadow: "0 0 0 1px #fff, 0 10px 28px rgba(0,0,0,0.4)" } }}
                                >
                                  {x.e.user_name.slice(0, 1)}
                                </Avatar>
                              </Tooltip>
                            ))}
                          </Stack>
                          <Typography sx={{ position: "absolute", right: 5, bottom: 2, fontSize: 14, fontWeight: 800, color, ...NUM }}>{list.length}</Typography>
                        </Box>
                      </Box>
                    );
                  })
                )}
              </Box>
              <Typography sx={{ fontSize: 10, fontWeight: 700, color: MUTED, textAlign: "center", mt: 0.5, letterSpacing: "0.04em" }}>
                {t("rubricsBoard.ninebox.performance").toUpperCase()}
              </Typography>
            </Box>
          </Stack>
        )}
      </Tile>
    </Box>
    </BoardContext.Provider>
  );
}
