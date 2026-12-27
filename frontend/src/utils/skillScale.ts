import type { TFunction } from "i18next";

/** Les deux échelles de lecture d'une note de compétence (1 à 5) :
 *  savoir-faire (aptitudes, HSI) et savoir-être (attitudes, SSI). */
export type SkillScaleKind = "hard" | "soft";

export const SCALE_LEVELS = [1, 2, 3, 4, 5] as const;

export function scaleKindOf(value: string): SkillScaleKind {
  return value.toUpperCase().startsWith("HARD") ? "hard" : "soft";
}

function valid(score: unknown): number | null {
  const n = typeof score === "string" ? Number(score.replace(",", ".")) : typeof score === "number" ? score : NaN;
  return Number.isFinite(n) && n >= 1 && n <= 5 ? n : null;
}

/** Libellé d'une note : celui du niveau pour un entier, « Entre X et Y » pour
 *  une note à virgule ; null si la note est vide ou hors barème. */
export function skillScoreLabel(t: TFunction, kind: SkillScaleKind, score: unknown, short = false): string | null {
  const n = valid(score);
  if (n === null) return null;
  const low = Math.floor(n);
  if (n === low) return t(`skillScale.${kind}.${low}.label`);
  return t(short ? "skillScale.betweenShort" : "skillScale.between", { low: t(`skillScale.${kind}.${low}.label`), high: t(`skillScale.${kind}.${low + 1}.label`) });
}

/** Phrase complète (bulle, légende) : la description du ou des niveaux. */
export function skillScoreDescription(t: TFunction, kind: SkillScaleKind, score: unknown, descriptors?: string[]): string | null {
  const n = valid(score);
  if (n === null) return null;
  const low = Math.floor(n);
  if (descriptors?.length === 5) {
    const line = (lvl: number) => `${lvl} — ${t(`skillScale.${kind}.${lvl}.label`)} : ${descriptors[lvl - 1]}`;
    return n === low ? line(low) : `${line(low)}\n${line(low + 1)}`;
  }
  if (n === low) return `${low} — ${t(`skillScale.${kind}.${low}.label`)} : ${t(`skillScale.${kind}.${low}.desc`)}`;
  return `${skillScoreLabel(t, kind, n)}.`;
}
