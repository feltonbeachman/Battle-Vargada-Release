import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LEGACY_MAX_SKILL_LEVEL,
  MAX_SKILL_LEVEL,
  legacy27ToSkill99,
  skillToLegacy27,
  skillXpForNextLevel,
} from './skillScale';
import { RARITY_META, SKILL_SPECS, createInitialSkills, getItemDef } from './content';
import {
  getArmourEncumbranceProfile,
  getShieldPenaltyProfile,
  getTalismanSkillProfile,
  getWeaponAttackProfile,
} from './gearPenalties';
import {
  createInitialWorld,
  cycleSkillTrainingMode,
  distributeSkillXp,
  getSkillTrainingShares,
} from './simulation';
import { generateWildernessAmbush } from './dungeon';

test('99-cap skill scaling maps 13.5/27 <-> 50/99 and 27/27 <-> 99/99 accurately', () => {
  assert.equal(MAX_SKILL_LEVEL, 99);
  assert.equal(LEGACY_MAX_SKILL_LEVEL, 27);
  assert.equal(skillToLegacy27(0), 0);
  assert.equal(skillToLegacy27(99), 27);
  assert.equal(skillToLegacy27(49.5), 13.5);
  assert.ok(Math.abs(skillToLegacy27(50) - 13.636) < 0.02);
  assert.equal(legacy27ToSkill99(0), 0);
  assert.equal(legacy27ToSkill99(27), 99);
  assert.equal(legacy27ToSkill99(13.5), 50);
});

test('total XP from 0..99 matches the original 0..27 XP budget within 2%', () => {
  let oldTotal = 0;
  for (let n = 0; n < 27; n++) {
    oldTotal += Math.round(50 + n * 42 + n * n * 16 + Math.pow(n, 2.65) * 4.2);
  }
  let newTotal = 0;
  for (let n = 0; n < 99; n++) {
    newTotal += skillXpForNextLevel(n);
  }
  const relDiff = Math.abs(newTotal - oldTotal) / oldTotal;
  assert.ok(
    relDiff < 0.02,
    `Expected total 0..99 XP (${newTotal}) to match legacy 0..27 (${oldTotal}) within 2%, got ${(relDiff * 100).toFixed(2)}%`,
  );
});

test('focus training is completely removed: skills strictly toggle off <-> train with equal XP split', () => {
  const world = createInitialWorld(1996);
  for (const st of Object.values(world.player.skills)) {
    assert.ok(st.mode === 'off' || st.mode === 'train', `Unexpected mode: ${st.mode}`);
  }
  // Toggle axes off -> train -> off
  assert.equal(world.player.skills.axes.mode, 'off');
  assert.equal(cycleSkillTrainingMode(world, 'axes'), 'train');
  assert.equal(cycleSkillTrainingMode(world, 'axes'), 'off');

  // Enable exactly 2 skills -> equal 50/50 split
  for (const st of Object.values(world.player.skills)) st.mode = 'off';
  world.player.skills.axes.mode = 'train';
  world.player.skills.armour.mode = 'train';
  const shares = getSkillTrainingShares(world.player.skills);
  assert.equal(shares.axes, 50);
  assert.equal(shares.armour, 50);
  assert.equal(shares.fighting, 0);

  // Verify distributeSkillXp advances skills up toward 99 cap cleanly
  distributeSkillXp(world, 200000);
  assert.ok(world.player.skills.axes.level > 40 && world.player.skills.axes.level <= 99);
  assert.ok(world.player.skills.armour.level > 40 && world.player.skills.armour.level <= 99);
});

test('weapons, armor, shields, and talismans preserve exact mindelay/ER scaling on 0..99 scale', () => {
  const skills = createInitialSkills('fighter');
  const greataxe = getItemDef('battleaxe') ?? getItemDef('warAxe');
  assert.ok(greataxe, 'Expected axe weapon in catalog');

  const baseEq = {
    ...createInitialWorld(1).player.equipment,
    shieldId: null,
    headId: null,
    bodyId: null,
    legsId: null,
  };

  skills.axes.level = 0;
  const zeroProf = getWeaponAttackProfile(
    { equipment: { ...baseEq, weaponId: greataxe.id }, skills, stats: { str: 14, dex: 10, int: 10 } },
    greataxe,
    getItemDef,
  );
  assert.ok(zeroProf.minDelaySkill >= 30 && zeroProf.minDelaySkill <= 95);

  skills.axes.level = zeroProf.minDelaySkill;
  const minProf = getWeaponAttackProfile(
    { equipment: { ...baseEq, weaponId: greataxe.id }, skills, stats: { str: 14, dex: 10, int: 10 } },
    greataxe,
    getItemDef,
  );
  assert.equal(minProf.atMinDelay, true);
  assert.equal(minProf.effectiveDelaySec, minProf.minDelaySec);

  // Armour & shield mitigation scale smoothly across 0..99
  skills.armour.level = 0;
  const heavyBody = getItemDef('plateArmor') ?? getItemDef('chainMail');
  assert.ok(heavyBody);
  const lowArm = getArmourEncumbranceProfile(
    { equipment: { ...baseEq, bodyId: heavyBody.id }, skills, stats: { str: 12, dex: 10, int: 10 } },
    getItemDef,
  );
  skills.armour.level = 60;
  const highArm = getArmourEncumbranceProfile(
    { equipment: { ...baseEq, bodyId: heavyBody.id }, skills, stats: { str: 12, dex: 10, int: 10 } },
    getItemDef,
  );
  assert.ok(highArm.effectiveEr <= lowArm.effectiveEr);

  skills.shields.level = 0;
  const kite = getItemDef('kiteShield');
  if (kite) {
    const lowSh = getShieldPenaltyProfile(
      { equipment: { ...baseEq, shieldId: kite.id }, skills, stats: { str: 12, dex: 10, int: 10 } },
      getItemDef,
    );
    skills.shields.level = lowSh.skillToOffset;
    const highSh = getShieldPenaltyProfile(
      { equipment: { ...baseEq, shieldId: kite.id }, skills, stats: { str: 12, dex: 10, int: 10 } },
      getItemDef,
    );
    assert.equal(highSh.effectiveEr, 0);
  }

  skills.shapeshifting.level = 99;
  const dragonProf = getTalismanSkillProfile({ skills }, 'dragon');
  assert.equal(dragonProf.hpPenaltyPct, 0);
  assert.equal(dragonProf.capProgressPct, 100);
});

test('wilderness ambushes populate left and right sides as densely as the middle all the way to the flanks', () => {
  for (const lethality of ['standard', 'brutal', 'lethal'] as const) {
    const layout = generateWildernessAmbush(4242, 3, { lethality });
    let left = 0;
    let mid = 0;
    let right = 0;
    let deepOuter = 0;

    for (const e of layout.enemySpawns) {
      if (e.isBoss || e.archetype === 'dreadCaptain') continue;
      // Road meanders near x=0 (±10m); left < -16, right > +16
      if (e.x < -16) left++;
      else if (e.x > 16) right++;
      else mid++;
      if (Math.abs(e.x) >= 40) deepOuter++;
    }

    assert.ok(
      left >= Math.floor(mid * 0.75) && left >= 6,
      `${lethality}: expected dense left flank (left=${left}, mid=${mid})`,
    );
    assert.ok(
      right >= Math.floor(mid * 0.75) && right >= 6,
      `${lethality}: expected dense right flank (right=${right}, mid=${mid})`,
    );
    assert.ok(
      deepOuter >= 6,
      `${lethality}: expected outer woodland flankers near borders (deepOuter=${deepOuter})`,
    );
  }
});

test('all 21 skills use the concise requested display names', () => {
  const expected: Record<string, string> = {
    fighting: 'Combat',
    shortBlades: 'Short',
    longBlades: 'Long',
    axes: 'Axe',
    macesFlails: 'Blunt',
    polearms: 'Polearm',
    staves: 'Staff',
    ranged: 'Ranged',
    armour: 'Armor',
    dodging: 'Dodge',
    shields: 'Shield',
    stealth: 'Stealth',
    evocations: 'Item',
    shapeshifting: 'Morph',
    spellcasting: 'Magic',
    conjurations: 'Force',
    fireMagic: 'Fire',
    iceMagic: 'Ice',
    hexes: 'Hex',
    necromancy: 'Necro',
    translocations: 'Teleport',
  };
  for (const [id, name] of Object.entries(expected)) {
    assert.equal(SKILL_SPECS[id as keyof typeof SKILL_SPECS].name, name);
  }
  // Verify WoW-style weapon rarity colors (Common white, Uncommon green, Rare blue, Epic purple, Legendary orange)
  assert.equal(RARITY_META.common.color, '#ffffff');
  assert.equal(RARITY_META.uncommon.color, '#1eff00');
  assert.equal(RARITY_META.rare.color, '#3399ff');
  assert.equal(RARITY_META.epic.color, '#c054ff');
  assert.equal(RARITY_META.legendary.color, '#ff8000');
});
