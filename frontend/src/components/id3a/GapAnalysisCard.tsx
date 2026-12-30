import { useState } from "react";
import { Box, Paper, Stack, Typography, useTheme } from "@mui/material";
import { performanceColors } from "@/theme";
import { useTranslation } from "react-i18next";
import type { Evaluation, PerformanceRating } from "@/api/types";

/**
 * ID-3A Gap Analysis : le profil objectif (cible HSI/SSI de l'évaluation,
 * Altitude visée 100 %) face au profil réalisé, sur le repère Attitudes ×
 * Aptitudes. GAP = Réalisé − Objectif. Vert : objectif ; rouge : réalisé
 * inférieur à la cible (vert s'il l'atteint).
 */
const GREEN = "#1F7A4D";
const RED = "#C0392B";
const NAVY = "#1F2A44";
const MUTED = "#6B7280";
const GRID = "#E5E7EB";
const ALTITUDE_TARGET = 100;
const TIERS: PerformanceRating[] = ["VERY_LOW", "LOW", "AVERAGE", "GOOD", "OUTSTANDING"];
/** Palier de performance d'une Altitude, mêmes seuils que la matrice ID-3A. */
const tierOf = (a: number): PerformanceRating =>
  a < 50 ? "VERY_LOW" : a < 75 ? "LOW" : a < 90 ? "AVERAGE" : a <= 100 ? "GOOD" : "OUTSTANDING";

const fmt = (v: number) => v.toFixed(1).replace(".", ",");
const signed = (v: number, unit = "") => `${v > 0 ? "+" : v < 0 ? "−" : ""}${fmt(Math.abs(v))}${unit}`;
const signedInt = (v: number, unit: string) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v))}${unit}`;

function Photo({ cx, cy, r, src, name, color, id }: { cx: number; cy: number; r: number; src: string | null; name: string; color: string; id: string }) {
  return (
    <g>
      <defs>
        <clipPath id={id}>
          <circle cx={cx} cy={cy} r={r} />
        </clipPath>
      </defs>
      <circle cx={cx} cy={cy} r={r + 3} fill="#fff" stroke={color} strokeWidth={2.5} />
      {src ? (
        <image href={src} x={cx - r} y={cy - r} width={2 * r} height={2 * r} clipPath={`url(#${id})`} preserveAspectRatio="xMidYMid slice" />
      ) : (
        <>
          <circle cx={cx} cy={cy} r={r} fill={color} opacity={0.15} />
          <text x={cx} y={cy + 5} textAnchor="middle" fontSize={15} fontWeight={800} fill={color}>
            {name.charAt(0).toUpperCase()}
          </text>
        </>
      )}
    </g>
  );
}

export default function GapAnalysisCard({ evaluation }: { evaluation: Evaluation }) {
  const { t } = useTranslation();
  const font = useTheme().typography.fontFamily;
  const hsi = Number(evaluation.hsi);
  const ssi = Number(evaluation.ssi);
  const hso = Number(evaluation.hso);
  const ssio = Number(evaluation.ssio);
  const altitude = Number(evaluation.altitude_percentage);
  const hasTarget = hso > 0 && ssio > 0;
  const gapHsi = hsi - hso;
  const gapSsi = ssi - ssio;
  const gapAlt = altitude - ALTITUDE_TARGET;
  const [hover, setHover] = useState<number | null>(null);
  // Couleur du contour : palier de performance, comme dans la matrice ID-3A.
  const objColor = performanceColors[tierOf(ALTITUDE_TARGET)];
  const realColor = performanceColors[evaluation.performance_rating ?? tierOf(altitude)];
  const altColor = realColor;
  const uid = `gap-${evaluation.id}`;

  // Repère 1 à 5, comme les notes.
  const W = 560, H = 400, ML = 64, MR = 20, MT = 20, MB = 56;
  const pw = W - ML - MR, ph = H - MT - MB;
  const clamp = (v: number) => Math.min(5, Math.max(1, v));
  const sx = (v: number) => ML + ((clamp(v) - 1) / 4) * pw;
  const sy = (v: number) => MT + ph - ((clamp(v) - 1) / 4) * ph;
  const r = 22;

  const ox = sx(ssio), oy = sy(hso), rx = sx(ssi), ry = sy(hsi);
  const bracketX = ML + 14;
  const bracketY = MT + ph - 18;
  const objAbove = oy <= ry;

  return (
    <Paper elevation={0} sx={{ p: { xs: 2, md: 3 }, border: "1px solid", borderColor: "divider", width: "100%" }}>
      <Stack direction="row" spacing={1.5} alignItems="baseline" sx={{ borderBottom: `2px solid ${GREEN}`, pb: 1, mb: 2 }}>
        <Typography sx={{ fontWeight: 800, fontSize: 19, color: NAVY, letterSpacing: 0.3 }}>
          ID-3A&nbsp;&nbsp;|&nbsp;&nbsp;{t("gapAnalysis.title", { campaign: evaluation.campaign_name }).toUpperCase()}
        </Typography>
        <Typography variant="body2" color="text.secondary" noWrap>
          {evaluation.user_name}
          {evaluation.user_position ? ` · ${evaluation.user_position}` : ""}
        </Typography>
      </Stack>

      {!hasTarget ? (
        <Typography variant="body2" color="text.secondary">
          {t("gapAnalysis.noTarget")}
        </Typography>
      ) : (
        <Stack direction={{ xs: "column", lg: "row" }} spacing={3} alignItems={{ lg: "stretch" }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ fontFamily: font }} role="img" aria-label={t("gapAnalysis.aria", { name: evaluation.user_name })}>
              {[1, 2, 3, 4, 5].map((v) => (
                <g key={v}>
                  <line x1={sx(v)} y1={MT} x2={sx(v)} y2={MT + ph} stroke={GRID} />
                  <line x1={ML} y1={sy(v)} x2={ML + pw} y2={sy(v)} stroke={GRID} />
                  <text x={sx(v)} y={MT + ph + 16} textAnchor="middle" fontSize={11} fill={MUTED}>{v}</text>
                  <text x={ML - 10} y={sy(v) + 4} textAnchor="end" fontSize={11} fill={MUTED}>{v}</text>
                </g>
              ))}
              <line x1={ML} y1={MT} x2={ML} y2={MT + ph} stroke={NAVY} strokeWidth={1.5} />
              <line x1={ML} y1={MT + ph} x2={ML + pw} y2={MT + ph} stroke={NAVY} strokeWidth={1.5} />
              <text x={ML + pw / 2} y={H - 10} textAnchor="middle" fontSize={12} fontWeight={800} fill={NAVY}>
                {t("gapAnalysis.axisX")}
              </text>
              <text transform={`translate(18 ${MT + ph / 2}) rotate(-90)`} textAnchor="middle" fontSize={12} fontWeight={800} fill={NAVY}>
                {t("gapAnalysis.axisY")}
              </text>

              {/* Projections en pointillés */}
              {[[ox, oy, objColor], [rx, ry, realColor]].map(([x, y, c], i) => (
                <g key={i} stroke={c as string} strokeDasharray="2 3" strokeWidth={1}>
                  <line x1={bracketX} y1={y as number} x2={x as number} y2={y as number} />
                  <line x1={x as number} y1={y as number} x2={x as number} y2={bracketY} />
                </g>
              ))}

              {/* GAP HSI : accolade verticale à gauche */}
              <g stroke={gapHsi < 0 ? RED : GREEN} strokeWidth={2} fill={gapHsi < 0 ? RED : GREEN}>
                <line x1={bracketX} y1={oy} x2={bracketX} y2={ry} />
                <circle cx={bracketX} cy={oy} r={3} />
                <circle cx={bracketX} cy={ry} r={3} />
              </g>
              <text x={bracketX + 8} y={oy + (objAbove ? -5 : 13)} fontSize={10} fontWeight={700} fill={objColor}>
                {fmt(hso)}
              </text>
              <text x={bracketX + 8} y={ry + (objAbove ? 13 : -5)} fontSize={10} fontWeight={700} fill={realColor}>
                {fmt(hsi)}
              </text>
              {Math.abs(ry - oy) > 30 && (
                <text x={bracketX + 8} y={(oy + ry) / 2 + 4} fontSize={11} fontWeight={800} fill={gapHsi < 0 ? RED : GREEN}>
                  GAP HSI : {signed(gapHsi)} pt
                </text>
              )}

              {/* GAP SSI : accolade horizontale en bas */}
              <g stroke={gapSsi < 0 ? RED : GREEN} strokeWidth={2} fill={gapSsi < 0 ? RED : GREEN}>
                <line x1={ox} y1={bracketY} x2={rx} y2={bracketY} />
                <circle cx={ox} cy={bracketY} r={3} />
                <circle cx={rx} cy={bracketY} r={3} />
              </g>
              <text x={(ox + rx) / 2} y={bracketY - 24} textAnchor="middle" fontSize={11} fontWeight={800} fill={gapSsi < 0 ? RED : GREEN}>
                GAP SSI : {signed(gapSsi)} pt
              </text>
              <text x={rx} y={bracketY - 8} textAnchor={rx < ox ? "end" : "start"} fontSize={10} fontWeight={700} fill={realColor}>
                {fmt(ssi)}
              </text>
              <text x={ox} y={bracketY - 8} textAnchor={rx < ox ? "start" : "end"} fontSize={10} fontWeight={700} fill={objColor}>
                {fmt(ssio)}
              </text>

              {/* Flèche Objectif → Réalisé, dans le sens de la progression */}
              {(() => {
                const dx = rx - ox, dy = ry - oy, d = Math.hypot(dx, dy);
                if (d < 2 * r + 14) return null;
                const ux = dx / d, uy = dy / d, g = r + 6;
                const x1 = ox + ux * g, y1 = oy + uy * g, x2 = rx - ux * g, y2 = ry - uy * g;
                const c = gapAlt < 0 || (gapHsi < 0 && gapSsi < 0) ? RED : GREEN;
                return (
                  <g stroke={c} fill={c}>
                    <line x1={x1} y1={y1} x2={x2 - ux * 8} y2={y2 - uy * 8} strokeWidth={2.5} />
                    <polygon stroke="none" points={`${x2},${y2} ${x2 - ux * 11 - uy * 6},${y2 - uy * 11 + ux * 6} ${x2 - ux * 11 + uy * 6},${y2 - uy * 11 - ux * 6}`} />
                  </g>
                );
              })()}

              {/* Les deux profils : pourcentage au-dessus, comme la matrice ; détail en bulle au survol */}
              {[
                { x: ox, y: oy, c: objColor, tag: t("gapAnalysis.targetShort"), s: ssio, h: hso, a: ALTITUDE_TARGET, id: "o" },
                { x: rx, y: ry, c: realColor, tag: t("gapAnalysis.actualShort"), s: ssi, h: hsi, a: altitude, id: "r" },
              ].map((p, i) => (
                <g key={p.id} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} style={{ cursor: "default" }}>
                  <Photo cx={p.x} cy={p.y} r={r} src={evaluation.user_avatar} name={evaluation.user_name} color={p.c} id={`${uid}-${p.id}`} />
                  <text x={p.x} y={p.y - r - 8} textAnchor="middle" fontSize={hover === i ? 15 : 13} fontWeight={700} fill={p.c} stroke="#fff" strokeWidth={3} paintOrder="stroke">
                    {Math.round(p.a)}%
                  </text>
                  <text x={p.x} y={p.y + r + 15} textAnchor="middle" fontSize={10} fontWeight={700} fill={p.c} stroke="#fff" strokeWidth={3} paintOrder="stroke">
                    {p.tag}
                  </text>
                </g>
              ))}
              {hover !== null && (() => {
                const p = hover === 0 ? { x: ox, y: oy, c: objColor, s: ssio, h: hso, a: ALTITUDE_TARGET } : { x: rx, y: ry, c: realColor, s: ssi, h: hsi, a: altitude };
                const label = `SSI ${fmt(p.s)}  |  HSI ${fmt(p.h)}  |  Altitude ${Math.round(p.a)} %`;
                const bw = label.length * 5.9 + 20, bh = 24;
                const bx = Math.min(ML + pw - bw, Math.max(ML + 2, p.x - bw / 2));
                const by = p.y - r - 30 - bh < MT ? p.y + r + 22 : p.y - r - 30 - bh;
                return (
                  <g pointerEvents="none">
                    <rect x={bx} y={by} width={bw} height={bh} rx={6} fill="#fff" stroke={p.c} strokeWidth={1.5} filter="drop-shadow(0 2px 4px rgba(0,0,0,.15))" />
                    <text x={bx + bw / 2} y={by + 16} textAnchor="middle" fontSize={11} fontWeight={700} fill={NAVY}>{label}</text>
                  </g>
                );
              })()}
            </svg>
            <Typography variant="caption" color="text.secondary">
              {t("gapAnalysis.footnote")}
            </Typography>
          </Box>

          <Stack spacing={2} sx={{ width: { lg: 260 }, flexShrink: 0 }}>
            <Box sx={{ bgcolor: "#F1F5F4", borderRadius: 1.5, p: 2.5 }}>
              <Typography sx={{ fontWeight: 800, color: NAVY, fontSize: 15 }}>ALTITUDE</Typography>
              <Typography variant="caption" color="text.secondary">{t("gapAnalysis.altitudeHint")}</Typography>
              {[
                { label: t("gapAnalysis.initialTarget"), value: `${ALTITUDE_TARGET} %`, c: objColor },
                { label: t("gapAnalysis.reached"), value: `${Math.round(altitude)} %`, c: altColor },
              ].map((row) => (
                <Stack key={row.label} direction="row" spacing={1.25} alignItems="center" sx={{ mt: 1.5 }}>
                  <Box component="img" src={evaluation.user_avatar ?? undefined} alt="" sx={{ width: 34, height: 34, borderRadius: "50%", border: `2px solid ${row.c}`, objectFit: "cover", bgcolor: "#fff" }} />
                  <Box>
                    <Typography variant="caption" color="text.secondary">{row.label}</Typography>
                    <Typography sx={{ fontWeight: 800, color: row.c, fontSize: 18, lineHeight: 1.1 }}>{row.value}</Typography>
                  </Box>
                </Stack>
              ))}
              <Box sx={{ borderTop: "1px solid", borderColor: "divider", mt: 2, pt: 1.5 }}>
                <Typography sx={{ fontWeight: 800, color: NAVY, fontSize: 12 }}>GAP PERFORMANCE</Typography>
                <Typography sx={{ fontWeight: 800, color: altColor, fontSize: 30, lineHeight: 1.2 }}>{signedInt(gapAlt, " pts")}</Typography>
                <Typography variant="caption" color="text.secondary">{Math.round(altitude)} % − {ALTITUDE_TARGET} %</Typography>
              </Box>
              <Box sx={{ borderTop: "1px solid", borderColor: "divider", mt: 2, pt: 1.5 }}>
                <Typography sx={{ fontWeight: 800, color: NAVY, fontSize: 12 }}>{t("gapAnalysis.legendTitle")}</Typography>
                {TIERS.map((k) => (
                  <Stack key={k} direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }}>
                    <Box sx={{ width: 12, height: 12, borderRadius: "50%", border: `2.5px solid ${performanceColors[k]}`, flexShrink: 0 }} />
                    <Typography variant="caption" color="text.secondary">{t(`gapAnalysis.tier.${k}`)}</Typography>
                  </Stack>
                ))}
              </Box>
            </Box>
            <Box sx={{ display: "grid", gridTemplateColumns: "auto 1fr", columnGap: 2, rowGap: 1, alignItems: "baseline", px: 1 }}>
              {[
                ["HSI", `${signed(gapHsi)} pt`, gapHsi],
                ["SSI", `${signed(gapSsi)} pt`, gapSsi],
                ["Altitude", signedInt(gapAlt, " pp"), gapAlt],
              ].map(([k, v, g]) => (
                <Box key={k as string} sx={{ display: "contents" }}>
                  <Typography sx={{ fontWeight: 800, color: NAVY, fontSize: 17 }}>{k}</Typography>
                  <Typography sx={{ fontWeight: 800, color: (g as number) < 0 ? RED : GREEN, fontSize: 16 }}>{v}</Typography>
                </Box>
              ))}
            </Box>
          </Stack>
        </Stack>
      )}
    </Paper>
  );
}
