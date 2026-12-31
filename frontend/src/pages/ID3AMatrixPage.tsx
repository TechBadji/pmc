import { useDisplayScope } from "@/utils/displayScope";
import GapAnalysisCard from "@/components/id3a/GapAnalysisCard";
import CloseOutlinedIcon from "@mui/icons-material/CloseOutlined";
import FitScreenOutlinedIcon from "@mui/icons-material/FitScreenOutlined";
import GridOnOutlinedIcon from "@mui/icons-material/GridOnOutlined";
import ZoomOutMapOutlinedIcon from "@mui/icons-material/ZoomOutMapOutlined";
import MuiTooltip from "@mui/material/Tooltip";
import TrendingDownOutlinedIcon from "@mui/icons-material/TrendingDownOutlined";
import TrendingFlatOutlinedIcon from "@mui/icons-material/TrendingFlatOutlined";
import TrendingUpOutlinedIcon from "@mui/icons-material/TrendingUpOutlined";
import {
  Alert,
  Avatar,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Divider,
  IconButton,
  ListItemText,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Customized,
  LabelList,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts";
import { apiClient } from "@/api/client";
import ReportButton from "@/components/reports/ReportButton";
import { useAppSelector } from "@/app/hooks";
import PageHeader from "@/components/layout/PageHeader";
import type { Department, Evaluation, Paginated, PerformanceRating } from "@/api/types";
import PersonOption, { rankPeopleByHierarchy } from "@/components/PersonOption";
import { departmentHeadId, departmentScopeNames, orderedDepartmentOptions } from "@/utils/departments";
import StatCard from "@/components/StatCard";
import { CHART_NEUTRALS, performanceColors } from "@/theme";

// Axes gradués jusqu'à 6 : le barème ID-3A va de 1 à 5, mais une performance
// exceptionnelle peut se situer au-delà de 5 — sans cette marge, un point à
// 5,5 serait collé au bord du repère, voire hors cadre. La frontière des
// quadrants reste à 2,5, milieu du barème et non de l'axe.
/** Bornes des deux axes — les mêmes des deux côtés, jusqu'à 6. Tout ce qui
 *  dessine la grille — fond, quadrants, mini-graphe — s'appuie sur la borne
 *  de son propre axe (`AXIS_MAX_Y` séparé de `AXIS_MAX`) pour qu'un futur
 *  écart entre les deux n'oblige pas à reprendre ces fonctions. Les cadrans
 *  restent découpés à 2,5 sur chaque axe. */
const AXIS_MAX = 6;
const AXIS_MAX_Y = 6;
/** Début des deux axes : l'échelle des compétences commence à 1. */
const AXIS_MIN = 1;
/** Niveau moyen d'une compétence (3 sur 5, Hard comme Soft Skills) : il sépare les quadrants. */
const ID3A_MID = 3;

type Domain = [number, number];
const FULL_DOMAIN: Domain = [AXIS_MIN, AXIS_MAX];

/** Cadrage « ajusté aux données » : de la plus petite à la plus grande note
 *  affichée, avec une marge pour les vignettes, arrondi au 0,5 et sans jamais
 *  perdre 3 (frontière des zones) — les quatre zones restent visibles. */
function fitDomain(values: number[]): Domain {
  if (!values.length) return FULL_DOMAIN;
  let lo = Math.min(ID3A_MID, ...values) - 0.3;
  let hi = Math.max(ID3A_MID, ...values) + 0.3;
  lo = Math.max(AXIS_MIN, Math.floor(lo * 2) / 2);
  hi = Math.min(AXIS_MAX, Math.ceil(hi * 2) / 2);
  // Étendue minimale de 2 points : un groupe très resserré ne doit pas
  // donner l'illusion de grands écarts.
  while (hi - lo < 2) {
    if (lo > AXIS_MIN) lo -= 0.5;
    if (hi - lo < 2 && hi < AXIS_MAX) hi += 0.5;
  }
  return [lo, hi];
}

function ticksFor([lo, hi]: Domain, step: number, offset = 0) {
  const out: number[] = [];
  for (let v = lo + offset; v <= hi + 1e-9; v += step) out.push(Math.round(v * 100) / 100);
  return out;
}


const ALL_RATINGS: PerformanceRating[] = ["VERY_LOW", "LOW", "AVERAGE", "GOOD", "OUTSTANDING"];

interface Point {
  userId: number;
  x: number; // SSI — Attitudes (Soft Skills)
  y: number; // HSI — Aptitudes (Hard Skills)
  z: number;
  name: string;
  position: string;
  department: string | null;
  age: number | null;
  avatar: string | null;
  rating: PerformanceRating;
  altitude: string;
  campaignName: string;
  campaignStartDate: string;
  hsi: number;
  ssi: number;
}

function toPoint(e: Evaluation): Point {
  return {
    userId: e.user,
    // Position d'affichage bornée au repère (qui commence à 1) ; la note
    // réelle reste dans hsi/ssi, montrée telle quelle dans la bulle.
    x: Math.min(AXIS_MAX, Math.max(AXIS_MIN, Number(e.ssi))),
    y: Math.min(AXIS_MAX_Y, Math.max(AXIS_MIN, Number(e.hsi))),
    z: 200,
    name: e.user_name,
    position: e.user_position,
    department: e.user_department,
    age: e.user_age,
    avatar: e.user_avatar,
    rating: e.performance_rating,
    altitude: e.altitude_percentage,
    campaignName: e.campaign_name,
    campaignStartDate: e.campaign_start_date,
    hsi: Number(e.hsi),
    ssi: Number(e.ssi),
  };
}

const DECLUTTER_MIN_DIST = 0.3;

/** Écarte doucement les points trop proches (positions HSI/SSI voisines) pour
 * qu'ils restent distinguables à l'affichage, sans jamais les éloigner
 * beaucoup de leur véritable position — utile dès qu'une quarantaine de
 * collaborateurs se trouvent affichés en même temps ("Toute l'entreprise").
 * Les notes réelles (hsi/ssi) ne sont pas modifiées, seules les coordonnées
 * d'affichage (x/y) bougent ; la note affichée au clic reste donc exacte. */
function declutterPoints(points: Point[]): Point[] {
  if (points.length < 2) return points;
  const adjusted = points.map((p) => ({ ...p }));
  for (let iteration = 0; iteration < 40; iteration++) {
    let moved = false;
    for (let i = 0; i < adjusted.length; i++) {
      for (let j = i + 1; j < adjusted.length; j++) {
        const dx = adjusted[j].x - adjusted[i].x;
        const dy = adjusted[j].y - adjusted[i].y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < DECLUTTER_MIN_DIST) {
          moved = true;
          const push = (DECLUTTER_MIN_DIST - dist) / 2;
          const ux = dist > 0.0001 ? dx / dist : 1;
          const uy = dist > 0.0001 ? dy / dist : 0;
          adjusted[i].x -= ux * push;
          adjusted[i].y -= uy * push;
          adjusted[j].x += ux * push;
          adjusted[j].y += uy * push;
        }
      }
    }
    if (!moved) break;
  }
  adjusted.forEach((p) => {
    p.x = Math.min(AXIS_MAX, Math.max(AXIS_MIN, p.x));
    p.y = Math.min(AXIS_MAX_Y, Math.max(AXIS_MIN, p.y));
  });
  return adjusted;
}

function CustomTooltip({ active, payload }: any) {
  const { t } = useTranslation();
  if (!active || !payload?.length) return null;
  const p: Point = payload[0].payload;
  return (
    <Paper elevation={0} sx={{ p: 1.5, minWidth: 200, border: "1px solid", borderColor: "divider" }}>
      <Stack direction="row" spacing={1.25} alignItems="center">
        <Avatar src={p.avatar ?? undefined} sx={{ width: 32, height: 32, fontSize: 14, bgcolor: "primary.main" }}>
          {p.name.charAt(0).toUpperCase()}
        </Avatar>
        <Box>
          <Typography variant="subtitle2" fontWeight={700} lineHeight={1.2}>
            {p.name}
          </Typography>
          <Typography variant="caption" color="text.secondary" display="block">
            {p.position}
            {p.age ? ` · ${p.age} ${t("common.years")}` : ""}
          </Typography>
          {p.department && (
            <Typography variant="caption" color="text.secondary">
              {p.department}
            </Typography>
          )}
        </Box>
      </Stack>
      <Typography variant="body2" sx={{ mt: 0.75 }}>
        Aptitudes (HSI): <strong>{p.hsi.toFixed(1)}</strong> · Attitudes (SSI):{" "}
        <strong>{p.ssi.toFixed(1)}</strong>
      </Typography>
      <Typography variant="body2" sx={{ color: performanceColors[p.rating] }}>
        Altitude: <strong>{p.altitude}%</strong> — {t(`common.performance.${p.rating}`)} ({p.campaignName})
      </Typography>
      <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5, display: "block" }}>
        {t("id3aMatrix.clickHint")}
      </Typography>
    </Paper>
  );
}

const DOT_TRANSITION = "r 0.15s ease, width 0.15s ease, height 0.15s ease, x 0.15s ease, y 0.15s ease";

/** Point d'une position (actuelle ou de comparaison) : photo découpée en
 * cercle, cerclée de la couleur du palier de performance à cette période —
 * reprend le rendu des matrices ID-3A du PDF ID-PMC (photo du directeur
 * entourée d'un anneau de couleur). La position de comparaison réutilise le
 * même rendu, en plus estompé, pour rester lisible sans la confondre avec la
 * position actuelle. Grossit légèrement au survol de la souris pour mieux
 * mettre en valeur le visage du collaborateur. */
function PhotoDot({ cx, cy, payload, dimmed, onSelect }: any) {
  const { t } = useTranslation();
  const [hovered, setHovered] = useState(false);
  const p: Point = payload;
  // Vignettes agrandies pour que le visage se reconnaisse sans survol, comme
  // sur la planche TPD-VISIO où les silhouettes se lisent de loin. Le gain au
  // survol est réduit d'autant : parti d'un rayon presque double, l'ancien
  // bond de 20 pixels aurait fait sauter la vignette par-dessus ses voisines.
  const baseR = dimmed ? 22 : 28;
  const r = hovered ? baseR + 16 : baseR;
  // Épaisseur de l'anneau proportionnelle au rayon (et non fixe), pour que
  // la couleur reste bien présente tout autour de la photo même une fois
  // agrandie au survol, au lieu de devenir un mince filet à peine visible.
  const ringWidth = r * (dimmed ? 0.27 : 0.26);
  const color = performanceColors[p.rating];
  const photoR = r - ringWidth;
  // Identifiant sans espace ni accent : une référence CSS url(#...) non
  // citée casse silencieusement dès qu'elle contient un espace (ex. "Semestre
  // 1 2025"), ce qui désactive le clip-path et affiche la photo en carré non
  // découpé au lieu d'un cercle — la date de campagne (format ISO) est un
  // identifiant sûr et déjà unique par utilisateur.
  const clipId = `id3a-clip-${p.userId}-${p.campaignStartDate}`;
  return (
    <g
      style={{ cursor: "pointer" }}
      opacity={dimmed && !hovered ? 0.6 : 1}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={() => onSelect?.(p)}
      tabIndex={0}
      role="button"
      aria-label={`${p.name} — ${t("dashboard.manager.altitude")} ${p.altitude}% — ${t(`common.performance.${p.rating}`)}`}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect?.(p);
        }
      }}
    >
      <defs>
        {/* Pas de transition CSS ici : un clip-path animé référencé via
            <clipPath>/url() n'est pas fiable dans tous les navigateurs et
            peut faire apparaître la photo non découpée (carrée) — seule
            l'image elle-même (ci-dessous) a besoin d'animer en douceur. */}
        <clipPath id={clipId}>
          <circle cx={cx} cy={cy} r={photoR} />
        </clipPath>
      </defs>
      {/* Halo de séparation dessiné à l'extérieur de l'anneau (jamais par-
          dessus), pour que la couleur du palier de performance enroule tout
          le tour de la photo sans être entamée par le liseré blanc. */}
      <circle cx={cx} cy={cy} r={r + 1.5} fill={CHART_NEUTRALS.halo} style={{ transition: DOT_TRANSITION }} />
      {/* Anneau de couleur du palier de performance, renforcé pour rester
          bien visible même sur les points estompés de l'historique. */}
      <circle cx={cx} cy={cy} r={r} fill={color} style={{ transition: DOT_TRANSITION }} />
      {p.avatar ? (
        <image
          href={p.avatar}
          x={cx - photoR}
          y={cy - photoR}
          width={photoR * 2}
          height={photoR * 2}
          clipPath={`url(#${clipId})`}
          preserveAspectRatio="xMidYMid slice"
          style={{ transition: DOT_TRANSITION }}
        />
      ) : (
        <>
          <circle cx={cx} cy={cy} r={photoR} fill="#2E8FCB" style={{ transition: DOT_TRANSITION }} />
          <text
            x={cx}
            y={cy}
            textAnchor="middle"
            dominantBaseline="central"
            fill="#fff"
            fontSize={Math.round(photoR * 1.1)}
            fontWeight={700}
            style={{ transition: "font-size 0.15s ease" }}
          >
            {p.name.charAt(0).toUpperCase()}
          </text>
        </>
      )}
      {/* Altitude affichée au-dessus de l'anneau — liseré clair "peint" sous
          le texte (paintOrder) pour rester lisible par-dessus la grille ou
          d'autres vignettes, sans avoir besoin d'un fond opaque séparé. */}
      <text
        x={cx}
        y={cy - r - 6}
        textAnchor="middle"
        fontSize={hovered ? 15 : 13}
        fontWeight={700}
        fill={color}
        stroke={CHART_NEUTRALS.halo}
        strokeWidth={3}
        paintOrder="stroke"
        style={{ transition: DOT_TRANSITION }}
      >
        {p.altitude}%
      </text>
    </g>
  );
}

/** Point de départ d'une trajectoire (campagne la plus ancienne) : un simple
 * point à la couleur du palier, avec la performance au-dessus et les deux
 * indices (Aptitudes · Attitudes) en dessous ; la vignette photo est gardée
 * pour le point d'arrivée. */
function StartDot({ cx, cy, payload, onSelect }: any) {
  const { t } = useTranslation();
  const p: Point = payload;
  const color = performanceColors[p.rating];
  const fmt = (v: number) => v.toFixed(1).replace(".", ",");
  return (
    <g
      style={{ cursor: "pointer" }}
      onClick={() => onSelect?.(p)}
      tabIndex={0}
      role="button"
      aria-label={`${p.name} — ${p.campaignName} — ${t("dashboard.manager.altitude")} ${p.altitude}% — HSI ${fmt(p.hsi)} · SSI ${fmt(p.ssi)}`}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect?.(p);
        }
      }}
    >
      <circle cx={cx} cy={cy} r={START_R + 1.5} fill={CHART_NEUTRALS.halo} />
      <circle cx={cx} cy={cy} r={START_R} fill={color} />
      <text x={cx} y={cy - START_R - 7} textAnchor="middle" fontSize={13} fontWeight={700} fill={color}
        stroke={CHART_NEUTRALS.halo} strokeWidth={3} paintOrder="stroke">
        {p.altitude}%
      </text>
      <text x={cx} y={cy + START_R + 16} textAnchor="middle" fontSize={11} fontWeight={600} fill="#5A6170"
        stroke={CHART_NEUTRALS.halo} strokeWidth={3} paintOrder="stroke">
        HSI {fmt(p.hsi)} · SSI {fmt(p.ssi)}
      </text>
    </g>
  );
}

/** Recule chaque extrémité d'un segment le long de sa direction, du rayon du
 * point qu'elle touche — sans ça, la pointe de la flèche (dessinée au centre
 * exact du point d'arrivée) se retrouve entièrement cachée sous le cercle
 * photo, plus grand, dessiné par-dessus. */
function shrinkLine(x1: number, y1: number, x2: number, y2: number, startR: number, endR: number) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.sqrt(dx * dx + dy * dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;
  return {
    x1: x1 + ux * startR,
    y1: y1 + uy * startR,
    x2: x2 - ux * endR,
    y2: y2 - uy * endR,
  };
}

const START_R = 9;
// Rayons réels des extrémités : vignette photo d'arrivée (PhotoDot, 28) et point de départ (StartDot).
const DOT_RADIUS = { full: 28, dimmed: START_R };
// Écart entre la pointe d'une flèche et la vignette qu'elle vise. À 3 px, la
// pointe affleurait le halo (rayon + 1,5) et paraissait toucher la photo ; 8 px
// laissent la flèche s'arrêter visiblement avant, comme sur le tracé du
// tableau de bord des talents.
const ARROW_GAP = 8;

/** Flèches reliant, pour chaque personne présente dans les deux périodes, sa
 * position de comparaison à sa position actuelle sur la matrice — rendu via
 * <Customized/> pour accéder aux échelles pixels réelles calculées par
 * Recharts (xAxisMap/yAxisMap), nécessaire puisque les deux jeux de points
 * sont deux <Scatter/> indépendants qui ne se "voient" pas entre eux. */
function MatrixConnectors({ xAxisMap, yAxisMap, currentPoints, comparePoints }: any) {
  const xAxis = xAxisMap?.[0];
  const yAxis = yAxisMap?.[0];
  if (!xAxis || !yAxis || !comparePoints?.length) return null;
  const compareByUser = new Map<number, Point>(comparePoints.map((p: Point) => [p.userId, p]));
  return (
    <g>
      <defs>
        <marker id="id3a-matrix-arrow" markerWidth="9" markerHeight="9" refX="6.5" refY="3.5" orient="auto">
          <path d="M0,0 L7,3.5 L0,7 Z" fill={CHART_NEUTRALS.connectorArrow} />
        </marker>
      </defs>
      {currentPoints.map((cp: Point) => {
        const prev = compareByUser.get(cp.userId);
        if (!prev) return null;
        // La flèche pointe toujours vers la période la plus récente des deux,
        // que ce soit "Période" ou "Comparer avec" qui soit postérieure.
        // prev vient toujours du Scatter estompé (rayon 15), cp du Scatter
        // plein (rayon 19), quel que soit l'ordre chronologique des deux.
        const prevIsOlder = prev.campaignStartDate <= cp.campaignStartDate;
        const older = prevIsOlder ? prev : cp;
        const newer = prevIsOlder ? cp : prev;
        // Départ (le plus ancien) en simple point, arrivée en vignette photo.
        const olderR = DOT_RADIUS.dimmed;
        const newerR = DOT_RADIUS.full;
        if (xAxis.scale(older.x) === xAxis.scale(newer.x) && yAxis.scale(older.y) === yAxis.scale(newer.y)) return null;
        const { x1, y1, x2, y2 } = shrinkLine(
          xAxis.scale(older.x),
          yAxis.scale(older.y),
          xAxis.scale(newer.x),
          yAxis.scale(newer.y),
          olderR + ARROW_GAP,
          newerR + ARROW_GAP
        );
        return (
          <line
            key={cp.userId}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke={CHART_NEUTRALS.connectorArrow}
            strokeWidth={1.75}
            strokeDasharray="6 4"
            strokeLinecap="round"
            markerEnd="url(#id3a-matrix-arrow)"
          />
        );
      })}
    </g>
  );
}

/** Chaîne de flèches reliant, année après année, toutes les positions d'une
 * même personne sur la matrice — utilisée quand un seul dirigeant/membre est
 * isolé via les filtres, pour visualiser sa trajectoire complète sur la
 * période choisie plutôt qu'un simple avant/après. */
function MatrixTrail({ xAxisMap, yAxisMap, trail }: any) {
  const xAxis = xAxisMap?.[0];
  const yAxis = yAxisMap?.[0];
  if (!xAxis || !yAxis || !trail || trail.length < 2) return null;
  return (
    <g>
      <defs>
        <marker id="id3a-trail-arrow" markerWidth="9" markerHeight="9" refX="6.5" refY="3.5" orient="auto">
          <path d="M0,0 L7,3.5 L0,7 Z" fill={CHART_NEUTRALS.connectorArrow} />
        </marker>
      </defs>
      {trail.slice(1).map((p: Point, i: number) => {
        const prev = trail[i];
        // prev est toujours un point estompé (rayon 15) ; p n'est plein
        // (rayon 19) que pour le dernier segment, qui rejoint la période la
        // plus récente rendue en pleine taille.
        const pR = i === trail.length - 2 ? DOT_RADIUS.full : DOT_RADIUS.dimmed;
        if (xAxis.scale(prev.x) === xAxis.scale(p.x) && yAxis.scale(prev.y) === yAxis.scale(p.y)) return null;
        const { x1, y1, x2, y2 } = shrinkLine(
          xAxis.scale(prev.x),
          yAxis.scale(prev.y),
          xAxis.scale(p.x),
          yAxis.scale(p.y),
          DOT_RADIUS.dimmed + ARROW_GAP,
          pR + ARROW_GAP
        );
        return (
          <line
            key={p.campaignName}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke={CHART_NEUTRALS.connectorArrow}
            strokeWidth={1.75}
            strokeDasharray="6 4"
            strokeLinecap="round"
            markerEnd="url(#id3a-trail-arrow)"
          />
        );
      })}
    </g>
  );
}

/** Repères de zones en fond de matrice : une croix discrète au point milieu
 * (2,5 / 2,5) et un libellé par cadran, pour donner un sens de lecture
 * immédiat sans ajouter de couleur (les couleurs restent réservées aux
 * paliers de performance des vignettes, seul canal identitaire du graphe). */
/** Fond gris clair optionnel de la zone de tracé, dessiné avant les
 * quadrants/points (voir `matrixBackground`) — mêmes coordonnées d'échelle
 * que MatrixQuadrants pour rester pixel-parfait avec les axes. */
function MatrixBackground({ xAxisMap, yAxisMap, enabled, xDomain = FULL_DOMAIN, yDomain = FULL_DOMAIN }: any) {
  if (!enabled) return null;
  const xAxis = xAxisMap?.[0];
  const yAxis = yAxisMap?.[0];
  if (!xAxis || !yAxis) return null;
  // Cadrans teintés, comme dans le rapport PDF ID-3A.
  const xl = xAxis.scale(xDomain[0]);
  const xh = xAxis.scale(xDomain[1]);
  const yl = yAxis.scale(yDomain[0]);
  const yh = yAxis.scale(yDomain[1]);
  const xm = xAxis.scale(Math.min(Math.max(ID3A_MID, xDomain[0]), xDomain[1]));
  const ym = yAxis.scale(Math.min(Math.max(ID3A_MID, yDomain[0]), yDomain[1]));
  const rect = (x1: number, y1: number, x2: number, y2: number, fill: string) => (
    <rect x={Math.min(x1, x2)} y={Math.min(y1, y2)} width={Math.abs(x2 - x1)} height={Math.abs(y2 - y1)} fill={fill} />
  );
  return (
    <g>
      {rect(xl, ym, xm, yl, QUAD_TINTS.watch)}
      {rect(xm, ym, xh, yl, QUAD_TINTS.relational)}
      {rect(xl, yh, xm, ym, QUAD_TINTS.experts)}
      {rect(xm, yh, xh, ym, QUAD_TINTS.talents)}
    </g>
  );
}

const QUAD_TINTS = { watch: "#FBECEC", relational: "#E7F6F4", experts: "#EAF2FA", talents: "#E9F4EA" };
const QUAD_NAVY = "#1F2A44";
const HIGH_GREEN = "#4A9A52";
/** Niveau élevé d'une compétence (4 sur 5). */
const ID3A_HIGH = 4;

function MatrixQuadrants({ xAxisMap, yAxisMap, xDomain = FULL_DOMAIN, yDomain = FULL_DOMAIN }: any) {
  const { t } = useTranslation();
  const xAxis = xAxisMap?.[0];
  const yAxis = yAxisMap?.[0];
  if (!xAxis || !yAxis) return null;
  const x0 = xAxis.scale(xDomain[0]);
  const x5 = xAxis.scale(xDomain[1]);
  const xMid = xAxis.scale(ID3A_MID);
  const y0 = yAxis.scale(yDomain[0]);
  const y5 = yAxis.scale(yDomain[1]);
  const yMid = yAxis.scale(ID3A_MID);
  const inX = (v: number) => v > xDomain[0] && v < xDomain[1];
  const inY = (v: number) => v > yDomain[0] && v < yDomain[1];
  const hx = xAxis.scale(ID3A_HIGH);
  const hy = yAxis.scale(ID3A_HIGH);
  const labelStyle = { fontSize: 13, fontWeight: 600, letterSpacing: 0.3, fill: QUAD_NAVY } as const;
  const highStyle = { fontSize: 11, fontWeight: 600, fill: HIGH_GREEN } as const;

  return (
    <g>
      {inX(ID3A_MID) && <line x1={xMid} y1={y5} x2={xMid} y2={y0} stroke={QUAD_NAVY} strokeWidth={2} strokeDasharray="6 4" />}
      {inY(ID3A_MID) && <line x1={x0} y1={yMid} x2={x5} y2={yMid} stroke={QUAD_NAVY} strokeWidth={2} strokeDasharray="6 4" />}
      {inX(ID3A_HIGH) && (
        <>
          <line x1={hx} y1={y5} x2={hx} y2={y0} stroke={HIGH_GREEN} strokeWidth={1.75} strokeDasharray="4 4" />
          <text x={hx + 6} y={y0 - 26} style={highStyle}>4 · élevé</text>
        </>
      )}
      {inY(ID3A_HIGH) && (
        <>
          <line x1={x0} y1={hy} x2={x5} y2={hy} stroke={HIGH_GREEN} strokeWidth={1.75} strokeDasharray="4 4" />
          <text x={x5 - 6} y={hy - 6} textAnchor="end" style={highStyle}>4 · élevé</text>
        </>
      )}
      <text x={x0 + 12} y={y5 + 22} textAnchor="start" style={labelStyle}>
        {t("id3aMatrix.quadrantExperts").toUpperCase()}
      </text>
      <text x={x5 - 12} y={y5 + 22} textAnchor="end" style={labelStyle}>
        {t("id3aMatrix.quadrantTalents").toUpperCase()}
      </text>
      <text x={x0 + 12} y={y0 - 10} textAnchor="start" style={labelStyle}>
        {t("id3aMatrix.quadrantWatch").toUpperCase()}
      </text>
      <text x={x5 - 12} y={y0 - 10} textAnchor="end" style={labelStyle}>
        {t("id3aMatrix.quadrantRelational").toUpperCase()}
      </text>
    </g>
  );
}

const NONE_PERIOD = "__none__";

// Bleu du logo — couleur de la courbe de progression de l'Altitude.
const PROGRESSION_COLOR = "#2E8FCB";

interface ObjectivePair {
  current: Point;
  prev: Point | null;
}

/** Mini-graphique Aptitudes × Attitudes pour une personne : position
 * précédente (gris) vs position objectif/actuelle (couleur du palier), avec
 * projections en pointillés sur les deux axes — reprend le style de la
 * fiche "ID-3A du Manager" du PDF ID-PMC. */
function ObjectiveMiniChart({ current, prev }: ObjectivePair) {
  const W = 200;
  const H = 140;
  const ML = 26;
  const MB = 18;
  const MT = 10;
  const MR = 10;
  const plotW = W - ML - MR;
  const plotH = H - MT - MB;
  const sx = (v: number) => ML + (v / AXIS_MAX) * plotW;
  const sy = (v: number) => MT + plotH - (v / AXIS_MAX_Y) * plotH;
  const color = performanceColors[current.rating];

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={140}>
      {/* axes */}
      <line x1={ML} y1={MT} x2={ML} y2={MT + plotH} stroke={CHART_NEUTRALS.plotAxisLine} strokeWidth={1} />
      <line x1={ML} y1={MT + plotH} x2={ML + plotW} y2={MT + plotH} stroke={CHART_NEUTRALS.plotAxisLine} strokeWidth={1} />
      <text x={ML - 4} y={MT + 4} textAnchor="end" fontSize={8} fill="#898781">{AXIS_MAX_Y}</text>
      <text x={ML - 4} y={MT + plotH} textAnchor="end" fontSize={8} fill="#898781">0</text>
      <text x={ML} y={H - 2} textAnchor="start" fontSize={8} fill="#898781">0</text>
      <text x={ML + plotW} y={H - 2} textAnchor="end" fontSize={8} fill="#898781">{AXIS_MAX}</text>

      {prev && (
        <g>
          <line x1={sx(prev.x)} y1={sy(prev.y)} x2={sx(prev.x)} y2={MT + plotH} stroke={CHART_NEUTRALS.trailMarker} strokeDasharray="2,2" />
          <line x1={ML} y1={sy(prev.y)} x2={sx(prev.x)} y2={sy(prev.y)} stroke={CHART_NEUTRALS.trailMarker} strokeDasharray="2,2" />
          <circle cx={sx(prev.x)} cy={sy(prev.y)} r={6} fill={CHART_NEUTRALS.trailMarker} stroke="#fff" strokeWidth={1.5} />
          <text x={sx(prev.x) + 8} y={sy(prev.y) + 3} fontSize={9} fill="#898781">
            {prev.altitude}%
          </text>
        </g>
      )}

      <g>
        <line x1={sx(current.x)} y1={sy(current.y)} x2={sx(current.x)} y2={MT + plotH} stroke={color} strokeDasharray="2,2" />
        <line x1={ML} y1={sy(current.y)} x2={sx(current.x)} y2={sy(current.y)} stroke={color} strokeDasharray="2,2" />
        {prev && (
          <line
            x1={sx(prev.x)}
            y1={sy(prev.y)}
            x2={sx(current.x)}
            y2={sy(current.y)}
            stroke={color}
            strokeWidth={1.25}
            markerEnd="url(#id3a-arrow)"
          />
        )}
        <circle cx={sx(current.x)} cy={sy(current.y)} r={7} fill={color} stroke="#fff" strokeWidth={1.5} />
        <text x={sx(current.x) + 9} y={sy(current.y) + 3} fontSize={9} fontWeight={700} fill={color}>
          {current.altitude}%
        </text>
      </g>

      <defs>
        <marker id="id3a-arrow" markerWidth="6" markerHeight="6" refX="4" refY="3" orient="auto">
          <path d="M0,0 L6,3 L0,6 Z" fill={color} />
        </marker>
      </defs>
    </svg>
  );
}

function DeltaChip({ current, prev }: { current: number; prev: number | null }) {
  if (prev === null) return <Typography variant="caption" color="text.secondary">—</Typography>;
  const delta = Math.round((current - prev) * 10) / 10;
  if (delta > 0.05)
    return (
      <Stack direction="row" spacing={0.25} alignItems="center" sx={{ color: "success.main" }}>
        <TrendingUpOutlinedIcon fontSize="inherit" />
        <Typography variant="caption" fontWeight={700}>+{delta}</Typography>
      </Stack>
    );
  if (delta < -0.05)
    return (
      <Stack direction="row" spacing={0.25} alignItems="center" sx={{ color: "error.main" }}>
        <TrendingDownOutlinedIcon fontSize="inherit" />
        <Typography variant="caption" fontWeight={700}>{delta}</Typography>
      </Stack>
    );
  return (
    <Stack direction="row" spacing={0.25} alignItems="center" sx={{ color: "text.secondary" }}>
      <TrendingFlatOutlinedIcon fontSize="inherit" />
      <Typography variant="caption">0</Typography>
    </Stack>
  );
}

function ObjectiveCard({ pair }: { pair: ObjectivePair }) {
  const { t } = useTranslation();
  const { current, prev } = pair;
  return (
    <Paper elevation={0} sx={{ p: 2, border: "1px solid", borderColor: "divider", width: 260 }}>
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1 }}>
        <Avatar src={current.avatar ?? undefined} sx={{ width: 36, height: 36, bgcolor: "primary.main", fontSize: 14 }}>
          {current.name.charAt(0).toUpperCase()}
        </Avatar>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="body2" fontWeight={700} noWrap>
            {current.name}
          </Typography>
          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: "block" }}>
            {current.position}
          </Typography>
        </Box>
      </Stack>

      <ObjectiveMiniChart current={current} prev={prev} />

      <Table size="small" sx={{ mt: 1 }}>
        <TableHead>
          <TableRow>
            <TableCell sx={{ p: 0.5 }} />
            <TableCell sx={{ p: 0.5 }} align="right">
              {prev?.campaignName ?? "—"}
            </TableCell>
            <TableCell sx={{ p: 0.5 }} align="right">
              {current.campaignName}
            </TableCell>
            <TableCell sx={{ p: 0.5 }} align="right">
              Δ
            </TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          <TableRow>
            <TableCell sx={{ p: 0.5 }}>HSI</TableCell>
            <TableCell sx={{ p: 0.5 }} align="right">{prev ? prev.hsi.toFixed(1) : "—"}</TableCell>
            <TableCell sx={{ p: 0.5 }} align="right">{current.hsi.toFixed(1)}</TableCell>
            <TableCell sx={{ p: 0.5 }} align="right">
              <DeltaChip current={current.hsi} prev={prev?.hsi ?? null} />
            </TableCell>
          </TableRow>
          <TableRow>
            <TableCell sx={{ p: 0.5 }}>SSI</TableCell>
            <TableCell sx={{ p: 0.5 }} align="right">{prev ? prev.ssi.toFixed(1) : "—"}</TableCell>
            <TableCell sx={{ p: 0.5 }} align="right">{current.ssi.toFixed(1)}</TableCell>
            <TableCell sx={{ p: 0.5 }} align="right">
              <DeltaChip current={current.ssi} prev={prev?.ssi ?? null} />
            </TableCell>
          </TableRow>
          <TableRow>
            <TableCell sx={{ p: 0.5 }}>{t("id3aMatrix.perfShort")}</TableCell>
            <TableCell sx={{ p: 0.5 }} align="right">{prev ? `${prev.altitude}%` : "—"}</TableCell>
            <TableCell sx={{ p: 0.5 }} align="right">{current.altitude}%</TableCell>
            <TableCell sx={{ p: 0.5 }} align="right">
              <DeltaChip current={Number(current.altitude)} prev={prev ? Number(prev.altitude) : null} />
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </Paper>
  );
}

export default function ID3AMatrixPage() {
  const { t } = useTranslation();
  const { user } = useAppSelector((s) => s.auth);
  const canFilterLeadership = user?.role === "COMPANY_ADMIN" || user?.role === "SUPER_ADMIN";
  const isManager = user?.role === "MANAGER";
  const isCompanyAdmin = user?.role === "COMPANY_ADMIN";

  const [allEvaluations, setAllEvaluations] = useState<Evaluation[]>([]);
  const [departmentRecords, setDepartmentRecords] = useState<Department[]>([]);
  const [selectedCampaignId, setSelectedCampaignId] = useState<number | "">("");
  const [compareCampaignId, setCompareCampaignId] = useState<number | typeof NONE_PERIOD>(NONE_PERIOD);
  const [leadershipOnly, setLeadershipOnly] = useState(true);
  const [directorFilter, setDirectorFilter] = useState<number | "">("");
  const [memberFilter, setMemberFilter] = useState<number | "">("");
  const [departmentFilter, setDepartmentFilter] = useState<string>("");
  // Tri/filtre sur le palier de performance — vide = tous les paliers
  // affichés. Permet ex. d'isoler les plus performants (Bonne +
  // Exceptionnelle) ou de ne montrer que les performances moyennes.
  const [ratingFilter, setRatingFilter] = useState<PerformanceRating[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  // Rappel des filtres de la page dans la fenêtre « Générer un rapport ».
  const reportFilters = [
    // Campagne et comparaison : rappelées par le dialogue lui-même, d'après ses propres champs.
    `${t("common.department")} : ${departmentFilter || t("id3aMatrix.allDepartments")}`,
    ...(memberFilter !== "" ? [`${t("reports.filter.person")} : ${allEvaluations.find((e) => e.user === memberFilter)?.user_name ?? "—"}`] : []),
    ...(memberFilter === "" && directorFilter !== "" ? [`${t("reports.filter.person")} : ${allEvaluations.find((e) => e.user === directorFilter)?.user_name ?? "—"}`] : []),
  ].join(" · ");
  const displayScope = useDisplayScope();
  const [viewMode, setViewMode] = useState<"matrix" | "objectives" | "final">(() => displayScope.firstShown("matrix", ["matrix", "objectives"] as const));
  const [matrixBackground, setMatrixBackground] = useState(true);
  /** Axes ajustés aux notes affichées (par défaut) ou échelle complète 1-6. */
  const [fitToData, setFitToData] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [compareNotice, setCompareNotice] = useState(false);

  function loadEvaluations() {
    setLoading(true);
    setLoadError(false);
    apiClient
      .get<Paginated<Evaluation>>("/evaluations/", { params: { page_size: 500 } })
      .then((r) => {
        setAllEvaluations(r.data.results);
        const sorted = [...r.data.results].sort((a, b) => a.campaign_start_date.localeCompare(b.campaign_start_date));
        if (sorted.length) setSelectedCampaignId(sorted[sorted.length - 1].campaign);
      })
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
    // Hiérarchie des départements : seule source qui relie un service à sa
    // direction, une évaluation ne portant que le nom du département.
    apiClient
      // Liste secondaire (hiérarchie des services) : son absence ne bloque pas l'écran.
      .get<Paginated<Department>>("/departments/", { params: { page_size: 500 }, silent: true })
      .then((r) => setDepartmentRecords(r.data.results))
      .catch(() => setDepartmentRecords([]));
  }

  useEffect(loadEvaluations, []);

  // Campagnes distinctes présentes dans les évaluations chargées, triées
  // chronologiquement (date de début) — remplace l'ancien tri par chaîne de
  // caractères sur un champ "période" en texte libre.
  const campaignOptions = useMemo(() => {
    const byId = new Map<number, { id: number; name: string; start_date: string }>();
    allEvaluations.forEach((e) => {
      byId.set(e.campaign, { id: e.campaign, name: e.campaign_name, start_date: e.campaign_start_date });
    });
    return Array.from(byId.values()).sort((a, b) => a.start_date.localeCompare(b.start_date));
  }, [allEvaluations]);

  const directors = useMemo(() => {
    const byId = new Map<number, string>();
    allEvaluations.forEach((e) => {
      if (e.user_role !== "MEMBER") byId.set(e.user, e.user_name);
    });
    return Array.from(byId.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [allEvaluations]);

  const showDirectorFilter = canFilterLeadership && leadershipOnly;

  /** Collaborateurs évalués, regroupés par département puis triés par nom :
   * dans une entreprise de plusieurs dizaines de personnes, une liste à plat
   * oblige à connaître le nom exact avant de chercher. */
  const peopleByDepartment = useMemo(() => {
    const byId = new Map<number, { id: number; name: string; position: string; department: string }>();
    allEvaluations.forEach((e) =>
      byId.set(e.user, {
        id: e.user,
        name: e.user_name,
        position: e.user_position,
        department: e.user_department ?? "",
      })
    );
    const groups = new Map<string, { id: number; name: string; position: string }[]>();
    Array.from(byId.values()).forEach((p) => {
      if (!groups.has(p.department)) groups.set(p.department, []);
      groups.get(p.department)!.push({ id: p.id, name: p.name, position: p.position });
    });
    return Array.from(groups.entries())
      .map(([department, members]) => ({
        department,
        members: members.sort((a, b) => a.name.localeCompare(b.name)),
      }))
      .sort((a, b) => a.department.localeCompare(b.department));
  }, [allEvaluations]);

  /** Directions puis leurs services. Sans service, la liste est celle d'avant. */
  /** Collaborateurs par rang plutôt que par département : le département
   * n'apporte pas de repère ici, l'organigramme si. */
  const peopleRanked = useMemo(
    () => rankPeopleByHierarchy(peopleByDepartment.flatMap((g) => g.members), departmentRecords),
    [peopleByDepartment, departmentRecords]
  );

  const departmentOptions = useMemo(
    () => orderedDepartmentOptions(departmentRecords, peopleByDepartment.map((g) => g.department).filter(Boolean)),
    [departmentRecords, peopleByDepartment]
  );

  /** Une direction entraîne ses services : le graphe montre alors tout son
   * périmètre, et non ses seuls rattachés directs. */
  const departmentScope = useMemo(
    () => departmentScopeNames(departmentRecords, departmentFilter),
    [departmentRecords, departmentFilter]
  );
  /** Le chef de l'unité filtrée n'apparaît pas : seuls ses collaborateurs sont montrés. */
  const departmentHead = useMemo(
    () => departmentHeadId(departmentRecords, departmentFilter),
    [departmentRecords, departmentFilter]
  );

  const scopedEvaluations = useMemo(
    () =>
      allEvaluations.filter((e) => {
        // Un département choisi l'emporte sur la vue "équipe dirigeante" :
        // sinon le filtre écarterait justement les membres du département.
        if (!departmentFilter && canFilterLeadership && leadershipOnly && e.user_role === "MEMBER") return false;
        if (showDirectorFilter && directorFilter !== "" && e.user !== directorFilter) return false;
        if (memberFilter !== "" && e.user !== memberFilter) return false;
        if (departmentScope.length && !departmentScope.includes(e.user_department ?? "")) return false;
        if (departmentHead != null && e.user === departmentHead) return false;
        if (ratingFilter.length > 0 && !ratingFilter.includes(e.performance_rating)) return false;
        return true;
      }),
    [
      allEvaluations,
      leadershipOnly,
      directorFilter,
      memberFilter,
      departmentScope,
      departmentHead,
      ratingFilter,
      showDirectorFilter,
      canFilterLeadership,
    ]
  );

  function filterEvaluations(campaignId: number) {
    return scopedEvaluations.filter((e) => e.campaign === campaignId).map(toPoint);
  }

  const currentPoints = useMemo(
    () => (selectedCampaignId ? filterEvaluations(selectedCampaignId) : []),
    [scopedEvaluations, selectedCampaignId]
  );

  // TAP/TPR/TOPR — indicateurs d'équipe du CEO, calculés côté client à partir
  // des points déjà chargés pour la matrice (pas d'appel réseau supplémentaire).
  const teamKpis = useMemo(() => {
    if (!currentPoints.length) return null;
    const altitudes = currentPoints.map((p) => Number(p.altitude));
    const tap = altitudes.reduce((s, v) => s + v, 0) / altitudes.length;
    const tpr = (altitudes.filter((v) => v >= 90).length / altitudes.length) * 100;
    const topr = (altitudes.filter((v) => v > 100).length / altitudes.length) * 100;
    return { tap, tpr, topr };
  }, [currentPoints]);
  const comparePoints = useMemo(
    () => (compareCampaignId !== NONE_PERIOD ? filterEvaluations(compareCampaignId) : []),
    [scopedEvaluations, compareCampaignId]
  );

  // Quand un seul dirigeant/membre est isolé via les filtres et qu'une
  // période de comparaison est choisie, on affiche sa trajectoire complète
  // (une vignette par année couverte) plutôt qu'un simple avant/après.
  const singlePersonId =
    memberFilter !== "" ? memberFilter : showDirectorFilter && directorFilter !== "" ? directorFilter : null;

  const personTrail = useMemo(() => {
    if (!singlePersonId || compareCampaignId === NONE_PERIOD || !selectedCampaignId) return [];
    const selectedCampaign = campaignOptions.find((c) => c.id === selectedCampaignId);
    const compareCampaign = campaignOptions.find((c) => c.id === compareCampaignId);
    if (!selectedCampaign || !compareCampaign) return [];
    const [lo, hi] =
      compareCampaign.start_date <= selectedCampaign.start_date
        ? [compareCampaign.start_date, selectedCampaign.start_date]
        : [selectedCampaign.start_date, compareCampaign.start_date];
    return allEvaluations
      .filter((e) => e.user === singlePersonId && e.campaign_start_date >= lo && e.campaign_start_date <= hi)
      .sort((a, b) => a.campaign_start_date.localeCompare(b.campaign_start_date))
      .map(toPoint);
  }, [allEvaluations, singlePersonId, compareCampaignId, selectedCampaignId, campaignOptions]);

  // L'écartement anti-chevauchement ne s'applique qu'à la vue "période
  // simple, tout le monde" : dès qu'une comparaison ou une trajectoire est
  // affichée, les flèches doivent pointer vers la vraie position des points.
  // Comparaison postérieure à la période affichée : le départ est la période affichée, l'arrivée la comparaison.
  const compareIsLater = useMemo(() => {
    const sel = campaignOptions.find((c) => c.id === selectedCampaignId);
    const cmp = campaignOptions.find((c) => c.id === compareCampaignId);
    return !!(sel && cmp && cmp.start_date > sel.start_date);
  }, [campaignOptions, selectedCampaignId, compareCampaignId]);
  const showsArrows = comparePoints.length > 0 || personTrail.length > 1;
  const declutteredCurrentPoints = useMemo(
    () => (showsArrows ? currentPoints : declutterPoints(currentPoints)),
    [currentPoints, showsArrows]
  );

  const [xDomain, yDomain] = useMemo<[Domain, Domain]>(() => {
    if (!fitToData) return [FULL_DOMAIN, FULL_DOMAIN];
    const shown = [...currentPoints, ...comparePoints, ...personTrail];
    // Même écart sur les deux axes : le repère reste carré, comme dans le rapport PDF.
    const fx = fitDomain(shown.map((p) => p.x));
    const fy = fitDomain(shown.map((p) => p.y));
    const span = Math.max(fx[1] - fx[0], fy[1] - fy[0]);
    const widen = ([lo, hi]: Domain): Domain => {
      let a = lo;
      let b = hi;
      while (b - a < span - 1e-9) {
        if (b < AXIS_MAX) b += 0.5;
        if (b - a < span - 1e-9 && a > AXIS_MIN) a -= 0.5;
      }
      return [a, b];
    };
    return [widen(fx), widen(fy)];
  }, [fitToData, currentPoints, comparePoints, personTrail]);

  const objectivePairs = useMemo<ObjectivePair[]>(() => {
    if (viewMode !== "objectives" || !selectedCampaignId) return [];
    const byUser = new Map<number, Evaluation[]>();
    scopedEvaluations.forEach((e) => {
      if (!byUser.has(e.user)) byUser.set(e.user, []);
      byUser.get(e.user)!.push(e);
    });
    const pairs: ObjectivePair[] = [];
    byUser.forEach((evals) => {
      const sorted = [...evals].sort((a, b) => a.campaign_start_date.localeCompare(b.campaign_start_date));
      const currentEval = sorted.find((e) => e.campaign === selectedCampaignId);
      if (!currentEval) return;
      let prevEval: Evaluation | undefined;
      if (compareCampaignId !== NONE_PERIOD) {
        prevEval = sorted.find((e) => e.campaign === compareCampaignId);
      } else {
        const idx = sorted.findIndex((e) => e.campaign === selectedCampaignId);
        prevEval = idx > 0 ? sorted[idx - 1] : undefined;
      }
      pairs.push({ current: toPoint(currentEval), prev: prevEval ? toPoint(prevEval) : null });
    });
    return pairs.sort((a, b) => a.current.name.localeCompare(b.current.name));
  }, [scopedEvaluations, viewMode, selectedCampaignId, compareCampaignId]);

  // Évaluation finale : une analyse des écarts objectif / réalisé par personne de la campagne choisie.
  const finalEvaluations = useMemo(
    () =>
      viewMode !== "final" || !selectedCampaignId
        ? []
        : scopedEvaluations.filter((e) => e.campaign === selectedCampaignId).sort((a, b) => a.user_name.localeCompare(b.user_name)),
    [scopedEvaluations, viewMode, selectedCampaignId]
  );

  const selectedUserHistory = useMemo(() => {
    if (!selectedUserId) return [];
    return allEvaluations
      .filter((e) => e.user === selectedUserId)
      .sort((a, b) => a.campaign_start_date.localeCompare(b.campaign_start_date));
  }, [allEvaluations, selectedUserId]);

  const selectedUserInfo = selectedUserHistory[selectedUserHistory.length - 1];

  // Courbe de progression : le palier est porté par chaque point, pour que
  // point et étiquette prennent la couleur du niveau atteint sur la période.
  const progressionData = useMemo(
    () =>
      selectedUserHistory.map((e) => ({
        period: e.campaign_name,
        altitude: Math.round(Number(e.altitude_percentage)),
        rating: e.performance_rating,
      })),
    [selectedUserHistory]
  );

  const navigate = useNavigate();

  function handlePointClick(data: any) {
    const userId = data?.userId ?? data?.payload?.userId;
    if (userId) setSelectedUserId(userId);
  }

  return (
    <Stack spacing={3}>
      <PageHeader
        title={t("id3aMatrix.title")}
        view={t(viewMode === "matrix" ? "id3aMatrix.viewMatrix" : viewMode === "final" ? "gapAnalysis.view" : "id3aMatrix.viewObjectives")}
        subtitle={viewMode === "matrix" ? t("id3aMatrix.subtitleMatrix") : viewMode === "final" ? t("gapAnalysis.subtitle") : t("id3aMatrix.subtitleObjectives")}
        actions={(isManager || isCompanyAdmin) && <ReportButton
              // Seul le rapport de la rubrique : la Matrice ID-3A.
              kinds={["id3a"]}
              defaultKind="id3a"
              defaultCampaign={selectedCampaignId}
              defaultTeam={departmentRecords.find((d) => d.name === departmentFilter)?.id ?? ""}
              defaultSubject={memberFilter !== "" ? memberFilter : directorFilter}
              defaultGroup={canFilterLeadership && leadershipOnly && !departmentFilter ? "leadership" : undefined}
              pageFilters={reportFilters}
              // Paliers : un champ du dialogue, repris de la page et toujours envoyé.
              defaultRatings={ratingFilter}
              // « Comparer avec » : référence de l'ID-3A et du 9 Box, départ de la trajectoire de l'ID-TPD.
              defaultCompare={compareCampaignId !== NONE_PERIOD ? compareCampaignId : ""}
            />}
      />


      {/* Sous-menu de la rubrique, comme sur la page Cohésion d'équipe : le parcours ID-3A de bout en bout. */}
      <ToggleButtonGroup
        size="small"
        exclusive
        value={viewMode}
        onChange={(_, v) => {
          if (!v) return;
          if (v === "matrix" || v === "objectives" || v === "final") setViewMode(v);
          else navigate(v);
        }}
        className="pmc-no-print"
        sx={{
          flexWrap: "wrap", alignSelf: "flex-start",
          "& .MuiToggleButton-root": { px: 2, height: 40, fontWeight: 700, borderColor: "primary.main", color: "primary.main", textTransform: "uppercase", letterSpacing: "0.04em" },
          "& .MuiToggleButton-root.Mui-selected, & .MuiToggleButton-root.Mui-selected:hover": { bgcolor: "primary.main", color: "#fff !important" },
        }}
      >
        {isCompanyAdmin && <ToggleButton value="/skills">{t("id3aMatrix.sub.referential")}</ToggleButton>}
        {!displayScope.viewHidden("matrix.matrix") && <ToggleButton value="matrix">{t("id3aMatrix.sub.matrix")}</ToggleButton>}
        <ToggleButton value="/evaluations">{t("id3aMatrix.sub.evaluations")}</ToggleButton>
        {!displayScope.viewHidden("matrix.objectives") && <ToggleButton value="objectives">{t("id3aMatrix.sub.objectives")}</ToggleButton>}
        <ToggleButton value="final">{t("id3aMatrix.sub.final")}</ToggleButton>
      </ToggleButtonGroup>

      {canFilterLeadership && viewMode === "matrix" && teamKpis && (
        <Stack direction="row" spacing={2} flexWrap="wrap">
          <StatCard label={t("id3aMatrix.tap")} value={`${teamKpis.tap.toFixed(0)}%`} color="#2E8FCB" />
          <StatCard label={t("id3aMatrix.tpr")} value={`${teamKpis.tpr.toFixed(0)}%`} color="#4caf50" />
          <StatCard label={t("id3aMatrix.topr")} value={`${teamKpis.topr.toFixed(0)}%`} color="#0ca30c" />
        </Stack>
      )}

      {loadError && (
        <Alert
          severity="error"
          action={
            <Button color="inherit" size="small" onClick={loadEvaluations}>
              {t("common.retry")}
            </Button>
          }
        >
          {t("id3aMatrix.loadError")}
        </Alert>
      )}

      {loading ? (
        <Box display="flex" justifyContent="center" py={6}>
          <CircularProgress />
        </Box>
      ) : (
        !loadError && (
      <>
      {/* Barre de commandes, dans l'ordre de lecture : la vue, le périmètre,
        * les deux périodes, puis les filtres du plus large (directeur,
        * département) au plus fin (collaborateur, palier). */}
      <Stack direction="row" spacing={2} flexWrap="wrap" alignItems="center">

        {canFilterLeadership && (
          <ToggleButtonGroup
            size="small"
            exclusive
            value={leadershipOnly ? "leadership" : "all"}
            onChange={(_, v) => {
              if (!v) return;
              setLeadershipOnly(v === "leadership");
              if (v !== "leadership") setDirectorFilter("");
            }}
          >
            <ToggleButton value="leadership">{t("id3aMatrix.leadershipOnly")}</ToggleButton>
            <ToggleButton value="all">{t("id3aMatrix.wholeCompany")}</ToggleButton>
          </ToggleButtonGroup>
        )}

        <TextField
          select
          label={viewMode === "matrix" ? t("common.period") : t("id3aMatrix.targetPeriod")}
          size="small"
          value={selectedCampaignId}
          onChange={(e) => {
            const next = Number(e.target.value);
            // Comparer une période avec elle-même n'a pas de sens : on retire la comparaison et on le dit.
            if (next === compareCampaignId) {
              setCompareCampaignId(NONE_PERIOD);
              setCompareNotice(true);
            }
            setSelectedCampaignId(next);
          }}
          sx={{ minWidth: 160 }}
        >
          {campaignOptions.map((c) => (
            <MenuItem key={c.id} value={c.id}>
              {c.name}
            </MenuItem>
          ))}
        </TextField>

        {viewMode !== "final" && <TextField
          select
          label={t("id3aMatrix.compareWith")}
          size="small"
          value={compareCampaignId}
          onChange={(e) => {
            setCompareNotice(false);
            setCompareCampaignId(e.target.value === NONE_PERIOD ? NONE_PERIOD : Number(e.target.value));
          }}
          sx={{ minWidth: 190 }}
          helperText={
            compareNotice
              ? t("validation.matrix.compareReset")
              : viewMode === "objectives" && compareCampaignId === NONE_PERIOD
                ? t("id3aMatrix.autoPrevious")
                : " "
          }
        >
          <MenuItem value={NONE_PERIOD}>{t("id3aMatrix.none")}</MenuItem>
          {campaignOptions
            .filter((c) => c.id !== selectedCampaignId)
            .map((c) => (
              <MenuItem key={c.id} value={c.id}>
                {c.name}
              </MenuItem>
            ))}
        </TextField>}

        {showDirectorFilter && (
          <TextField
            select
            label={t("id3aMatrix.director")}
            size="small"
            value={directorFilter}
            onChange={(e) => setDirectorFilter(e.target.value === "" ? "" : Number(e.target.value))}
            sx={{ minWidth: 190 }}
          >
            <MenuItem value="">{t("id3aMatrix.allDirectors")}</MenuItem>
            {directors.map((d) => (
              <MenuItem key={d.id} value={d.id}>
                {d.name}
              </MenuItem>
            ))}
          </TextField>
        )}

        {departmentOptions.length > 1 && (
          <TextField
            select
            label={t("common.department")}
            size="small"
            value={departmentFilter}
            onChange={(e) => {
              setDepartmentFilter(e.target.value);
              if (e.target.value) {
                setLeadershipOnly(false);
                setDirectorFilter("");
              }
            }}
            sx={{ minWidth: 190 }}
          >
            <MenuItem value="">{t("id3aMatrix.allDepartments")}</MenuItem>
            {departmentOptions.map((d) => (
              <MenuItem key={d.name} value={d.name} sx={d.isService ? { pl: 2 + 1.5 * d.level, fontSize: 13 } : undefined}>
                {d.isService ? `${"— ".repeat(d.level)}${d.name}` : d.name}
              </MenuItem>
            ))}
          </TextField>
        )}

        {/* Collaborateurs groupés par département : l'entête de groupe évite
          * de parcourir une liste à plat de plusieurs dizaines de noms. */}
        <TextField
          select
          label={t("id3aMatrix.allTeamMembers")}
          size="small"
          value={memberFilter}
          onChange={(e) => setMemberFilter(e.target.value === "" ? "" : Number(e.target.value))}
          sx={{ minWidth: 210 }}
          SelectProps={{
            renderValue: (value: unknown) =>
              value === "" || value === undefined
                ? t("id3aMatrix.allTeamMembers")
                : peopleRanked.find((p) => p.id === value)?.name ?? "",
          }}
        >
          <MenuItem value="">{t("id3aMatrix.allTeamMembers")}</MenuItem>
          {peopleRanked.map((m) => (
            <MenuItem key={m.id} value={m.id}>
              <PersonOption person={m} />
            </MenuItem>
          ))}
        </TextField>

        <TextField
          select
          label={t("id3aMatrix.performanceFilter")}
          size="small"
          value={ratingFilter}
          onChange={(e) => {
            const value = e.target.value;
            setRatingFilter(typeof value === "string" ? (value.split(",") as PerformanceRating[]) : (value as PerformanceRating[]));
          }}
          sx={{ minWidth: 200 }}
          SelectProps={{
            multiple: true,
            renderValue: (selected: unknown) => {
              const values = selected as PerformanceRating[];
              if (values.length === 0) return t("id3aMatrix.allPerformanceLevels");
              return values.map((r) => t(`common.performance.${r}`)).join(", ");
            },
          }}
        >
          {ALL_RATINGS.map((rating) => (
            <MenuItem key={rating} value={rating}>
              <Checkbox size="small" checked={ratingFilter.includes(rating)} sx={{ color: performanceColors[rating], "&.Mui-checked": { color: performanceColors[rating] } }} />
              <ListItemText primary={t(`common.performance.${rating}`)} />
            </MenuItem>
          ))}
        </TextField>
        {viewMode === "matrix" && (
          <IconButton
            size="small"
            aria-label={t("id3aMatrix.toggleBackground")}
            aria-pressed={matrixBackground}
            onClick={() => setMatrixBackground((v) => !v)}
            sx={{
              border: "1px solid",
              borderColor: matrixBackground ? "primary.main" : "divider",
              color: matrixBackground ? "primary.main" : "text.secondary",
              borderRadius: 1,
            }}
          >
            <GridOnOutlinedIcon fontSize="small" />
          </IconButton>
        )}
        {viewMode === "matrix" && (
          <MuiTooltip title={fitToData ? t("id3aFit.showFull") : t("id3aFit.fit")}>
            <IconButton
              size="small"
              aria-label={fitToData ? t("id3aFit.showFull") : t("id3aFit.fit")}
              aria-pressed={fitToData}
              onClick={() => setFitToData((v) => !v)}
              sx={{
                border: "1px solid",
                borderColor: fitToData ? "primary.main" : "divider",
                color: fitToData ? "primary.main" : "text.secondary",
                borderRadius: 1,
              }}
            >
              {fitToData ? <ZoomOutMapOutlinedIcon fontSize="small" /> : <FitScreenOutlinedIcon fontSize="small" />}
            </IconButton>
          </MuiTooltip>
        )}
      </Stack>

      {viewMode === "matrix" ? (
        currentPoints.length === 0 ? (
          <Paper elevation={0} sx={{ p: 4, border: "1px solid", borderColor: "divider", textAlign: "center" }}>
            <Typography variant="body2" color="text.secondary">
              {t("id3aMatrix.noData")}
            </Typography>
          </Paper>
        ) : (
        <Paper elevation={0} sx={{ p: 2, border: "1px solid", borderColor: "divider" }}>
          {/* Échelle des abscisses réduite de 20 % pour les vues Manager et
              CEO (Admin Entreprise) — seule la vue Super Admin garde la
              pleine largeur. */}
          <Box sx={{ width: "100%", maxWidth: 940, mx: "auto" }}>
          {/* Repère carré : marges verticales (20 + 50 + axe X 30) = horizontales (10 + axe Y 60 + 30). */}
          <ResponsiveContainer width="100%" aspect={1}>
            <ScatterChart margin={{ top: 20, right: 30, bottom: 50, left: 10 }}>
              <Customized component={<MatrixBackground enabled={matrixBackground} xDomain={xDomain} yDomain={yDomain} />} />
              <CartesianGrid stroke="#D5DBE3" />
              <XAxis
                type="number"
                dataKey="x"
                name="Attitudes (Soft Skills)"
                domain={xDomain}
                ticks={ticksFor(xDomain, 0.5)}
                tick={{ fill: "#898781", fontSize: 12 }}
                label={{ value: "ATTITUDES — SSI (Soft Skills)", position: "insideBottom", offset: -10, fill: QUAD_NAVY, fontSize: 15, fontWeight: 600 }}
              />
              <YAxis
                type="number"
                dataKey="y"
                name="Aptitudes (Hard Skills)"
                domain={yDomain}
                ticks={ticksFor(yDomain, 0.5)}
                tick={{ fill: "#898781", fontSize: 12 }}
                label={{ value: "APTITUDES — HSI (Hard Skills)", angle: -90, position: "insideLeft", fill: QUAD_NAVY, fontSize: 15, fontWeight: 600, style: { textAnchor: "middle" } }}
              />
              <ZAxis type="number" dataKey="z" range={[120, 120]} />
              <Customized component={<MatrixQuadrants xDomain={xDomain} yDomain={yDomain} />} />
              <Tooltip content={<CustomTooltip />} cursor={{ strokeDasharray: "3 3" }} />
              {personTrail.length > 1 ? (
                <>
                  <Customized component={<MatrixTrail trail={personTrail} />} />
                  <Scatter
                    data={personTrail.slice(0, -1)}
                    shape={<StartDot onSelect={handlePointClick} />}
                    isAnimationActive={false}
                    onClick={handlePointClick}
                  />
                  <Scatter
                    data={personTrail.slice(-1)}
                    shape={<PhotoDot onSelect={handlePointClick} />}
                    isAnimationActive={false}
                    onClick={handlePointClick}
                  />
                </>
              ) : (
                <>
                  {comparePoints.length > 0 && (
                    <Customized
                      component={<MatrixConnectors currentPoints={currentPoints} comparePoints={comparePoints} />}
                    />
                  )}
                  {comparePoints.length > 0 && (
                    <Scatter
                      data={compareIsLater ? currentPoints : comparePoints}
                      shape={<StartDot onSelect={handlePointClick} />}
                      isAnimationActive={false}
                      onClick={handlePointClick}
                    />
                  )}
                  <Scatter
                    data={comparePoints.length === 0 ? declutteredCurrentPoints : compareIsLater ? comparePoints : currentPoints}
                    shape={<PhotoDot onSelect={handlePointClick} />}
                    isAnimationActive={false}
                    onClick={handlePointClick}
                  />
                </>
              )}
            </ScatterChart>
          </ResponsiveContainer>
          </Box>

          <Stack direction="row" spacing={3} flexWrap="wrap" justifyContent="center" sx={{ mt: 1 }}>
            <Stack direction="row" spacing={2} flexWrap="wrap" justifyContent="center">
              {(Object.keys(performanceColors) as PerformanceRating[]).map((rating) => (
                <Stack key={rating} direction="row" spacing={0.75} alignItems="center">
                  <Box
                    sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: performanceColors[rating] }}
                  />
                  <Typography variant="caption" color="text.secondary">
                    {t(`common.performance.${rating}`)}
                  </Typography>
                </Stack>
              ))}
            </Stack>
            {compareCampaignId !== NONE_PERIOD && (
              <Stack direction="row" spacing={0.75} alignItems="center">
                <Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: CHART_NEUTRALS.trailMarker }} />
                <Typography variant="caption" color="text.secondary">
                  {personTrail.length > 1
                    ? t("id3aMatrix.trailPositions", { count: personTrail.length })
                    : t("id3aMatrix.comparisonPosition", {
                        period: campaignOptions.find((c) => c.id === compareCampaignId)?.name ?? "",
                      })}
                </Typography>
              </Stack>
            )}
          </Stack>
        </Paper>
        )
      ) : viewMode === "final" ? (
        <Stack spacing={2}>
          {finalEvaluations.length === 0 && (
            <Typography variant="body2" color="text.secondary">
              {t("id3aMatrix.noData")}
            </Typography>
          )}
          {finalEvaluations.map((e) => (
            <GapAnalysisCard key={e.id} evaluation={e} />
          ))}
        </Stack>
      ) : (
        <Stack direction="row" flexWrap="wrap" gap={2}>
          {objectivePairs.length === 0 && (
            <Typography variant="body2" color="text.secondary">
              {t("id3aMatrix.noData")}
            </Typography>
          )}
          {objectivePairs.map((pair) => (
            <ObjectiveCard key={pair.current.userId} pair={pair} />
          ))}
        </Stack>
      )}

      {selectedUserInfo && (
        <Paper elevation={0} sx={{ p: 2.5, border: "1px solid", borderColor: "divider" }}>
          <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
            <Stack direction="row" spacing={2} alignItems="center">
              <Avatar
                src={selectedUserInfo.user_avatar ?? undefined}
                sx={{ width: 56, height: 56, bgcolor: "primary.main", fontSize: 22 }}
              >
                {selectedUserInfo.user_name.charAt(0).toUpperCase()}
              </Avatar>
              <Box>
                <Typography variant="h6" fontWeight={700} lineHeight={1.2}>
                  {selectedUserInfo.user_name}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {selectedUserInfo.user_position}
                  {selectedUserInfo.user_age ? ` · ${selectedUserInfo.user_age} ${t("common.years")}` : ""}
                  {selectedUserInfo.user_department ? ` · ${selectedUserInfo.user_department}` : ""}
                </Typography>
              </Box>
            </Stack>
            <IconButton size="small" aria-label={t("common.close")} onClick={() => setSelectedUserId(null)}>
              <CloseOutlinedIcon fontSize="small" />
            </IconButton>
          </Stack>

          <Divider sx={{ my: 2 }} />

          <Typography variant="subtitle2" sx={{ mb: 1 }}>
            {t("id3aMatrix.progressionTitle")}
          </Typography>
          {/* Graphe volontairement plus court que le panneau (60 %) : une
            * courbe de 3 ou 4 périodes n'a rien à gagner à s'étaler sur toute
            * la largeur, et le tableau détaillé juste dessous garde la place. */}
          <ResponsiveContainer width="60%" height={108}>
            <AreaChart data={progressionData} margin={{ top: 14, right: 16, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="id3a-progression-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={PROGRESSION_COLOR} stopOpacity={0.28} />
                  <stop offset="100%" stopColor={PROGRESSION_COLOR} stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="#e1e0d9" vertical={false} />
              <XAxis dataKey="period" tick={{ fill: "#898781", fontSize: 11 }} tickLine={false} />
              <YAxis
                tick={{ fill: "#898781", fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                width={38}
                domain={[0, "dataMax + 15"]}
                tickFormatter={(v: number) => `${v}%`}
              />
              {/* Repère des 100 % : objectifs atteints — c'est la lecture utile
                * d'une courbe d'Altitude, sinon on ne situe que la tendance. */}
              <ReferenceLine
                y={100}
                stroke={CHART_NEUTRALS.connectorArrow}
                strokeDasharray="4 4"
                label={{ value: "100%", position: "right", fill: CHART_NEUTRALS.axisTitle, fontSize: 10, fontWeight: 700 }}
              />
              <Tooltip formatter={(value: number) => [`${value}%`, t("dashboard.manager.altitude")]} />
              <Area
                type="monotone"
                dataKey="altitude"
                stroke={PROGRESSION_COLOR}
                strokeWidth={2.5}
                fill="url(#id3a-progression-fill)"
                isAnimationActive={false}
                // Point et étiquette à la couleur du palier atteint sur la
                // période : la courbe dit la tendance, la couleur le niveau.
                dot={(props: any) => (
                  <circle
                    key={`dot-${props.index}`}
                    cx={props.cx}
                    cy={props.cy}
                    r={4.5}
                    fill={performanceColors[progressionData[props.index].rating]}
                    stroke="#fff"
                    strokeWidth={1.5}
                  />
                )}
                activeDot={{ r: 6 }}
              >
                <LabelList
                  dataKey="altitude"
                  content={(props: any) => (
                    <text
                      key={`label-${props.index}`}
                      x={props.x}
                      y={props.y - 9}
                      textAnchor="middle"
                      fontSize={11}
                      fontWeight={700}
                      fill={performanceColors[progressionData[props.index].rating]}
                    >
                      {props.value}%
                    </text>
                  )}
                />
              </Area>
            </AreaChart>
          </ResponsiveContainer>

          <Typography variant="subtitle2" sx={{ mt: 2, mb: 1 }}>
            {t("id3aMatrix.detailByPeriod")}
          </Typography>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>{t("common.period")}</TableCell>
                <TableCell align="right">HSI</TableCell>
                <TableCell align="right">SSI</TableCell>
                <TableCell align="right">{t("dashboard.manager.altitude")}</TableCell>
                <TableCell>{t("id3aMatrix.tier")}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {selectedUserHistory.map((e) => (
                <TableRow key={e.id}>
                  <TableCell>{e.campaign_name}</TableCell>
                  <TableCell align="right">{Number(e.hsi).toFixed(2)}</TableCell>
                  <TableCell align="right">{Number(e.ssi).toFixed(2)}</TableCell>
                  <TableCell align="right">{e.altitude_percentage}%</TableCell>
                  <TableCell>
                    <Chip
                      size="small"
                      label={t(`common.performance.${e.performance_rating}`)}
                      sx={{
                        bgcolor: performanceColors[e.performance_rating] + "22",
                        color: performanceColors[e.performance_rating],
                        fontWeight: 600,
                      }}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      )}
      </>
        )
      )}
    </Stack>
  );
}
