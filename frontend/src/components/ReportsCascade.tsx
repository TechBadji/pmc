import { Avatar, Box, ButtonBase, Collapse, Stack, Tooltip, Typography } from "@mui/material";
import { alpha, useTheme } from "@mui/material/styles";
import { createContext, useContext, useMemo, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import type { Department, Evaluation, UserRecord } from "@/api/types";
import { EXECUTIVE_BADGE_COLOR, performanceColors } from "@/theme";
import { PerformanceTooltip, TOOLTIP_SLOT_SX } from "./PerformanceTooltip";

/** Masque la performance dans la bulle, comme sur les cartes des dirigeants. */
const HidePerf = createContext(false);

/** Personnes rattachées directement à un responsable : celles qui le désignent
 * comme manager, et celles des équipes qu'il dirige sans manager désigné. */
export function directReportsIndex(people: UserRecord[], departments: Department[]) {
  const byId = new Map(departments.map((d) => [d.id, d]));
  // Responsable d'une équipe pour une personne : le chef de son équipe, ou, si
  // c'est elle-même, celui de l'équipe parente (un chef de service relève de son directeur).
  const deptBoss = (deptId: number | null, self: number) => {
    const seen = new Set<number>();
    for (let d = deptId ? byId.get(deptId) : undefined; d && !seen.has(d.id); d = d.parent ? byId.get(d.parent) : undefined) {
      seen.add(d.id);
      if (d.manager && d.manager !== self) return d.manager;
    }
    return undefined;
  };
  const index = new Map<number, UserRecord[]>();
  for (const u of people) {
    const boss = u.manager ?? deptBoss(u.department, u.id);
    if (!boss || boss === u.id) continue;
    index.set(boss, [...(index.get(boss) ?? []), u]);
  }
  // Chefs d'équipe d'abord, dans l'ordre de création de leur équipe (celui de
  // l'organigramme saisi : Vie, IARD, Business…), puis les autres par nom.
  const headedDept = new Map<number, number>();
  departments.forEach((d) => {
    if (d.manager && !headedDept.has(d.manager)) headedDept.set(d.manager, d.id);
  });
  const byName = (a: UserRecord, b: UserRecord) =>
    (a.full_name || "").localeCompare(b.full_name || "", undefined, { sensitivity: "base" });
  index.forEach((list) =>
    list.sort((a, b) => {
      const da = headedDept.get(a.id) ?? Infinity;
      const db = headedDept.get(b.id) ?? Infinity;
      return da !== db ? da - db : byName(a, b);
    })
  );
  return index;
}

/** Effectif total sous une personne, tous niveaux confondus (boucles ignorées). */
function countBelow(id: number, index: Map<number, UserRecord[]>, seen = new Set<number>()): number {
  let n = 0;
  for (const c of index.get(id) ?? []) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    n += 1 + countBelow(c.id, index, seen);
  }
  return n;
}

const RAIL = 15; // axe vertical des rails, aligné sur le centre des photos

/** Une personne : photo cerclée de la couleur de son palier quand elle est évaluée. */
function Person({ person, evaluation, size = 34, count, open, onToggle }: {
  person: UserRecord; evaluation?: Evaluation; size?: number; count?: number; open?: boolean; onToggle?: () => void;
}) {
  const { t } = useTranslation();
  const hidePerformance = useContext(HidePerf);
  const ring = evaluation ? performanceColors[evaluation.performance_rating] ?? "divider" : "divider";
  const name = person.full_name || person.email;
  const bubble = (node: ReactElement) => (
    <Tooltip
      title={<PerformanceTooltip name={name} position={person.position} avatar={person.avatar ?? null} evaluation={evaluation} hidePerformance={hidePerformance} />}
      slotProps={{ tooltip: { sx: TOOLTIP_SLOT_SX } }}
      placement="right"
    >
      {node}
    </Tooltip>
  );
  const content = (
    <Stack direction="row" alignItems="center" spacing={1.1} sx={{ minWidth: 0, width: "100%" }}>
      <Avatar
        src={person.avatar ?? undefined}
        sx={{ width: size, height: size, fontSize: size / 2.4, bgcolor: "primary.main", border: "2px solid", borderColor: ring, boxShadow: (th) => `0 0 0 2px ${th.palette.background.paper}`, flexShrink: 0 }}
      >
        {(person.full_name || person.email).charAt(0).toUpperCase()}
      </Avatar>
      <Box sx={{ minWidth: 0, flex: 1, textAlign: "left" }}>
        <Typography variant="body2" fontWeight={count ? 700 : 500} noWrap lineHeight={1.25}>
          {person.full_name || person.email}
        </Typography>
        <Typography variant="caption" color="text.secondary" noWrap display="block" lineHeight={1.3}>
          {person.position || "—"}
        </Typography>
      </Box>
      {count ? (
        <Box
          component="span"
          title={t("dashboard.cascade.below", { count })}
          sx={{ flexShrink: 0, minWidth: 26, height: 22, px: 0.75, borderRadius: 11, display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700, fontVariantNumeric: "tabular-nums",
            color: open ? "primary.contrastText" : "primary.main", bgcolor: open ? "primary.main" : (th) => alpha(th.palette.primary.main, 0.1), transition: "background-color .2s, color .2s" }}
        >
          {count}
        </Box>
      ) : null}
    </Stack>
  );
  if (!onToggle) return bubble(<Box sx={{ py: 0.6, px: 0.5 }}>{content}</Box>);
  return bubble(
    <ButtonBase
      onClick={onToggle}
      aria-expanded={open}
      sx={{ width: "100%", py: 0.6, px: 0.5, borderRadius: 1.5, "&:hover": { bgcolor: "action.hover" }, "&.Mui-focusVisible": { outline: "2px solid", outlineColor: "primary.main" } }}
    >
      {content}
    </ButtonBase>
  );
}

/** Sous-arbre vertical : chaque personne accrochée au rail de son responsable par un coude arrondi. */
function Branch({ people, index, evals, path }: { people: UserRecord[]; index: Map<number, UserRecord[]>; evals: Map<number, Evaluation>; path: Set<number> }) {
  return (
    <Box sx={{ position: "relative", ml: `${RAIL}px`, pl: "18px" }}>
      {people.map((p, i) => (
        <Box key={p.id} sx={{ position: "relative" }}>
          {/* Rail continu jusqu'au dernier coude, puis coude vers la personne. */}
          <Box sx={{ position: "absolute", left: -18, top: 0, height: i === people.length - 1 ? 23 : "100%", borderLeft: "2px solid", borderColor: "divider" }} />
          <Box sx={{ position: "absolute", left: -18, top: 10, width: 14, height: 13, borderLeft: "2px solid", borderBottom: "2px solid", borderColor: "divider", borderBottomLeftRadius: 10 }} />
          <Item person={p} index={index} evals={evals} path={path} />
        </Box>
      ))}
    </Box>
  );
}

function Item({ person, index, evals, path, size, startOpen = true }: { person: UserRecord; index: Map<number, UserRecord[]>; evals: Map<number, Evaluation>; path: Set<number>; size?: number; startOpen?: boolean }) {
  const children = (index.get(person.id) ?? []).filter((c) => !path.has(c.id));
  const [open, setOpen] = useState(startOpen);
  const below = useMemo(() => countBelow(person.id, index), [person.id, index]);
  const next = useMemo(() => new Set([...path, person.id]), [path, person.id]);
  return (
    <>
      <Person person={person} evaluation={evals.get(person.id)} size={size} count={children.length ? below : undefined} open={open} onToggle={children.length ? () => setOpen((o) => !o) : undefined} />
      {children.length > 0 && (
        <Collapse in={open} timeout={220} unmountOnExit>
          <Branch people={children} index={index} evals={evals} path={next} />
        </Collapse>
      )}
    </>
  );
}

/**
 * Branche d'un dirigeant, ouverte sous sa carte : ses responsables directs en
 * colonnes (comme les directeurs au-dessus), chacun déroulant son équipe
 * jusqu'au dernier niveau ; ses collaborateurs sans équipe forment une colonne.
 */
const CARD_W = 230;
const GAP = 16;
const PAD_X = 20;

/** Colonnes du calque : une ligne si la place le permet, sinon autant que la largeur en tient. */
function layout(count: number, available: number) {
  const fit = Math.max(1, Math.floor((available - 2 * PAD_X - 2 + GAP) / (CARD_W + GAP)));
  const cols = Math.max(1, Math.min(count, fit));
  return { cols, width: Math.min(available, Math.max(420, cols * CARD_W + (cols - 1) * GAP + 2 * PAD_X + 2)) };
}

export default function ReportsCascade({ head, index, evaluations, anchorX, width, hidePerformance = false, collapsed = false }: {
  hidePerformance?: boolean;
  /** Cartes des responsables directs fermées au départ (un clic déroule leur équipe). */
  collapsed?: boolean;
  head: UserRecord; index: Map<number, UserRecord[]>; evaluations: Map<number, Evaluation>; anchorX: number;
  /** Largeur de l'organigramme, pour centrer le calque sans en sortir quand il y tient. */
  width: number;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const direct = index.get(head.id) ?? [];
  const root = new Set([head.id]);
  const leads = direct.filter((p) => (index.get(p.id) ?? []).some((c) => c.id !== head.id));
  const solo = direct.filter((p) => !leads.includes(p));
  const total = countBelow(head.id, index);
  const gold = EXECUTIVE_BADGE_COLOR;
  // Le calque épouse ses cartes : sa largeur suit le nombre de rattachements
  // directs, centré sous le dirigeant et retenu par les bords de l'organigramme.
  // Jamais rogné : il peut déborder de l'organigramme, et passe à la ligne s'il manque de place.
  const { cols, width: panelW } = layout(direct.length, width);
  const left = Math.max(Math.min(anchorX - panelW / 2, width - panelW), 0);
  const notch = Math.min(Math.max(anchorX - left, 24), panelW - 24);
  return (
    <HidePerf.Provider value={hidePerformance}>
    <Box sx={{ position: "relative", pt: "22px" }}>
      {/* Tige dorée qui descend de la carte du dirigeant jusqu'au panneau. */}
      <Box sx={{ position: "absolute", top: 0, left: anchorX - 1, width: 2, height: 22, bgcolor: gold }} />
      <Box
        sx={{
          position: "relative",
          width: panelW,
          ml: `${left}px`,
          borderRadius: 3,
          border: "1px solid",
          borderColor: alpha(gold, 0.45),
          bgcolor: alpha(gold, theme.palette.mode === "dark" ? 0.08 : 0.045),
          px: `${PAD_X}px`,
          pt: 2,
          pb: 2.5,
          // Encoche pointée sur la colonne du dirigeant.
          "&::before": {
            content: '""', position: "absolute", top: -7, left: notch - 7, width: 12, height: 12, transform: "rotate(45deg)",
            bgcolor: "background.paper", backgroundImage: `linear-gradient(${alpha(gold, theme.palette.mode === "dark" ? 0.08 : 0.045)}, ${alpha(gold, theme.palette.mode === "dark" ? 0.08 : 0.045)})`,
            borderTop: `1px solid ${alpha(gold, 0.45)}`, borderLeft: `1px solid ${alpha(gold, 0.45)}`,
          },
        }}
      >
        <Stack direction="row" alignItems="baseline" flexWrap="wrap" useFlexGap columnGap={1.5} rowGap={0.25} sx={{ mb: 2, "& > *": { flexShrink: 0, maxWidth: "100%" } }}>
          <Typography variant="subtitle1" fontWeight={800}>{t("dashboard.cascade.title", { name: head.full_name || head.email })}</Typography>
          <Typography variant="body2" color="text.secondary">{t("dashboard.cascade.summary", { direct: direct.length, total })}</Typography>
        </Stack>
        {direct.length === 0 ? (
          <Typography variant="body2" color="text.secondary">{t("dashboard.cascade.empty")}</Typography>
        ) : (
          // Une seule ligne, même carte pour chacun : les responsables d'abord, leur équipe dépliée dessous.
          <Box sx={{ display: "grid", gridTemplateColumns: `repeat(${cols}, ${CARD_W}px)`, gap: `${GAP}px`, alignItems: "start" }}>
            {[...leads, ...solo].map((p) => (
              <Box key={p.id} sx={{ bgcolor: "background.paper", borderRadius: 2, border: "1px solid", borderColor: "divider", borderTop: `3px solid ${gold}`, p: 1 }}>
                <Item person={p} index={index} evals={evaluations} path={root} size={40} startOpen={!collapsed} />
              </Box>
            ))}
          </Box>
        )}
      </Box>
    </Box>
    </HidePerf.Provider>
  );
}
