/**
 * 0..99 RuneScape-style Skill Scaling Helpers.
 *
 * Maps player-facing skill levels (0..99) transparently onto the classic
 * 0..27 combat/weapon/spell/armor math scale so that 50/99 === 13.5/27
 * and 99/99 === 27/27 without altering weapon mindelay or combat balance.
 */

export const LEGACY_MAX_SKILL_LEVEL = 27;
export const MAX_SKILL_LEVEL = 99;
export const SKILL_SCALE_FACTOR = MAX_SKILL_LEVEL / LEGACY_MAX_SKILL_LEVEL; // 11 / 3 (~3.6667)

/** Converts a 0..99 skill level to its exact 0..27 mechanical equivalent. */
export function skillToLegacy27(level99: number): number {
  if (!Number.isFinite(level99) || level99 <= 0) return 0;
  return (Math.min(MAX_SKILL_LEVEL, level99) * LEGACY_MAX_SKILL_LEVEL) / MAX_SKILL_LEVEL;
}

/** Converts a 0..27 threshold or starting level to the 0..99 display scale. */
export function legacy27ToSkill99(level27: number): number {
  if (!Number.isFinite(level27) || level27 <= 0) return 0;
  return Math.min(
    MAX_SKILL_LEVEL,
    Math.round((level27 * MAX_SKILL_LEVEL) / LEGACY_MAX_SKILL_LEVEL),
  );
}

/**
 * Scaled non-linear XP curve for 0..99 skills:
 * Total XP from 0 -> 99 matches the original 0 -> 27 curve (and 0 -> 50 matches 0 -> 13.5),
 * while giving crisp, frequent RuneScape-style level-ups all the way to 99.
 */
export function skillXpForNextLevel(intLevel: number): number {
  const n = Math.max(0, Math.min(MAX_SKILL_LEVEL - 1, Math.floor(intLevel)));
  const u = Math.max(0, (n * LEGACY_MAX_SKILL_LEVEL) / MAX_SKILL_LEVEL - 0.36);
  const legacyDensity = 50 + u * 42 + u * u * 16 + Math.pow(u, 2.65) * 4.2;
  return Math.max(10, Math.round(legacyDensity / SKILL_SCALE_FACTOR));
}
