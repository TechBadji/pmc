import { Box, Typography } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { performanceColors } from "@/theme";
import { ratingForAltitude } from "@/utils/performance";

/** Version tuile de la planche « ID-PMC 9 Box Performance Trajectory matrix »
 * (rubrique Talents) : mêmes cases teintées, pastilles 1-5, paliers et
 * placement au prorata de la performance et de la progression. */

export interface NineBoxPerson {
  id: number;
  name: string;
  avatar: string | null;
  perf: number;
  prog: number;
}

const COLORS: Record<string, string> = {
  "22": "#4A9A52", "21": "#17A89E", "12": "#17A89E", "20": "#D9B42C",
  "11": "#2E7FC1", "02": "#2E7FC1", "10": "#F28C28", "01": "#F28C28", "00": "#B23F3F",
};

function xPos(perf: number, inset: number) {
  const raw = perf < 75 ? Math.max(0, perf) / 75 : perf < 90 ? 1 + (perf - 75) / 15 : 2 + Math.min(1, (perf - 90) / 35);
  return Math.min(3 - inset, Math.max(inset, raw));
}
function yPos(prog: number, inset: number) {
  const raw = prog <= 0 ? 1 + Math.max(-30, prog) / 30 : prog < 6 ? 1 + prog / 6 : 2 + Math.min(1, (prog - 6) / 24);
  return Math.min(3 - inset, Math.max(inset, raw));
}

export default function NineBoxMiniBoard({ people, large = false }: { people: NineBoxPerson[]; large?: boolean }) {
  const { t } = useTranslation();
  const [hover, setHover] = useState<number | null>(null);
  const W = large ? 900 : 460;
  const H = large ? 640 : 460;
  const ML = large ? 70 : 44;
  const MB = large ? 62 : 44;
  const MT = 6;
  const MR = 8;
  const pw = W - ML - MR;
  const ph = H - MT - MB;
  const X = (v: number) => ML + (v / 3) * pw;
  const Y = (v: number) => MT + ph - (v / 3) * ph;
  const r = large ? 34 : 19;
  const fs = large ? 1 : 0.62;
  const marker = (cx: number, cy: number, v: number) => (
    <g key={`m${v}-${cx}-${cy}`}>
      <circle cx={cx} cy={cy} r={14 * fs} fill="#4a7ebb" />
      <text x={cx} y={cy + 5 * fs} textAnchor="middle" fontSize={14 * fs} fontWeight={800} fill="#fff">{v}</text>
    </g>
  );
  const bandStyle = { fontSize: 11 * fs, fontWeight: 700, fill: "#5b8ac6" } as const;
  const sorted = [...people].sort((a, b) => (a.id === hover ? 1 : b.id === hover ? -1 : 0));

  return (
    <Box>
      <Box sx={{ display: "flex", alignItems: "stretch", gap: 0.5, flex: 1, minHeight: 0 }}>
        <Box sx={{ width: large ? 30 : 18, flexShrink: 0, bgcolor: "#12275c", color: "#fff", borderRadius: 1, display: "flex", alignItems: "center", justifyContent: "center", my: "12%" }}>
          <Typography sx={{ writingMode: "vertical-rl", transform: "rotate(180deg)", fontSize: large ? 11 : 8.5, fontWeight: 700, letterSpacing: 0.8 }}>
            {t("talents.progressionAxis")}
          </Typography>
        </Box>
        <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
          <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: "block", overflow: "visible" }} role="img" aria-label={t("talents.boxesTitle")}>
            {[0, 1, 2].map((col) =>
              [0, 1, 2].map((row) => {
                const c = COLORS[`${col}${row}`];
                const x = X(col);
                const y = Y(row + 1);
                return (
                  <g key={`c${col}${row}`}>
                    <rect x={x} y={y} width={X(col + 1) - x} height={Y(row) - y} fill={c} fillOpacity={0.13} />
                    <rect x={x} y={y} width={X(col + 1) - x} height={large ? 5 : 3} fill={c} />
                    <text x={x + 5} y={y + (large ? 20 : 13)} fontSize={large ? 10 : 7} fontWeight={700} fill="#6b7280">
                      {t(`talents.box.${col}${row}.title`).toUpperCase()}
                    </text>
                  </g>
                );
              })
            )}
            {[0, 1, 2, 3].map((v) => (
              <g key={`g${v}`}>
                <line x1={X(v)} y1={Y(3)} x2={X(v)} y2={Y(0)} stroke="#9fb3d1" strokeDasharray="3 3" />
                <line x1={X(0)} y1={Y(v)} x2={X(3)} y2={Y(v)} stroke="#9fb3d1" strokeDasharray="3 3" />
              </g>
            ))}
            {[1, 3, 4, 5].map((label, i) => marker(X(i), Y(0) + 24 * fs, label))}
            {[3, 4, 5].map((label, i) => marker(X(0) - 22 * fs, Y(i + 1), label))}
            {(["low", "mid", "high"] as const).map((k, i) => (
              <text key={k} x={X(i + 0.5)} y={Y(0) + 30 * fs} textAnchor="middle" style={bandStyle}>{t(`talents.perfBand.${k}`)}</text>
            ))}
            {(["regression", "moderate", "strong"] as const).map((k, i) => {
              const cx = X(0) - (large ? 50 : 34);
              const cy = Y(i + 0.5);
              return (
                <text key={k} x={cx} y={cy} textAnchor="middle" transform={`rotate(-90 ${cx} ${cy})`} style={bandStyle}>{t(`talents.progressBand.${k}`)}</text>
              );
            })}
            {sorted.map((p) => {
              const on = hover === p.id;
              const rr = on ? r * (large ? 1.8 : 2.5) : r;
              const cx = X(xPos(p.perf, (r + 4) / (pw / 3)));
              const cy = Y(yPos(p.prog, (r + 6) / (ph / 3)));
              const color = performanceColors[ratingForAltitude(p.perf)];
              const ring = rr * 0.22;
              const left = cx > X(2.5);
              const clip = `nb-mini-${large ? "l" : "s"}-${p.id}`;
              return (
                <g key={p.id} onMouseEnter={() => setHover(p.id)} onMouseLeave={() => setHover(null)} style={{ cursor: "default" }}>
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
                  <text x={left ? cx - rr - 4 : cx + rr + 4} y={cy - 2} textAnchor={left ? "end" : "start"} fontSize={large ? 12 : 9} fontWeight={800} fill={color} stroke="#fff" strokeWidth={3} paintOrder="stroke">
                    {p.perf.toFixed(0)}%
                  </text>
                  <text x={left ? cx - rr - 4 : cx + rr + 4} y={cy + (large ? 12 : 9)} textAnchor={left ? "end" : "start"} fontSize={large ? 12 : 9} fontWeight={800} fill={p.prog >= 0 ? "#2e7d32" : "#c62828"} stroke="#fff" strokeWidth={3} paintOrder="stroke">
                    {p.prog >= 0 ? "+" : ""}{p.prog}%
                  </text>
                </g>
              );
            })}
          </svg>
          <Box sx={{ bgcolor: "#3F9142", color: "#fff", borderRadius: 1, textAlign: "center", py: 0.25, mt: 2, width: "50%", mx: "auto" }}>
            <Typography sx={{ fontSize: large ? 11 : 8.5, fontWeight: 700, letterSpacing: 0.8 }}>{t("talents.performanceAxis")}</Typography>
          </Box>
        </Box>
      </Box>
    </Box>
  );
}
