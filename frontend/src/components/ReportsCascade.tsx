import KeyboardArrowDownRoundedIcon from "@mui/icons-material/KeyboardArrowDownRounded";
import KeyboardArrowRightRoundedIcon from "@mui/icons-material/KeyboardArrowRightRounded";
import { Avatar, Box, ButtonBase, Chip, Paper, Stack, Typography } from "@mui/material";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Department, UserRecord } from "@/api/types";
import { EXECUTIVE_BADGE_COLOR } from "@/theme";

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
  index.forEach((list) => list.sort((a, b) => (a.full_name || "").localeCompare(b.full_name || "", undefined, { sensitivity: "base" })));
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

function Node({ person, index, depth, path }: { person: UserRecord; index: Map<number, UserRecord[]>; depth: number; path: Set<number> }) {
  const { t } = useTranslation();
  const children = (index.get(person.id) ?? []).filter((c) => !path.has(c.id));
  const [open, setOpen] = useState(true);
  const below = useMemo(() => countBelow(person.id, index), [person.id, index]);
  const next = useMemo(() => new Set([...path, person.id]), [path, person.id]);
  return (
    <Box sx={{ position: "relative", pl: depth === 0 ? 0 : "28px" }}>
      {depth > 0 && (
        // Coude qui relie la personne à son responsable.
        <Box sx={{ position: "absolute", left: 19, top: 0, width: 34, height: 22, borderLeft: "2px solid", borderBottom: "2px solid", borderColor: "divider", borderBottomLeftRadius: 8 }} />
      )}
      <ButtonBase
        onClick={() => children.length && setOpen((o) => !o)}
        disabled={!children.length}
        sx={{ display: "flex", width: "100%", justifyContent: "flex-start", borderRadius: 1.5, px: 1, py: 0.6, textAlign: "left", "&:hover": { bgcolor: "action.hover" } }}
      >
        <Box sx={{ width: 22, display: "flex", color: "text.secondary" }}>
          {children.length > 0 && (open ? <KeyboardArrowDownRoundedIcon fontSize="small" /> : <KeyboardArrowRightRoundedIcon fontSize="small" />)}
        </Box>
        <Avatar src={person.avatar ?? undefined} sx={{ width: 32, height: 32, fontSize: 14, mr: 1.25, bgcolor: "primary.main", border: "2px solid", borderColor: depth === 0 ? EXECUTIVE_BADGE_COLOR : "divider" }}>
          {(person.full_name || person.email).charAt(0).toUpperCase()}
        </Avatar>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography variant="body2" fontWeight={children.length ? 700 : 500} noWrap>
            {person.full_name || person.email}
          </Typography>
          <Typography variant="caption" color="text.secondary" noWrap display="block">
            {[person.position, person.department_name].filter(Boolean).join(" · ") || "—"}
          </Typography>
        </Box>
        {children.length > 0 && (
          <Chip size="small" label={t("dashboard.cascade.count", { direct: children.length, total: below })} sx={{ ml: 1, fontWeight: 600 }} />
        )}
      </ButtonBase>
      {open && children.length > 0 && (
        <Box sx={{ position: "relative" }}>
          {/* Trait vertical continu le long des subordonnés. */}
          <Box sx={{ position: "absolute", left: 19, top: 0, bottom: 14, borderLeft: "2px solid", borderColor: "divider" }} />
          {children.map((c) => (
            <Node key={c.id} person={c} index={index} depth={depth + 1} path={next} />
          ))}
        </Box>
      )}
    </Box>
  );
}

/** Arbre déroulé de toute la ligne hiérarchique sous un responsable, jusqu'au dernier niveau. */
export default function ReportsCascade({ head, index }: { head: UserRecord; index: Map<number, UserRecord[]> }) {
  const { t } = useTranslation();
  const empty = !(index.get(head.id) ?? []).length;
  return (
    <Paper elevation={0} sx={{ mt: 2, p: 1.5, border: "1px solid", borderColor: EXECUTIVE_BADGE_COLOR + "55", bgcolor: EXECUTIVE_BADGE_COLOR + "0a" }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ px: 1, mb: 0.5 }}>
        <Typography variant="subtitle2" fontWeight={800}>{t("dashboard.cascade.title", { name: head.full_name || head.email })}</Typography>
        <Typography variant="caption" color="text.secondary">{t("dashboard.cascade.hint")}</Typography>
      </Stack>
      {empty ? (
        <Typography variant="body2" color="text.secondary" sx={{ px: 1, py: 1 }}>{t("dashboard.cascade.empty")}</Typography>
      ) : (
        <Node person={head} index={index} depth={0} path={new Set()} />
      )}
    </Paper>
  );
}
