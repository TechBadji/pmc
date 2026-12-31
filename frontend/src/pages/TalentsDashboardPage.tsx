import { useDisplayScope } from "@/utils/displayScope";
import {
  Alert,
  Box,
  Checkbox,
  Button,
  CircularProgress,
  ListItemText,
  ListSubheader,
  MenuItem,
  Paper,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Customized,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts";
import { apiClient } from "@/api/client";
import ReportButton from "@/components/reports/ReportButton";
import { useAppSelector } from "@/app/hooks";
import PageHeader from "@/components/layout/PageHeader";
import type { Department, Evaluation, Paginated, PerformanceRating, UserRecord } from "@/api/types";
import PersonOption, { rankPeopleByHierarchy } from "@/components/PersonOption";
import StatCard from "@/components/StatCard";
import TpdVisioBoard from "@/components/talents/TpdVisioBoard";
import { departmentHeadId, departmentScopeNames, orderedDepartmentOptions } from "@/utils/departments";
import { CHART_NEUTRALS, QUADRANT_EDGE, QUADRANT_TINTS, performanceColors } from "@/theme";

/**
 * Module 4 — Tableau de Bord des Talents (ID-TPD).
 *
 * Deux lectures des mêmes données, reprises du support ID-PMC :
 *  - la 9 Box "Performance Trajectory" : performance en abscisse (3 paliers),
 *    taux de progression en ordonnée (3 paliers), et la recommandation propre
 *    à chaque case ;
 *  - la trajectoire : nuage performance × progression, avec les séparateurs à
 *    90 % et 0 point.
 *
 * La performance est l'Altitude de la campagne choisie ; la progression est
 * l'écart en points avec la campagne précédente de la même personne — une
 * personne évaluée pour la première fois n'a donc pas de progression et est
 * signalée à part, plutôt que comptée à tort en "régression".
 */

interface TalentPoint {
  userId: number;
  name: string;
  position: string;
  department: string | null;
  avatar: string | null;
  performance: number;
  progression: number | null;
  rating: Evaluation["performance_rating"];
  previousPerformance: number | null;
  /** Période servant de référence au calcul de la progression. */
  baselineName?: string;
  isDirector: boolean;
  campaignName?: string;
}

/** Paliers de performance (abscisse) et de progression (ordonnée). */
const PERF_BANDS = [
  { key: "low", max: 74.999 },
  { key: "mid", max: 89.999 },
  { key: "high", max: Infinity },
] as const;

// Valeur sentinelle du sélecteur de collaborateur : filtrer sur les seuls
// directeurs de département (tout rôle autre que membre d'équipe).
const DIRECTORS_ONLY = "__directors__";

const ALL_RATINGS: PerformanceRating[] = ["VERY_LOW", "LOW", "AVERAGE", "GOOD", "OUTSTANDING"];

// Le 9 Box étire lui aussi ses paliers extrêmes — jusqu'à 125 % et ±30 % —
// et gagne la hauteur correspondante.
// Relevée avec la taille des vignettes : à 600 pixels, des pastilles presque
// doublées se seraient recouvertes dans les cases les plus peuplées. Toute la
// géométrie de la planche — bandeau des ordonnées, pastilles chiffrées,
// séparateurs — se déduit de cette constante et suit d'elle-même.
const CHART_HEIGHT = 780;
// Marges du repère : la marge gauche n'a besoin que de la place des pastilles
// chiffrées et des intitulés de paliers à la verticale — la réduire rapproche
// d'autant le bandeau bleu de l'axe des ordonnées.
const CHART_MARGIN = { top: 20, right: 40, bottom: 60, left: 92 };
const AXIS_BAND_HEIGHT = Math.round(CHART_HEIGHT * 0.7);
// Décalage des pastilles chiffrées sous l'axe des abscisses, et de celles de
// l'ordonnée par rapport au bord gauche du tracé — au plus près des axes.
const MARKER_ROW_OFFSET = 24;
// Transitions du survol des vignettes — mêmes durées que la matrice ID-3A.
const DOT_TRANSITION = "r 0.15s ease, width 0.15s ease, height 0.15s ease, x 0.15s ease, y 0.15s ease, font-size 0.15s ease";
const MARKER_SIDE_OFFSET = 22;
const PLOT_HEIGHT = CHART_HEIGHT - CHART_MARGIN.top - CHART_MARGIN.bottom;
const PLOT_BOTTOM = CHART_HEIGHT - CHART_MARGIN.bottom;
// Le bandeau "TAUX DE PROGRESSION" se centre entre les pastilles 3 et 4 de
// l'ordonnée, qui marquent les deux séparations de rangées : la 3 au tiers du
// tableau, la 4 aux deux tiers. Leur milieu tombe donc au centre du tableau.
const MARKER_3_Y = PLOT_BOTTOM - PLOT_HEIGHT / 3;
const MARKER_4_Y = PLOT_BOTTOM - (PLOT_HEIGHT * 2) / 3;
// Décalage sous le centrage, en fraction de la hauteur du bandeau. Les
// ajustements successifs (+25 %, -20 %, -10 %, +5 %) s'annulent : le bandeau
// est finalement centré pile entre les pastilles 3 et 4.
const AXIS_BAND_DROP = 0;
const AXIS_BAND_TOP = (MARKER_3_Y + MARKER_4_Y) / 2 - AXIS_BAND_HEIGHT / 2 + AXIS_BAND_HEIGHT * AXIS_BAND_DROP;

const PROGRESS_BANDS = [
  { key: "regression", max: 0 },
  { key: "moderate", max: 5.999 },
  { key: "strong", max: Infinity },
] as const;


/** Position dans le repère : chaque palier occupe exactement UNE unité, si
 * bien que les trois colonnes (et les trois lignes) ont la même largeur — la
 * personne se place à l'intérieur de son palier au prorata de sa valeur.
 * Les bornes gardent la vignette entière dans le cadre : un point posé sur
 * l'arête déborderait de la moitié de sa photo. */
// Relevées avec le rayon des vignettes, qui demandent maintenant 27 px de
// dégagement au lieu de 18. L'abscisse était la plus juste : 0,1 unité ne vaut
// 30 px que sur un tracé large de 900 px, et tombait sous le rayon dès que la
// fenêtre se rétrécissait.
const X_INSET = 0.14; // ~42 px sur un tracé de 900 px de large
const Y_INSET = 0.2; // ~47 px sur un tracé de 700 px de haut

function clamp(value: number, inset: number) {
  return Math.min(3 - inset, Math.max(inset, value));
}

function xPos(performance: number) {
  const raw =
    performance < 75
      ? Math.max(0, performance) / 75 // 0 → 1
      : performance < 90
        ? 1 + (performance - 75) / 15 // 1 → 2
        : 2 + Math.min(1, (performance - 90) / 35); // 2 → 3 (90 % → 125 %)
  return clamp(raw, X_INSET);
}

function yPos(progression: number) {
  const raw =
    progression <= 0
      ? 1 + Math.max(-30, progression) / 30 // 0 → 1 (−30 % → 0)
      : progression < 6
        ? 1 + progression / 6 // 1 → 2
        : 2 + Math.min(1, (progression - 6) / 24); // 2 → 3 (6 % → +30 %)
  return clamp(raw, Y_INSET);
}

/** Couleur de chaque case (colonne performance, ligne progression). */
const NINE_BOX_COLOR: Record<string, string> = {
  "22": "#4A9A52",
  "21": "#17A89E",
  "12": "#17A89E",
  "20": "#D9B42C",
  "11": "#2E7FC1",
  "02": "#2E7FC1",
  "10": "#F28C28",
  "01": "#F28C28",
  "00": "#B23F3F",
};

/** Cadre de la 9 Box dessiné dans le repère : séparateurs pointillés, repères
 * chiffrés de l'échelle 1-5, intitulés des paliers et nom de chaque case. */
function NineBoxFrame({ xAxisMap, yAxisMap }: any) {
  const { t } = useTranslation();
  const xAxis = xAxisMap?.[0];
  const yAxis = yAxisMap?.[0];
  if (!xAxis || !yAxis) return null;
  const X = (v: number) => xAxis.scale(v);
  const Y = (v: number) => yAxis.scale(v);
  const cellLabel = { fontSize: 10, fontWeight: 700, fill: CHART_NEUTRALS.quadrantLabel } as const;
  const bandLabel = { fontSize: 11, fontWeight: 700, fill: "#5b8ac6" } as const;
  const edges = [0, 1, 2, 3];
  const xMarkers = [1, 3, 4, 5]; // numéros du support, aux arêtes des colonnes
  const yMarkers = [3, 4, 5]; // idem, aux arêtes des lignes (hors bas du repère)

  function marker(cx: number, cy: number, value: number) {
    return (
      <g key={`m-${value}-${cx}-${cy}`}>
        <circle cx={cx} cy={cy} r={14} fill="#4a7ebb" />
        <text x={cx} y={cy + 5} textAnchor="middle" fontSize={14} fontWeight={800} fill="#fff">
          {value}
        </text>
      </g>
    );
  }

  return (
    <g>
      {/* Teinte propre à chaque case, liseré de sa couleur en haut — mêmes
        * couleurs que la 9 Box du rapport PDF. Dessinée en premier : les
        * vignettes restent au-dessus. */}
      {[0, 1, 2].map((col) =>
        [0, 1, 2].map((row) => {
          const color = NINE_BOX_COLOR[`${col}${row}`];
          const x = X(col);
          const y = Y(row + 1);
          const w = X(col + 1) - x;
          const h = Y(row) - y;
          return (
            <g key={`tint-${col}-${row}`}>
              <rect x={x} y={y} width={w} height={h} fill={color} fillOpacity={0.13} />
              <rect x={x} y={y} width={w} height={5} fill={color} />
            </g>
          );
        })
      )}

      {/* Grille des 9 cases */}
      {edges.map((v) => (
        <line key={`vx-${v}`} x1={X(v)} y1={Y(3)} x2={X(v)} y2={Y(0)} stroke="#9fb3d1" strokeDasharray="3 3" />
      ))}
      {edges.map((v) => (
        <line key={`hy-${v}`} x1={X(0)} y1={Y(v)} x2={X(3)} y2={Y(v)} stroke="#9fb3d1" strokeDasharray="3 3" />
      ))}

      {/* Intitulé de chaque case, en filigrane */}
      {[0, 1, 2].map((col) =>
        [0, 1, 2].map((row) => (
          <text
            key={`c-${col}-${row}`}
            x={X(col) + 8}
            y={Y(row + 1) + 20}
            textAnchor="start"
            style={cellLabel}
          >
            {t(`talents.box.${col}${row}.title`).toUpperCase()}
          </text>
        ))
      )}

      {/* Repères chiffrés de l'échelle 1-5 */}
      {xMarkers.map((label, i) => marker(X(edges[i]), Y(0) + MARKER_ROW_OFFSET, label))}
      {yMarkers.map((label, i) => marker(X(0) - MARKER_SIDE_OFFSET, Y(i + 1), label))}

      {/* Paliers de performance sous l'axe, paliers de progression à gauche */}
      {[
        { at: 0.5, key: PERF_BANDS[0].key },
        { at: 1.5, key: PERF_BANDS[1].key },
        { at: 2.5, key: PERF_BANDS[2].key },
      ].map((b) => (
        <text key={b.key} x={X(b.at)} y={Y(0) + 30} textAnchor="middle" style={bandLabel}>
          {t(`talents.perfBand.${b.key}`)}
        </text>
      ))}
      {[
        { at: 0.5, key: PROGRESS_BANDS[0].key },
        { at: 1.5, key: PROGRESS_BANDS[1].key },
        { at: 2.5, key: PROGRESS_BANDS[2].key },
      ].map((b) => (
        <text
          key={b.key}
          x={X(0) - 50}
          y={Y(b.at)}
          textAnchor="middle"
          transform={`rotate(-90 ${X(0) - 50} ${Y(b.at)})`}
          style={bandLabel}
        >
          {t(`talents.progressBand.${b.key}`)}
        </text>
      ))}
    </g>
  );
}

/** Point d'une personne : photo cerclée de la couleur de son palier de
 * performance, écart relatif affiché à côté. La vignette grossit au survol,
 * comme sur la matrice ID-3A, pour mettre le visage en avant et faire passer
 * le point au-dessus de ses voisins. */
function TalentDot({ cx, cy, payload, flip, showPerformance = false }: any) {
  const [hovered, setHovered] = useState(false);
  const p: TalentPoint & { x: number } = payload;
  const delta = p.progression as number;
  const color = performanceColors[p.rating];
  // Vignettes agrandies pour que le visage se reconnaisse sans survol, comme
  // sur la planche TPD-VISIO où les silhouettes se lisent de loin. Le gain au
  // survol est réduit d'autant : parti d'un rayon presque double, l'ancien
  // bond de 18 pixels aurait fait sauter la vignette par-dessus ses voisines.
  const baseR = 26;
  const r = hovered ? baseR + 14 : baseR;
  // Anneau proportionnel au rayon : agrandi, il resterait sinon un filet.
  const ringWidth = r * 0.24;
  const photoR = r - ringWidth;
  const clipId = `talent-photo-${p.userId}`;
  const shadowId = `talent-shadow-${p.userId}`;
  // Près du bord droit, l'écart s'écrit à gauche du point : à droite il
  // sortirait du cadre.
  const labelLeft = flip ?? p.x > 2.5;
  return (
    <g
      style={{ cursor: "pointer" }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      tabIndex={0}
      role="img"
      aria-label={`${p.name} — ${p.performance}% — ${delta >= 0 ? "+" : ""}${delta}%`}
    >
      <defs>
        {/* Pas de transition sur le clip-path : animé, il peut faire
            apparaître la photo non découpée dans certains navigateurs. */}
        <clipPath id={clipId}>
          <circle cx={cx} cy={cy} r={photoR} />
        </clipPath>
        {/* Ombre douce : la vignette se détache du fond et du quadrillage. */}
        <filter id={shadowId} x="-50%" y="-50%" width="200%" height="200%">
          <feDropShadow dx="0" dy={hovered ? 3 : 1.5} stdDeviation={hovered ? 3 : 1.5} floodColor="#1f3a63" floodOpacity="0.28" />
        </filter>
      </defs>
      {/* Halo dessiné à l'extérieur de l'anneau, pour détacher la vignette de
          la grille sans entamer la couleur du palier. */}
      <circle cx={cx} cy={cy} r={r + 1.5} fill={CHART_NEUTRALS.halo} filter={`url(#${shadowId})`} style={{ transition: DOT_TRANSITION }} />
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
          <circle cx={cx} cy={cy} r={photoR} fill="#fff" style={{ transition: DOT_TRANSITION }} />
          <text
            x={cx}
            y={cy}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={Math.round(photoR * 1.1)}
            fontWeight={700}
            fill={color}
            style={{ transition: "font-size 0.15s ease" }}
          >
            {p.name.charAt(0).toUpperCase()}
          </text>
        </>
      )}
      {/* Performance au-dessus de la vignette au survol : l'infobulle donne le
          détail, mais le chiffre reste lisible sans attendre son ouverture. */}
      {hovered && !showPerformance && (
        <text
          x={cx}
          y={cy - r - 6}
          textAnchor="middle"
          fontSize={13}
          fontWeight={700}
          fill={color}
          stroke={CHART_NEUTRALS.halo}
          strokeWidth={3}
          paintOrder="stroke"
        >
          {p.performance}%
        </text>
      )}
      {/* 9 Box et ID-TPD : la performance à côté de la vignette, au-dessus de la progression. */}
      {showPerformance && (
        <text
          x={labelLeft ? cx - r - 8 : cx + r + 8}
          y={cy - 4}
          textAnchor={labelLeft ? "end" : "start"}
          fontSize={hovered ? 14 : 12}
          fontWeight={800}
          fill={color}
          stroke={CHART_NEUTRALS.halo}
          strokeWidth={3}
          paintOrder="stroke"
          style={{ transition: DOT_TRANSITION }}
        >
          {p.performance}%
        </text>
      )}
      <text
        x={labelLeft ? cx - r - 8 : cx + r + 8}
        y={showPerformance ? cy + 11 : cy + 4}
        textAnchor={labelLeft ? "end" : "start"}
        fontSize={hovered ? 14 : 12}
        fontWeight={800}
        fill={delta >= 0 ? "#2e7d32" : "#c62828"}
        stroke={CHART_NEUTRALS.halo}
        strokeWidth={3}
        paintOrder="stroke"
        style={{ transition: DOT_TRANSITION }}
      >
        {delta >= 0 ? "+" : ""}
        {delta}%
      </text>
    </g>
  );
}


// --- Vue "Trajectoire" ---------------------------------------------------
// Repère du support : performance de 50 à 125 % en abscisse, écart avec la
// période précédente de −30 à +30 % en ordonnée, les deux axes se croisant à
// 90 % / 0 % — et non dans un coin.
//
// Les bornes sont volontairement larges. Une valeur qui les dépasse est
// ramenée au bord, où elle se confond avec celles qui s'y trouvent
// légitimement : mieux vaut de la marge inutilisée qu'un tassement contre le
// cadre, qui fait lire une égalité là où il y a un écart.
// L'ordonnée couvre désormais soixante points au lieu de quarante : à hauteur
// constante, chaque point d'écart perdrait un tiers de sa place et les
// silhouettes se chevaucheraient. Le cadre grandit dans la même proportion.
const TRAJECTORY_HEIGHT = Math.round(560 * 1.3 * 1.25);
const TRAJECTORY_MARGIN = { top: 30, right: 60, bottom: 30, left: 40 };
const TRAJECTORY_X: [number, number] = [50, 125];
const TRAJECTORY_Y: [number, number] = [-30, 30];
const TRAJECTORY_ORIGIN_X = 90;
// Pointe des axes : longueur le long de l'axe et demi-envergure. Les axes
// s'arrêtent sur la dernière graduation, pointe comprise — rien ne dépasse du
// cadre, et le triangle (22 px de large) se distingue nettement du trait (6 px).
const AXIS_HEAD_LENGTH = 18;
const AXIS_HEAD_HALF = 11;
// Marges de sécurité : une vignette posée sur la graduation extrême sortirait
// du repère de la moitié de sa photo. Exprimées dans l'unité de chaque axe.
// Mêmes bornes, relevées pour le même motif : sur l'abscisse 2 points de
// performance ne valaient que 24 px, sous le rayon d'une vignette agrandie.
const TRAJECTORY_X_INSET = 2.6; // ~31 px sur un tracé de 900 px de large
const TRAJECTORY_Y_INSET = 2; // ~28 px sur un tracé de 850 px de haut
const AXIS_BLUE = "#2E5AAC";

function TrajectoryFrame({ xAxisMap, yAxisMap }: any) {
  const { t } = useTranslation();
  const xAxis = xAxisMap?.[0];
  const yAxis = yAxisMap?.[0];
  if (!xAxis || !yAxis) return null;
  const X = (v: number) => xAxis.scale(v);
  const Y = (v: number) => yAxis.scale(v);
  const tickText = { fontSize: 10.5, fontWeight: 700, fill: "#5b7aa8", letterSpacing: 0.2 } as const;
  const xTicks = [50, 55, 60, 65, 70, 75, 80, 85, 95, 100, 105, 110, 115, 120, 125];
  // Carreaux : tous les 5 % en abscisse, tous les 5 points en ordonnée.
  const gridX = Array.from({ length: 16 }, (_, i) => 50 + i * 5);
  const gridY = Array.from({ length: 13 }, (_, i) => -30 + i * 5);
  const yTicks = [30, 25, 20, 15, 10, 5, -5, -10, -15, -20, -25, -30];
  const inset = 10;

  /** Un quadrant : rectangle à coins arrondis, en pointillés, sur un aplat
   * très pâle qui dit son sens — vert en haut à droite (performants qui
   * progressent), rouge en bas à gauche (en difficulté et en recul). */
  function quadrant(x1: number, x2: number, y1: number, y2: number, key: string, tint: string, mode: "fill" | "stroke") {
    const left = Math.min(X(x1), X(x2)) + inset;
    const right = Math.max(X(x1), X(x2)) - inset;
    const top = Math.min(Y(y1), Y(y2)) + inset;
    const bottom = Math.max(Y(y1), Y(y2)) - inset;
    return (
      <rect
        key={key}
        x={left}
        y={top}
        width={Math.max(0, right - left)}
        height={Math.max(0, bottom - top)}
        rx={26}
        ry={26}
        fill={mode === "fill" ? tint : "none"}
        stroke={mode === "stroke" ? QUADRANT_EDGE : "none"}
        strokeWidth={3}
        strokeDasharray="1 6"
        strokeLinecap="round"
      />
    );
  }

  return (
    <g>
      {/* 1. Aplats des quadrants */}
      {quadrant(TRAJECTORY_X[0], TRAJECTORY_ORIGIN_X, 0, TRAJECTORY_Y[1], "tl-f", QUADRANT_TINTS.tl, "fill")}
      {quadrant(TRAJECTORY_ORIGIN_X, TRAJECTORY_X[1], 0, TRAJECTORY_Y[1], "tr-f", QUADRANT_TINTS.tr, "fill")}
      {quadrant(TRAJECTORY_X[0], TRAJECTORY_ORIGIN_X, TRAJECTORY_Y[0], 0, "bl-f", QUADRANT_TINTS.bl, "fill")}
      {quadrant(TRAJECTORY_ORIGIN_X, TRAJECTORY_X[1], TRAJECTORY_Y[0], 0, "br-f", QUADRANT_TINTS.br, "fill")}

      {/* 2. Quadrillage régulier, dessiné par-dessus les aplats : un pas de 5 %
        * en abscisse et de 5 points en ordonnée, soit des carreaux réguliers.
        * Tracé ici plutôt que par CartesianGrid, dont les lignes suivent les
        * graduations de l'axe — or les nôtres sont dessinées à la main. */}
      {gridX.map((v) => (
        <line key={`gx-${v}`} x1={X(v)} y1={Y(TRAJECTORY_Y[0])} x2={X(v)} y2={Y(TRAJECTORY_Y[1])} stroke="#cfdcee" strokeWidth={1} />
      ))}
      {gridY.map((v) => (
        <line key={`gy-${v}`} x1={X(TRAJECTORY_X[0])} y1={Y(v)} x2={X(TRAJECTORY_X[1])} y2={Y(v)} stroke="#cfdcee" strokeWidth={1} />
      ))}

      {/* 3. Contours des quadrants, au-dessus du quadrillage */}
      {quadrant(TRAJECTORY_X[0], TRAJECTORY_ORIGIN_X, 0, TRAJECTORY_Y[1], "tl-s", "", "stroke")}
      {quadrant(TRAJECTORY_ORIGIN_X, TRAJECTORY_X[1], 0, TRAJECTORY_Y[1], "tr-s", "", "stroke")}
      {quadrant(TRAJECTORY_X[0], TRAJECTORY_ORIGIN_X, TRAJECTORY_Y[0], 0, "bl-s", "", "stroke")}
      {quadrant(TRAJECTORY_ORIGIN_X, TRAJECTORY_X[1], TRAJECTORY_Y[0], 0, "br-s", "", "stroke")}

      {/* Axes : la ligne s'arrête AVANT la pointe, dessinée à la main en
        * triangle plein. Un marqueur SVG se superposait au trait de 6 px et
        * donnait une pointe émoussée ; ici la base du triangle prend le relais
        * exactement là où la ligne s'arrête, et rien ne sort du cadre. */}
      <line
        x1={X(TRAJECTORY_X[0])}
        y1={Y(0)}
        x2={X(TRAJECTORY_X[1]) - AXIS_HEAD_LENGTH}
        y2={Y(0)}
        stroke={AXIS_BLUE}
        strokeWidth={6}
      />
      <polygon
        points={`${X(TRAJECTORY_X[1])},${Y(0)} ${X(TRAJECTORY_X[1]) - AXIS_HEAD_LENGTH},${Y(0) - AXIS_HEAD_HALF} ${X(TRAJECTORY_X[1]) - AXIS_HEAD_LENGTH},${Y(0) + AXIS_HEAD_HALF}`}
        fill={AXIS_BLUE}
      />
      <line
        x1={X(TRAJECTORY_ORIGIN_X)}
        y1={Y(TRAJECTORY_Y[0])}
        x2={X(TRAJECTORY_ORIGIN_X)}
        y2={Y(TRAJECTORY_Y[1]) + AXIS_HEAD_LENGTH}
        stroke={AXIS_BLUE}
        strokeWidth={6}
      />
      <polygon
        points={`${X(TRAJECTORY_ORIGIN_X)},${Y(TRAJECTORY_Y[1])} ${X(TRAJECTORY_ORIGIN_X) - AXIS_HEAD_HALF},${Y(TRAJECTORY_Y[1]) + AXIS_HEAD_LENGTH} ${X(TRAJECTORY_ORIGIN_X) + AXIS_HEAD_HALF},${Y(TRAJECTORY_Y[1]) + AXIS_HEAD_LENGTH}`}
        fill={AXIS_BLUE}
      />

      {/* Graduations : sous l'axe horizontal, à droite de l'axe vertical. */}
      {xTicks.map((v) => (
        <text key={`xt-${v}`} x={X(v)} y={Y(0) + 22} textAnchor="middle" style={tickText}>
          {v}%
        </text>
      ))}
      {yTicks.map((v) => (
        <text key={`yt-${v}`} x={X(TRAJECTORY_ORIGIN_X) + 14} y={Y(v) + 4} textAnchor="start" style={tickText}>
          {v > 0 ? `+${v}%` : `- ${Math.abs(v)}%`}
        </text>
      ))}

      {/* Origine mise en avant, comme sur la planche : 90 % sur fond vert. */}
      <rect x={X(TRAJECTORY_ORIGIN_X) - 24} y={Y(0) + 10} width={48} height={18} rx={5} fill="#8fe8a8" />
      <text x={X(TRAJECTORY_ORIGIN_X)} y={Y(0) + 23} textAnchor="middle" style={tickText}>
        {TRAJECTORY_ORIGIN_X}%
      </text>

      {/* Intitulés des axes sur fond jaune, comme sur la planche. */}
      {/* Intitulé de l'ordonnée : collé à gauche de l'axe, sous la pointe. */}
      <g transform={`translate(${X(TRAJECTORY_ORIGIN_X) - 32}, ${Y(TRAJECTORY_Y[1]) + AXIS_HEAD_LENGTH + 6})`}>
        <rect x={0} y={0} width={19} height={86} rx={4} fill="#ffe86b" />
        <text x={9.5} y={43} textAnchor="middle" transform="rotate(-90 9.5 43)" style={tickText}>
          {t("talents.trajectoryYAxis")}
        </text>
      </g>
      {/* Intitulé de l'abscisse : au-dessus de la fin de l'axe et à gauche de
        * la pointe, pour ne déborder ni du cadre ni sur les graduations. */}
      <g transform={`translate(${X(TRAJECTORY_X[1]) - 152}, ${Y(0) - 42})`}>
        <rect x={0} y={0} width={142} height={30} rx={4} fill="#ffe86b" />
        <text x={8} y={13} style={{ ...tickText, fontSize: 10 }}>
          %
        </text>
        <text x={8} y={25} style={{ ...tickText, fontSize: 10 }}>
          {t("talents.trajectoryXAxis")}
        </text>
      </g>
    </g>
  );
}


/** Tracé de progression d'une personne : segments reliant ses positions
 * successives, colorés par le palier atteint à l'arrivée, avec une flèche de
 * sens et le nom de la période à chaque étape. Utilisé tel quel par les deux
 * vues, seules les coordonnées changent. */
/** Recule chaque extrémité d'un segment le long de sa direction, du rayon du
 * point qu'elle touche : la flèche s'arrête juste avant la vignette au lieu de
 * pointer son centre, où elle serait cachée dessous. */
function shrinkLine(x1: number, y1: number, x2: number, y2: number, startR: number, endR: number) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.sqrt(dx * dx + dy * dy) || 1;
  return {
    x1: x1 + (dx / dist) * startR,
    y1: y1 + (dy / dist) * startR,
    x2: x2 - (dx / dist) * endR,
    y2: y2 - (dy / dist) * endR,
  };
}

// Rayons des points du tracé : jalon d'étape, et vignette photo de la position
// courante (anneau compris), plus un écart de respiration.
const TRAIL_STEP_RADIUS = 11;
const TRAIL_CURRENT_RADIUS = 26;

function TrailLayer({ xAxisMap, yAxisMap, trail, toX, toY, compact = false, idPrefix = "trail" }: any) {
  const { t } = useTranslation();
  const [hovered, setHovered] = useState<number | null>(null);
  const xAxis = xAxisMap?.[0];
  const yAxis = yAxisMap?.[0];
  if (!xAxis || !yAxis || !trail || trail.length === 0) return null;
  const X = (p: TalentPoint) => xAxis.scale(toX(p));
  const Y = (p: TalentPoint) => yAxis.scale(toY(p));

  return (
    <g opacity={compact ? 0.6 : 1}>
      <defs>
        {trail.slice(1).map((p: TalentPoint, i: number) => (
          <marker
            key={`m-${i}`}
            id={`${idPrefix}-arrow-${i}`}
            markerUnits="userSpaceOnUse"
            markerWidth={compact ? 8 : 11}
            markerHeight={compact ? 8 : 11}
            viewBox="0 0 11 11"
            refX="10"
            refY="5.5"
            orient="auto"
          >
            <path d="M0,0 L11,5.5 L0,11 Z" fill={performanceColors[p.rating]} />
          </marker>
        ))}
      </defs>
      {trail.slice(1).map((p: TalentPoint, i: number) => {
        const from = trail[i];
        // La dernière étape aboutit sur la vignette photo, bien plus grande
        // qu'un jalon : le recul doit suivre.
        const isLast = i === trail.length - 2;
        const segment = shrinkLine(
          X(from),
          Y(from),
          X(p),
          Y(p),
          compact ? 7 : TRAIL_STEP_RADIUS,
          isLast ? TRAIL_CURRENT_RADIUS : compact ? 7 : TRAIL_STEP_RADIUS
        );
        return (
          <line
            key={`s-${i}`}
            x1={segment.x1}
            y1={segment.y1}
            x2={segment.x2}
            y2={segment.y2}
            stroke={performanceColors[p.rating]}
            strokeWidth={compact ? 1.6 : 2.5}
            strokeDasharray={compact ? "4 3" : "6 4"}
            markerEnd={`url(#${idPrefix}-arrow-${i})`}
            opacity={0.85}
          />
        );
      })}
      {trail.map((p: TalentPoint, i: number) => {
        // La position courante est dessinée par la vignette photo, qui a déjà
        // son infobulle : on ne la double pas d'un jalon.
        if (i === trail.length - 1) return null;
        const color = performanceColors[p.rating];
        const isHovered = hovered === i;
        const points = p.previousPerformance !== null ? Math.round((p.performance - p.previousPerformance) * 10) / 10 : null;
        const delta = p.progression as number;
        return (
          <g
            key={`p-${i}`}
            style={{ cursor: "pointer" }}
            onMouseEnter={() => setHovered(i)}
            onMouseLeave={() => setHovered(null)}
          >
            {/* Zone de survol généreuse : un jalon de 7 px est trop petit pour
                être visé confortablement à la souris. */}
            <circle cx={X(p)} cy={Y(p)} r={16} fill="transparent" />
            <circle
              cx={X(p)}
              cy={Y(p)}
              r={isHovered ? 10 : compact ? 4.5 : 7}
              fill="#fff"
              stroke={color}
              strokeWidth={compact ? 2 : 3}
              style={{ transition: "r 0.12s ease" }}
            />
            {(!compact || isHovered) && (
            <text
              x={X(p)}
              y={Y(p) - 14}
              textAnchor="middle"
              fontSize={10}
              fontWeight={700}
              fill={color}
              stroke={CHART_NEUTRALS.halo}
              strokeWidth={3}
              paintOrder="stroke"
            >
              {p.campaignName} · {p.performance}%
            </text>
            )}

            {/* Au survol : le détail chiffré de l'étape, écart en points ET en
                pourcentage relatif, recalculés depuis la période précédente. */}
            {isHovered && (
              <g transform={`translate(${X(p) + 14}, ${Y(p) - 76})`}>
                <rect x={0} y={0} width={196} height={72} rx={4} fill="#fff" stroke={color} strokeWidth={1.5} opacity={0.98} />
                <text x={9} y={17} fontSize={11} fontWeight={800} fill="#12275c">
                  {p.campaignName}
                </text>
                <text x={9} y={33} fontSize={11} fontWeight={700} fill={color}>
                  {t("talents.performance")} : {p.performance}%
                </text>
                <text x={9} y={49} fontSize={11} fontWeight={700} fill={delta >= 0 ? "#2e7d32" : "#c62828"}>
                  {points !== null ? `${points >= 0 ? "+" : ""}${points} pts` : "—"} ({delta >= 0 ? "+" : ""}
                  {delta}%)
                </text>
                {p.baselineName && (
                  <text x={9} y={63} fontSize={9.5} fill="#5b7aa8">
                    {t("talents.sinceBaseline", { period: p.baselineName })}
                  </text>
                )}
              </g>
            )}
          </g>
        );
      })}
    </g>
  );
}

/** Tous les tracés : celui de chaque personne affichée (compact, détail au
 * survol des jalons) ou, si une personne est choisie, le sien en grand.
 * Recharts ne transmet les axes qu'au composant donné à `Customized` : on les
 * relaie à chaque tracé. */
function TrailsLayer({ trails, trail, ...rest }: any) {
  return (
    <g>
      {trails.map((tr: TalentPoint[]) => (
        <TrailLayer key={tr[0].userId} {...rest} compact idPrefix={`trail-${tr[0].userId}`} trail={tr} />
      ))}
      <TrailLayer {...rest} trail={trail} />
    </g>
  );
}

/** Infobulle commune aux deux vues. */
function TalentTooltip({ active, payload }: any) {
  const { t } = useTranslation();
  if (!active || !payload?.length) return null;
  const p: TalentPoint = payload[0].payload;
  const delta = p.progression as number;
  return (
    <Paper elevation={0} sx={{ p: 1.25, border: "1px solid", borderColor: "divider" }}>
      <Typography variant="subtitle2" fontWeight={700}>
        {p.name}
      </Typography>
      <Typography variant="caption" color="text.secondary" display="block">
        {p.position}
        {p.department ? ` · ${p.department}` : ""}
      </Typography>
      <Typography variant="body2" sx={{ color: performanceColors[p.rating] }}>
        {t("talents.performance")} : {p.performance}%
      </Typography>
      <Typography variant="body2" sx={{ color: delta >= 0 ? "success.main" : "error.main" }}>
        {t("talents.progression")} : {delta >= 0 ? "+" : ""}
        {delta}%
        {p.previousPerformance !== null && ` (${p.previousPerformance}% → ${p.performance}%)`}
      </Typography>
      {p.baselineName && (
        <Typography variant="caption" color="text.secondary">
          {t("talents.sinceBaseline", { period: p.baselineName })}
        </Typography>
      )}
    </Paper>
  );
}

export default function TalentsDashboardPage() {
  const { t } = useTranslation();
  const { user } = useAppSelector((s) => s.auth);
  const isCompanyAdmin = user?.role === "COMPANY_ADMIN";
  const [evaluations, setEvaluations] = useState<Evaluation[]>([]);
  const [departmentRecords, setDepartmentRecords] = useState<Department[]>([]);
  // Portraits en pied : la planche TPD-VISIO pose les silhouettes sur le
  // plateau, or l'évaluation ne porte que la vignette ronde.
  const [fullBodyByUser, setFullBodyByUser] = useState<Map<number, string | null>>(new Map());
  const [campaignId, setCampaignId] = useState<number | "">("");
  const [departmentFilter, setDepartmentFilter] = useState<string>("");
  // Raccourci de navigation : atteindre un directeur sans le chercher dans la
  // liste de tous les collaborateurs. Il n'affiche que le directeur choisi.
  const [directorFilter, setDirectorFilter] = useState<number | "">("");
  // Période de départ du tracé de progression, palier(s) retenus et personne
  // suivie individuellement.
  const [fromCampaignId, setFromCampaignId] = useState<number | "">("");
  const [ratingFilter, setRatingFilter] = useState<PerformanceRating[]>([]);
  // "" = tout le monde, DIRECTORS_ONLY = les seuls directeurs de département,
  // un identifiant = un collaborateur suivi individuellement.
  const [personFilter, setPersonFilter] = useState<number | "" | typeof DIRECTORS_ONLY>("");
  // Rappel des filtres de la page dans la fenêtre « Générer un rapport ».
  const reportFilters = [
    // Campagne et « Comparer à » : rappelées par le dialogue lui-même, d'après ses propres champs.
    `${t("common.department")} : ${departmentFilter || t("talents.allDepartments")}`,
    ...(typeof personFilter === "number" ? [`${t("reports.filter.person")} : ${evaluations.find((e) => e.user === personFilter)?.user_name ?? "—"}`] : []),
    ...(personFilter === "" && directorFilter !== "" ? [`${t("reports.filter.person")} : ${evaluations.find((e) => e.user === directorFilter)?.user_name ?? "—"}`] : []),
    ...(personFilter === DIRECTORS_ONLY ? [t("reports.filter.directorsOnly")] : []),
  ].join(" · ");
  const scope = useDisplayScope();
  const [view, setView] = useState<"boxes" | "trajectory" | "visio">(() => scope.firstShown("talents", ["boxes", "trajectory", "visio"] as const));
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  function load() {
    setLoading(true);
    setLoadError(false);
    apiClient
      .get<Paginated<Evaluation>>("/evaluations/", { params: { page_size: 500 } })
      .then((r) => {
        setEvaluations(r.data.results);
        const sorted = [...r.data.results].sort((a, b) => a.campaign_start_date.localeCompare(b.campaign_start_date));
        // La période de comparaison reste vide tant qu'elle n'est pas choisie :
        // sans elle, la page montre la seule photographie de la période.
        if (sorted.length) setCampaignId(sorted[sorted.length - 1].campaign);
      })
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
    // Les départements portent le nom de leur directeur : c'est la seule
    // source qui relie un directeur à son périmètre, une évaluation ne disant
    // que le département de la personne évaluée.
    apiClient
      .get<Paginated<Department>>("/departments/", { params: { page_size: 500 } })
      .then((r) => setDepartmentRecords(r.data.results))
      .catch(() => setDepartmentRecords([]));
    apiClient
      // Décor (silhouettes) : son absence ne gêne pas la lecture, inutile d'alerter.
      .get<Paginated<UserRecord>>("/users/", { params: { page_size: 500 }, silent: true })
      .then((r) => setFullBodyByUser(new Map(r.data.results.map((u) => [u.id, u.avatar_full_body]))))
      .catch(() => setFullBodyByUser(new Map()));
  }

  useEffect(load, []);

  const campaigns = useMemo(() => {
    const byId = new Map<number, { id: number; name: string; start_date: string }>();
    evaluations.forEach((e) => byId.set(e.campaign, { id: e.campaign, name: e.campaign_name, start_date: e.campaign_start_date }));
    return Array.from(byId.values()).sort((a, b) => a.start_date.localeCompare(b.start_date));
  }, [evaluations]);

  /** Directions puis leurs services : tant qu'aucun service n'existe, la
   * liste est celle d'avant, à plat et par ordre alphabétique. */
  const departments = useMemo(() => {
    const present = Array.from(
      new Set(evaluations.map((e) => e.user_department).filter((d): d is string => !!d))
    );
    return orderedDepartmentOptions(departmentRecords, present);
  }, [evaluations, departmentRecords]);

  /** Choisir une direction retient aussi ses services : le directeur lit son
   * périmètre complet, pas seulement ses rattachés directs. */
  const departmentScope = useMemo(
    () => departmentScopeNames(departmentRecords, departmentFilter),
    [departmentRecords, departmentFilter]
  );
  /** Le chef de l'unité filtrée n'apparaît pas : seuls ses collaborateurs sont montrés. */
  const departmentHead = useMemo(
    () => departmentHeadId(departmentRecords, departmentFilter),
    [departmentRecords, departmentFilter]
  );

  /** Directeurs de l'entreprise, avec les départements qu'ils dirigent —
   * rappelés sous leur nom pour lever toute homonymie. Un directeur portant
   * plusieurs départements n'apparaît qu'une fois. */
  const directors = useMemo(() => {
    const byId = new Map<number, { id: number; name: string; departments: string[] }>();
    departmentRecords.forEach((d) => {
      if (d.manager == null) return;
      const entry = byId.get(d.manager) ?? { id: d.manager, name: d.manager_name ?? "", departments: [] };
      entry.departments.push(d.name);
      byId.set(d.manager, entry);
    });
    return Array.from(byId.values())
      .map((d) => ({ ...d, departments: d.departments.sort() }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [departmentRecords]);

  const selectedDirector = useMemo(
    () => directors.find((d) => d.id === directorFilter) ?? null,
    [directors, directorFilter]
  );

  /** Personne suivie individuellement, quel que soit le sélecteur par lequel
   * elle a été atteinte : la liste des collaborateurs ou le raccourci
   * « Directeurs ». Les deux sélecteurs se remettent à zéro l'un l'autre, il
   * ne peut donc y avoir qu'une seule personne suivie. */
  const focusedPersonId: number | "" =
    personFilter !== "" && personFilter !== DIRECTORS_ONLY ? personFilter : directorFilter;

  /** Point par personne évaluée sur la campagne choisie. La progression se
   * mesure depuis la période de comparaison quand elle est renseignée — c'est
   * alors la marge sur toute la plage, de l'année de départ à l'année de fin —
   * et, à défaut, depuis la période immédiatement précédente. */
  const points = useMemo<TalentPoint[]>(() => {
    if (campaignId === "") return [];
    const current = campaigns.find((c) => c.id === campaignId);
    if (!current) return [];
    const byUser = new Map<number, Evaluation[]>();
    evaluations.forEach((e) => {
      if (!byUser.has(e.user)) byUser.set(e.user, []);
      byUser.get(e.user)!.push(e);
    });
    const result: TalentPoint[] = [];
    byUser.forEach((list) => {
      const sorted = [...list].sort((a, b) => a.campaign_start_date.localeCompare(b.campaign_start_date));
      const index = sorted.findIndex((e) => e.campaign === campaignId);
      if (index === -1) return;
      const evaluation = sorted[index];
      if (departmentScope.length && !departmentScope.includes(evaluation.user_department ?? "")) return;
      if (departmentHead != null && evaluation.user === departmentHead) return;
      const baselineEvaluation =
        fromCampaignId === ""
          ? index > 0
            ? sorted[index - 1]
            : null
          : sorted.find((e) => e.campaign === fromCampaignId) ?? null;
      const previous = baselineEvaluation ? Number(baselineEvaluation.altitude_percentage) : null;
      const performance = Number(evaluation.altitude_percentage);
      // Progression relative : écart rapporté à la performance de référence,
      // comme le prévoit le support (paliers exprimés en %). Une référence à
      // 0 % rendrait le rapport infini : pas de progression.
      const progression =
        previous === null || previous === 0 ? null : Math.round(((performance - previous) / previous) * 1000) / 10;
      result.push({
        userId: evaluation.user,
        name: evaluation.user_name,
        position: evaluation.user_position,
        department: evaluation.user_department,
        avatar: evaluation.user_avatar,
        performance,
        progression,
        rating: evaluation.performance_rating,
        previousPerformance: previous,
        baselineName: baselineEvaluation?.campaign_name,
        isDirector: evaluation.user_role !== "MEMBER",
      });
    });
    return result
      .filter(
        (p) =>
          (ratingFilter.length === 0 || ratingFilter.includes(p.rating)) &&
          (personFilter !== DIRECTORS_ONLY || p.isDirector) &&
          (focusedPersonId === "" || p.userId === focusedPersonId)
      )
      .sort((a, b) => b.performance - a.performance);
  }, [evaluations, campaigns, campaignId, fromCampaignId, departmentScope, departmentHead, ratingFilter, personFilter, focusedPersonId]);

  const people = useMemo(() => {
    const byId = new Map<number, { id: number; name: string; position: string }>();
    evaluations.forEach((e) => byId.set(e.user, { id: e.user, name: e.user_name, position: e.user_position }));
    return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [evaluations]);

  /** Ordre hiérarchique de l'espace manager : le directeur, puis ses chefs de
   * service s'il y en a, puis le reste par ordre alphabétique. Une liste
   * plate — dans une direction, le département n'apporte aucun repère. */
  const peopleRanked = useMemo(
    () => rankPeopleByHierarchy(people, departmentRecords),
    [people, departmentRecords]
  );

  /** Mêmes personnes, regroupées par département et triées par nom : dans une
   * liste de plusieurs dizaines de noms, le département sert de repère. */
  const peopleByDepartment = useMemo(() => {
    const byId = new Map<number, { id: number; name: string; position: string; department: string }>();
    evaluations.forEach((e) =>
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
      .map(([department, members]) => ({ department, members: members.sort((a, b) => a.name.localeCompare(b.name)) }))
      .sort((a, b) => a.department.localeCompare(b.department));
  }, [evaluations]);

  /** Tracé de progression d'une personne : ses positions successives entre la
   * période de départ et la période affichée, dans l'ordre chronologique. Une
   * période sans progression calculable (première évaluation) est ignorée :
   * elle n'a pas d'ordonnée. */
  const buildTrail = useCallback((personId: number): TalentPoint[] => {
    if (campaignId === "" || fromCampaignId === "") return [];
    const from = campaigns.find((c) => c.id === fromCampaignId);
    const to = campaigns.find((c) => c.id === campaignId);
    if (!from || !to) return [];
    const own = evaluations
      .filter((e) => e.user === personId)
      .sort((a, b) => a.campaign_start_date.localeCompare(b.campaign_start_date));
    // Référence unique : la performance de l'année de départ. Chaque étape du
    // tracé exprime donc la marge cumulée depuis cette année, cohérente avec
    // l'axe des ordonnées, au lieu du seul écart avec l'année précédente.
    const baselineEvaluation = own.find((e) => e.campaign === fromCampaignId);
    const baseline = baselineEvaluation ? Number(baselineEvaluation.altitude_percentage) : null;
    if (baseline === null || baseline === 0) return [];
    const result: TalentPoint[] = [];
    own.forEach((e) => {
      // Le tracé part de la période de comparaison elle-même (progression nulle) : entre deux
      // périodes voisines (N et N-1), la flèche de progression se voit aussi.
      if (e.campaign_start_date < from.start_date || e.campaign_start_date > to.start_date) return;
      const previous = baseline;
      const performance = Number(e.altitude_percentage);
      result.push({
        userId: e.user,
        name: e.user_name,
        position: e.user_position,
        department: e.user_department,
        avatar: e.user_avatar,
        performance,
        progression: Math.round(((performance - previous) / previous) * 1000) / 10,
        rating: e.performance_rating,
        previousPerformance: previous,
        baselineName: baselineEvaluation?.campaign_name,
        isDirector: e.user_role !== "MEMBER",
        campaignName: e.campaign_name,
      });
    });
    return result;
  }, [evaluations, campaigns, campaignId, fromCampaignId]);

  const placed = points.filter((p) => p.progression !== null);
  const trail = useMemo(() => (focusedPersonId === "" ? [] : buildTrail(focusedPersonId)), [buildTrail, focusedPersonId]);
  /** Tracé de chaque personne affichée : sans personne choisie, tout le monde a le sien. */
  const trails = useMemo(
    () => (focusedPersonId !== "" ? [] : placed.map((p) => buildTrail(p.userId)).filter((tr) => tr.length > 0)),
    [buildTrail, focusedPersonId, placed]
  );
  const unrated = points.filter((p) => p.progression === null);

  const kpis = useMemo(() => {
    if (!placed.length) return null;
    const improving = placed.filter((p) => (p.progression ?? 0) > 0).length;
    const atRisk = placed.filter((p) => p.performance < 90 && (p.progression ?? 0) <= 0).length;
    const leaders = placed.filter((p) => p.performance >= 90 && (p.progression ?? 0) >= 6).length;
    return { improving, atRisk, leaders, total: placed.length };
  }, [placed]);

  /** Combinaisons de filtres qui ne peuvent rien produire : plutôt qu'un
   * graphe vide sans explication, on dit ce qui cloche et la marche à suivre.
   * L'ordre compte : on signale la cause la plus en amont d'abord. */
  const guidance = useMemo<{ severity: "warning" | "info"; text: string } | null>(() => {
    const current = campaigns.find((c) => c.id === campaignId);
    const from = campaigns.find((c) => c.id === fromCampaignId);
    // Le nom peut venir de l'un ou l'autre sélecteur : on le cherche d'abord
    // parmi les évalués, et à défaut parmi les directeurs — un directeur sans
    // évaluation sur la période n'est pas dans `people`.
    const personName =
      people.find((p) => p.id === focusedPersonId)?.name ?? (selectedDirector ? selectedDirector.name : "");

    if (from && current && from.start_date >= current.start_date) {
      return { severity: "warning", text: t("talents.errorComparePeriod", { period: current.name }) };
    }
    if (focusedPersonId !== "" && placed.length === 0) {
      return { severity: "warning", text: t("talents.errorPersonNoPoint", { name: personName, period: current?.name ?? "" }) };
    }
    if (focusedPersonId !== "" && from && trail.length < 2) {
      return { severity: "info", text: t("talents.errorTrailTooShort", { name: personName }) };
    }
    if (from && points.length === 0 && placed.length === 0) {
      return { severity: "warning", text: t("talents.errorNoBaseline", { period: from.name }) };
    }
    if (ratingFilter.length > 0 && placed.length === 0) {
      return { severity: "warning", text: t("talents.errorRatingEmpty") };
    }
    if (departmentFilter && placed.length === 0) {
      return { severity: "warning", text: t("talents.errorDepartmentEmpty", { department: departmentFilter }) };
    }
    return null;
  }, [
    campaigns,
    campaignId,
    fromCampaignId,
    focusedPersonId,
    people,
    points.length,
    placed.length,
    trail.length,
    ratingFilter,
    departmentFilter,
    selectedDirector,
    t,
  ]);

  const scatterData = placed.map((p) => ({
    ...p,
    x: Math.min(TRAJECTORY_X[1] - TRAJECTORY_X_INSET, Math.max(TRAJECTORY_X[0] + TRAJECTORY_X_INSET, p.performance)),
    y: Math.min(TRAJECTORY_Y[1] - TRAJECTORY_Y_INSET, Math.max(TRAJECTORY_Y[0] + TRAJECTORY_Y_INSET, p.progression as number)),
    z: 200,
  }));
  const boxData = placed.map((p) => ({ ...p, x: xPos(p.performance), y: yPos(p.progression as number), z: 200 }));
  /** Même découpage que la 9 Box, mais ramené au numéro de case : la planche
   * TPD-VISIO range les personnes dans des casiers plutôt que de les poser au
   * pixel près. */
  const visioPeople = placed.map((p) => ({
    userId: p.userId,
    name: p.name,
    position: p.position,
    department: p.department,
    photo: fullBodyByUser.get(p.userId) ?? null,
    avatar: p.avatar,
    performance: p.performance,
    progression: p.progression,
    rating: p.rating,
  }));

  return (
    <Stack spacing={3}>
      <PageHeader
        title={t("talents.title")}
        view={t(
          view === "boxes" ? "talents.viewBoxes" : view === "trajectory" ? "talents.viewTrajectory" : "talents.viewVisio"
        )}
        subtitle={t("talents.subtitle")}
        actions={(user?.role === "COMPANY_ADMIN" || user?.role === "MANAGER") && (
          <ReportButton
            // Seul le rapport de la vue affichée : 9 Box ou ID-TPD.
            kinds={[view === "boxes" ? "ninebox" : "tpd"]}
            defaultKind={view === "boxes" ? "ninebox" : "tpd"}
            defaultCampaign={campaignId}
            defaultTeam={departmentRecords.find((d) => d.name === departmentFilter)?.id ?? ""}
            defaultSubject={typeof personFilter === "number" ? personFilter : directorFilter}
            defaultGroup={personFilter === DIRECTORS_ONLY && isCompanyAdmin ? "directors" : undefined}
            pageFilters={reportFilters}
            // Rapport ID-TPD d'une seule personne : le graphe de la vue affichée (ID-TPD ou TPD-VISIO).
            extraParams={(kind) => (kind === "tpd" ? { plane: view === "visio" ? "visio" : "tpd" } : {})}
            // Paliers : un champ du dialogue, repris de la page et toujours envoyé.
            defaultRatings={ratingFilter}
            // « Comparer à » : départ de la trajectoire (ID-TPD), référence de la progression (9 Box, ID-3A).
            defaultCompare={fromCampaignId}
          />
        )}
      />

      {/* Deux lignes de commandes : le choix de la planche d'abord, seul sur
        * sa ligne, puis les filtres — de la période au collaborateur. Mêlés,
        * les trois boutons de vue se perdaient au milieu de six sélecteurs. */}
      <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap alignItems="flex-start">
        <ToggleButtonGroup
          size="small"
          exclusive
          value={view}
          onChange={(_, v) => v && setView(v)}
          sx={{
            height: 40,
            "& .MuiToggleButton-root": {
              px: 2,
              fontWeight: 700,
              borderColor: "primary.main",
              color: "primary.main",
            },
            "& .Mui-selected": {
              bgcolor: "primary.main",
              color: "#fff !important",
              "&:hover": { bgcolor: "primary.dark" },
            },
          }}
        >
          {!scope.viewHidden("talents.boxes") && <ToggleButton value="boxes">{t("talents.viewBoxes")}</ToggleButton>}
          {!scope.viewHidden("talents.trajectory") && <ToggleButton value="trajectory">{t("talents.viewTrajectory")}</ToggleButton>}
          {!scope.viewHidden("talents.visio") && <ToggleButton value="visio">{t("talents.viewVisio")}</ToggleButton>}
        </ToggleButtonGroup>
      </Stack>

      <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap alignItems="flex-start">
        <TextField
          select
          size="small"
          label={t("common.period")}
          value={campaignId}
          onChange={(e) => setCampaignId(Number(e.target.value))}
          sx={{ minWidth: 190 }}
        >
          {campaigns.map((c) => (
            <MenuItem key={c.id} value={c.id}>
              {c.name}
            </MenuItem>
          ))}
        </TextField>

        <TextField
          select
          size="small"
          label={t("talents.fromPeriod")}
          value={fromCampaignId}
          onChange={(e) => setFromCampaignId(e.target.value === "" ? "" : Number(e.target.value))}
          sx={{ minWidth: 190 }}
        >
          <MenuItem value="">{t("talents.chooseFromPeriod")}</MenuItem>
          {campaigns.map((c) => (
            <MenuItem key={c.id} value={c.id}>
              {c.name}
            </MenuItem>
          ))}
        </TextField>

        <TextField
          select
          size="small"
          label={t("id3aMatrix.performanceFilter")}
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
              <Checkbox
                size="small"
                checked={ratingFilter.includes(rating)}
                sx={{ color: performanceColors[rating], "&.Mui-checked": { color: performanceColors[rating] } }}
              />
              <ListItemText primary={t(`common.performance.${rating}`)} />
            </MenuItem>
          ))}
        </TextField>

        {departments.length > 1 && (
          <TextField
            select
            size="small"
            label={t("common.department")}
            value={departmentFilter}
            onChange={(e) => setDepartmentFilter(e.target.value)}
            sx={{ minWidth: 190 }}
          >
            <MenuItem value="">{t("talents.allDepartments")}</MenuItem>
            {departments.map((d) => (
              <MenuItem key={d.name} value={d.name} sx={d.isService ? { pl: 2 + 1.5 * d.level, fontSize: 13 } : undefined}>
                {d.isService ? `${"— ".repeat(d.level)}${d.name}` : d.name}
              </MenuItem>
            ))}
          </TextField>
        )}

        {/* Raccourci vers un directeur : il n'affiche que lui, sans avoir à le
          * chercher dans la liste de tous les collaborateurs. Le département
          * rappelé sous son nom lève l'homonymie. Les deux sélecteurs de
          * personne se remettent à zéro l'un l'autre. */}
        {isCompanyAdmin && directors.length > 0 && (
          <TextField
            select
            size="small"
            label={t("talents.directors")}
            // « Tous les directeurs » n'est pas un directeur de plus : c'est
            // le filtre de personne qui sait déjà ne retenir qu'eux. Le choix
            // se répercute donc là, et les deux sélecteurs restent cohérents.
            value={personFilter === DIRECTORS_ONLY ? DIRECTORS_ONLY : directorFilter}
            onChange={(e) => {
              if (e.target.value === DIRECTORS_ONLY) {
                setDirectorFilter("");
                setPersonFilter(DIRECTORS_ONLY);
                return;
              }
              setDirectorFilter(e.target.value === "" ? "" : Number(e.target.value));
              setPersonFilter("");
            }}
            sx={{ minWidth: 200 }}
            // Sans cela, la case fermée reprendrait les deux lignes de l'option
            // et grandirait par rapport aux autres sélecteurs de la barre.
            SelectProps={{
              renderValue: (value: unknown) =>
                value === "" || value === undefined
                  ? t("talents.allDirectorsScope")
                  : value === DIRECTORS_ONLY
                    ? t("talents.directorsOnly")
                    : directors.find((d) => d.id === value)?.name ?? "",
            }}
          >
            <MenuItem value="">{t("talents.allDirectorsScope")}</MenuItem>
            <MenuItem value={DIRECTORS_ONLY}>{t("talents.directorsOnly")}</MenuItem>
            {directors.map((d) => (
              <MenuItem key={d.id} value={d.id}>
                <Stack spacing={0} sx={{ minWidth: 0 }}>
                  <Typography variant="body2">{d.name}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {d.departments.join(" · ")}
                  </Typography>
                </Stack>
              </MenuItem>
            ))}
          </TextField>
        )}

        <TextField
          select
          size="small"
          label={t("talents.person")}
          value={personFilter}
          SelectProps={{
            // Sans cela, la case fermée reprendrait les deux lignes de
            // l'option et grandirait par rapport aux autres sélecteurs.
            renderValue: (value: unknown) =>
              value === "" || value === undefined
                ? t("talents.allPeople")
                : value === DIRECTORS_ONLY
                  ? isCompanyAdmin
                    ? t("talents.directorsOnly")
                    : t("talents.serviceHeadsOnly")
                  : people.find((p) => p.id === value)?.name ?? "",
          }}
          onChange={(e) => {
            setPersonFilter(
              e.target.value === "" ? "" : e.target.value === DIRECTORS_ONLY ? DIRECTORS_ONLY : Number(e.target.value)
            );
            if (e.target.value !== "") setDirectorFilter("");
          }}
          sx={{ minWidth: 190 }}
        >
          <MenuItem value="">{t("talents.allPeople")}</MenuItem>
          <MenuItem value={DIRECTORS_ONLY} sx={{ fontWeight: 700 }}>
            {isCompanyAdmin ? t("talents.directorsOnly") : t("talents.serviceHeadsOnly")}
          </MenuItem>
          {isCompanyAdmin
            ? peopleByDepartment.flatMap((group) => [
                <ListSubheader key={`h-${group.department}`} sx={{ fontWeight: 700, lineHeight: 2 }}>
                  {group.department || t("id3aMatrix.noDepartment")}
                </ListSubheader>,
                ...group.members.map((m) => (
                  <MenuItem key={m.id} value={m.id} sx={{ pl: 3 }}>
                    <PersonOption person={m} />
                  </MenuItem>
                )),
              ])
            : peopleRanked.map((m) => (
                <MenuItem key={m.id} value={m.id}>
                  <PersonOption person={m} />
                </MenuItem>
              ))}
        </TextField>
      </Stack>

      {guidance && (
        <Alert severity={guidance.severity}>{guidance.text}</Alert>
      )}

      {loadError && (
        <Alert
          severity="error"
          action={
            <Button color="inherit" size="small" onClick={load}>
              {t("common.retry")}
            </Button>
          }
        >
          {t("common.loadError")}
        </Alert>
      )}

      {kpis && (
        <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
          <StatCard label={t("talents.kpiEvaluated")} value={String(kpis.total)} color="#2E8FCB" />
          <StatCard label={t("talents.kpiImproving")} value={String(kpis.improving)} color="#4caf50" />
          <StatCard label={t("talents.kpiLeaders")} value={String(kpis.leaders)} color="#0ca30c" />
          <StatCard label={t("talents.kpiAtRisk")} value={String(kpis.atRisk)} color="#d32f2f" />
        </Stack>
      )}

      {loading ? (
        <Stack alignItems="center" sx={{ py: 6 }}>
          <CircularProgress />
        </Stack>
      ) : placed.length === 0 ? (
        <Paper elevation={0} sx={{ p: 4, border: "1px solid", borderColor: "divider", textAlign: "center" }}>
          <Typography variant="body2" color="text.secondary">
            {t("talents.noData")}
          </Typography>
        </Paper>
      ) : view === "visio" ? (
        <TpdVisioBoard
          people={visioPeople}
          trails={focusedPersonId !== "" ? (trail.length ? [trail] : []) : trails}
          periodLabel={campaigns.find((c) => c.id === campaignId)?.name ?? ""}
        />
      ) : view === "boxes" ? (
        <Paper elevation={0} sx={{ p: 2, border: "1px solid", borderColor: "divider" }}>
          {/* Intitulé du schéma, repris tel quel du support ID-PMC. */}
          <Typography variant="subtitle1" fontWeight={800} sx={{ mb: 1.5, textAlign: "center", color: "primary.main" }}>
            {t("talents.boxesTitle")}
          </Typography>
          {/* Bande "TAUX DE PROGRESSION" à gauche, repère au centre, bande
            * "PERFORMANCE %" en bas — comme la planche du support. */}
          <Stack direction="row" spacing={0.5}>
            <Box
              sx={{
                width: 34,
                // Bandeau raccourci de 30 %, et centré sur la ZONE DE TRACÉ
                // (hors marges haute et basse) : le centrer sur le bloc entier
                // le décalait vers le bas, la marge basse portant les pastilles
                // et les intitulés de paliers.
                height: AXIS_BAND_HEIGHT,
                // Décalage par `top` et non par `mt` : MUI Stack impose
                // `margin: 0` à TOUS ses enfants directs, avec un sélecteur plus
                // spécifique que le nôtre. Toute marge posée ici était donc
                // écrasée et le bandeau restait collé en haut, quelle que soit
                // la valeur calculée.
                position: "relative",
                top: `${AXIS_BAND_TOP}px`,
                alignSelf: "flex-start",
                flexShrink: 0,
                bgcolor: "#12275c",
                color: "#fff",
                borderRadius: 1,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Typography
                variant="caption"
                fontWeight={700}
                sx={{ writingMode: "vertical-rl", transform: "rotate(180deg)", letterSpacing: 1 }}
              >
                {t("talents.progressionAxis")}
              </Typography>
            </Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
                <ScatterChart margin={CHART_MARGIN}>
                  <Customized component={<NineBoxFrame />} />
                  <Customized
                    component={
                      <TrailsLayer trails={trails} trail={trail} toX={(p: TalentPoint) => xPos(p.performance)} toY={(p: TalentPoint) => yPos(p.progression as number)} />
                    }
                  />
                  {/* width/height à 0 : sans graduations, Recharts réserve
                    * quand même la taille par défaut de ses axes (60 px à
                    * gauche, 30 px en bas) — c'est ce vide qui éloignait le
                    * bandeau et le repère. Les marges suffisent aux pastilles
                    * et aux intitulés de paliers, que nous dessinons nous-mêmes. */}
                  <XAxis type="number" dataKey="x" domain={[0, 3]} ticks={[]} tickLine={false} axisLine={false} tick={false} height={0} />
                  <YAxis type="number" dataKey="y" domain={[0, 3]} ticks={[]} tickLine={false} axisLine={false} tick={false} width={0} />
                  <ZAxis type="number" dataKey="z" range={[160, 160]} />
                  <RechartsTooltip cursor={{ strokeDasharray: "3 3" }} content={<TalentTooltip />} />
                  <Scatter data={boxData} shape={(props: any) => <TalentDot {...props} showPerformance />} isAnimationActive={false} />
                </ScatterChart>
              </ResponsiveContainer>
              {/* Barre d'abscisse réduite de moitié et centrée sur le repère. */}
              <Box sx={{ bgcolor: "#3F9142", color: "#fff", borderRadius: 1, textAlign: "center", py: 0.5, mt: 0.5, width: "50%", mx: "auto" }}>
                <Typography variant="caption" fontWeight={700} sx={{ letterSpacing: 1 }}>
                  {t("talents.performanceAxis")}
                </Typography>
              </Box>
            </Box>
          </Stack>
        </Paper>
      ) : (
        <Paper elevation={0} sx={{ p: 2, border: "1px solid", borderColor: "divider" }}>
          <Typography variant="subtitle1" fontWeight={800} sx={{ mb: 1, textAlign: "center", color: "primary.main" }}>
            {t("talents.trajectoryTitle")}
          </Typography>
          <ResponsiveContainer width="100%" height={TRAJECTORY_HEIGHT}>
            <ScatterChart margin={TRAJECTORY_MARGIN}>
              {/* Quadrillage en carrés, puis le cadre dessiné à la main :
                * quadrants arrondis, axes fléchés se croisant à 90 % et 0 %. */}
              <Customized component={<TrajectoryFrame />} />
              <Customized
                component={
                  <TrailsLayer
                    trails={trails}
                    trail={trail}
                    toX={(p: TalentPoint) => Math.min(TRAJECTORY_X[1] - TRAJECTORY_X_INSET, Math.max(TRAJECTORY_X[0] + TRAJECTORY_X_INSET, p.performance))}
                    toY={(p: TalentPoint) => Math.min(TRAJECTORY_Y[1] - TRAJECTORY_Y_INSET, Math.max(TRAJECTORY_Y[0] + TRAJECTORY_Y_INSET, p.progression as number))}
                  />
                }
              />
              <XAxis
                type="number"
                dataKey="x"
                domain={[TRAJECTORY_X[0], TRAJECTORY_X[1]]}
                ticks={[]}
                tick={false}
                tickLine={false}
                axisLine={false}
                height={0}
              />
              <YAxis
                type="number"
                dataKey="y"
                domain={[TRAJECTORY_Y[0], TRAJECTORY_Y[1]]}
                ticks={[]}
                tick={false}
                tickLine={false}
                axisLine={false}
                width={0}
              />
              <ZAxis type="number" dataKey="z" range={[160, 160]} />
              <RechartsTooltip cursor={{ strokeDasharray: "3 3" }} content={<TalentTooltip />} />
              <Scatter
                data={scatterData}
                isAnimationActive={false}
                shape={(props: any) => <TalentDot {...props} showPerformance flip={props.payload.x > TRAJECTORY_X[1] - 12} />}
              />
            </ScatterChart>
          </ResponsiveContainer>
        </Paper>
      )}

      {trail.length > 1 && (
        <Alert severity="info" icon={false}>
          {t("talents.trailHint", { name: trail[0].name })}
        </Alert>
      )}
      {trails.some((tr) => tr.length > 1) && (
        <Alert severity="info" icon={false}>
          {t("talents.trailHintAll")}
        </Alert>
      )}

      {/* Sur les données réelles, la majorité des collaborateurs n'a qu'une
        * seule campagne évaluée : on annonce le nombre plutôt que d'aligner
        * des dizaines de noms, la liste complète restant au survol. */}
      {unrated.length > 0 && (
        <Alert severity="info">
          <Tooltip title={unrated.map((p) => p.name).join(", ")}>
            <span>
              {t("talents.firstEvaluation", { count: unrated.length })}
              {" — "}
              {unrated.slice(0, 5).map((p) => p.name).join(", ")}
              {unrated.length > 5 ? ` … (+${unrated.length - 5})` : ""}
            </span>
          </Tooltip>
        </Alert>
      )}

      {user?.role === "COMPANY_ADMIN" && placed.length > 0 && (
        <Typography variant="caption" color="text.secondary">
          {fromCampaignId === "" ? t("talents.legend") : t("talents.legendRange", { from: campaigns.find((c) => c.id === fromCampaignId)?.name ?? "", to: campaigns.find((c) => c.id === campaignId)?.name ?? "" })}
        </Typography>
      )}
    </Stack>
  );
}
