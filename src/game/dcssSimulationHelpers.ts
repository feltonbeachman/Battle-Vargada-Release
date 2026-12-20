import {
  DCSS_ARTIFACT_POOL,
  DCSS_EVOCABLE_POOL,
  DCSS_NAMED_UNIQUES,
  DCSS_SPELLBOOK_POOL,
  GOOD_MUTATION_IDS,
  BAD_MUTATION_IDS,
  MUTATIONS,
  TALISMAN_FORM_META,
  getItemDef,
} from './content';
import type { NamedUniqueSpec } from './dcssWorldSystems';
import { isSlotMelded } from './gearPenalties';
import { skillToLegacy27 } from './skillScale';
import type {
  EnemyArchetype,
  EquipSlotKey,
  ItemDef,
  MutationId,
  PlayerState,
  SimWorld,
  SpellId,
  WeaponBrand,
} from './types';

export function getTomeSpellIds(def: ItemDef | undefined | null): SpellId[] {
  if (!def || def.category !== 'tome') return [];
  if (def.teachesSpellIds && def.teachesSpellIds.length > 0) {
    return def.teachesSpellIds;
  }
  if (def.teachesSpellId) {
    return [def.teachesSpellId];
  }
  return [];
}

export function getEquippedItemDefs(player: PlayerState, includeMelded = false): ItemDef[] {
  const eq = player.equipment;
  const entries: [EquipSlotKey, string | null | undefined][] = [
    ['weaponId', eq.weaponId],
    ['shieldId', eq.shieldId],
    ['headId', eq.headId],
    ['bodyId', eq.bodyId],
    ['legsId', eq.legsId],
    ['cloakId', eq.cloakId],
    ['glovesId', eq.glovesId],
    ['bootsId', eq.bootsId],
    ['ringId', eq.ringId],
    ['ring2Id', eq.ring2Id ?? null],
    ['amuletId', eq.amuletId ?? null],
    ['talismanId', eq.talismanId ?? null],
  ];
  const defs: ItemDef[] = [];
  for (const [slot, id] of entries) {
    if (!includeMelded && isSlotMelded(player, slot, getItemDef)) continue;
    const d = getItemDef(id);
    if (d) defs.push(d);
  }
  return defs;
}

export function getMutationRank(player: PlayerState, id: MutationId): number {
  const entry = (player.mutations ?? []).find((m) => m.id === id);
  return entry?.rank ?? 0;
}

/**
 * Automatically unequips any item occupying a slot physically locked by a Rank-3
 * anatomical mutation (Horns III -> Head, Claws III -> Gloves, Hooves III -> Boots).
 */
export function enforceMutationSlotLocks(player: PlayerState): string[] {
  const removed: string[] = [];
  const eq = player.equipment;
  if (getMutationRank(player, 'horns') >= 3 && eq.headId) {
    eq.headId = null;
    removed.push('Helmet');
  }
  if (getMutationRank(player, 'claws') >= 3 && eq.glovesId) {
    eq.glovesId = null;
    removed.push('Gloves');
  }
  if (getMutationRank(player, 'hooves') >= 3 && eq.bootsId) {
    eq.bootsId = null;
    removed.push('Boots');
  }
  return removed;
}

export function addMutation(
  player: PlayerState,
  mutationId: MutationId,
): { gained: boolean; rank: number; name: string; blockedByZin?: boolean; unequippedSlots?: string[] } {
  // Mutations are disabled for shipping release.
  player.mutations = [];
  const spec = MUTATIONS[mutationId];
  return { gained: false, rank: 0, name: spec?.name ?? mutationId };
}

export function removeBadMutation(player: PlayerState): MutationId | null {
  if (!player.mutations || player.mutations.length === 0) return null;
  player.mutations = [];
  return null;
}

export function grantRandomMutation(
  player: PlayerState,
  _seed: number,
  _preferGood: boolean,
): { id: MutationId; name: string; isBad: boolean; blockedByZin?: boolean } | null {
  player.mutations = [];
  return null;
}

export function getEvocableCharges(
  player: PlayerState,
  itemId: string,
): { current: number; max: number } {
  const def = getItemDef(itemId);
  const max = Math.max(1, def?.evocableMaxCharges ?? 3);
  if (!player.evocableCharges) player.evocableCharges = {};
  if (player.evocableCharges[itemId] === undefined) {
    player.evocableCharges[itemId] = max;
  }
  return {
    current: Math.max(0, Math.min(max, player.evocableCharges[itemId])),
    max,
  };
}

export function rechargeEvocablesOnKill(player: PlayerState, xpValue: number): void {
  if (!player.evocableCharges) return;
  const evoSkill = skillToLegacy27(player.skills?.evocations?.level ?? 0);
  const chargeBoost = xpValue >= 180 || evoSkill >= 12 ? 2 : 1;
  for (const entry of player.inventory) {
    const def = getItemDef(entry.itemId);
    if (!def || def.category !== 'evocable') continue;
    const max = Math.max(1, def.evocableMaxCharges ?? 3);
    const cur = player.evocableCharges[entry.itemId] ?? max;
    if (cur < max) {
      player.evocableCharges[entry.itemId] = Math.min(max, cur + chargeBoost);
    }
  }
}

export function getActiveWeaponBrand(player: PlayerState): WeaponBrand | null {
  if (player.stats.weaponBrandOverride) return player.stats.weaponBrandOverride;
  const wep = getItemDef(player.equipment.weaponId);
  return wep?.weaponBrand ?? null;
}

export function resPipToDamageMult(pips: number): number {
  if (pips <= 0) return 1.0;
  if (pips === 1) return 0.56;
  if (pips === 2) return 0.34;
  return 0.18;
}

export function pickNamedUniqueForFloor(
  depth: number,
  seed: number,
  inAbyss: boolean,
): NamedUniqueSpec | null {
  const eligible = inAbyss
    ? DCSS_NAMED_UNIQUES.filter((u) => u.abyssEligible || u.minDepth >= 9)
    : DCSS_NAMED_UNIQUES.filter((u) => depth >= u.minDepth && depth <= u.maxDepth);
  if (eligible.length === 0) return null;
  const idx = Math.abs((seed >>> 3) ^ (depth * 7919)) % eligible.length;
  return eligible[idx];
}

export function getActiveTalismanForm(player: PlayerState) {
  const tal = getItemDef(player.equipment.talismanId ?? null);
  if (!tal || tal.category !== 'talisman' || !tal.talismanForm) return null;
  return TALISMAN_FORM_META[tal.talismanForm] ?? null;
}

export const DCSS_EXTRA_ENEMY_GEAR_DROPS: Partial<Record<EnemyArchetype, string[]>> = {
  goblin: ['daggerIron', 'handAxe', 'huntingSling', 'throwingStone', 'potionHealing', 'scrollMapping'],
  gnoll: ['ironSpear', 'falchion', 'whipLeather', 'boomerang', 'throwingNet', 'bookMinorMagic'],
  adder: ['quickDagger', 'ringPoisonResist', 'potionAntidote', 'bookAlchemy', 'talismanSerpent'],
  orcWarrior: ['broadAxe', 'flangedMace', 'ringMailPosEnergy', 'scaleMailFire', 'kiteShield', 'scrollBrandWeapon'],
  scorpion: ['plagueKris', 'ringPoisonResist', 'potionAntidote', 'talismanBeast', 'evokeSackOfSpiders'],
  troll: ['animalHide', 'spikedClub', 'amuletRegeneration', 'talismanMaw', 'potionMight', 'largeRock'],
  wraith: ['scimitarFreezing', 'ringPositiveEnergy', 'cloakPreservation', 'bookNecromancy', 'wandParalysis'],
  vampire: ['doubleSwordVamp', 'krisOfPain', 'ringStealth', 'scarfShadows', 'bookUnlife', 'potionInvisibility'],
  twoHeadedOgre: ['greatMaceHeavy', 'giantSpikedClub', 'glovesSlaying', 'potionBerserk', 'scrollAcquirement'],
  deepTroll: ['crystalPlateWill', 'talismanGranite', 'bookGeomancy', 'bookEarth', 'evokeTremorstones', 'wandRoots'],
  stoneGiant: ['largeRock', 'greatMaceHeavy', 'talismanGranite', 'bootsRampage', 'bookIron', 'scrollEnchantArmour'],
  fireGiant: ['executionerAxeFlaming', 'fireDragonScales', 'ringProtectionFire', 'bookEverburning', 'bookScorching'],
  frostGiant: ['broadAxeFreezing', 'iceDragonScales', 'ringProtectionCold', 'ringIce', 'bookTundra', 'bookIce'],
  stormDragon: ['stormDragonScales', 'stormDragonGreaves', 'talismanStorm', 'bookStorms', 'evokeLightningRod'],
  shadowDragon: ['shadowDragonArmour', 'scarfShadows', 'scarfInvisibility', 'ringStealth', 'bookDreams'],
  goldenDragon: ['goldDragonScales', 'talismanDragon', 'bookDragon', 'scrollAcquirement', ...DCSS_ARTIFACT_POOL.slice(0, 12)],
  shiningEye: ['potionResistance', 'amuletClarity', 'ringWillpower', 'talismanFlux', 'evokeCrystalBall'],
  cacodemon: ['potionHealWounds', 'demonWhipElec', 'demonBladeDraining', 'demonTridentPain', 'evokeHornOfGeryon'],
  orbOfFire: ['fireDragonScales', 'bookAnnihilations', 'potionExperience', 'scrollAcquirement', ...DCSS_ARTIFACT_POOL.slice(0, 18)],
  brimstoneFiend: ['artSwordOfCerebov', 'artDamnation', 'evokeHornOfGeryon', 'bookEverburning', ...DCSS_ARTIFACT_POOL.slice(12, 26)],
  ancientLich: ['bookNecronomicon', 'bookGrandGrimoire', 'bookAnnihilations', 'staffOfPower', ...DCSS_SPELLBOOK_POOL.slice(20), ...DCSS_EVOCABLE_POOL.slice(0, 5)],
};
