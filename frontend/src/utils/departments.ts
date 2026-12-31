import type { Department } from "@/api/types";

/* Organigramme à profondeur libre : direction → service → sous-service → … */

/** Départements dans l'ordre de l'organigramme (parcours en profondeur, frères
 * par ordre alphabétique), chacun avec son niveau (0 = direction). Un
 * département dont le parent n'est pas chargé est traité comme une racine ; une
 * boucle éventuelle dans des données anciennes ne fait pas tourner en rond. */
export function departmentTree<T extends Pick<Department, "id" | "name" | "parent">>(records: T[]): { dept: T; level: number }[] {
  const ids = new Set(records.map((d) => d.id));
  const children = new Map<number | null, T[]>();
  records.forEach((d) => {
    const key = d.parent !== null && ids.has(d.parent) ? d.parent : null;
    children.set(key, [...(children.get(key) ?? []), d]);
  });
  const out: { dept: T; level: number }[] = [];
  const seen = new Set<number>();
  const walk = (parent: number | null, level: number) => {
    [...(children.get(parent) ?? [])].sort((a, b) => a.name.localeCompare(b.name)).forEach((d) => {
      if (seen.has(d.id)) return;
      seen.add(d.id);
      out.push({ dept: d, level });
      walk(d.id, level + 1);
    });
  };
  walk(null, 0);
  records.forEach((d) => { if (!seen.has(d.id)) out.push({ dept: d, level: 0 }); });
  return out;
}

/** `rootId` et tous les départements qui en dépendent, à toute profondeur. */
export function descendantIds(records: Pick<Department, "id" | "parent">[], rootId: number): Set<number> {
  const out = new Set<number>([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    records.forEach((d) => {
      if (d.parent !== null && out.has(d.parent) && !out.has(d.id)) {
        out.add(d.id);
        grew = true;
      }
    });
  }
  return out;
}

/** Départements encadrés par `userId` : ceux qu'il dirige et tout ce qui en dépend. */
export function managedIds(records: Pick<Department, "id" | "parent" | "manager">[], userId: number | undefined): Set<number> {
  const out = new Set<number>();
  records.filter((d) => d.manager === userId).forEach((d) => descendantIds(records, d.id).forEach((id) => out.add(id)));
  return out;
}

export interface DepartmentOption {
  /** Nom du département, tel que porté par les évaluations. */
  name: string;
  /** Vrai pour un service : l'option est décalée sous sa direction. */
  isService: boolean;
  /** Profondeur dans l'organigramme (0 = direction) : décalage de l'option. */
  level: number;
}

/**
 * Options du filtre Département : chaque direction, immédiatement suivie de
 * ses services. Tant qu'aucun service n'existe, la liste est exactement celle
 * d'avant — les directions par ordre alphabétique.
 *
 * `names` reste la source de vérité de ce qui est proposé (les départements
 * réellement présents dans les données affichées) ; les enregistrements ne
 * servent qu'à en donner l'ordre et la hiérarchie.
 */
export function orderedDepartmentOptions(records: Department[], names: string[]): DepartmentOption[] {
  const present = new Set(names);
  const byName = new Map(records.map((d) => [d.name, d]));
  const tree = departmentTree(records);
  // Un département sans collaborateur reste affiché si l'un de ceux qui en
  // dépendent en a : sans lui, le service apparaîtrait décalé sous rien.
  const shown = new Set<number>();
  tree.forEach(({ dept }) => {
    if (!present.has(dept.name)) return;
    for (let d: Department | undefined = dept; d && !shown.has(d.id); d = d.parent !== null ? records.find((x) => x.id === d!.parent) : undefined) shown.add(d.id);
  });
  const ordered: DepartmentOption[] = [];
  const seen = new Set<string>();
  tree.forEach(({ dept, level }) => {
    if (!shown.has(dept.id)) return;
    ordered.push({ name: dept.name, isService: level > 0, level });
    seen.add(dept.name);
  });

  // Départements présents dans les données mais absents des enregistrements
  // (chargement partiel, département supprimé depuis) : jamais escamotés.
  names
    .filter((n) => !seen.has(n))
    .sort((a, b) => a.localeCompare(b))
    .forEach((n) => ordered.push({ name: n, isService: byName.get(n)?.parent != null, level: byName.get(n)?.parent != null ? 1 : 0 }));

  return ordered;
}

/**
 * Départements couverts par un choix : le département et tout ce qui en
 * dépend, à toute profondeur. Sans service, la portée se réduit au
 * département choisi — le comportement d'origine.
 */
export function departmentScopeNames(records: Department[], selected: string): string[] {
  if (!selected) return [];
  const record = records.find((d) => d.name === selected);
  if (!record) return [selected];
  const scope = descendantIds(records, record.id);
  return [selected, ...records.filter((d) => d.id !== record.id && scope.has(d.id)).map((d) => d.name)];
}

/**
 * Chef du département ou de la direction choisi dans un filtre : il est retiré
 * des graphiques filtrés, qui ne montrent que ses collaborateurs.
 */
export function departmentHeadId(records: Department[], selected: string): number | null {
  if (!selected) return null;
  return records.find((d) => d.name === selected)?.manager ?? null;
}

/**
 * Membres d'un service rangés selon la ligne hiérarchique : chacun juste sous
 * son chef direct quand ce chef est dans la liste, avec son niveau (0 = rattaché
 * au chef du service ou à quelqu'un d'ailleurs). Une promotion se lit ainsi
 * dans la liste : d'anciens collègues passent sous la personne promue.
 */
export function byReportingLine<T extends { id: number; manager: number | null; full_name: string; email: string }>(people: T[]): (T & { level: number })[] {
  const ids = new Set(people.map((p) => p.id));
  const children = new Map<number | null, T[]>();
  people.forEach((p) => {
    const key = p.manager !== null && ids.has(p.manager) && p.manager !== p.id ? p.manager : null;
    children.set(key, [...(children.get(key) ?? []), p]);
  });
  const out: (T & { level: number })[] = [];
  const seen = new Set<number>();
  const walk = (key: number | null, level: number) => {
    (children.get(key) ?? []).forEach((p) => {
      if (seen.has(p.id)) return;
      seen.add(p.id);
      out.push({ ...p, level });
      walk(p.id, level + 1);
    });
  };
  walk(null, 0);
  people.forEach((p) => { if (!seen.has(p.id)) out.push({ ...p, level: 0 }); });
  return out;
}
