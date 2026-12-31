import AddOutlinedIcon from "@mui/icons-material/AddOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import { Avatar, Box, Button, IconButton, InputBase, MenuItem, Paper, Portal, Stack, TextField, Typography } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TeamRelationship, UserRecord } from "@/api/types";

/** Bandeau de section des planches ID-PMC — vert olive, texte blanc centré. */
export const BOARD_GREEN = "#8faa54";
export const BOARD_CREAM = "#f5efd6";
export const BOARD_TEXT = "#20242e";

export function BandTitle({
  children,
  bg = BOARD_GREEN,
  color = "#fff",
  align = "center",
}: {
  children: React.ReactNode;
  bg?: string;
  /** Le bandeau jaune de la planche porte un texte sombre, pas blanc. */
  color?: string;
  align?: "center" | "left";
}) {
  return (
    <Box sx={{ bgcolor: bg, borderRadius: 0.5, py: 0.4, px: 1, textAlign: align }}>
      <Typography sx={{ color, fontWeight: 800, fontSize: 12.5, letterSpacing: 0.4 }}>{children}</Typography>
    </Box>
  );
}

/**
 * Liste numérotée éditable — la brique de saisie de toutes les planches.
 * Le nombre de lignes est libre : `rows` fixe seulement le minimum affiché,
 * pour que la planche garde sa forme même vide.
 */
export function EditableList({
  items,
  onChange,
  rows = 5,
  readOnly,
  placeholder,
  dense,
  hideEmpty,
  asText,
}: {
  items: string[];
  onChange: (next: string[]) => void;
  rows?: number;
  readOnly?: boolean;
  placeholder?: string;
  dense?: boolean;
  /** N'affiche que les lignes renseignées : le bloc ne prend que la place de
   * ce qu'il contient, au lieu d'étirer la planche sur des cases vides. */
  hideEmpty?: boolean;
  /** Rendu en texte, sans champ ni bouton : l'état de lecture de la planche,
   * celui qu'on projette et qu'on remet au client. */
  asText?: boolean;
}) {
  const { t } = useTranslation();
  const shown = hideEmpty ? [...items] : [...items];
  if (!hideEmpty) {
    while (shown.length < rows) shown.push("");
  }

  function setAt(index: number, value: string) {
    const next = [...shown];
    next[index] = value;
    // On ne conserve pas les lignes vides de fin : la liste reste propre en base.
    while (next.length && next[next.length - 1] === "") next.pop();
    onChange(next);
  }

  if (asText) {
    const filled = items.filter((v) => v.trim() !== "");
    return (
      <Stack spacing={dense ? 0.35 : 0.5}>
        {filled.length === 0 && (
          <Typography variant="caption" color="text.secondary">
            —
          </Typography>
        )}
        {filled.map((value, i) => (
          <Stack key={i} direction="row" spacing={0.75} alignItems="flex-start">
            <Typography sx={{ fontSize: 11, color: "#5b6472", lineHeight: 1.5 }}>▫</Typography>
            <Typography sx={{ fontSize: dense ? 11.5 : 12.5, color: "#1f3864", lineHeight: 1.35 }}>{value}</Typography>
          </Stack>
        ))}
      </Stack>
    );
  }

  return (
    <Stack spacing={dense ? 0.4 : 0.6}>
      {hideEmpty && shown.length === 0 && readOnly && (
        <Typography variant="caption" color="text.secondary">
          —
        </Typography>
      )}
      {shown.map((value, i) => (
        <Stack key={i} direction="row" spacing={0.75} alignItems="center">
          <Typography sx={{ fontSize: 11.5, color: "text.secondary", width: 16, textAlign: "right" }}>{i + 1}.</Typography>
          <Box
            sx={{
              flex: 1,
              border: "1px solid",
              borderColor: "divider",
              borderRadius: 0.75,
              px: 1,
              py: dense ? 0.15 : 0.4,
              bgcolor: "background.paper",
            }}
          >
            <InputBase
              value={value}
              readOnly={readOnly}
              placeholder={placeholder}
              onChange={(e) => setAt(i, e.target.value)}
              sx={{ width: "100%", fontSize: dense ? 11.5 : 12.5, "& input": { p: 0 } }}
            />
          </Box>
          {!readOnly && value !== "" && (
            <IconButton size="small" aria-label={t("common.delete")} onClick={() => setAt(i, "")}>
              <DeleteOutlineIcon sx={{ fontSize: 15 }} />
            </IconButton>
          )}
        </Stack>
      ))}
      {!readOnly && (
        <Button size="small" startIcon={<AddOutlinedIcon />} onClick={() => onChange([...items, ""])} sx={{ alignSelf: "flex-start" }}>
          {t("common.add")}
        </Button>
      )}
    </Stack>
  );
}

/** Barre de période : équipe, saisie consultée, création d'une nouvelle. */
export function BoardPeriodBar({
  dates,
  currentId,
  onSelect,
  onNew,
  onSave,
  dirty,
  saving,
  canEdit,
  extra,
}: {
  dates: { id: number; date: string }[];
  currentId: number | "";
  onSelect: (id: number | "") => void;
  onNew: () => void;
  onSave: () => void;
  dirty: boolean;
  saving: boolean;
  canEdit: boolean;
  extra?: React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap className="pmc-no-print">
      {extra}
      <TextField
        select
        size="small"
        label={t("teamBoard.period")}
        value={currentId}
        onChange={(e) => onSelect(e.target.value === "" ? "" : Number(e.target.value))}
        sx={{ minWidth: 200 }}
      >
        {dates.length === 0 && <MenuItem value="">{t("teamBoard.noEntry")}</MenuItem>}
        {dates.map((d) => (
          <MenuItem key={d.id} value={d.id}>
            {d.date}
          </MenuItem>
        ))}
      </TextField>
      {canEdit && (
        <>
          <Button
            size="small"
            variant="contained"
            color="secondary"
            startIcon={<AddOutlinedIcon />}
            onClick={onNew}
            sx={{ fontWeight: 700, px: 2, boxShadow: 3, "&:hover": { boxShadow: 6 } }}
          >
            {t("teamBoard.newEntry")}
          </Button>
          <Button size="small" variant="outlined" onClick={onSave} disabled={!dirty || saving}>
            {saving ? t("changePassword.saving") : t("common.save")}
          </Button>
        </>
      )}
    </Stack>
  );
}

/**
 * Toile relationnelle de l'équipe : chaque membre sur un cercle, chaque
 * relation tracée entre deux membres et colorée par sa qualité. Les relations
 * correctes restent grises en arrière-plan ; les excellentes, difficiles et
 * toxiques ressortent — c'est la lecture de la planche ID-PMC.
 */
export const RELATION_COLORS: Record<TeamRelationship["quality"], string> = {
  CORRECT: "#5f6672", // gris franc : le lien doit se voir sans hésitation
  EXCELLENT: "#2e7d32",
  DIFFICULT: "#ef8f2b",
  TOXIC: "#c62828",
};

/** Couleur d'une moitié de lien qu'une des deux personnes n'a pas qualifiée. */
export const UNRATED_COLOR = "#aab2bd";
const QUALITY_RANK: Record<TeamRelationship["quality"], number> = { EXCELLENT: 0, CORRECT: 1, DIFFICULT: 2, TOXIC: 3 };
const TENSE = new Set<TeamRelationship["quality"]>(["DIFFICULT", "TOXIC"]);

/** Un binôme et l'avis de chacun : `ab` est l'avis de A sur B, `ba` celui de B sur A. */
export interface RelationPair { key: string; a: number; b: number; ab?: TeamRelationship["quality"]; ba?: TeamRelationship["quality"] }

export function relationPairs(relationships: TeamRelationship[]): RelationPair[] {
  const map = new Map<string, RelationPair>();
  relationships.forEach((r) => {
    if (r.from_user === r.to_user) return;
    const [a, b] = r.from_user < r.to_user ? [r.from_user, r.to_user] : [r.to_user, r.from_user];
    const key = `${a}-${b}`;
    const pair = map.get(key) ?? { key, a, b };
    if (r.from_user === a) pair.ab = r.quality;
    else pair.ba = r.quality;
    map.set(key, pair);
  });
  return [...map.values()];
}

/** Écart en niveaux (Excellente → Toxique) entre les deux avis ; `null` s'il en manque un, 0 s'ils concordent. */
export function pairGap(pair: RelationPair): number | null {
  if (!pair.ab || !pair.ba) return null;
  return Math.abs(QUALITY_RANK[pair.ab] - QUALITY_RANK[pair.ba]);
}

/** L'un vit la relation comme positive, l'autre comme tendue. */
export function oppositeSides(pair: RelationPair) {
  return !!pair.ab && !!pair.ba && TENSE.has(pair.ab) !== TENSE.has(pair.ba);
}

/** Ordre de dessin : maillage neutre d'abord, tensions et divergences par-dessus. */
function pairWeight(pair: RelationPair) {
  const worst = Math.max(pair.ab ? QUALITY_RANK[pair.ab] : 0, pair.ba ? QUALITY_RANK[pair.ba] : 0);
  return (pairGap(pair) ? 10 : 0) + (worst === 1 ? 0 : worst + 1);
}

function DiamondMark({ size = 10 }: { size?: number }) {
  return (
    <Box component="span" sx={{ display: "inline-block", width: size, height: size, transform: "rotate(45deg)", border: "1.6px solid #1f2a37", bgcolor: "#fff", flexShrink: 0 }} />
  );
}

function AsymmetryLegend() {
  const { t } = useTranslation();
  return (
    <>
      <Stack direction="row" spacing={0.75} alignItems="center">
        <Box sx={{ display: "flex", alignItems: "center" }}>
          <Box sx={{ width: 10, height: 3, bgcolor: RELATION_COLORS.TOXIC }} />
          <DiamondMark size={8} />
          <Box sx={{ width: 10, height: 3, bgcolor: RELATION_COLORS.CORRECT }} />
        </Box>
        <Typography variant="caption" color="text.secondary">{t("teamBoard.asym.legend")}</Typography>
      </Stack>
      <Stack direction="row" spacing={0.75} alignItems="center">
        <Box sx={{ width: 22, borderTop: `2px dashed ${UNRATED_COLOR}` }} />
        <Typography variant="caption" color="text.secondary">{t("teamBoard.asym.unrated")}</Typography>
      </Stack>
    </>
  );
}

const LIST_LIMIT = 6;

/** Binômes aux avis divergents, du plus grand écart au plus petit. */
function AsymmetryList({ pairs, nameOf }: { pairs: RelationPair[]; nameOf: (id: number) => string }) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  // Les perceptions opposées (positive d'un côté, tendue de l'autre) passent en tête, puis les plus grands écarts.
  const rows = pairs
    .filter((p) => (pairGap(p) ?? 0) > 0)
    .sort((x, y) => Number(oppositeSides(y)) - Number(oppositeSides(x)) || (pairGap(y) ?? 0) - (pairGap(x) ?? 0));
  if (!rows.length) return null;
  const shown = all ? rows : rows.slice(0, LIST_LIMIT);
  const chip = (q: TeamRelationship["quality"]) => (
    <Box component="span" sx={{ px: 0.75, py: 0.1, borderRadius: 1, bgcolor: RELATION_COLORS[q], color: "#fff", fontSize: 11, fontWeight: 700, whiteSpace: "nowrap" }}>
      {t(`teamBoard.quality.${q}`)}
    </Box>
  );
  return (
    <Paper variant="outlined" sx={{ mt: 1.5, p: 1.25, maxWidth: 560, mx: "auto" }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75 }}>
        <DiamondMark />
        <Typography variant="body2" fontWeight={700}>{t("teamBoard.asym.title", { count: rows.length })}</Typography>
      </Stack>
      <Stack spacing={0.6}>
        {shown.map((p) => (
          <Stack key={p.key} direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography variant="caption" fontWeight={700}>{nameOf(p.a)}</Typography>
            {chip(p.ab!)}
            <Typography variant="caption" color="text.secondary">/</Typography>
            {chip(p.ba!)}
            <Typography variant="caption" fontWeight={700}>{nameOf(p.b)}</Typography>
            <Typography variant="caption" color={oppositeSides(p) ? "error.main" : "text.secondary"} sx={{ ml: "auto !important" }}>
              {t("teamBoard.asym.gap", { count: pairGap(p)! })}
            </Typography>
          </Stack>
        ))}
      </Stack>
      {rows.length > LIST_LIMIT && (
        <Button size="small" onClick={() => setAll((v) => !v)} sx={{ mt: 0.5, textTransform: "none", fontWeight: 700 }}>
          {all ? t("teamBoard.asym.showLess") : t("teamBoard.asym.showAll", { count: rows.length })}
        </Button>
      )}
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.75 }}>{t("teamBoard.asym.readHint")}</Typography>
    </Paper>
  );
}

export function TeamSpiderGraph({
  members,
  relationships,
  size = 420,
  centerId,
  showLegend = true,
  showAsymmetries = showLegend,
}: {
  members: UserRecord[];
  /** Relations orientées : une ligne par personne qui qualifie (A → B), les deux sens d'un binôme pouvant différer. */
  relationships: TeamRelationship[];
  size?: number;
  /** Personne placée au centre — le responsable de l'équipe. */
  centerId?: number | null;
  showLegend?: boolean;
  /** Liste, sous la toile, des binômes dont les deux avis diffèrent. */
  showAsymmetries?: boolean;
}) {
  const { t } = useTranslation();
  const [hover, setHover] = useState<{ pair: RelationPair; cx: number; cy: number } | null>(null);
  // Personne survolée : sa photo grossit et une bulle donne son nom, sa fonction et ses liens.
  const [hoverMember, setHoverMember] = useState<{ id: number; cx: number; cy: number } | null>(null);
  if (members.length === 0) {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ p: 2, textAlign: "center" }}>
        {t("teamBoard.noMember")}
      </Typography>
    );
  }
  const radius = size / 2 - 48;
  // Le centre est légèrement au-dessus du milieu : les étiquettes de noms
  // pendent sous les vignettes, sans quoi la toile paraît basse dans son cadre.
  const center = size / 2;
  const positions = new Map<number, { x: number; y: number }>();
  // Le responsable occupe le centre : la toile se lit alors comme une équipe
  // autour de son manager, et non comme un cercle de pairs indifférenciés.
  const middle = members.find((m) => m.id === centerId) ?? null;
  const ring = middle ? members.filter((m) => m.id !== middle.id) : members;
  if (middle) positions.set(middle.id, { x: center, y: center });
  ring.forEach((m, i) => {
    const angle = (i / ring.length) * Math.PI * 2 - Math.PI / 2;
    positions.set(m.id, { x: center + radius * Math.cos(angle), y: center + radius * Math.sin(angle) });
  });

  // Un binôme = un seul trait. Chacun colore la moitié de son côté : quand les
  // deux avis diffèrent, le trait change de couleur au milieu, où un losange
  // signale la divergence ; un avis manquant laisse sa moitié en pointillés.
  // Seuls les binômes dont les deux personnes figurent sur la toile sont dessinés et listés.
  const pairs = relationPairs(relationships).filter((p) => positions.has(p.a) && positions.has(p.b));
  const ordered = [...pairs].sort((a, b) => pairWeight(a) - pairWeight(b));
  const nameOf = (id: number) => {
    const m = members.find((x) => x.id === id);
    return m ? m.full_name || m.email : "";
  };

  return (
    <Box sx={{ width: "100%", overflowX: "auto" }}>
      <Box sx={{ position: "relative", maxWidth: size, mx: "auto" }}>
      <svg
        viewBox={`0 8 ${size} ${size - 8}`}
        width="100%"
        style={{ display: "block", margin: "0 auto", maxWidth: size, height: "auto" }}
      >
        {ordered.map((pair) => {
          const from = positions.get(pair.a);
          const to = positions.get(pair.b);
          if (!from || !to) return null;
          const active = hover?.pair.key === pair.key;
          const width = active ? 4.5 : 2.6;
          const opacity = hover && !active ? 0.3 : 0.95;
          const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
          const half = (start: { x: number; y: number }, q: TeamRelationship["quality"] | undefined, key: string) => (
            <line
              key={key}
              x1={start.x} y1={start.y} x2={mid.x} y2={mid.y}
              stroke={q ? RELATION_COLORS[q] : UNRATED_COLOR}
              strokeWidth={q ? width : width - 0.6}
              strokeDasharray={q ? undefined : "4 4"}
              opacity={opacity}
            />
          );
          const angle = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
          return (
            <g key={pair.key}>
              {pair.ab && pair.ab === pair.ba ? (
                <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke={RELATION_COLORS[pair.ab]} strokeWidth={width} opacity={opacity} />
              ) : (
                <>
                  {half(from, pair.ab, "a")}
                  {half(to, pair.ba, "b")}
                </>
              )}
              {pair.ab && pair.ba && pair.ab !== pair.ba && (
                <rect
                  x={mid.x - 4.5} y={mid.y - 4.5} width={9} height={9}
                  transform={`rotate(${angle + 45} ${mid.x} ${mid.y})`}
                  fill="#fff" stroke="#1f2a37" strokeWidth={1.6} opacity={hover && !active ? 0.4 : 1}
                />
              )}
              {/* Zone de survol élargie : une ligne de 2,6 px est trop fine à viser. */}
              <line
                x1={from.x} y1={from.y} x2={to.x} y2={to.y}
                stroke="transparent" strokeWidth={14} style={{ cursor: "pointer" }}
                onMouseMove={(e) => setHover({ pair, cx: e.clientX, cy: e.clientY })}
                onMouseLeave={() => setHover(null)}
              />
            </g>
          );
        })}
        {/* La personne survolée se dessine en dernier, pour passer au-dessus de ses voisins. */}
        {[...members].sort((a, b) => (a.id === hoverMember?.id ? 1 : 0) - (b.id === hoverMember?.id ? 1 : 0)).map((m) => {
          const p = positions.get(m.id)!;
          const name = m.full_name || m.email;
          const zoomed = hoverMember?.id === m.id;
          return (
            <g
              key={m.id}
              style={{ cursor: "pointer", transformOrigin: `${p.x}px ${p.y}px`, transformBox: "view-box", transform: zoomed ? "scale(1.9)" : "scale(1)", transition: "transform 180ms cubic-bezier(0.2, 0, 0, 1)" }}
              onMouseEnter={(e) => setHoverMember({ id: m.id, cx: e.clientX, cy: e.clientY })}
              onMouseMove={(e) => setHoverMember({ id: m.id, cx: e.clientX, cy: e.clientY })}
              onMouseLeave={() => setHoverMember(null)}
            >
              <circle cx={p.x} cy={p.y} r={22} fill="#e9edf4" stroke="#8a95a3" strokeWidth={2} />
              {m.avatar && (
                <>
                  <clipPath id={`clip-${m.id}`}>
                    <circle cx={p.x} cy={p.y} r={21} />
                  </clipPath>
                  <image
                    href={m.avatar}
                    x={p.x - 21}
                    y={p.y - 21}
                    width={42}
                    height={42}
                    clipPath={`url(#clip-${m.id})`}
                    preserveAspectRatio="xMidYMid slice"
                  />
                </>
              )}
              {!m.avatar && (
                <text x={p.x} y={p.y + 5} textAnchor="middle" fontSize={15} fontWeight={700} fill="#3c4655">
                  {name.charAt(0).toUpperCase()}
                </text>
              )}
              {(() => {
                // Étiquette à la mesure du nom : ~5,9 px par caractère en gras 10 px, plus une marge.
                const shown = name.length > 14 ? `${name.slice(0, 13)}…` : name;
                const lw = Math.max(24, shown.length * 5.9 + 8);
                return (
                  <>
                    <rect x={p.x - lw / 2} y={p.y + 25} width={lw} height={16} rx={3} fill="#fdf6c8" stroke="#d8d2a8" />
                    <text x={p.x} y={p.y + 37} textAnchor="middle" fontSize={10} fontWeight={700} fill={BOARD_TEXT}>{shown}</text>
                  </>
                );
              })()}
            </g>
          );
        })}
      </svg>
      {hover && (() => {
        const { pair } = hover;
        const a = nameOf(pair.a);
        const b = nameOf(pair.b);
        const first = (n: string) => n.split(" ")[0];
        const gap = pairGap(pair);
        // Bulle posée par rapport à la fenêtre et rendue hors de la toile : une
        // carte étroite (tableau de bord) ne la coupe plus.
        const left = hover.cx > window.innerWidth / 2;
        const above = hover.cy > window.innerHeight / 2;
        const accent = gap ? "#1f2a37" : RELATION_COLORS[(pair.ab ?? pair.ba)!];
        const view = (who: string, other: string, q: TeamRelationship["quality"] | undefined) => (
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }}>
            <Box sx={{ width: 16, height: 3, borderRadius: 2, flexShrink: 0, ...(q ? { bgcolor: RELATION_COLORS[q] } : { borderTop: `2px dashed ${UNRATED_COLOR}` }) }} />
            <Typography variant="caption" sx={{ lineHeight: 1.3 }}>
              {who} → {other} : <b style={{ color: q ? RELATION_COLORS[q] : undefined }}>{q ? t(`teamBoard.quality.${q}`) : t("teamBoard.asym.unrated")}</b>
            </Typography>
          </Stack>
        );
        return (
          <Portal>
          <Paper
            elevation={8}
            sx={{
              position: "fixed", zIndex: 1500, pointerEvents: "none", width: 280, p: 1.25,
              borderLeft: `4px solid ${accent}`,
              ...(left ? { right: window.innerWidth - hover.cx + 14 } : { left: hover.cx + 14 }),
              ...(above ? { bottom: window.innerHeight - hover.cy + 10 } : { top: hover.cy + 10 }),
            }}
          >
            <Typography variant="body2" fontWeight={700}>{a} ↔ {b}</Typography>
            {pair.ab && pair.ab === pair.ba ? (
              <>
                <Typography variant="caption" sx={{ color: RELATION_COLORS[pair.ab], fontWeight: 700 }}>
                  {t(`cohesion.relationQuality.${pair.ab}`)} · {t("teamBoard.asym.shared")}
                </Typography>
                <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                  {t(`teamBoard.relationHint.${pair.ab}`, { a: first(a), b: first(b) })}
                </Typography>
              </>
            ) : (
              <>
                {view(first(a), first(b), pair.ab)}
                {view(first(b), first(a), pair.ba)}
                <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.75, lineHeight: 1.35 }}>
                  {gap === null
                    ? t("teamBoard.asym.oneSided", { name: first(pair.ab ? b : a) })
                    : t(oppositeSides(pair) ? "teamBoard.asym.opposite" : "teamBoard.asym.divergent", { count: gap })}
                </Typography>
              </>
            )}
          </Paper>
          </Portal>
        );
      })()}
      {hoverMember && !hover && (() => {
        const m = members.find((x) => x.id === hoverMember.id);
        if (!m) return null;
        // Relations vues par la personne elle-même (ses propres avis), et nombre de binômes aux avis divergents.
        const mine = relationships.filter((r) => r.from_user === m.id);
        const divergent = pairs.filter((p) => (p.a === m.id || p.b === m.id) && (pairGap(p) ?? 0) > 0).length;
        const left = hoverMember.cx > window.innerWidth / 2;
        const above = hoverMember.cy > window.innerHeight / 2;
        return (
          <Portal>
            <Paper
              elevation={8}
              sx={{
                position: "fixed", zIndex: 1500, pointerEvents: "none", width: 240, p: 1.25,
                ...(left ? { right: window.innerWidth - hoverMember.cx + 44 } : { left: hoverMember.cx + 44 }),
                ...(above ? { bottom: window.innerHeight - hoverMember.cy + 30 } : { top: hoverMember.cy + 30 }),
              }}
            >
              <Stack direction="row" spacing={1.25} alignItems="center">
                <Avatar src={m.avatar ?? undefined} sx={{ width: 56, height: 56 }}>{(m.full_name || m.email).charAt(0)}</Avatar>
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" fontWeight={700}>{m.full_name || m.email}</Typography>
                  {m.position && <Typography variant="caption" color="text.secondary" display="block">{m.position}</Typography>}
                </Box>
              </Stack>
              {mine.length > 0 && (
                <Stack spacing={0.25} sx={{ mt: 1 }}>
                  <Typography variant="caption" color="text.secondary">{t("teamBoard.asym.hisViews")}</Typography>
                  {(Object.keys(RELATION_COLORS) as TeamRelationship["quality"][]).map((q) => {
                    const n = mine.filter((r) => r.quality === q).length;
                    return n ? (
                      <Stack key={q} direction="row" spacing={0.75} alignItems="center">
                        <Box sx={{ width: 14, height: 3, bgcolor: RELATION_COLORS[q], borderRadius: 2 }} />
                        <Typography variant="caption">{t(`cohesion.relationQuality.${q}`)} : {n}</Typography>
                      </Stack>
                    ) : null;
                  })}
                </Stack>
              )}
              {divergent > 0 && (
                <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 0.75 }}>
                  <DiamondMark size={8} />
                  <Typography variant="caption">{t("teamBoard.asym.memberDivergent", { count: divergent })}</Typography>
                </Stack>
              )}
            </Paper>
          </Portal>
        );
      })()}
      </Box>
      {showLegend && (
      <Stack direction="row" spacing={2} justifyContent="center" flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
        {(Object.keys(RELATION_COLORS) as TeamRelationship["quality"][]).map((q) => (
          <Stack key={q} direction="row" spacing={0.75} alignItems="center">
            <Box sx={{ width: 22, height: 3, bgcolor: RELATION_COLORS[q], borderRadius: 2 }} />
            <Typography variant="caption" color="text.secondary">
              {t(`cohesion.relationQuality.${q}`)}
            </Typography>
          </Stack>
        ))}
        <AsymmetryLegend />
      </Stack>
      )}
      {showAsymmetries && <AsymmetryList pairs={pairs} nameOf={nameOf} />}
    </Box>
  );
}

/** Encadré d'une planche : bandeau titre puis contenu, sur fond clair. */
export function BoardPanel({
  title,
  bg = BOARD_GREEN,
  titleColor,
  titleAlign,
  children,
  sx,
}: {
  title: React.ReactNode;
  bg?: string;
  titleColor?: string;
  titleAlign?: "center" | "left";
  children: React.ReactNode;
  sx?: object;
}) {
  return (
    <Paper elevation={0} sx={{ p: 1, border: "1px solid", borderColor: "divider", height: "100%", ...sx }}>
      <BandTitle bg={bg} color={titleColor} align={titleAlign}>
        {title}
      </BandTitle>
      <Box sx={{ mt: 1 }}>{children}</Box>
    </Paper>
  );
}
