import { SPELLS, computeRankProfile } from './content';
import type { GraveyardEntry, SimWorld } from './types';

export const GAME_VERSION = 'Alpha 0.1.1';
export const AUTOSAVE_STORAGE_KEY = 'battle_vargada_alpha010_autosave';
export const GRAVEYARD_STORAGE_KEY = 'battle_vargada_alpha010_graveyard';
const LEGACY_STORAGE_KEYS = [
  'sarxolith_autosave_v1',
  'sarxolith_graveyard_v1',
  'battle_vargada_autosave_v1',
  'battle_vargada_graveyard_v1',
] as const;
let legacyDevSavesPurged = false;
export const MAX_GRAVEYARD_ENTRIES = 60;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface ActiveRunSummary {
  heroName: string;
  epithet: string;
  classId: string;
  xl: number;
  depth: number;
  locationName: string;
  locationMode: SimWorld['locationMode'];
  score: number;
  worldDay: number;
  savedAt: number;
}

interface SerializedSimWorldEnvelope {
  version: 1;
  savedAt: number;
  summary: ActiveRunSummary;
  world: Record<string, unknown>;
}

export function purgeLegacyDevSaves(storage: StorageLike | null = getDefaultStorage()): void {
  if (!storage) return;
  for (const key of LEGACY_STORAGE_KEYS) {
    try {
      storage.removeItem(key);
    } catch {
      // ignore storage errors
    }
  }
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      const store = globalThis.localStorage;
      if (!legacyDevSavesPurged) {
        legacyDevSavesPurged = true;
        for (const key of LEGACY_STORAGE_KEYS) {
          try {
            store.removeItem(key);
          } catch {
            // ignore storage errors
          }
        }
      }
      return store;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Computes the run speed bonus: faster clears and deeper dives per minute earn a
 * meaningful score bonus, gated by real progress so instant early deaths do not
 * inflate scores.
 */
export function computeSpeedScore(world: SimWorld): number {
  const maxDepth = Math.max(1, world.stats.maxDepthReached ?? world.stats.depth ?? 1);
  const bosses = Math.max(0, world.stats.bossesSlain ?? 0);
  const quests = Math.max(0, world.stats.questsCompleted ?? 0);
  const slain = Math.max(0, world.stats.enemiesSlain ?? 0);
  const hasProgress =
    Boolean(world.victoryAchieved) ||
    Boolean(world.abyssCleared) ||
    maxDepth > 1 ||
    bosses > 0 ||
    quests > 0 ||
    slain >= 3;
  if (!hasProgress) return 0;

  const elapsedSec = Math.max(30, world.stats.elapsedTime ?? 0);
  const days = Math.max(1, world.worldDay ?? 1);
  const progressUnits =
    maxDepth +
    Math.min(10, bosses * 1.4) +
    Math.min(8, quests * 0.8) +
    (world.abyssCleared ? 6 : 0) +
    (world.victoryAchieved ? 16 : 0);
  const parSec = Math.max(120, progressUnits * 115);
  const timePace = Math.max(0.25, Math.min(2.6, parSec / elapsedSec));
  const dayFactor = Math.max(0.7, Math.min(1.15, 1.15 - (days - 1) * 0.03));
  return Math.round(progressUnits * 680 * timePace * dayFactor);
}

/**
 * Computes a run's final or live score with diminishing returns on raw XP
 * (xp^0.62), run speed bonus, deep delves, boss kills, clearing The Shifting
 * Abyss, and escaping the 15-Floor Sovereign Vault, scaled by Peak Rank.
 */
export function computeRunScore(world: SimWorld): number {
  const totalXp = Math.max(0, Math.floor(world.player.totalXpEarned ?? world.player.stats.xp ?? 0));
  const xpScore = Math.round(1150 * Math.pow(totalXp, 0.62));
  const abyssBonus = world.abyssCleared ? 45000 : 0;
  const victoryBonus = world.victoryAchieved ? 115000 : 0;
  const maxDepth = Math.max(1, world.stats.maxDepthReached ?? world.stats.depth ?? 1);
  const depthScore = maxDepth * 1250;
  const bossScore = (world.stats.bossesSlain ?? 0) * 1650;
  const questScore = (world.stats.questsCompleted ?? 0) * 480;
  const renownScore = Math.max(0, world.rp?.renown ?? 0) * 35;
  const speedBonus = computeSpeedScore(world);
  const peakRank = Math.max(world.maxRankReached ?? 0, world.rank ?? 0);
  const rankMult = computeRankProfile(peakRank).scoreMult;
  const base =
    xpScore +
    abyssBonus +
    victoryBonus +
    depthScore +
    bossScore +
    questScore +
    renownScore +
    speedBonus;
  return Math.max(0, Math.round(base * rankMult));
}

export function serializeSimWorld(world: SimWorld): string {
  const raw: Record<string, unknown> = {
    ...world,
    visitedSettlementIds: Array.from(world.visitedSettlementIds ?? []),
    completedQuestIds: Array.from(world.completedQuestIds ?? []),
    discoveredRooms: Array.from(world.discoveredRooms ?? []),
    explored: Array.from(world.explored ?? []),
  };
  const locationName =
    world.locationMode === 'town'
      ? world.currentSettlement?.name ?? 'Minraudia'
      : world.locationMode === 'tavern'
        ? world.tavern?.name ?? world.currentSettlement?.name ?? 'Interior'
        : `Dungeon D:${world.dungeon?.depth ?? 1}`;
  const envelope: SerializedSimWorldEnvelope = {
    version: 1,
    savedAt: Date.now(),
    summary: {
      heroName: world.rp?.heroName ?? 'Wanderer',
      epithet: world.rp?.epithet ?? 'Unwritten',
      classId: world.player.classId,
      xl: world.player.stats.xl,
      depth: world.stats.depth,
      locationName,
      locationMode: world.locationMode,
      score: computeRunScore(world),
      worldDay: world.worldDay,
      savedAt: Date.now(),
    },
    world: raw,
  };
  return JSON.stringify(envelope);
}

export function deserializeSimWorld(json: string): SimWorld | null {
  try {
    const parsed = JSON.parse(json) as Partial<SerializedSimWorldEnvelope>;
    if (!parsed || parsed.version !== 1 || !parsed.world) return null;
    const raw = parsed.world as Record<string, unknown>;
    const world = raw as unknown as SimWorld;
    world.visitedSettlementIds = new Set(Array.isArray(raw.visitedSettlementIds) ? (raw.visitedSettlementIds as string[]) : []);
    world.completedQuestIds = new Set(Array.isArray(raw.completedQuestIds) ? (raw.completedQuestIds as string[]) : []);
    world.discoveredRooms = new Set(Array.isArray(raw.discoveredRooms) ? (raw.discoveredRooms as number[]) : []);
    world.explored = new Uint8Array(Array.isArray(raw.explored) ? (raw.explored as number[]) : []);
    if (!Array.isArray(world.allies)) world.allies = [];
    if (typeof world.sovereignUnlockModalOpen !== 'boolean') world.sovereignUnlockModalOpen = false;
    if (typeof world.victoryAchieved !== 'boolean') world.victoryAchieved = false;
    if (typeof world.victoryModalOpen !== 'boolean') world.victoryModalOpen = false;
    if (typeof world.endlessMode !== 'boolean') world.endlessMode = false;
    if (typeof world.causeOfDeath !== 'string') world.causeOfDeath = '';
    if (typeof world.nextAllyId !== 'number') world.nextAllyId = 1;
    if (typeof world.rank !== 'number') world.rank = 0;
    if (typeof world.maxRankReached !== 'number') world.maxRankReached = world.rank;
    if (typeof world.maxDungeonDepthUnlocked !== 'number') world.maxDungeonDepthUnlocked = 1;
    if (typeof world.inAbyss !== 'boolean') world.inAbyss = false;
    if (typeof world.abyssCleared !== 'boolean') world.abyssCleared = false;
    if (typeof world.hasAbyssalHeart !== 'boolean') world.hasAbyssalHeart = false;
    if (world.sovereignRulerSettlementId === undefined) world.sovereignRulerSettlementId = null;
    if (world.sovereignRulerSettlementName === undefined) world.sovereignRulerSettlementName = null;
    if (typeof world.sovereignRulerWx !== 'number') world.sovereignRulerWx = 0;
    if (typeof world.sovereignRulerWz !== 'number') world.sovereignRulerWz = 0;
    if (world.finalAscentQuestId === undefined) world.finalAscentQuestId = null;
    if (typeof world.hasSarxolithCrown !== 'boolean') world.hasSarxolithCrown = false;
    if (typeof world.ascentActive !== 'boolean') world.ascentActive = false;
    if (typeof world.ascentSpawnTimer !== 'number') world.ascentSpawnTimer = 0;
    if (!world.ascentFloorMeta || typeof world.ascentFloorMeta !== 'object') world.ascentFloorMeta = {};
    if (typeof world.nearUpstairs !== 'boolean') world.nearUpstairs = false;
    if (typeof world.nearAbyssGate !== 'boolean') world.nearAbyssGate = false;
    if (typeof world.isOpeningDungeon !== 'boolean') world.isOpeningDungeon = false;
    if (typeof world.openingNarrationPlayed !== 'boolean') world.openingNarrationPlayed = true;
    world.pendingKingAudience = null;
    if (typeof world.kingVictoryDialogueActive !== 'boolean') world.kingVictoryDialogueActive = false;
    if (world.player) {
      if (typeof world.player.actionLockTimer !== 'number') world.player.actionLockTimer = 0;
      if (typeof world.player.totalXpEarned !== 'number') world.player.totalXpEarned = world.player.stats?.xp ?? 0;
      if (!world.player.penanceGodId) world.player.penanceGodId = 'none';
      if (typeof world.player.penanceRemaining !== 'number') world.player.penanceRemaining = 0;
      if (typeof world.player.godWrathTimer !== 'number') world.player.godWrathTimer = 0;
      if (!world.player.godProcTimers) world.player.godProcTimers = {};
      world.player.mutations = [];
      if (Array.isArray(world.player.inventory)) {
        world.player.inventory = world.player.inventory.filter((e) => e.itemId !== 'potionMutation');
      }
      if (!Array.isArray(world.player.ownedSpellbooks)) world.player.ownedSpellbooks = [];
      if (Array.isArray(world.player.knownSpells)) {
        world.player.knownSpells = world.player.knownSpells.filter((id) => Boolean(SPELLS[id]));
      }
      if (!Array.isArray(world.player.spellLibrary)) {
        world.player.spellLibrary = Array.isArray(world.player.knownSpells)
          ? [...world.player.knownSpells]
          : [];
      } else {
        world.player.spellLibrary = world.player.spellLibrary.filter((id) => Boolean(SPELLS[id]));
      }
      world.player.stealthMode = false;
      if (Array.isArray(world.player.statuses)) {
        world.player.statuses = world.player.statuses.filter((s) => s.id !== 'stealthVeil');
      }
      if (!world.player.evocableCharges || typeof world.player.evocableCharges !== 'object') {
        world.player.evocableCharges = {};
      }
      if (world.player.equipment) {
        if (
          world.player.equipment.equippedSpellId &&
          !SPELLS[world.player.equipment.equippedSpellId]
        ) {
          world.player.equipment.equippedSpellId = world.player.knownSpells?.[0] ?? null;
        }
        if (world.player.equipment.legsId === undefined) world.player.equipment.legsId = null;
        if (world.player.equipment.ring2Id === undefined) world.player.equipment.ring2Id = null;
        if (world.player.equipment.amuletId === undefined) world.player.equipment.amuletId = null;
        if (world.player.equipment.talismanId === undefined) world.player.equipment.talismanId = null;
      }
      if (world.player.skills) {
        for (const newSkill of ['stealth', 'evocations', 'shapeshifting'] as const) {
          if (!world.player.skills[newSkill]) {
            world.player.skills[newSkill] = { level: 0, xp: 0, mode: 'off' };
          }
        }
        for (const st of Object.values(world.player.skills)) {
          if (st && (st.mode as string) === 'focus') {
            st.mode = 'train';
          }
        }
      }
    }
    if (world.town?.buildings && Array.isArray(world.town.tiles)) {
      const gs = world.town.gridSize;
      for (const b of world.town.buildings) {
        for (let z = b.gz; z < b.gz + b.gd; z++) {
          for (let x = b.gx; x < b.gx + b.gw; x++) {
            const idx = z * gs + x;
            if (x >= 0 && z >= 0 && x < gs && z < gs && world.town.tiles[idx]) {
              world.town.tiles[idx].solid = true;
              if (world.locationMode === 'town' && world.dungeon?.tiles?.[idx]) {
                world.dungeon.tiles[idx].solid = true;
              }
            }
          }
        }
      }
    }
    return world;
  } catch {
    return null;
  }
}

export function saveActiveRun(world: SimWorld, storage: StorageLike | null = getDefaultStorage()): boolean {
  if (!storage) return false;
  if (world.outcome === 'defeat' || world.player.hp <= 0 || (world.outcomeDelayTimer ?? 0) > 0) {
    clearActiveRun(storage);
    return false;
  }
  try {
    storage.setItem(AUTOSAVE_STORAGE_KEY, serializeSimWorld(world));
    return true;
  } catch {
    return false;
  }
}

export function loadActiveRun(storage: StorageLike | null = getDefaultStorage()): SimWorld | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(AUTOSAVE_STORAGE_KEY);
    if (!raw) return null;
    const world = deserializeSimWorld(raw);
    if (!world || world.outcome === 'defeat' || world.player.hp <= 0 || (world.outcomeDelayTimer ?? 0) > 0) {
      clearActiveRun(storage);
      return null;
    }
    return world;
  } catch {
    return null;
  }
}

export function clearActiveRun(storage: StorageLike | null = getDefaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(AUTOSAVE_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function getActiveRunSummary(storage: StorageLike | null = getDefaultStorage()): ActiveRunSummary | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(AUTOSAVE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SerializedSimWorldEnvelope>;
    if (!parsed || parsed.version !== 1 || !parsed.summary) return null;
    const w = parsed.world as { outcome?: string; outcomeDelayTimer?: number; player?: { hp?: number } } | undefined;
    if (
      !w ||
      w.outcome === 'defeat' ||
      (typeof w.outcomeDelayTimer === 'number' && w.outcomeDelayTimer > 0) ||
      (typeof w.player?.hp === 'number' && w.player.hp <= 0)
    ) {
      clearActiveRun(storage);
      return null;
    }
    return parsed.summary;
  } catch {
    return null;
  }
}

export function hasActiveRun(storage: StorageLike | null = getDefaultStorage()): boolean {
  return getActiveRunSummary(storage) !== null;
}

export function loadGraveyard(storage: StorageLike | null = getDefaultStorage()): GraveyardEntry[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(GRAVEYARD_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as GraveyardEntry[])
      .filter((e) => e && typeof e.score === 'number' && typeof e.heroName === 'string')
      .sort((a, b) => b.score - a.score || b.timestamp - a.timestamp);
  } catch {
    return [];
  }
}

export function recordGraveyardEntry(
  world: SimWorld,
  victory: boolean,
  className: string,
  storage: StorageLike | null = getDefaultStorage()
): GraveyardEntry {
  const locationName =
    world.locationMode === 'town'
      ? world.currentSettlement?.name ?? 'Minraudia'
      : world.locationMode === 'tavern'
        ? world.tavern?.name ?? world.currentSettlement?.name ?? 'Interior'
        : world.isAmbush
          ? world.pendingDestination
            ? `Road to ${world.pendingDestination.name}`
            : 'The Road'
          : `${world.currentRoomName || 'The Depths'} (D:${world.dungeon?.depth ?? 1})`;

  const elapsedSec = Math.max(0, Math.round(world.stats.elapsedTime ?? 0));
  const speedBonus = computeSpeedScore(world);
  const mins = Math.floor(elapsedSec / 60);
  const secs = String(elapsedSec % 60).padStart(2, '0');
  const entry: GraveyardEntry = {
    id: `${Date.now()}_${Math.floor(Math.random() * 1e6)}`,
    heroName: world.rp?.heroName || 'Wanderer',
    heroGender: world.rp?.heroGender ?? 'female',
    epithet: world.rp?.epithet || 'of Minraudia',
    classId: world.player.classId,
    className,
    score: computeRunScore(world),
    xl: world.player.stats.xl,
    totalXp: Math.max(0, Math.floor(world.player.totalXpEarned ?? world.player.stats.xp ?? 0)),
    sealsCollected: world.abyssCleared ? 1 : 0,
    maxDepth: Math.max(1, world.stats.maxDepthReached ?? world.stats.depth ?? 1),
    maxRank: Math.round(Math.max(world.maxRankReached ?? 0, world.rank ?? 0)),
    enemiesSlain: world.stats.enemiesSlain ?? 0,
    bossesSlain: world.stats.bossesSlain ?? 0,
    questsCompleted: world.stats.questsCompleted ?? 0,
    gold: Math.max(0, Math.floor(world.gold ?? 0)),
    worldDay: world.worldDay ?? 1,
    daysSurvived: world.worldDay ?? 1,
    elapsedSec,
    speedBonus,
    victory,
    causeOfDeath: victory
      ? `VICTORIOUS — Survived all 15 floors of the Sovereign Vault (${mins}:${secs})`
      : world.causeOfDeath || 'Slain in the depths of Minraudia',
    locationName,
    maxHp: Math.max(1, Math.round(world.player.maxHp)),
    godId: world.player.godId,
    piety: Math.max(0, Math.round(world.player.piety ?? 0)),
    skills: Object.fromEntries(
      Object.entries(world.player.skills ?? {}).map(([skillId, st]) => [
        skillId,
        Math.round((st?.level ?? 0) * 10) / 10,
      ]),
    ),
    equipment: { ...world.player.equipment },
    armourSlotEnchants: world.player.armourSlotEnchants
      ? { ...world.player.armourSlotEnchants }
      : undefined,
    weaponEnchant: world.player.stats.weaponEnchant ?? 0,
    stats: {
      str: world.player.stats.str,
      int: world.player.stats.int,
      dex: world.player.stats.dex,
      ac: world.player.stats.ac,
      ev: world.player.stats.ev,
      sh: world.player.stats.sh,
      mr: world.player.stats.mr,
      fireRes: world.player.stats.fireRes ?? 0,
      coldRes: world.player.stats.coldRes ?? 0,
      negRes: world.player.stats.negRes ?? 0,
      elecRes: Boolean(world.player.stats.elecRes),
      poisonRes: Boolean(world.player.stats.poisonRes),
      corrRes: Boolean(world.player.stats.corrRes),
    },
    timestamp: Date.now(),
  };

  if (storage) {
    try {
      const existing = loadGraveyard(storage);
      let combined: GraveyardEntry[];
      if (victory) {
        const dupIdx = existing.findIndex(
          (g) =>
            g.victory &&
            g.heroName === entry.heroName &&
            g.classId === entry.classId &&
            Math.abs(g.timestamp - entry.timestamp) < 1000 * 60 * 60 * 6,
        );
        if (dupIdx >= 0) {
          combined = [...existing];
          if (entry.score >= combined[dupIdx].score) {
            combined[dupIdx] = entry;
          }
        } else {
          combined = [...existing, entry];
        }
      } else {
        combined = [...existing, entry];
      }
      const next = combined
        .sort((a, b) => b.score - a.score || b.timestamp - a.timestamp)
        .slice(0, MAX_GRAVEYARD_ENTRIES);
      storage.setItem(GRAVEYARD_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota failures
    }
  }

  return entry;
}
