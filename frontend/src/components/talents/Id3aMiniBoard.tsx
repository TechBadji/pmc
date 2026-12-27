import { Box } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { performanceColors } from "@/theme";
import { ratingForAltitude } from "@/utils/performance";

/** Version tuile de la rubrique « Matrice ID-3A — Aptitudes × Attitudes » :
 * repère carré, même écart d'indices sur les deux axes, cadrans teintés,
 * frontière 3 en pointillés marine, niveau élevé 4 en pointillés verts. */
export interface Id3aPerson {
  id: number;
  name: string;
  avatar: string | null;
  hsi: number;
  ssi: number;
  altitude: number;
}

const MID = 3;
const HIGH = 4;
const AMIN = 1;
const AMAX = 6;
const NAVY = "#1F2A44";
const GREEN = "#4A9A52";
const TINTS = { watch: "#FBECEC", relational: "#E7F6F4", experts: "#EAF2FA", talents: "#E9F4EA" };

function fit(values: number[]): [number, number] {
  let lo = Math.max(AMIN, Math.floor((Math.min(MID, ...values) - 0.3) * 2) / 2);
  let hi = Math.min(AMAX, Math.ceil((Math.max(MID, ...values) + 0.3) * 2) / 2);
  while (hi - lo < 2) {
    if (lo > AMIN) lo -= 0.5;
    if (hi - lo < 2 && hi < AMAX) hi += 0.5;
  }
  return [lo, hi];
}

export default function Id3aMiniBoard({ people, large = false }: { people: Id3aPerson[]; large?: boolean }) {
  const { t } = useTranslation();
  const [hover, setHover] = useState<number | null>(null);
  const fx = fit(people.map((p) => p.ssi));
  const fy = fit(people.map((p) => p.hsi));
  const span = Math.max(fx[1] - fx[0], fy[1] - fy[0]);
  const widen = ([lo, hi]: [number, number]): [number, number] => {
    while (hi - lo < span - 1e-9) {
      if (hi < AMAX) hi += 0.5;
      if (hi - lo < span - 1e-9 && lo > AMIN) lo -= 0.5;
    }
    return [lo, hi];
  };
  const xd = widen(fx);
  const yd = widen(fy);

  const k = large ? 1 : 0.6;
  const S = large ? 820 : 440; // côté du carré de tracé
  const ML = 56 * k + 8;
  const MB = 46 * k + 8;
  const MT = 8;
  const MR = 10;
  const W = ML + S + MR;
  const H = MT + S + MB;
  const X = (v: number) => ML + ((v - xd[0]) / (xd[1] - xd[0])) * S;
  const Y = (v: number) => MT + S - ((v - yd[0]) / (yd[1] - yd[0])) * S;
  const ticks = (d: [number, number]) => {
    const out: number[] = [];
    for (let v = d[0]; v <= d[1] + 1e-9; v += 0.5) out.push(Math.round(v * 10) / 10);
    return out;
  };
  const fmt = (v: number) => (v % 1 ? v.toFixed(1).replace(".", ",") : String(v));
  const clampIn = (v: number, d: [number, number]) => Math.min(d[1], Math.max(d[0], v));
  const xm = X(clampIn(MID, xd));
  const ym = Y(clampIn(MID, yd));
  const r = large ? 40 : 24;
  const label = { fontSize: 13 * k, fontWeight: 600, fill: NAVY, letterSpacing: 0.3 } as const;
  const high = { fontSize: 11 * k, fontWeight: 600, fill: GREEN } as const;
  const inX = (v: number) => v > xd[0] && v < xd[1];
  const inY = (v: number) => v > yd[0] && v < yd[1];
  const sorted = [...people].sort((a, b) => (a.id === hover ? 1 : b.id === hover ? -1 : 0));
  const rect = (x1: number, y1: number, x2: number, y2: number, fill: string) => (
    <rect x={Math.min(x1, x2)} y={Math.min(y1, y2)} width={Math.abs(x2 - x1)} height={Math.abs(y2 - y1)} fill={fill} />
  );

  return (
    <Box sx={{ width: "100%", maxWidth: large ? 760 : undefined, mx: "auto" }}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: "block", overflow: "visible" }} role="img" aria-label={t("rubricsBoard.id3a.title")}>
        {rect(X(xd[0]), ym, xm, Y(yd[0]), TINTS.watch)}
        {rect(xm, ym, X(xd[1]), Y(yd[0]), TINTS.relational)}
        {rect(X(xd[0]), Y(yd[1]), xm, ym, TINTS.experts)}
        {rect(xm, Y(yd[1]), X(xd[1]), ym, TINTS.talents)}
        {ticks(xd).map((v) => (
          <g key={`x${v}`}>
            <line x1={X(v)} y1={Y(yd[0])} x2={X(v)} y2={Y(yd[1])} stroke="#D5DBE3" />
            <text x={X(v)} y={Y(yd[0]) + 16 * k + 4} textAnchor="middle" fontSize={12 * k} fill="#898781">{fmt(v)}</text>
          </g>
        ))}
        {ticks(yd).map((v) => (
          <g key={`y${v}`}>
            <line x1={X(xd[0])} y1={Y(v)} x2={X(xd[1])} y2={Y(v)} stroke="#D5DBE3" />
            <text x={X(xd[0]) - 6} y={Y(v) + 4 * k} textAnchor="end" fontSize={12 * k} fill="#898781">{fmt(v)}</text>
          </g>
        ))}
        <rect x={X(xd[0])} y={Y(yd[1])} width={S} height={S} fill="none" stroke="#D5DBE3" />
        {inX(MID) && <line x1={xm} y1={Y(yd[1])} x2={xm} y2={Y(yd[0])} stroke={NAVY} strokeWidth={2 * k + 0.4} strokeDasharray="6 4" />}
        {inY(MID) && <line x1={X(xd[0])} y1={ym} x2={X(xd[1])} y2={ym} stroke={NAVY} strokeWidth={2 * k + 0.4} strokeDasharray="6 4" />}
        {inX(HIGH) && (
          <>
            <line x1={X(HIGH)} y1={Y(yd[1])} x2={X(HIGH)} y2={Y(yd[0])} stroke={GREEN} strokeWidth={1.75 * k + 0.3} strokeDasharray="4 4" />
            <text x={X(HIGH) + 5} y={Y(yd[0]) - 24 * k} style={high}>4 · élevé</text>
          </>
        )}
        {inY(HIGH) && (
          <>
            <line x1={X(xd[0])} y1={Y(HIGH)} x2={X(xd[1])} y2={Y(HIGH)} stroke={GREEN} strokeWidth={1.75 * k + 0.3} strokeDasharray="4 4" />
            <text x={X(xd[1]) - 5} y={Y(HIGH) - 5} textAnchor="end" style={high}>4 · élevé</text>
          </>
        )}
        <text x={X(xd[0]) + 10 * k} y={Y(yd[1]) + 20 * k} style={label}>{t("id3aMatrix.quadrantExperts").toUpperCase()}</text>
        <text x={X(xd[1]) - 10 * k} y={Y(yd[1]) + 20 * k} textAnchor="end" style={label}>{t("id3aMatrix.quadrantTalents").toUpperCase()}</text>
        <text x={X(xd[0]) + 10 * k} y={Y(yd[0]) - 8 * k} style={label}>{t("id3aMatrix.quadrantWatch").toUpperCase()}</text>
        <text x={X(xd[1]) - 10 * k} y={Y(yd[0]) - 8 * k} textAnchor="end" style={label}>{t("id3aMatrix.quadrantRelational").toUpperCase()}</text>
        <text x={ML + S / 2} y={H - 4} textAnchor="middle" fontSize={15 * k} fontWeight={600} fill={NAVY}>ATTITUDES — SSI (Soft Skills)</text>
        <text x={14 * k} y={MT + S / 2} textAnchor="middle" fontSize={15 * k} fontWeight={600} fill={NAVY} transform={`rotate(-90 ${14 * k} ${MT + S / 2})`}>
          APTITUDES — HSI (Hard Skills)
        </text>
        {sorted.map((p) => {
          const on = hover === p.id;
          const rr = on ? r * (large ? 1.6 : 2.1) : r;
          const cx = X(clampIn(p.ssi, xd));
          const cy = Y(clampIn(p.hsi, yd));
          const color = performanceColors[ratingForAltitude(p.altitude)];
          const ring = rr * 0.16;
          const clip = `id3a-mini-${large ? "l" : "s"}-${p.id}`;
          return (
            <g key={p.id} onMouseEnter={() => setHover(p.id)} onMouseLeave={() => setHover(null)}>
              <title>{`${p.name} — HSI ${fmt(Math.round(p.hsi * 10) / 10)} · SSI ${fmt(Math.round(p.ssi * 10) / 10)} · ${p.altitude.toFixed(1).replace(".", ",")} %`}</title>
              <defs>
                <clipPath id={clip}><circle cx={cx} cy={cy} r={rr - ring} /></clipPath>
              </defs>
              <circle cx={cx} cy={cy} r={rr + 1.5} fill="#fff" />
              <circle cx={cx} cy={cy} r={rr} fill={color} />
              {p.avatar ? (
                <image href={p.avatar} x={cx - rr + ring} y={cy - rr + ring} width={(rr - ring) * 2} height={(rr - ring) * 2} clipPath={`url(#${clip})`} preserveAspectRatio="xMidYMid slice" />
              ) : (
                <>
                  <circle cx={cx} cy={cy} r={rr - ring} fill="#2E8FCB" />
                  <text x={cx} y={cy} textAnchor="middle" dominantBaseline="central" fontSize={(rr - ring) * 1.1} fontWeight={700} fill="#fff">{p.name.charAt(0).toUpperCase()}</text>
                </>
              )}
              <text x={cx} y={cy - rr - 5} textAnchor="middle" fontSize={(large ? 13 : 9.5) * (on ? 1.15 : 1)} fontWeight={700} fill={color} stroke="#fff" strokeWidth={3} paintOrder="stroke">
                {p.altitude.toFixed(1).replace(".", ",")} %
              </text>
            </g>
          );
        })}
      </svg>
    </Box>
  );
}
