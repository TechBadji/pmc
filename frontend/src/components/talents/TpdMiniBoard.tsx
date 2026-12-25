import { Box } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { QUADRANT_EDGE, QUADRANT_TINTS, performanceColors } from "@/theme";
import { ratingForAltitude } from "@/utils/performance";
import type { NineBoxPerson } from "@/components/talents/NineBoxMiniBoard";

/** Version tuile de la planche ID-TPD (« Talents Performance Dashboard ») de
 * la rubrique Talents : quadrants arrondis, carreaux de 5, axes fléchés se
 * croisant à 90 % / 0 %, intitulés sur fond jaune. */
const XR: [number, number] = [50, 125];
const YR: [number, number] = [-30, 30];
const OX = 90;
const BLUE = "#2E5AAC";

export default function TpdMiniBoard({ people, large = false }: { people: NineBoxPerson[]; large?: boolean }) {
  const { t } = useTranslation();
  const [hover, setHover] = useState<number | null>(null);
  const W = large ? 900 : 460;
  const H = large ? 720 : 400;
  const M = large ? 24 : 10;
  const pw = W - 2 * M;
  const ph = H - 2 * M;
  const X = (v: number) => M + ((v - XR[0]) / (XR[1] - XR[0])) * pw;
  const Y = (v: number) => M + ph - ((v - YR[0]) / (YR[1] - YR[0])) * ph;
  const k = large ? 1 : 0.6;
  const r = large ? 34 : 19;
  const inset = 10 * k;
  const tick = { fontSize: 10.5 * k, fontWeight: 700, fill: "#5b7aa8" } as const;
  const head = 18 * k;
  const half = 11 * k;
  const quad = (x1: number, x2: number, y1: number, y2: number, key: string, fill: string, stroke: boolean) => {
    const l = Math.min(X(x1), X(x2)) + inset;
    const rr = Math.max(X(x1), X(x2)) - inset;
    const tp = Math.min(Y(y1), Y(y2)) + inset;
    const b = Math.max(Y(y1), Y(y2)) - inset;
    return (
      <rect key={key} x={l} y={tp} width={rr - l} height={b - tp} rx={26 * k} fill={stroke ? "none" : fill}
        stroke={stroke ? QUADRANT_EDGE : "none"} strokeWidth={3 * k} strokeDasharray={`1 ${6 * k}`} strokeLinecap="round" />
    );
  };
  const quads: [number, number, number, number, keyof typeof QUADRANT_TINTS][] = [
    [XR[0], OX, 0, YR[1], "tl"], [OX, XR[1], 0, YR[1], "tr"], [XR[0], OX, YR[0], 0, "bl"], [OX, XR[1], YR[0], 0, "br"],
  ];
  const xTicks = large ? [50, 60, 70, 80, 100, 110, 120] : [50, 70, 110, 125];
  const yTicks = large ? [30, 20, 10, -10, -20, -30] : [30, 15, -15, -30];
  const clampX = (v: number) => Math.min(XR[1] - ((r + 4) / pw) * 75, Math.max(XR[0] + ((r + 4) / pw) * 75, v));
  const clampY = (v: number) => Math.min(YR[1] - ((r + 4) / ph) * 60, Math.max(YR[0] + ((r + 4) / ph) * 60, v));
  const sorted = [...people].sort((a, b) => (a.id === hover ? 1 : b.id === hover ? -1 : 0));

  return (
    <Box>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: "block", overflow: "visible" }} role="img" aria-label={t("talents.trajectoryTitle")}>
        {quads.map(([a, b, c, d, q]) => quad(a, b, c, d, `f${q}`, QUADRANT_TINTS[q], false))}
        {Array.from({ length: 16 }, (_, i) => 50 + i * 5).map((v) => (
          <line key={`gx${v}`} x1={X(v)} y1={Y(YR[0])} x2={X(v)} y2={Y(YR[1])} stroke="#cfdcee" />
        ))}
        {Array.from({ length: 13 }, (_, i) => -30 + i * 5).map((v) => (
          <line key={`gy${v}`} x1={X(XR[0])} y1={Y(v)} x2={X(XR[1])} y2={Y(v)} stroke="#cfdcee" />
        ))}
        {quads.map(([a, b, c, d, q]) => quad(a, b, c, d, `s${q}`, "", true))}
        <line x1={X(XR[0])} y1={Y(0)} x2={X(XR[1]) - head} y2={Y(0)} stroke={BLUE} strokeWidth={6 * k} />
        <polygon points={`${X(XR[1])},${Y(0)} ${X(XR[1]) - head},${Y(0) - half} ${X(XR[1]) - head},${Y(0) + half}`} fill={BLUE} />
        <line x1={X(OX)} y1={Y(YR[0])} x2={X(OX)} y2={Y(YR[1]) + head} stroke={BLUE} strokeWidth={6 * k} />
        <polygon points={`${X(OX)},${Y(YR[1])} ${X(OX) - half},${Y(YR[1]) + head} ${X(OX) + half},${Y(YR[1]) + head}`} fill={BLUE} />
        {xTicks.map((v) => (
          <text key={`xt${v}`} x={X(v)} y={Y(0) + 22 * k} textAnchor="middle" style={tick}>{v}%</text>
        ))}
        {yTicks.map((v) => (
          <text key={`yt${v}`} x={X(OX) + 14 * k} y={Y(v) + 4 * k} style={tick}>{v > 0 ? `+${v}%` : `- ${Math.abs(v)}%`}</text>
        ))}
        <rect x={X(OX) - 24 * k} y={Y(0) + 10 * k} width={48 * k} height={18 * k} rx={5 * k} fill="#8fe8a8" />
        <text x={X(OX)} y={Y(0) + 23 * k} textAnchor="middle" style={tick}>{OX}%</text>
        <g transform={`translate(${X(OX) - 32 * k}, ${Y(YR[1]) + head + 6 * k})`}>
          <rect width={19 * k} height={86 * k} rx={4 * k} fill="#ffe86b" />
          <text x={9.5 * k} y={43 * k} textAnchor="middle" transform={`rotate(-90 ${9.5 * k} ${43 * k})`} style={tick}>{t("talents.trajectoryYAxis")}</text>
        </g>
        <g transform={`translate(${X(XR[1]) - 152 * k}, ${Y(0) - 42 * k})`}>
          <rect width={142 * k} height={30 * k} rx={4 * k} fill="#ffe86b" />
          <text x={8 * k} y={13 * k} style={{ ...tick, fontSize: 10 * k }}>%</text>
          <text x={8 * k} y={25 * k} style={{ ...tick, fontSize: 10 * k }}>{t("talents.trajectoryXAxis")}</text>
        </g>
        {sorted.map((p) => {
          const on = hover === p.id;
          const rr = on ? r * (large ? 1.8 : 2.5) : r;
          const cx = X(clampX(p.perf));
          const cy = Y(clampY(p.prog));
          const color = performanceColors[ratingForAltitude(p.perf)];
          const ring = rr * 0.22;
          const left = p.perf > XR[1] - 12;
          const clip = `tpd-mini-${large ? "l" : "s"}-${p.id}`;
          const lx = left ? cx - rr - 4 : cx + rr + 4;
          const fsz = large ? 12 : 9;
          return (
            <g key={p.id} onMouseEnter={() => setHover(p.id)} onMouseLeave={() => setHover(null)}>
              <title>{`${p.name} — ${p.perf.toFixed(0)} % · ${p.prog >= 0 ? "+" : ""}${p.prog} %`}</title>
              <defs>
                <clipPath id={clip}><circle cx={cx} cy={cy} r={rr - ring} /></clipPath>
              </defs>
              <circle cx={cx} cy={cy} r={rr + 1.5} fill="#fff" />
              <circle cx={cx} cy={cy} r={rr} fill={color} />
              {p.avatar ? (
                <image href={p.avatar} x={cx - rr + ring} y={cy - rr + ring} width={(rr - ring) * 2} height={(rr - ring) * 2} clipPath={`url(#${clip})`} preserveAspectRatio="xMidYMid slice" />
              ) : (
                <>
                  <circle cx={cx} cy={cy} r={rr - ring} fill="#fff" />
                  <text x={cx} y={cy} textAnchor="middle" dominantBaseline="central" fontSize={(rr - ring) * 1.1} fontWeight={700} fill={color}>{p.name.charAt(0).toUpperCase()}</text>
                </>
              )}
              <text x={lx} y={cy - 2} textAnchor={left ? "end" : "start"} fontSize={fsz} fontWeight={800} fill={color} stroke="#fff" strokeWidth={3} paintOrder="stroke">{p.perf.toFixed(0)}%</text>
              <text x={lx} y={cy + fsz} textAnchor={left ? "end" : "start"} fontSize={fsz} fontWeight={800} fill={p.prog >= 0 ? "#2e7d32" : "#c62828"} stroke="#fff" strokeWidth={3} paintOrder="stroke">
                {p.prog >= 0 ? "+" : ""}{p.prog}%
              </text>
            </g>
          );
        })}
      </svg>
    </Box>
  );
}
