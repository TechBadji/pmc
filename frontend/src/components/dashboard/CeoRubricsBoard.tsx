import ArrowForwardRoundedIcon from "@mui/icons-material/ArrowForwardRounded";
import CloseFullscreenRoundedIcon from "@mui/icons-material/CloseFullscreenRounded";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import DragIndicatorRoundedIcon from "@mui/icons-material/DragIndicatorRounded";
import OpenInFullRoundedIcon from "@mui/icons-material/OpenInFullRounded";
import RestartAltRoundedIcon from "@mui/icons-material/RestartAltRounded";
import { Box, ButtonBase, Chip, IconButton, Paper, Stack, Tooltip, Typography } from "@mui/material";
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
import NineBoxMiniBoard from "@/components/talents/NineBoxMiniBoard";
import TpdMiniBoard from "@/components/talents/TpdMiniBoard";
import Id3aMiniBoard from "@/components/talents/Id3aMiniBoard";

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

/** Réalisé vs objectif par campagne : courbe lissée sur un aplat dégradé (dernière campagne marquée en bleu nuit),
 * objectif 100 % en pointillé annoté, valeurs au-dessus, écart à l'objectif et évolution sur la période en bulles. */
function TrendChart({ points, targetLabel, actualLabel }: { points: { label: string; actual: number }[]; targetLabel: string; actualLabel: string }) {
  const W = 340, H = 178, left = 8, right = 62, top = 30, bottom = 24;
  const hi = Math.max(110, ...points.map((p) => p.actual)) * 1.08;
  const y = (v: number) => top + ((hi - Math.max(0, v)) / hi) * (H - top - bottom);
  const slot = (W - left - right) / Math.max(1, points.length);
  const cx = (i: number) => left + slot * i + slot / 2;
  const last = points[points.length - 1];
  const gap = last ? last.actual - 100 : 0;
  const evo = points.length > 1 ? last.actual - points[0].actual : null;
  const pts = (v: number) => `${v >= 0 ? "+" : "−"}${fmt(Math.abs(v), 0)} pts`;
  const base = y(0);
  // Courbe lissée (Catmull-Rom convertie en Bézier) passant par chaque campagne.
  const xy = points.map((p, i) => [cx(i), y(p.actual)] as const);
  const curve = xy.reduce((d, [x, yy], i) => {
    if (i === 0) return `M ${x} ${yy}`;
    const p0 = xy[i - 2] ?? xy[i - 1], p1 = xy[i - 1], p3 = xy[i + 1] ?? [x, yy];
    const c1x = p1[0] + (x - p0[0]) / 6, c1y = p1[1] + (yy - p0[1]) / 6;
    const c2x = x - (p3[0] - p1[0]) / 6, c2y = yy - (p3[1] - p1[1]) / 6;
    return `${d} C ${c1x} ${c1y} ${c2x} ${c2y} ${x} ${yy}`;
  }, "");
  return (
    <Box>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: "block", maxHeight: 200, fontFamily: "inherit" }} role="img" aria-label={`${actualLabel} / ${targetLabel}`}>
        <line x1={left} x2={W - right + 4} y1={base} y2={base} stroke={LINE} strokeWidth={1.2} />
        <line x1={left} x2={W - right + 4} y1={y(100)} y2={y(100)} stroke={BAD} strokeWidth={1.4} strokeDasharray="4 3" />
        <defs>
          <linearGradient id="rbTrendFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={ACCENT} stopOpacity={0.45} />
            <stop offset="100%" stopColor={ACCENT} stopOpacity={0.02} />
          </linearGradient>
          <linearGradient id="rbTrendLine" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#8FB3D9" />
            <stop offset="100%" stopColor={NIGHT} />
          </linearGradient>
        </defs>
        {points.length > 1 && (
          <>
            <path d={`${curve} L ${cx(points.length - 1)} ${base} L ${cx(0)} ${base} Z`} fill="url(#rbTrendFill)" />
            <path d={curve} fill="none" stroke="url(#rbTrendLine)" strokeWidth={2.6} strokeLinecap="round" />
          </>
        )}
        {points.map((p, i) => {
          const isLast = i === points.length - 1;
          const top_ = y(p.actual);
          return (
            <g key={p.label}>
              <circle cx={cx(i)} cy={top_} r={isLast ? 5 : 3.5} fill="#fff" stroke={isLast ? NIGHT : "#8FB3D9"} strokeWidth={2.2} />
              <text x={cx(i)} y={top_ - 9} textAnchor="middle" fontSize={11} fontWeight={800} stroke="var(--rb-paper, #fff)" strokeWidth={4} paintOrder="stroke" style={{ ...NUM, fill: isLast ? NIGHT : MUTED }}>{fmt(p.actual, 0)} %</text>
              <text x={cx(i)} y={H - 8} textAnchor="middle" fontSize={10} fontWeight={isLast ? 800 : 600} style={{ fill: isLast ? INK : MUTED }}>{p.label}</text>
            </g>
          );
        })}
        <text x={W - right + 8} y={y(100) + 3.5} fontSize={9.5} fontWeight={800} style={{ fill: BAD }}>{targetLabel}</text>
        <text x={W - right + 8} y={y(100) + 14} fontSize={9.5} fontWeight={700} style={{ fill: BAD, ...NUM }}>100 %</text>
        {last && (
          <g>
            <line x1={cx(points.length - 1) + 9} x2={cx(points.length - 1) + 9} y1={y(100)} y2={y(last.actual)} stroke={gap >= 0 ? GOOD : BAD} strokeWidth={1.2} />
            <rect x={W - right + 6} y={y(100) + 20} width={50} height={16} rx={8} fill={gap >= 0 ? GOOD : BAD} />
            <text x={W - right + 31} y={y(100) + 31.5} textAnchor="middle" fontSize={9.5} fontWeight={800} style={{ fill: "#fff", ...NUM }}>{pts(gap)}</text>
          </g>
        )}
        {evo !== null && (
          <text x={left} y={12} fontSize={10} fontWeight={700} style={{ fill: MUTED }}>
            {points[0].label} → {last.label} : <tspan style={{ fill: evo >= 0 ? GOOD : BAD, fontWeight: 800 } as never}>{pts(evo)}</tspan>
          </text>
        )}
      </svg>
      <Stack direction="row" spacing={2} justifyContent="center" sx={{ mt: 0.25 }}>
        {[{ c: ACCENT, l: actualLabel, dash: false }, { c: BAD, l: targetLabel, dash: true }].map((k) => (
          <Stack key={k.l} direction="row" spacing={0.75} alignItems="center">
            <Box sx={{ width: 16, height: k.dash ? 0 : 8, borderTop: k.dash ? `2px dashed ${k.c}` : "none", bgcolor: k.dash ? "transparent" : k.c, borderRadius: 0.5 }} />
            <Typography variant="caption" sx={{ color: MUTED, fontWeight: 600 }}>{k.l}</Typography>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}

interface Placed { id: number; name: string; avatar: string | null; x: number; y: number; color: string; detail?: string }

const clamp01 = (v: number, inset = 0.06) => Math.min(1 - inset, Math.max(inset, v));
const fmt = (v: number, d = 1) => v.toFixed(d).replace(".", ",");

function Ratios({ items }: { items: { key: string; label: string; hint: string; value: string; color?: string }[] }) {
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))`, gap: 1, pt: 1.25, borderTop: `1px solid ${LINE}` }}>
      {items.map((it) => (
        <Box key={it.key} sx={{ textAlign: "center", minWidth: 0 }}>
          <Tooltip title={it.hint} placement="top" arrow>
            <Typography sx={{ fontSize: 10.5, fontWeight: 800, color: MUTED, cursor: "help", textDecoration: "underline dotted", textUnderlineOffset: 3, lineHeight: 1.25 }}>{it.label}</Typography>
          </Tooltip>
          <Typography sx={{ fontSize: 16, fontWeight: 800, color: it.color ?? INK, ...NUM }}>{it.value}</Typography>
        </Box>
      ))}
    </Box>
  );
}

/** Périmètre d'une direction : son directeur, ses départements (direction et services) et son nom. */
export interface DirectionScope { managerId: number; rootId: number; deptIds: number[]; name: string }

export default function CeoRubricsBoard({ members: allMembers, evaluations: allEvaluations, direction }: { departments?: Department[]; members: UserRecord[]; evaluations: Evaluation[]; direction?: DirectionScope | null }) {
  const { t } = useTranslation();
  const user = useAppSelector((s) => s.auth.user);
  // Tableau de bord d'une direction : toutes les tuiles se recalculent sur ses seules personnes.
  const members = useMemo(
    () => (direction ? allMembers.filter((m) => m.id === direction.managerId || (m.department != null && direction.deptIds.includes(m.department))) : allMembers),
    [allMembers, direction]
  );
  const evaluations = useMemo(() => {
    if (!direction) return allEvaluations;
    const ids = new Set(members.map((m) => m.id));
    return allEvaluations.filter((e) => ids.has(e.user));
  }, [allEvaluations, members, direction]);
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
  useEffect(() => {
    if (!surveyNow) return;
    apiClient.get<EnpsResults>("/enps-responses/results/", { params: { campaign: surveyNow.id }, silent: true }).then((r) => setEnps(r.data)).catch(() => setEnps(null));
  }, [surveyNow?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // PSI : la campagne la plus récente qui a des résultats publiés (la dernière
  // ouverte n'en a souvent pas encore), et la précédente pour l'évolution.
  const [psiCampaign, setPsiCampaign] = useState<EvaluationCampaign | null>(null);
  const [psiPrevCampaign, setPsiPrevCampaign] = useState<EvaluationCampaign | null>(null);
  useEffect(() => {
    if (!surveyCampaigns.length) return;
    let cancelled = false;
    const get = (c: EvaluationCampaign) =>
      apiClient.get<PsiResults>("/psychological-safety-responses/results/", { params: { campaign: c.id }, silent: true }).then((r) => r.data).catch(() => null);
    const published = (r: PsiResults | null) => {
      const src = r?.organisation?.respondents && !r.company?.respondents ? r.organisation : r?.company;
      return !!src?.published;
    };
    (async () => {
      const list = surveyCampaigns.slice(0, 8);
      for (let i = 0; i < list.length; i++) {
        const r = await get(list[i]);
        if (cancelled) return;
        if (published(r) || i === list.length - 1) {
          setPsi(r);
          setPsiCampaign(list[i]);
          const prev = list[i + 1] ?? surveyCampaigns[i + 1];
          if (prev) {
            const rp = await get(prev);
            if (cancelled) return;
            setPsiBefore(rp);
            setPsiPrevCampaign(prev);
          }
          return;
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [surveyCampaigns]);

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
  const words = ((direction ? direction.name : user?.company_name) ?? "").split(/[\s—–-]+/).filter((w) => w.length > 2 || /^[A-Z0-9]+$/.test(w));
  const shortName = (words.length > 1 ? words.map((w) => w[0]).join("") : words[0] ?? "—").toUpperCase().slice(0, 6);

  // --- Cohésion ---
  const dirCoh = direction ? (cohesion?.directions ?? []).find((d) => d.team === direction.rootId) : undefined;
  const cohScore = direction ? (dirCoh?.published && dirCoh.score != null ? dirCoh.score : null) : cohesion?.organisation?.published && cohesion.organisation.score != null ? cohesion.organisation.score : cohesion?.company_score ?? null;
  const cohRows = (cohesion?.directions ?? []).filter((d) => !direction || (d.team !== direction.rootId && direction.deptIds.includes(d.team))).filter((d) => d.published && d.score != null).sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, 5);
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
  // Même lecture que la page PSI : les avis sur les équipes réunis, sinon les
  // avis donnés sur l'organisation elle-même quand seuls ceux-là existent.
  const psiSource = (r: PsiResults | null) => {
    if (direction) {
      const team = r?.teams?.find((x) => x.team === direction.rootId);
      return team?.consolidated ?? team;
    }
    return r?.organisation?.respondents && !r.company?.respondents ? r.organisation : r?.company;
  };
  const psiCo = psiSource(psi);
  const psiPrevCo = psiSource(psiBefore);
  const psiScore = psiCo?.published && psiCo.global != null ? psiCo.global : null;
  const psiPrev = psiPrevCo?.published && psiPrevCo.global != null ? psiPrevCo.global : null;
  const psiDelta = psiScore !== null && psiPrev !== null ? psiScore - psiPrev : null;
  const psiPos = psiScore === null ? 0 : ((psiScore - 1) / 4) * 100;

  // --- eNPS ---
  const en = direction ? enps?.teams?.find((x) => x.team === direction.rootId) : enps?.company;
  const enScore = en?.published && en.enps != null ? en.enps : null;
  const dist = en?.distribution ?? [];
  const distMax = Math.max(1, ...dist);

  // --- Talents : progression relative vs campagne précédente de la même personne ---
  // ID-3A, ID-TPD et 9 Box : sur le tableau de bord, seuls les directeurs (même ligne que l'Aperçu de l'Équipe Dirigeante).
  const directorIds = new Set(
    leadershipLine(members.filter((m) => m.is_active), members.find((m) => m.role === "COMPANY_ADMIN")?.id).directors.map((m) => m.id)
  );
  // Pour une direction : tout son effectif évalué.
  const nowDirectors = direction ? now : now.filter((e) => directorIds.has(e.user));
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

  const hasEvals = now.length > 0;
  // Ratios des tuiles ID-TPD et 9 Box (mêmes seuils que les planches : 90 % d'objectifs, progression 0 / 6 %).
  const traj = talents.filter((x) => x.prog !== null) as { perf: number; prog: number }[];
  const share = (n: number) => (traj.length ? `${Math.round((n / traj.length) * 100)} %` : "—");
  const avgProg = traj.length ? traj.reduce((a, x) => a + x.prog, 0) / traj.length : 0;
  const cell = (x: { perf: number; prog: number }) => `${x.perf < 75 ? 0 : x.perf < 90 ? 1 : 2}${x.prog <= 0 ? 0 : x.prog < 6 ? 1 : 2}`;
  const inCells = (...cs: string[]) => traj.filter((x) => cs.includes(cell(x))).length;
  const tpdRatios = [
    { key: "up", value: share(traj.filter((x) => x.prog > 0).length), color: GOOD },
    { key: "avg", value: `${avgProg >= 0 ? "+" : "−"}${fmt(Math.abs(avgProg))} %`, color: avgProg >= 0 ? GOOD : BAD },
    { key: "target", value: share(traj.filter((x) => x.perf >= 90).length) },
    { key: "risk", value: share(traj.filter((x) => x.perf < 90 && x.prog < 0).length), color: BAD },
  ].map((r) => ({ ...r, label: t(`rubricsBoard.tpd.ratio.${r.key}`), hint: t(`rubricsBoard.tpd.ratio.${r.key}Hint`) }));
  const boxRatios = [
    { key: "leaders", value: share(inCells("22")), color: "#4A9A52" },
    { key: "pipeline", value: share(inCells("21", "12")), color: "#17A89E" },
    { key: "slowing", value: share(inCells("20")), color: "#D9B42C" },
    { key: "risk", value: share(inCells("00", "10", "01")), color: BAD },
  ].map((r) => ({ ...r, label: t(`rubricsBoard.ninebox.ratio.${r.key}`), hint: t(`rubricsBoard.ninebox.ratio.${r.key}Hint`) }));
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
        "--rb-paper": theme.palette.background.paper,
      })}
    >
      {/* Équipe */}
      <Tile id="team" title={t("rubricsBoard.team.title")} to="/teams" span={{ md: 6, lg: 3 }}>
        <Row label={t("rubricsBoard.team.name")} value={(direction ? direction.name : user?.company_name) ?? "—"} />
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
      <Tile id="relationship" title={t("rubricsBoard.relationship.title")} to="/cohesion?view=relationship" span={{ md: 6, lg: 3 }} show={!direction && shows("/cohesion", "cohesion.relationship")}>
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
            <Typography variant="caption" sx={{ color: MUTED, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.06em" }}>{t("rubricsBoard.psi.global")}{psiCampaign ? ` · ${psiCampaign.name}` : ""}</Typography>
            <Stack direction="row" alignItems="baseline" spacing={0.5} sx={{ mt: "0 !important" }}>
              <Typography sx={{ fontWeight: 800, fontSize: 40, lineHeight: 1, color: INK, ...NUM }}>{fmt(psiScore, 2)}</Typography>
              <Typography sx={{ color: MUTED, fontWeight: 700 }}>/5</Typography>
            </Stack>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Box sx={{ px: 1, py: 0.2, borderRadius: 5, bgcolor: `${GLOBAL_READING_COLORS[globalReading(psiScore)]}22`, color: GLOBAL_READING_COLORS[globalReading(psiScore)], fontSize: 12, fontWeight: 800 }}>
                {t(`rubricsBoard.psi.reading.${globalReading(psiScore)}`)}
              </Box>
              {psiDelta !== null && psiPrevCampaign && (
                <Typography sx={{ fontSize: 12, fontWeight: 700, color: psiDelta >= 0 ? GOOD : BAD, ...NUM }}>
                  {psiDelta >= 0 ? "▲" : "▼"} {fmt(Math.abs(psiDelta), 2)} {t("rubricsBoard.psi.vs", { campaign: psiPrevCampaign.name })}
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
          <Stack spacing={1.25}>
            <Id3aMiniBoard
              large={wide("id3a")}
              people={nowDirectors.map((e) => ({ id: e.user, name: e.user_name, avatar: e.user_avatar, hsi: Number(e.hsi), ssi: Number(e.ssi), altitude: Number(e.altitude_percentage) }))}
            />
            <Stack direction="row" spacing={3} justifyContent="center">
              {([["pme", `${pme.toFixed(0)} %`], ["rpe", `${rpe} %`], ["topr", `${topr} %`]] as const).map(([k, v]) => (
                <Box key={k}>
                  <Tooltip title={t(`rubricsBoard.performance.${k}Label`)} placement="top" arrow>
                    <Typography sx={{ fontSize: 11, fontWeight: 800, color: MUTED, cursor: "help", textDecoration: "underline dotted", textUnderlineOffset: 3 }}>{t(`rubricsBoard.performance.${k}`)}</Typography>
                  </Tooltip>
                  <Typography sx={{ fontSize: 16, fontWeight: 800, color: INK, ...NUM }}>{v}</Typography>
                </Box>
              ))}
            </Stack>
          </Stack>
        )}
      </Tile>

      {/* ID-TPD */}
      <Tile id="tpd" title={t("rubricsBoard.tpd.title")} to="/talents-dashboard" span={{ md: 6, lg: 4 }} show={shows("/talents-dashboard", "talents.trajectory")}>
        {tpd.length === 0 ? (
          <Empty text={noData} />
        ) : (
          <Stack spacing={1.25}>
            <TpdMiniBoard
              large={wide("tpd")}
              people={talents.filter((x) => x.prog !== null).map((x) => ({ id: x.e.user, name: x.e.user_name, avatar: x.e.user_avatar, perf: x.perf, prog: x.prog! }))}
            />
            <Ratios items={tpdRatios} />
          </Stack>
        )}
      </Tile>

      {/* 9 Box */}
      <Tile id="ninebox" title={t("rubricsBoard.ninebox.title")} to="/talents-dashboard" span={{ md: 12, lg: 4 }} show={shows("/talents-dashboard", "talents.boxes")}>
        {tpd.length === 0 ? (
          <Empty text={noData} />
        ) : (
          <Stack spacing={1.25}>
            <NineBoxMiniBoard
              large={wide("ninebox")}
              people={talents.filter((x) => x.prog !== null).map((x) => ({ id: x.e.user, name: x.e.user_name, avatar: x.e.user_avatar, perf: x.perf, prog: x.prog! }))}
            />
            <Ratios items={boxRatios} />
          </Stack>
        )}
      </Tile>
    </Box>
    </BoardContext.Provider>
  );
}
