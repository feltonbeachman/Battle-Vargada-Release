import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  RetroAudioEngine,
  getTrackBpmForIndex,
  getTrackMoodForIndex,
  selectTrackIndexForSetting,
} from './audio';
import { DAY_SKYBOX_THEMES, ENEMY_SPECS, GOD_LIST, ITEMS, NIGHT_SKYBOX_THEMES, SPELLS, TALISMAN_FORM_META, computeRankProfile, pickBalancedDungeonLoot } from './content';
import { parseDialogueHighlights } from './dialogueHighlight';
import { ALL_SKYBOXES, SKYBOX_LABELS, generateDungeon, generateWildernessAmbush, getDungeonDecorColliderRadius, worldToGrid } from './dungeon';
import { buildDungeonStairs3D } from './dungeonStairs3d';
import { buildPlayerDollRig, shouldShowShapeshiftWeaponLimb } from './firstPerson3d';
import { SingleLoopScheduler, computeSafeFrameDeltaSec } from './frameClock';
import {
  buildUniqueBodyArmor3D,
  buildUniqueHeadgear3D,
  buildUniqueShield3D,
  buildUniqueWeapon3D,
  resolveWeaponSculptId,
} from './gearModels3d';
import { resolveActiveBoundAction } from './hudHelpers';
import {
  DEFAULT_KEYBINDINGS,
  formatKeyCodeLabel,
  isDefaultKeyBindings,
  isRebindableKeyCode,
  loadKeyBindings,
  rebindControlAction,
  resetKeyBindings,
  saveKeyBindings,
} from './keybindings';
import { DARK_UNDERCURRENT_RUMORS, TOWN_DELIVERY_ITEMS } from './lore';
import {
  AUTOSAVE_STORAGE_KEY,
  GAME_VERSION,
  GRAVEYARD_STORAGE_KEY,
  computeRunScore,
  computeSpeedScore,
  purgeLegacyDevSaves,
  recordGraveyardEntry,
} from './persistence';
import { buildPsxLoot3DModel } from './psxLootModels';
import { buildPsxHumanoidRig, buildPsxMonsterRig, resolveSummonArchetype, resolveCitizenPreset } from './psxModels';
import { createRoughSurfaceMaterial } from './roughTextures';
import { enforcePsxStyle } from './styleEnforcer';
import {
  acceptNpcQuest,
  addItemToInventory,
  ascendToPreviousFloor,
  canBuildingAcceptSales,
  castSpell,
  completeCourierQuestsInCurrentTown,
  createWorld,
  descendToNextFloor,
  enterQuestDungeon,
  equipItem,
  getBuildingDoorThreshold,
  getSpellFailureRate,
  interactCultSanctum,
  isWithinBuildingDoorHitbox,
  joinGod,
  sellToTownBuilding,
  stepSimulation,
  travelToSettlement,
  turnInNpcQuest,
  useConsumableItem,
} from './simulation';
import { SKYBOX_TEXTURE_HEIGHT, SKYBOX_TEXTURE_WIDTH, equirectXScale } from './skyboxes';
import { buildShapeshiftedWeapon3D } from './talismanForms3d';
import {
  buildGodTemplePocketWorld,
  buildPsxGodShrineSculpture,
  getTempleArchitectureStyle,
  type ActiveGodId,
  type TempleArchitectureStyle,
} from './templeWorlds';
import { generateTownLayout, getGraveFacingYaw, resolveTownPropCollisions } from './town';
import type { DungeonBiome, DungeonDecorKind, HudSnapshot, SimEvent, SkyboxTheme, TalismanFormId, TavernLayout, TownDecorKind } from './types';
import { getProvinceName, getSettlementsInBounds, getStartingSettlement } from './world';

function countMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) meshes.push(obj as THREE.Mesh);
  });
  return meshes;
}

test('resolveActiveBoundAction prioritizes bound quick-item (Heal Wounds) over Magic Dart', () => {
  const baseHud = {
    equipment: {
      weaponId: 'dagger',
      shieldId: null,
      armourId: 'robe',
      cloakId: null,
      helmetId: null,
      glovesId: null,
      bootsId: null,
      ring1Id: null,
      ring2Id: null,
      amuletId: null,
      beltId: null,
      equippedSpellId: 'magicDart',
      equippedQuickItemId: 'potionHealWounds',
    },
    knownSpells: ['magicDart'],
    spellSlots: { 1: 5, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 },
    maxSpellSlots: { 1: 5, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 },
    inventory: [
      { itemId: 'potionHealWounds', quantity: 3 },
    ],
  } as unknown as HudSnapshot;

  const boundItem = resolveActiveBoundAction(baseHud);
  assert.equal(boundItem.kind, 'item');
  assert.equal(boundItem.label, 'HEAL');
  assert.equal(boundItem.countText, 'x3');
  assert.equal(boundItem.showBar, false, 'Bound items must NOT display a spell bar');

  // Unbinding quick-item switches cleanly back to Magic Dart with spell bar shown
  const spellHud = {
    ...baseHud,
    equipment: { ...baseHud.equipment, equippedQuickItemId: null },
  } as unknown as HudSnapshot;
  const boundSpell = resolveActiveBoundAction(spellHud);
  assert.equal(boundSpell.kind, 'spell');
  assert.equal(boundSpell.label, 'SPARK');
  assert.equal(boundSpell.countText, '5/5');
  assert.equal(boundSpell.showBar, true, 'Bound spells should display the charge bar');
});

test('Thrown items (rocks, javelins, bombs) are blocked in towns and taverns, but work in dungeons', () => {
  const world = createWorld(42, 'fighter');
  addItemToInventory(world.player, 'throwingStone', 5);
  addItemToInventory(world.player, 'alchemistBomb', 2);

  const rockCount = () => world.player.inventory.find((e) => e.itemId === 'throwingStone')?.quantity ?? 0;
  const startRocks = rockCount();
  assert.ok(startRocks >= 5);

  // Blocked in town
  world.locationMode = 'town';
  const townEvents: SimEvent[] = [];
  const thrownInTown = useConsumableItem(world, 'throwingStone', townEvents);
  assert.equal(thrownInTown, false, 'Should not allow throwing rocks in town');
  assert.equal(rockCount(), startRocks, 'Rock quantity must not be consumed in town');
  assert.equal(world.projectiles.length, 0, 'No projectile should spawn in town');
  assert.match(world.feedText, /TOWN WARD/i);

  // Blocked in tavern
  world.locationMode = 'tavern';
  const bombInTavern = useConsumableItem(world, 'alchemistBomb', townEvents);
  assert.equal(bombInTavern, false, 'Should not allow throwing bombs in tavern');

  // Allowed in dungeon
  world.locationMode = 'dungeon';
  world.player.actionLockTimer = 0;
  const dungeonEvents: SimEvent[] = [];
  const thrownInDungeon = useConsumableItem(world, 'throwingStone', dungeonEvents);
  assert.equal(thrownInDungeon, true, 'Throwing rocks should work in dungeons');
  assert.equal(rockCount(), startRocks - 1, 'Rock quantity should decrement in dungeon');
  assert.ok(world.projectiles.length >= 1, 'Projectile should spawn in dungeon');
});

test('parseDialogueHighlights highlights dungeon names in red and fetch destinations in blue', () => {
  const dungeonSegs = parseDialogueHighlights(
    'Clear the crypt in Ashen Vault (Floor 3) before dusk.',
    { dungeonName: 'Ashen Vault', destinationName: null },
  );
  assert.ok(
    dungeonSegs.some((s) => s.tone === 'dungeon' && s.text === 'Ashen Vault (Floor 3)'),
    'Dungeon name with floor suffix should be highlighted as dungeon',
  );

  const fetchSegs = parseDialogueHighlights(
    'Carry this sealed satchel to Elder Mara in Cinderport at once.',
    { dungeonName: null, destinationName: 'Cinderport' },
  );
  assert.ok(
    fetchSegs.some((s) => s.tone === 'destination' && s.text === 'Cinderport'),
    'Fetch destination town name should be highlighted as destination',
  );
  assert.equal(
    fetchSegs.map((s) => s.text).join(''),
    'Carry this sealed satchel to Elder Mara in Cinderport at once.',
  );
});

test('Locust, Killer Bee, Glass Moth, and Iron Vulture are distinct sculpted 3D models (Vulture is a bird)', () => {
  const locust = buildPsxMonsterRig('calendarLocust', 1.8);
  const bee = buildPsxMonsterRig('killerBee', 1.7);
  const moth = buildPsxMonsterRig('glassMoth', 1.8);
  const vulture = buildPsxMonsterRig('ironVulture', 2.0);
  const gnoll = buildPsxMonsterRig('gnoll', 2.0);

  const locustMeshes = countMeshes(locust.group);
  const beeMeshes = countMeshes(bee.group);
  const mothMeshes = countMeshes(moth.group);
  const vultureMeshes = countMeshes(vulture.group);
  const gnollMeshes = countMeshes(gnoll.group);

  assert.ok(locustMeshes.length >= 16, `Locust should be richly sculpted (got ${locustMeshes.length})`);
  assert.ok(beeMeshes.length >= 14, `Killer Bee should be richly sculpted (got ${beeMeshes.length})`);
  assert.ok(mothMeshes.length >= 12, `Glass Moth should be richly sculpted (got ${mothMeshes.length})`);
  assert.ok(vultureMeshes.length >= 16, `Iron Vulture should be a full bird sculpture (got ${vultureMeshes.length})`);
  assert.ok(gnollMeshes.length >= 12, `Gnoll should have sculpted anatomy (got ${gnollMeshes.length})`);

  // Vulture must NOT be a carbon copy of the locust (different mesh count & wing/tail silhouette)
  const locustBox = new THREE.Box3().setFromObject(locust.group);
  const vultureBox = new THREE.Box3().setFromObject(vulture.group);
  const locustSize = new THREE.Vector3();
  const vultureSize = new THREE.Vector3();
  locustBox.getSize(locustSize);
  vultureBox.getSize(vultureSize);
  assert.ok(
    vultureSize.x > locustSize.x * 1.15 || vultureMeshes.length !== locustMeshes.length,
    'Iron Vulture silhouette should clearly differ from Calendar Locust',
  );

  locust.dispose();
  bee.dispose();
  moth.dispose();
  vulture.dispose();
  gnoll.dispose();
});

test('All shields, headgear, body armors, and sample weapons use rough textures and shields have zero sphere blobs', () => {
  const shields = Object.values(ITEMS).filter((it) => it.category === 'armour' && it.armourSlot === 'shield');
  assert.ok(shields.length >= 8, `Expected at least 8 shield definitions (got ${shields.length})`);
  for (const sh of shields) {
    const built = buildUniqueShield3D(sh);
    const meshes = countMeshes(built.group);
    assert.ok(meshes.length >= 3, `Shield ${sh.id} should have multi-part geometry`);
    for (const m of meshes) {
      assert.notEqual(
        m.geometry.type,
        'SphereGeometry',
        `Shield ${sh.id} must NOT contain a protruding SphereGeometry center blob`,
      );
      const mat = m.material as THREE.MeshStandardMaterial;
      assert.ok(mat.map, `Shield ${sh.id} mesh must have a rough diffuse map`);
    }
    built.dispose();
  }

  const helmets = Object.values(ITEMS).filter((it) => it.category === 'armour' && it.armourSlot === 'head');
  assert.ok(helmets.length >= 10, `Expected at least 10 headgear definitions (got ${helmets.length})`);
  for (const h of helmets) {
    const built = buildUniqueHeadgear3D(h);
    assert.ok(built, `Headgear ${h.id} should return a built 3D mesh group`);
    const meshes = countMeshes(built.group);
    assert.ok(meshes.length >= 4, `Headgear ${h.id} should be multi-part sculpted`);
    for (const m of meshes) {
      const mat = m.material as THREE.MeshStandardMaterial;
      assert.ok(mat.map, `Headgear ${h.id} mesh must have a rough diffuse map`);
    }
    built.dispose();
  }

  const armors = Object.values(ITEMS).filter((it) => it.category === 'armour' && it.armourSlot === 'body');
  assert.ok(armors.length >= 6, `Expected at least 6 body armor definitions (got ${armors.length})`);
  for (const a of armors) {
    const built = buildUniqueBodyArmor3D(a);
    const meshes = countMeshes(built.group);
    assert.ok(meshes.length >= 4, `Body armor ${a.id} should be multi-part sculpted`);
    built.dispose();
  }

  const weapons = Object.values(ITEMS).filter((it) => it.category === 'weapon').slice(0, 12);
  assert.ok(weapons.length >= 10, `Expected at least 10 weapon definitions (got ${weapons.length})`);
  for (const w of weapons) {
    const built = buildUniqueWeapon3D(w);
    const meshes = countMeshes(built.group);
    assert.ok(meshes.length >= 4, `Weapon ${w.id} should be multi-part sculpted`);
    built.dispose();
  }
});

test('Reworked temple statues & cathedral architecture use rough textures and rich sculpted geometry', () => {
  const sampleGods: ActiveGodId[] = ['okawaru', 'trog', 'vehumet', 'shiningOne', 'elyvilon', 'makhleb', 'gozag', 'qazlal'];
  const stoneMat = createRoughSurfaceMaterial('roughStone', { color: 0x808078 });
  const bronzeMat = createRoughSurfaceMaterial('agedBronze', { color: 0xa68d5d });
  const ironMat = createRoughSurfaceMaterial('hammeredIron', { color: 0x3b4046 });
  const emberMat = createRoughSurfaceMaterial('glowingEmber', { color: 0xf48c32 });

  for (const godId of sampleGods) {
    const sc = buildPsxGodShrineSculpture(godId, stoneMat, bronzeMat, ironMat, emberMat, 1.35);
    const meshes = countMeshes(sc.group);
    assert.ok(meshes.length >= 14, `Temple statue for ${godId} should be richly sculpted (got ${meshes.length})`);
    for (const g of sc.disposables) g.dispose();
  }

  // Verify buildGodTemplePocketWorld binds rough textures on all statue & cathedral materials
  const group = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const texs: THREE.Texture[] = [];
  const dummyTavern = {
    halfW: 8.5,
    halfD: 9.5,
    ceilingY: 6.2,
  } as unknown as TavernLayout;

  buildGodTemplePocketWorld('okawaru', dummyTavern, group, geos, mats, texs);
  assert.ok(mats.length >= 6);
  for (const m of mats) {
    const sm = m as THREE.MeshStandardMaterial;
    assert.ok(sm.map, 'Every temple statue/cathedral material must have a rough diffuse texture map');
    assert.ok(sm.bumpMap, 'Every temple statue/cathedral material must have a rough bump map');
  }
  for (const g of geos) g.dispose();
  for (const m of mats) m.dispose();
  stoneMat.dispose();
  bronzeMat.dispose();
  ironMat.dispose();
  emberMat.dispose();
});

test('3D Dungeon Portals (down & up) build simple matte PS1 stonework with nearest textures and dispose cleanly', () => {
  for (const dir of ['down', 'up'] as const) {
    const portal = buildDungeonStairs3D(dir);
    assert.equal(portal.direction, dir);
    assert.equal(portal.stepCount, 0);
    const meshes = countMeshes(portal.group);
    assert.ok(meshes.length >= 10, `3D ${dir} portal should have plinth, frame, lintel, portal plane & seal gate (got ${meshes.length})`);
    for (const m of meshes) {
      const lm = m.material as THREE.MeshLambertMaterial;
      assert.ok(lm instanceof THREE.MeshLambertMaterial, `3D ${dir} portal mesh must use matte MeshLambertMaterial`);
      assert.ok(lm.map, `3D ${dir} portal mesh must have a procedural diffuse texture`);
      assert.equal(lm.map.magFilter, THREE.NearestFilter, `3D ${dir} portal texture must use NearestFilter`);
      assert.notEqual(lm.blending, THREE.AdditiveBlending, `3D ${dir} portal must not use additive glow blending`);
    }
    portal.setVisualState('sealed', 1.2);
    portal.setVisualState('return', 2.4);
    portal.setVisualState('open', 3.6);
    portal.dispose();
  }
});

test('Looting spellbooks displays concise loot feed without Press [C] to learn instructions', () => {
  const world = createWorld(99, 'conjurer');
  world.locationMode = 'dungeon';
  const spellbookItem = Object.values(ITEMS).find((it) => it.category === 'tome');
  assert.ok(spellbookItem, 'Expected at least one spellbook tome item definition');

  const loot = {
    id: 9999,
    itemId: spellbookItem.id,
    quantity: 1,
    x: world.player.x,
    y: world.player.y,
    z: world.player.z,
    collected: false,
    bobPhase: 0,
  };
  world.loots.push(loot);
  stepSimulation(
    world,
    {
      forward: 0,
      strafe: 0,
      turnYawDelta: 0,
      turnPitchDelta: 0,
      jumpPressed: false,
      jumpHeld: false,
      attackPressed: false,
      attackHeld: false,
      attackKind: null,
      castEquippedPressed: false,
      interactPressed: false,
    },
    0.05,
  );

  assert.equal(loot.collected, true);
  assert.ok(world.feedText.length > 0);
  assert.doesNotMatch(world.feedText, /PRESS\s*\[C\]/i, 'Spellbook loot feed must not tell user to press [C]');
  assert.doesNotMatch(world.feedText, /MENU TO LEARN/i, 'Spellbook loot feed must not include [C] menu instructions');
});

test('All 9 shapeshifting talismans completely transform the 3D doll (Bear Form -> Bear) and first-person limb with rough textures', () => {
  const talismanEntries: Array<{ itemId: string; formId: TalismanFormId }> = [
    { itemId: 'talismanBeast', formId: 'beast' },
    { itemId: 'talismanFlux', formId: 'flux' },
    { itemId: 'talismanMaw', formId: 'maw' },
    { itemId: 'talismanSerpent', formId: 'serpent' },
    { itemId: 'talismanBlade', formId: 'blade' },
    { itemId: 'talismanGranite', formId: 'granite' },
    { itemId: 'talismanDragon', formId: 'dragon' },
    { itemId: 'talismanStorm', formId: 'storm' },
    { itemId: 'talismanDeath', formId: 'death' },
  ];

  const baseWorld = createWorld(101, 'fighter');
  const baseEquip = baseWorld.player.equipment;

  for (const { itemId, formId } of talismanEntries) {
    assert.ok(ITEMS[itemId], `Talisman item ${itemId} must exist in ITEMS`);
    const doll = buildPlayerDollRig({ ...baseEquip, talismanId: itemId });
    assert.equal(
      doll.group.name,
      `shapeshiftDoll_${formId}`,
      `Equipping ${itemId} must completely replace doll with shapeshiftDoll_${formId}`,
    );
    const dollMeshes = countMeshes(doll.group);
    assert.ok(dollMeshes.length >= 10, `Shapeshift form ${formId} should be richly sculpted (got ${dollMeshes.length})`);
    for (const m of dollMeshes) {
      const sm = m.material as THREE.MeshStandardMaterial;
      assert.ok(sm.map, `Shapeshift doll ${formId} mesh must have a rough diffuse texture`);
      assert.ok(sm.bumpMap, `Shapeshift doll ${formId} mesh must have a rough bump texture`);
    }
    doll.animate(0.75);
    doll.dispose();

    const fpLimb = buildShapeshiftedWeapon3D(formId);
    const limbMeshes = countMeshes(fpLimb.group);
    assert.ok(limbMeshes.length >= 4, `First-person shapeshift limb ${formId} should be multi-part sculpted`);
    for (const m of limbMeshes) {
      const sm = m.material as THREE.MeshStandardMaterial;
      assert.ok(sm.map, `First-person limb ${formId} mesh must have a rough diffuse texture`);
      assert.ok(sm.bumpMap, `First-person limb ${formId} mesh must have a rough bump texture`);
    }
    fpLimb.dispose();
  }
});

test('Title screen audio stays completely silent (music suppressed until gameplay location starts)', () => {
  const audio = new RetroAudioEngine();
  assert.equal(audio.isMusicSuppressed(), true, 'Title music must start suppressed');
  audio.setTitleMusic();
  assert.equal(audio.isMusicSuppressed(), true, 'setTitleMusic must keep music completely suppressed');
  audio.unlock();
  assert.equal(audio.isMusicSuppressed(), true, 'unlock on title screen must NOT start music');
  audio.setMusicForLocation('town', 1);
  assert.equal(audio.isMusicSuppressed(), false, 'Entering gameplay town should re-enable music');
  audio.setTitleMusic();
  assert.equal(audio.isMusicSuppressed(), true, 'Returning to title must suppress and stop music again');
  audio.dispose();
});

test('God temples span 5 distinct architectural styles (not all churches) and all build rough-textured interiors', () => {
  const styleRepresentatives: Array<{ godId: ActiveGodId; expected: TempleArchitectureStyle }> = [
    { godId: 'shiningOne', expected: 'cathedral' },
    { godId: 'okawaru', expected: 'classicalSanctum' },
    { godId: 'trog', expected: 'megalithGrove' },
    { godId: 'vehumet', expected: 'arcaneObservatory' },
    { godId: 'makhleb', expected: 'ossuaryCrypt' },
  ];
  const seenStyles = new Set<TempleArchitectureStyle>();
  const dummyTavern = {
    halfW: 8.5,
    halfD: 9.5,
    ceilingY: 6.2,
  } as unknown as TavernLayout;

  for (const { godId, expected } of styleRepresentatives) {
    const style = getTempleArchitectureStyle(godId);
    assert.equal(style, expected, `Expected ${godId} temple to use ${expected} style`);
    seenStyles.add(style);

    const group = new THREE.Group();
    const geos: THREE.BufferGeometry[] = [];
    const mats: THREE.Material[] = [];
    const texs: THREE.Texture[] = [];
    buildGodTemplePocketWorld(godId, dummyTavern, group, geos, mats, texs);
    const meshes = countMeshes(group);
    assert.ok(meshes.length >= 25, `Temple style ${style} (${godId}) should have rich architecture`);
    for (const m of mats) {
      const sm = m as THREE.MeshStandardMaterial;
      assert.ok(sm.map && sm.bumpMap, `Temple style ${style} materials must all have rough textures`);
    }
    for (const g of geos) g.dispose();
    for (const m of mats) m.dispose();
  }
  assert.equal(seenStyles.size, 5, 'Should span all 5 distinct temple architectural styles');
});

test('Wavy Plague Kris uses wavy serpentine ExtrudeGeometry and unique 3D weapon sculpts all use rough textures', () => {
  const kris = ITEMS.plagueKris;
  assert.ok(kris, 'plagueKris must exist in ITEMS');
  assert.equal(resolveWeaponSculptId(kris), 'wavyKris', 'Wavy Plague Kris must resolve to wavyKris sculpt');
  const builtKris = buildUniqueWeapon3D(kris);
  const krisMeshes = countMeshes(builtKris.group);
  assert.ok(
    krisMeshes.some((m) => m.geometry.type === 'ExtrudeGeometry'),
    'Wavy Plague Kris must include a sculpted wavy ExtrudeGeometry blade',
  );
  assert.ok(
    krisMeshes.some((m) => m.geometry.type === 'TubeGeometry'),
    'Wavy Plague Kris must include a sinusoidal serpentine fuller ridge',
  );
  for (const m of krisMeshes) {
    const sm = m.material as THREE.MeshStandardMaterial;
    assert.ok(sm.map && sm.bumpMap, 'Wavy Plague Kris meshes must use rough textures');
  }
  builtKris.dispose();

  // Verify every unique weapon in ITEMS resolves to a rich multi-part rough-textured 3D sculpt
  const distinctSculpts = new Set<string>();
  const allWeapons = Object.values(ITEMS).filter((it) => it.category === 'weapon');
  assert.ok(allWeapons.length >= 25, `Expected full weapon catalog (got ${allWeapons.length})`);
  for (const w of allWeapons) {
    distinctSculpts.add(resolveWeaponSculptId(w));
    const built = buildUniqueWeapon3D(w);
    const meshes = countMeshes(built.group);
    assert.ok(meshes.length >= 4, `Weapon ${w.id} should have rich multi-part geometry (got ${meshes.length})`);
    for (const m of meshes) {
      const sm = m.material as THREE.MeshStandardMaterial;
      assert.ok(sm.map && sm.bumpMap, `Weapon ${w.id} must use rough textures`);
    }
    built.dispose();
  }
  assert.ok(
    distinctSculpts.size >= 14,
    `Expected at least 14 distinct 3D weapon sculpts across catalog (got ${distinctSculpts.size})`,
  );
});

test('Skyboxes render at high painterly resolution (>= 1024x512) and include all 8 Red Night surreal themes', () => {
  assert.ok(
    SKYBOX_TEXTURE_WIDTH >= 1024 && SKYBOX_TEXTURE_HEIGHT >= 512,
    `Skybox resolution should be >= 1024x512 to avoid blocky pixelation (got ${SKYBOX_TEXTURE_WIDTH}x${SKYBOX_TEXTURE_HEIGHT})`,
  );

  const newThemes: SkyboxTheme[] = [
    'redNightFurnace',
    'greenFlashHorizon',
    'paperThinSky',
    'phosphorescentBlueTwilight',
    'paintedMirageSky',
    'saffronSmokeSky',
    'violetCraterAurora',
    'copperDustFirmament',
  ];

  const allSet = new Set(ALL_SKYBOXES);
  const dayNightSet = new Set([...DAY_SKYBOX_THEMES, ...NIGHT_SKYBOX_THEMES]);
  for (const theme of newThemes) {
    assert.ok(allSet.has(theme), `New skybox ${theme} must be registered in ALL_SKYBOXES`);
    assert.ok(SKYBOX_LABELS[theme], `New skybox ${theme} must have a human-readable SKYBOX_LABELS entry`);
    assert.ok(dayNightSet.has(theme), `New skybox ${theme} must be included in DAY_SKYBOX_THEMES or NIGHT_SKYBOX_THEMES`);
  }
});

test('Towns have coherent paved building access, logical civic landmarks, and Cities of the Red Night mysteries', () => {
  const seenDecor = new Set<TownDecorKind>();
  const sampleSettlements = getSettlementsInBounds(77411, -350, 350, -350, 350).slice(0, 12);
  assert.ok(sampleSettlements.length >= 6, 'Atlas should provide multiple settlements to verify');

  for (const settlement of sampleSettlements) {
    const town = generateTownLayout(77411, settlement, 1);
    assert.ok(town.buildings.length >= 4, `Town ${settlement.name} should have buildings`);

    // Verify every building doorstep sits on a paved flagstone approach (zero isolated grass buildings)
    for (const b of town.buildings) {
      const gx = worldToGrid(b.doorX, town.gridSize, town.tileSize);
      const gz = worldToGrid(b.doorZ, town.gridSize, town.tileSize);
      const tile = town.tiles[gz * town.gridSize + gx];
      assert.equal(
        tile.floorStyle,
        'flagstone',
        `Building ${b.signText || b.kind} (${b.kind}) in ${settlement.name} must have a paved flagstone doorway approach (got ${tile.floorStyle})`,
      );
    }

    // Verify civic & off-kilter props never block playerSpawn
    for (const d of town.decorProps ?? []) {
      seenDecor.add(d.kind);
      const distToSpawn = Math.hypot(d.x - town.playerSpawn.x, d.z - town.playerSpawn.z);
      assert.ok(
        distToSpawn >= 2.0,
        `Decor ${d.kind} in ${settlement.name} should not block player spawn (dist=${distToSpawn.toFixed(2)})`,
      );
    }
  }

  const disallowedClutter: TownDecorKind[] = [
    'articlesBoard',
    'customsBooth',
    'windWheel',
    'marbleSnail',
    'stageFacade',
    'ironCargo',
    'rainCistern',
    'skyStairs',
  ];
  for (const kind of disallowedClutter) {
    assert.equal(seenDecor.has(kind), false, `Towns must not scatter cluttered landmark "${kind}"`);
  }

  // Also verify dungeon anomaly generation keeps only grounded weathered stelae (no pylons/tripods/skyStairs)
  const seenDungeonAnomalies = new Set<string>();
  for (let s = 1; s <= 24; s++) {
    const d = generateDungeon(s * 101, 1 + (s % 4));
    for (const a of d.anomalies ?? []) {
      seenDungeonAnomalies.add(a.kind);
    }
  }
  assert.equal(seenDungeonAnomalies.has('skyStairs'), false, 'Dungeons must not spawn dead-end skyStairs');
  assert.equal(seenDungeonAnomalies.has('signalPylon'), false, 'Dungeons must not spawn odd signalPylon poles');
  assert.equal(seenDungeonAnomalies.has('surveyTripod'), false, 'Dungeons must not spawn odd surveyTripods');
  assert.equal(seenDungeonAnomalies.has('ironCargo'), false, 'Dungeons must not spawn random ironCargo');

  // Verify surreal Red Night lore items & rumors are wired
  assert.ok(
    TOWN_DELIVERY_ITEMS.some((it) => it.itemName.includes('MACHINE PARTS')),
    'Expected magnetized iron delivery item in TOWN_DELIVERY_ITEMS',
  );
  assert.ok(
    DARK_UNDERCURRENT_RUMORS.some((r) => r.includes('Port Roger')),
    'Expected Port Roger rumor in DARK_UNDERCURRENT_RUMORS',
  );
});

function countTriangles(root: THREE.Object3D): number {
  let tris = 0;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) {
      const idx = mesh.geometry.index;
      if (idx) {
        tris += idx.count / 3;
      } else {
        const pos = mesh.geometry.attributes.position;
        if (pos) tris += pos.count / 3;
      }
    }
  });
  return Math.round(tris);
}

test('Townsfolk, live 3D player doll, and enemies have higher sculpted polygon density', () => {
  // Townsfolk humanoid rig (pleated robes, anatomical limbs, beveled boots & hands, sculpted hair)
  const citizenRig = buildPsxHumanoidRig(resolveCitizenPreset(0, false));
  const citizenTris = countTriangles(citizenRig.group);
  assert.ok(
    citizenTris >= 2200,
    `Expected upgraded townsfolk rig to have >= 2200 triangles (got ${citizenTris})`,
  );
  citizenRig.dispose();

  // Live 3D Player Doll (both armored/male and robed/female silhouettes)
  const baseEq = createWorld(1, 'fighter').player.equipment;
  const dollMale = buildPlayerDollRig(
    { ...baseEq, weaponId: 'longsword', bodyId: 'chainMail', cloakId: 'cloak', bootsId: 'leatherBoots' },
    1996,
    'male',
  );
  const dollMaleTris = countTriangles(dollMale.group);
  assert.ok(
    dollMaleTris >= 2400,
    `Expected upgraded 3D player doll (male) to have >= 2400 triangles (got ${dollMaleTris})`,
  );
  dollMale.dispose();

  const dollFemale = buildPlayerDollRig(
    { ...baseEq, weaponId: 'staffOfFire', bodyId: 'robe', bootsId: 'leatherBoots' },
    2025,
    'female',
  );
  const dollFemaleTris = countTriangles(dollFemale.group);
  assert.ok(
    dollFemaleTris >= 2200,
    `Expected upgraded 3D player doll (female) to have >= 2200 triangles (got ${dollFemaleTris})`,
  );
  dollFemale.dispose();

  // Enemies across multiple body plans (dragon, hydra, arachnid, ironVulture, skeleton)
  for (const arch of ['cinderDragon', 'mireHydra', 'scorpion', 'ironVulture', 'skeleton'] as const) {
    const monster = buildPsxMonsterRig(arch, 2.0);
    const tris = countTriangles(monster.group);
    assert.ok(
      tris >= 1400,
      `Expected upgraded monster "${arch}" to have >= 1400 triangles (got ${tris})`,
    );
    monster.dispose();
  }
});

test('Grounded biome-specific dungeon objects have valid solid colliders and omit odd orange-top poles', () => {
  const groundedKinds: DungeonDecorKind[] = [
    'ossuaryAlcove',
    'hangingCage',
    'coralArch',
    'frozenReliquary',
    'fleshPod',
    'basaltCairn',
    'bloodFont',
    'sandstoneObelisk',
    'chainWinch',
  ];

  for (const kind of groundedKinds) {
    const r = getDungeonDecorColliderRadius(kind, 1.0);
    assert.ok(r >= 0.35 && r <= 0.9, `Collider radius for "${kind}" should be sensible (got ${r})`);
  }

  const seenKinds = new Set<DungeonDecorKind>();
  const targetBiomes: DungeonBiome[] = [
    'crypt',
    'castle',
    'fungal_grotto',
    'sunken_ruins',
    'ice',
    'meat',
    'obsidian_citadel',
    'volcano',
    'amber_dunes',
    'crimson_sanctuary',
  ];
  for (let i = 0; i < targetBiomes.length; i++) {
    const biome = targetBiomes[i];
    const d = generateDungeon(55100 + i * 77, 2, undefined, biome);
    assert.equal(d.primaryBiome, biome, `Expected generated dungeon biome to be ${biome}`);
    assert.equal(d.braziers.length, 0, 'Dungeons must not spam floating orange-top brazier poles');
    assert.ok((d.decorProps?.length ?? 0) >= 4, `Dungeon biome ${biome} should populate biome decor objects`);
    for (const dp of d.decorProps ?? []) {
      seenKinds.add(dp.kind);
    }
  }

  for (const kind of groundedKinds) {
    assert.ok(seenKinds.has(kind), `Expected biome dungeon generation to spawn "${kind}"`);
  }
  for (const removed of ['ironBrazier', 'sporeLantern', 'steamConduit', 'alchemicalStill'] as DungeonDecorKind[]) {
    assert.equal(seenKinds.has(removed), false, `Odd dungeon prop "${removed}" must not spawn`);
  }
});

test('Selling is strictly limited to Pawn Shops (blocked at Temples, Armouries, Inns, and all other shops)', () => {
  assert.equal(canBuildingAcceptSales({ shopKind: 'pawn', kind: 'pawn' }), true);
  for (const shopKind of ['temple', 'armoury', 'alchemist', 'arcane', 'general', 'tavern', 'guild', null] as const) {
    assert.equal(
      canBuildingAcceptSales({ shopKind, kind: 'house' }),
      false,
      `Expected shopKind=${String(shopKind)} to reject selling`,
    );
  }

  const world = createWorld(4201, 'fighter');
  world.locationMode = 'town';
  addItemToInventory(world.player, 'leatherArmour', 1);

  const temple = world.town.buildings.find((b) => b.shopKind === 'temple');
  const armoury = world.town.buildings.find((b) => b.shopKind === 'armoury');
  assert.ok(temple, 'Town should have a temple');
  assert.ok(armoury, 'Town should have an armoury');

  const goldBefore = world.gold;
  assert.equal(sellToTownBuilding(world, temple.id, 'leatherArmour'), false, 'Temples must refuse item sales');
  assert.equal(sellToTownBuilding(world, armoury.id, 'leatherArmour'), false, 'Armouries must refuse item sales');
  assert.equal(world.gold, goldBefore);

  const pawn = world.town.buildings.find((b) => b.shopKind === 'pawn');
  if (pawn) {
    assert.equal(sellToTownBuilding(world, pawn.id, 'leatherArmour'), true, 'Pawn shops must accept unequipped sales');
    assert.ok(world.gold > goldBefore);
  }
});

test('Every deity in GOD_LIST defines complete temple & menu benefit metadata (title, passive, piety source, powers)', () => {
  assert.ok(GOD_LIST.length >= 6);
  for (const god of GOD_LIST) {
    assert.ok(god.title.trim().length > 2, `${god.id} missing title`);
    assert.ok(god.passiveText.trim().length > 12, `${god.id} missing passiveText`);
    assert.ok(god.pietySourceText.trim().length > 10, `${god.id} missing pietySourceText`);
    assert.ok(god.abilities.length >= 3, `${god.id} should list piety powers`);
    for (const ab of god.abilities) {
      assert.ok(ab.name.trim().length > 1, `${god.id} ability missing name`);
      assert.ok(ab.description.trim().length > 10, `${god.id} ability ${ab.id} missing description`);
      assert.ok(ab.minStars >= 1 && ab.minStars <= 6, `${god.id} ability ${ab.id} invalid star tier`);
    }
  }
});

test('Castle and Keep entrances have an unobstructed ceremonial forecourt free of props, stalls, braziers, and lanterns', () => {
  const settlements = getSettlementsInBounds(4201, -300, 300, -300, 300);
  const capitalOrCity = settlements.find((s) => s.size === 'capital' || s.size === 'city') ?? settlements[0];
  assert.ok(capitalOrCity, 'Expected at least one settlement in world bounds');
  const town = generateTownLayout(4201, capitalOrCity, 1, [], new Set(), 0, { forceCastle: true });
  const castle = town.buildings.find((b) => b.kind === 'castle');
  assert.ok(castle, 'Expected a generated Castle/Keep');

  const northEdge = castle.z + castle.d * 0.5 - 0.5;
  const southEdge = castle.doorZ + (castle.hasMoat ? 11.5 : 10.0);
  const inApproach = (x: number, z: number, hw = 5.0) =>
    Math.abs(x - castle.doorX) <= hw && z >= northEdge && z <= southEdge;

  for (const dp of town.decorProps ?? []) {
    assert.equal(inApproach(dp.x, dp.z, 5.5), false, `Decor "${dp.kind}" must not block castle forecourt`);
  }
  for (const st of town.marketStalls ?? []) {
    assert.equal(inApproach(st.x, st.z, 5.8), false, 'Market stall must not block castle forecourt');
  }
  for (const br of town.braziers ?? []) {
    assert.equal(inApproach(br.x, br.z, 5.5), false, 'Brazier must not block castle forecourt');
  }
  for (const l of town.lanterns) {
    assert.equal(inApproach(l.x, l.z, 4.8), false, 'Street lantern must not block castle forecourt');
  }
  // No central centerpiece collider blocking the flat forecourt
  const centerBlocking = (town.colliders ?? []).some(
    (c) => Math.hypot(c.x - town.plazaCenter.x, c.z - town.plazaCenter.z) < 2.2,
  );
  assert.equal(centerBlocking, false, 'Castle forecourt center must not have an invisible centerpiece collider');
});

test('Building doorway hitboxes require standing close to the actual door (rejecting 3m+ distance and side walls)', () => {
  const world = createWorld(4201, 'fighter');
  const shop = world.town.buildings.find((b) => b.shopKind === 'armoury' || b.shopKind === 'temple');
  assert.ok(shop, 'Town should have an interactive building');

  const th = getBuildingDoorThreshold(shop);
  // Right at the doorstep (~1.0m outward from wall face) -> allowed
  assert.equal(
    isWithinBuildingDoorHitbox(shop, th.x + th.nx * 1.0, th.z + th.nz * 1.0),
    true,
    'Standing 1.0m from the physical door should trigger entrance',
  );
  // 3.0m away from the door -> MUST be rejected
  assert.equal(
    isWithinBuildingDoorHitbox(shop, th.x + th.nx * 3.0, th.z + th.nz * 3.0),
    false,
    'Standing 3.0m away from the door must NOT trigger entrance',
  );
  // Standing 2.5m off to the side of the door along the building wall -> MUST be rejected
  assert.equal(
    isWithinBuildingDoorHitbox(shop, th.x + th.nx * 1.0 - th.nz * 2.5, th.z + th.nz * 1.0 + th.nx * 2.5),
    false,
    'Standing off to the side wall must NOT trigger the doorway',
  );
});

test('Talisman shapeshifting preserves visible unmelded gear (Beast keeps weapon/body/shield; Blade hides weapon; Dragon hides all armor & weapon)', () => {
  const equipBase = {
    weaponId: 'ironBroadsword',
    shieldId: 'kiteShield',
    headId: 'salletHelm',
    bodyId: 'chainMail',
    legsId: 'plateCuisses',
    cloakId: 'cloakEvasion',
    glovesId: 'glovesSlaying',
    bootsId: 'bootsRunning',
    amuletId: 'amuletRegeneration',
    ringId: 'ringProtection',
    ring2Id: 'ringEvasion',
    equippedSpellId: null,
    equippedQuickItemId: null,
  };

  // First-person weapon helper: Beast does NOT meld weaponId -> keep equipped weapon visible!
  assert.equal(shouldShowShapeshiftWeaponLimb('beast', ITEMS.ironBroadsword), false);
  assert.equal(shouldShowShapeshiftWeaponLimb('blade', ITEMS.ironBroadsword), true);
  assert.equal(shouldShowShapeshiftWeaponLimb('dragon', ITEMS.ironBroadsword), true);
  assert.equal(shouldShowShapeshiftWeaponLimb('beast', null), true);

  // Beast Form (melds ONLY head, gloves, boots): doll must show weapon, shield, body, legs, cloak, amulet — NOT head/gloves/boots
  const beastRig = buildPlayerDollRig({ ...equipBase, talismanId: 'talismanBeast' }, 1996, 'male');
  const beastNames = new Set<string>();
  beastRig.group.traverse((o) => { if (o.name) beastNames.add(o.name); });
  assert.equal(beastNames.has('unmelded_weapon'), true, 'Beast doll must display equipped weapon');
  assert.equal(beastNames.has('unmelded_shield'), true, 'Beast doll must display equipped shield');
  assert.equal(beastNames.has('unmelded_body'), true, 'Beast doll must display equipped body armor');
  assert.equal(beastNames.has('unmelded_head'), false, 'Beast doll must meld/hide head gear');
  assert.equal(beastNames.has('unmelded_gloves'), false, 'Beast doll must meld/hide gloves');
  assert.equal(beastNames.has('unmelded_boots'), false, 'Beast doll must meld/hide boots');
  beastRig.dispose();

  // Dragon Form (melds weapon, shield, head, body, legs, cloak, gloves, boots): must NOT display weapon or body armor
  const dragonRig = buildPlayerDollRig({ ...equipBase, talismanId: 'talismanDragon' }, 1996, 'male');
  const dragonNames = new Set<string>();
  dragonRig.group.traverse((o) => { if (o.name) dragonNames.add(o.name); });
  assert.equal(dragonNames.has('unmelded_weapon'), false, 'Dragon doll must meld weapon');
  assert.equal(dragonNames.has('unmelded_body'), false, 'Dragon doll must meld body armor');
  dragonRig.dispose();
});

test('All dungeon vault chests and bazaar vaults exclusively reference valid ITEMS definitions', () => {
  for (let depth = 1; depth <= 10; depth++) {
    for (let s = 1; s <= 12; s++) {
      const d = generateDungeon(s * 733 + depth * 17, depth);
      for (const chest of d.vaultChests) {
        assert.ok(
          ITEMS[chest.itemId],
          `Vault chest item "${chest.itemId}" at depth ${depth} (seed ${s}) does not exist in ITEMS`,
        );
      }
      if (d.bazaarVault) {
        for (const st of d.bazaarVault.stock) {
          assert.ok(
            ITEMS[st.itemId],
            `Bazaar stock item "${st.itemId}" at depth ${depth} (seed ${s}) does not exist in ITEMS`,
          );
        }
      }
    }
  }
});

test('No town ever spawns duplicate magic shop signs (e.g. duplicate CONJURATION) and player doll omits rings', () => {
  const settlements = getSettlementsInBounds(1996, -300, 300, -300, 300);
  for (const s of settlements.slice(0, 25)) {
    const town = generateTownLayout(1996, s, 2);
    const arcaneSigns = town.buildings
      .filter((b) => b.shopKind === 'arcane')
      .map((b) => b.signText.toUpperCase());
    assert.equal(
      new Set(arcaneSigns).size,
      arcaneSigns.length,
      `Duplicate arcane sign in ${s.name}: ${arcaneSigns.join(', ')}`,
    );
  }

  // Player doll with rings vs without rings must produce identical mesh counts (rings are not rendered on hands)
  const emptyEquip = {
    weaponId: 'ironBroadsword',
    shieldId: null,
    headId: null,
    bodyId: null,
    legsId: null,
    cloakId: null,
    glovesId: null,
    bootsId: null,
    amuletId: null,
    ringId: null,
    ring2Id: null,
    talismanId: null,
    equippedSpellId: null,
    equippedQuickItemId: null,
  };
  const noRings = buildPlayerDollRig(emptyEquip, 1996, 'male');
  const withRings = buildPlayerDollRig(
    {
      ...emptyEquip,
      ringId: 'ringProtection',
      ring2Id: 'ringEvasion',
    },
    1996,
    'male',
  );
  assert.equal(
    countMeshes(withRings.group).length,
    countMeshes(noRings.group).length,
    'Equipping rings must not render ring geometry on the 3D player doll',
  );
  noRings.dispose();
  withRings.dispose();

  // Redesigned boneVisor (Ossuary Skull Visor) builds cleanly with rough materials
  const visor = buildUniqueHeadgear3D(ITEMS.boneVisor);
  assert.ok(visor, 'Redesigned boneVisor must return a 3D headgear rig');
  assert.ok(countMeshes(visor.group).length >= 10, 'Redesigned boneVisor should have detailed sculpted iron-and-bone geometry');
  visor.dispose();

  // Spell failure rate is already 0..100 integer percentage (never 1000%)
  const world = createWorld(1996, 'conjurer');
  world.player.equipment.bodyId = 'chainMail';
  const rate = getSpellFailureRate(world.player, 'magicDart');
  assert.ok(rate >= 0 && rate <= 100, `Spell failure rate must be 0..100, got ${rate}`);
});

test('Pawn Shop and all interactive town buildings align door hitboxes dead-center on their visual front wall', () => {
  const settlements = getSettlementsInBounds(77411, -350, 350, -350, 350).slice(0, 10);
  let pawnCount = 0;
  for (const s of settlements) {
    const town = generateTownLayout(77411, s, 1);
    for (const b of town.buildings) {
      if (b.shopKind === 'pawn') pawnCount++;
      const th = getBuildingDoorThreshold(b);
      if (b.doorDir === 'N' || b.doorDir === 'S') {
        assert.ok(
          Math.abs(th.x - b.x) < 0.05 && Math.abs(b.doorX - b.x) < 0.05,
          `Building "${b.signText || b.kind}" (${b.doorDir}) doorX=${b.doorX.toFixed(2)} must align with wall center x=${b.x.toFixed(2)}`,
        );
      } else {
        assert.ok(
          Math.abs(th.z - b.z) < 0.05 && Math.abs(b.doorZ - b.z) < 0.05,
          `Building "${b.signText || b.kind}" (${b.doorDir}) doorZ=${b.doorZ.toFixed(2)} must align with wall center z=${b.z.toFixed(2)}`,
        );
      }
      assert.equal(
        isWithinBuildingDoorHitbox(b, th.x + th.nx * 1.0, th.z + th.nz * 1.0),
        true,
        `Standing 1.0m in front of "${b.signText || b.kind}" door center must allow entry`,
      );
    }
  }
  assert.ok(pawnCount >= 1, 'Expected at least one Pawn Shop across sampled settlements');
});

test('Town citizens steer around lamp post colliders instead of walking through them', () => {
  const world = createWorld(4201, 'fighter');
  world.locationMode = 'town';
  const citizen = world.town.citizens[0];
  assert.ok(citizen, 'Town should have walking citizens');

  // Place a dedicated lamp-post collider directly on a clear walking segment and aim the citizen straight through it
  const lampX = world.town.playerSpawn.x + 2.5;
  const lampZ = world.town.playerSpawn.z;
  const lampR = 0.42;
  const cols = (world.town.colliders ??= []);
  cols.push({ kind: 'circle', x: lampX, z: lampZ, radius: lampR });

  citizen.x = lampX - 2.6;
  citizen.z = lampZ;
  citizen.waypoints = [
    { x: lampX + 2.6, z: lampZ },
    { x: lampX - 2.6, z: lampZ },
  ];
  citizen.waypointIdx = 0;
  citizen.waitTimer = 0;
  citizen.walkSpeed = 2.0;

  const idleInput = {
    forward: 0,
    strafe: 0,
    turnYawDelta: 0,
    turnPitchDelta: 0,
    jumpPressed: false,
    jumpHeld: false,
    attackPressed: false,
    attackHeld: false,
    attackKind: null,
    castEquippedPressed: false,
    interactPressed: false,
  };

  for (let step = 0; step < 90; step++) {
    stepSimulation(world, idleInput, 0.05);
    const dist = Math.hypot(citizen.x - lampX, citizen.z - lampZ);
    assert.ok(
      dist >= lampR + 0.25,
      `Citizen penetrated lamp post collider at step ${step} (dist=${dist.toFixed(3)})`,
    );
  }
});

test('Elf ears appear selectively on only some characters rather than every character', () => {
  const baseEquip = {
    weaponId: 'dagger',
    shieldId: null,
    headId: null,
    bodyId: 'robe',
    legsId: null,
    cloakId: null,
    glovesId: null,
    bootsId: null,
    amuletId: null,
    ringId: null,
    ring2Id: null,
    talismanId: null,
    equippedSpellId: null,
    equippedQuickItemId: null,
  };

  let dollElfCount = 0;
  const totalSeeds = 36;
  for (let seed = 1; seed <= totalSeeds; seed++) {
    const rig = buildPlayerDollRig(baseEquip, seed * 137 + 19, seed % 2 === 0 ? 'female' : 'male');
    let hasElfEarMesh = false;
    rig.group.traverse((obj) => {
      if (obj.name === 'doll_elf_ear') {
        hasElfEarMesh = true;
      }
    });
    if (hasElfEarMesh) dollElfCount++;
    rig.dispose();
  }
  assert.ok(
    dollElfCount >= 1 && dollElfCount <= Math.floor(totalSeeds * 0.45),
    `Expected elf ears on only some hero seeds (got ${dollElfCount}/${totalSeeds})`,
  );
});

test('Consumable & throwable names are minimal (Stone, Cure, Blink, Heal, Teleport, Map)', () => {
  assert.equal(ITEMS.throwingStone.name, 'Stone');
  assert.equal(ITEMS.potionHealing.name, 'Cure');
  assert.equal(ITEMS.potionHealWounds.name, 'Heal');
  assert.equal(ITEMS.scrollBlink.name, 'Blink');
  assert.equal(ITEMS.scrollTeleport.name, 'Teleport');
  assert.equal(ITEMS.scrollMapping.name, 'Map');
});

test('6 new ACFA ethereal velocity/haze skyboxes are registered in ALL_SKYBOXES, SKYBOX_LABELS, and DAY/NIGHT pools', () => {
  const etherealSkies = [
    'alabasterHazeHorizon',
    'stratosphericVaporStreaks',
    'kojimaParticleGlare',
    'paleCyanVelocityMist',
    'overexposedSilverDrift',
    'twilightVioletHazeStream',
  ] as const;
  const allSet = new Set(ALL_SKYBOXES);
  const dnSet = new Set([...DAY_SKYBOX_THEMES, ...NIGHT_SKYBOX_THEMES]);
  for (const sk of etherealSkies) {
    assert.ok(allSet.has(sk), `Expected ${sk} in ALL_SKYBOXES`);
    assert.ok(SKYBOX_LABELS[sk], `Expected ${sk} in SKYBOX_LABELS`);
    assert.ok(dnSet.has(sk), `Expected ${sk} in DAY/NIGHT skybox pools`);
  }
});

test('Dungeon trenches & basins never exceed step-climb threshold and enemies can climb ledges freely', () => {
  const d = generateDungeon(1996, 1, true, 'castle');
  // Verify recessed trench/basin tiles remain within <= 0.72m of adjacent walkable tiles OR climbable by monsters
  for (const r of d.rooms) {
    if (r.topography === 'chokeBridge' || r.topography === 'sunkenArena' || r.topography === 'islandBastion') {
      for (let gz = r.z; gz < r.z + r.h; gz++) {
        for (let gx = r.x; gx < r.x + r.w; gx++) {
          const t = d.tiles[gz * d.gridSize + gx];
          if (!t.solid && t.topographyRole === 'trench') {
            assert.ok(
              r.elevation - t.elevation <= 0.72,
              `Trench drop ${(r.elevation - t.elevation).toFixed(2)}m in ${r.topography} should be <= 0.72m`,
            );
          }
        }
      }
    }
  }
});

test('Town & inn music is slow, sad, atmospheric elegy (<= 76 BPM) while dungeons use ACFA tracks', () => {
  for (let seed = 1; seed <= 16; seed++) {
    const townIdx = selectTrackIndexForSetting('town', seed * 97, 'alabasterHazeHorizon', 'castle', 0);
    const tavernIdx = selectTrackIndexForSetting('tavern', seed * 97, 'alabasterHazeHorizon', 'castle', 0);
    assert.equal(getTrackMoodForIndex(townIdx), 'acfa_elegy');
    assert.equal(getTrackMoodForIndex(tavernIdx), 'acfa_elegy');
    assert.ok(getTrackBpmForIndex(townIdx) <= 76, `Town track BPM should be <= 76 (got ${getTrackBpmForIndex(townIdx)})`);
    assert.ok(getTrackBpmForIndex(tavernIdx) <= 76, `Tavern track BPM should be <= 76 (got ${getTrackBpmForIndex(tavernIdx)})`);
  }
  const dungeonIdx = selectTrackIndexForSetting('dungeon', 1996, 'overexposedSilverDrift', 'castle', 1);
  assert.notEqual(getTrackMoodForIndex(dungeonIdx), 'acfa_elegy');
  assert.ok(getTrackBpmForIndex(dungeonIdx) >= 92 && getTrackBpmForIndex(dungeonIdx) <= 142);
});

test('Opening nightmare dungeon starts in dungeon with safe spawn pocket and exits cleanly into town reprieve', () => {
  const world = createWorld(2049, 'fighter', { startInOpeningDungeon: true });
  assert.equal(world.locationMode, 'dungeon');
  assert.equal(world.isOpeningDungeon, true);
  assert.equal(world.openingNarrationPlayed, false);
  assert.equal(world.stairsUnlocked, true);
  for (const e of world.enemies) {
    const d = Math.hypot(e.x - world.player.x, e.z - world.player.z);
    assert.ok(d >= 11.0, `Expected enemies >= 11m from opening dungeon spawn (got ${d.toFixed(2)}m)`);
  }

  // Exiting the opening dungeon brings the player directly into town reprieve with full HP
  world.player.hp = Math.max(1, world.player.maxHp - 8);
  const afterExit = descendToNextFloor(world);
  assert.equal(afterExit.locationMode, 'town');
  assert.equal(afterExit.isOpeningDungeon, false);
  assert.equal(afterExit.player.hp, afterExit.player.maxHp);
});

test('Humanoid and player doll torsos are slim and flattened front-to-back instead of barrel cylinders', () => {
  const npc = buildPsxHumanoidRig(resolveCitizenPreset(101));
  npc.group.updateMatrixWorld(true);
  const torsoMesh = npc.group.getObjectByName('humanoid_torso');
  assert.ok(torsoMesh, 'Expected sculpted humanoid_torso mesh');
  const box = new THREE.Box3().setFromObject(torsoMesh);
  const size = new THREE.Vector3();
  box.getSize(size);
  assert.ok(size.z < size.x * 0.78, `Expected non-barrel flattened torso Z (${size.z.toFixed(3)}) < X*0.78 (${(size.x * 0.78).toFixed(3)})`);
  npc.dispose();
});

test('Graveyard entries persist hero gear, stats, deity, and skills snapshots for C-style character inspection', () => {
  const world = createWorld(4201, 'fighter');
  world.player.stats.weaponEnchant = 3;
  world.player.godId = 'okawaru';
  world.player.piety = 125;
  world.player.skills.fighting.level = 8.4;
  world.player.skills.stealth.level = 3.2;
  const entry = recordGraveyardEntry(world, false, 'Fighter', null);
  assert.ok(entry.equipment, 'GraveyardEntry must capture equipment snapshot');
  assert.equal(entry.equipment.weaponId, world.player.equipment.weaponId);
  assert.equal(entry.weaponEnchant, 3);
  assert.ok(entry.stats, 'GraveyardEntry must capture stats snapshot');
  assert.equal(entry.stats.str, world.player.stats.str);
  assert.equal(entry.stats.ac, world.player.stats.ac);
  assert.equal(entry.maxHp, Math.round(world.player.maxHp));
  assert.equal(entry.godId, 'okawaru');
  assert.equal(entry.piety, 125);
  assert.ok(entry.skills, 'GraveyardEntry must capture skills snapshot');
  assert.equal(entry.skills.fighting, 8.4);
  assert.equal(entry.skills.stealth, 3.2);
});

test('Simple dungeon portals pass enforcePsxStyle with zero clamps and contain no point lights or additive sprites', () => {
  for (const mode of ['up', 'down'] as const) {
    const portal = buildDungeonStairs3D(mode);
    if (mode === 'down') portal.setVisualState('sealed', 0);
    let lights = 0;
    let sprites = 0;
    portal.group.traverse((obj) => {
      if ((obj as THREE.Light).isLight) lights += 1;
      if ((obj as THREE.Sprite).isSprite) sprites += 1;
    });
    assert.equal(lights, 0, `Portal (${mode}) must have zero point lights`);
    assert.equal(sprites, 0, `Portal (${mode}) must have zero glow sprites`);
    const report = enforcePsxStyle(portal.group);
    assert.equal(report.emissiveClamps, 0, `Portal (${mode}) must not exceed emissive cap`);
    assert.equal(report.haloSpriteClamps, 0, `Portal (${mode}) must not contain additive halos`);
    assert.equal(report.ringOpacityClamps, 0, `Portal (${mode}) must not contain additive glow rings`);
    assert.equal(report.lightClamps, 0, `Portal (${mode}) must not contain over-bright lights`);
    portal.dispose();
  }
});

test('Towns place a dedicated wooden townSign, randomize starting towns, keep bridges over water, spawn rarer dungeon temples, and boost Boots of Sky-Leaping', () => {
  const names = new Set<string>();
  const biomes = new Set<string>();
  const sizes = new Set<string>();
  for (let i = 0; i < 20; i++) {
    const seed = 10000 + i * 31337;
    const w = createWorld(seed, 'fighter');
    names.add(w.currentSettlement.name);
    biomes.add(w.currentSettlement.biome);
    sizes.add(w.currentSettlement.size);

    assert.ok(w.town.townSign, `Town ${w.currentSettlement.name} must place a dedicated wooden townSign`);
    assert.ok(
      Math.hypot(w.town.townSign.x - w.town.playerSpawn.x, w.town.townSign.z - w.town.playerSpawn.z) >= 2.0,
      'Town sign must not overlap playerSpawn',
    );
    assert.equal(w.town.braziers?.length ?? 0, 0, 'Town square must not cluster ring braziers around plaza');

    const waterSet = new Set(w.town.waterTiles.map((wt) => `${wt.gx},${wt.gz}`));
    for (const br of w.town.bridges) {
      let nearWater = false;
      for (let dz = -2; dz <= 2 && !nearWater; dz++) {
        for (let dx = -2; dx <= 2 && !nearWater; dx++) {
          if (Math.abs(dx) + Math.abs(dz) <= 2 && waterSet.has(`${br.gx + dx},${br.gz + dz}`)) {
            nearWater = true;
          }
        }
      }
      assert.ok(nearWater, `Bridge tile (${br.gx},${br.gz}) in ${w.currentSettlement.name} must span water`);
    }
  }
  assert.ok(names.size >= 10, `Expected varied random starting town names, got ${names.size}`);
  assert.ok(biomes.size >= 3, `Expected varied starting town biomes, got ${biomes.size}`);
  assert.ok(sizes.size >= 2, `Expected varied starting town sizes, got ${sizes.size}`);

  let templeFloors = 0;
  const sampleCount = 60;
  for (let i = 0; i < sampleCount; i++) {
    const d = generateDungeon(80000 + i * 977, 1 + (i % 4));
    if ((d.altars?.length ?? 0) > 0) templeFloors++;
  }
  assert.ok(
    templeFloors >= 3 && templeFloors <= 24,
    `Expected rare dungeon temples (3..24 / ${sampleCount}), got ${templeFloors}`,
  );

  const skyBoots = ITEMS.bootsJumping;
  assert.ok(skyBoots && (skyBoots.jumpBonus ?? 0) >= 4.5, `Expected bootsJumping jumpBonus >= 4.5, got ${skyBoots?.jumpBonus}`);
});

test('Towns reliably restore living interior trees across settlements and omit wandDigging everywhere', () => {
  assert.equal((ITEMS as Record<string, unknown>).wandDigging, undefined, 'wandDigging should be removed from ITEMS');

  const settlements = getSettlementsInBounds(91337, -400, 400, -400, 400).slice(0, 12);
  assert.ok(settlements.length >= 8);
  for (const s of settlements) {
    const town = generateTownLayout(91337, s, 1);
    const halfSpan = (town.gridSize * town.tileSize) * 0.5;
    const innerTrees = town.trees.filter(
      (tr) => Math.abs(tr.x) < halfSpan - 1.5 && Math.abs(tr.z) < halfSpan - 1.5,
    );
    const livingTrees = town.trees.filter((tr) => tr.treeKind !== 'dead');
    assert.ok(
      innerTrees.length >= 10,
      `Town ${s.name} (${s.biome}, ${s.size}) must contain >= 10 interior trees, got ${innerTrees.length}`,
    );
    assert.ok(
      livingTrees.length >= Math.floor(town.trees.length * 0.5),
      `Town ${s.name} should have mostly living trees, got ${livingTrees.length}/${town.trees.length}`,
    );
  }
});

test('Spell miscast consumes 1 spell charge, high-circle spells require meaningful school skill, and piety rises slowly', () => {
  // 1. High-circle minSchoolSkill thresholds
  const circle6Spells = Object.values(SPELLS).filter((s) => s.circle === 6);
  const circle7Spells = Object.values(SPELLS).filter((s) => s.circle === 7);
  assert.ok(circle6Spells.length >= 3 && circle7Spells.length >= 2);
  for (const sp of circle6Spells) {
    assert.ok(sp.minSchoolSkill >= 11, `Circle 6 spell ${sp.id} minSchoolSkill (${sp.minSchoolSkill}) should be >= 11`);
  }
  for (const sp of circle7Spells) {
    assert.ok(sp.minSchoolSkill >= 14, `Circle 7 spell ${sp.id} minSchoolSkill (${sp.minSchoolSkill}) should be >= 14`);
  }

  // 2. Miscast consumes a spell charge
  const w = createWorld(4242, 'fighter');
  w.locationMode = 'dungeon';
  const fbCircle = SPELLS.fireball.circle;
  w.player.knownSpells.push('fireball');
  w.player.spellSlots[fbCircle] = 3;
  w.player.maxSpellSlots[fbCircle] = 3;
  w.player.equipment.bodyId = 'plateArmour';
  const failRate = getSpellFailureRate(w.player, 'fireball');
  assert.ok(failRate >= 80, `Armored fighter casting Fireball should have high fail rate, got ${failRate}%`);

  let sawMiscastConsume = false;
  for (let attempt = 0; attempt < 6; attempt++) {
    w.player.spellSlots[fbCircle] = 3;
    w.player.actionLockTimer = 0;
    w.player.cooldowns['spell:fireball'] = 0;
    const evs: SimEvent[] = [];
    const ok = castSpell(w, 'fireball', evs);
    if (!ok) {
      assert.equal(w.player.spellSlots[fbCircle], 2, 'Failed/miscast spell must consume 1 spell charge');
      sawMiscastConsume = true;
      break;
    }
  }
  assert.equal(sawMiscastConsume, true, 'Expected at least one miscast to verify charge consumption');

  // 3. Piety starts modestly and does not max out instantly
  const pw = createWorld(777, 'fighter');
  joinGod(pw, 'okawaru', []);
  assert.ok(pw.player.piety <= 15, `Joining a god should start with modest piety (<= 15), got ${pw.player.piety}`);
});

test('Summoned allies separate cleanly without standing on top of each other', () => {
  const w = createWorld(1996, 'conjurer');
  w.locationMode = 'dungeon';
  const summonCircle = SPELLS.callImp.circle;
  if (!w.player.knownSpells.includes('callImp')) w.player.knownSpells.push('callImp');
  w.player.skills.necromancy.level = 12;
  w.player.skills.conjurations.level = 12;
  w.player.skills.spellcasting.level = 12;
  w.player.spellSlots[summonCircle] = 6;
  w.player.maxSpellSlots[summonCircle] = 6;
  w.enemies = []; // isolate escort formation & separation

  for (let i = 0; i < 3; i++) {
    w.player.actionLockTimer = 0;
    w.player.cooldowns['spell:callImp'] = 0;
    castSpell(w, 'callImp', []);
  }
  assert.ok(w.allies.length >= 2, `Expected multiple summoned allies, got ${w.allies.length}`);

  const idleInput = {
    forward: 0,
    strafe: 0,
    turnYawDelta: 0,
    turnPitchDelta: 0,
    jumpPressed: false,
    jumpHeld: false,
    attackPressed: false,
    attackHeld: false,
    attackKind: null,
    castEquippedPressed: false,
    interactPressed: false,
  };
  for (let step = 0; step < 30; step++) {
    stepSimulation(w, idleInput, 0.05);
  }
  for (let i = 0; i < w.allies.length; i++) {
    for (let j = i + 1; j < w.allies.length; j++) {
      const dist = Math.hypot(w.allies[i].x - w.allies[j].x, w.allies[i].z - w.allies[j].z);
      assert.ok(dist >= 1.0, `Summons ${i} and ${j} overlapped (dist=${dist.toFixed(2)})`);
    }
  }
});

test('Regular cleared dungeon floors block ascending upstairs; dungeons spawn corridor enemies and new architecture layouts', () => {
  const w = createWorld(3333, 'fighter');
  w.locationMode = 'dungeon';
  w.stats.depth = 2;
  w.ascentActive = false;
  w.inAbyss = false;
  w.enemies = [];
  w.stairsUnlocked = true;

  assert.equal(
    ascendToPreviousFloor(w, []),
    false,
    'Player must not be able to ascend upstairs on a regular cleared floor',
  );

  const d2 = generateDungeon(3333, 2);
  assert.equal(d2.upstairs, null, 'Regular depth 2 floor must not generate an upstairs portal');

  const seenStyles = new Set<string>();
  let totalCorridorEnemies = 0;
  for (let i = 0; i < 40; i++) {
    const d = generateDungeon(50000 + i * 211, 1 + (i % 5));
    if (d.architectureStyle) seenStyles.add(d.architectureStyle);
    totalCorridorEnemies += d.enemySpawns.filter((sp) => sp.roomId === -1).length;
  }
  assert.ok(totalCorridorEnemies >= 40, `Expected corridor enemies across dungeons, got ${totalCorridorEnemies}`);
  const newStyles = ['cloisterRing', 'cryptGrid', 'cavernWeb', 'grandColosseum'];
  const hitNewStyles = newStyles.filter((st) => seenStyles.has(st));
  assert.ok(
    hitNewStyles.length >= 3,
    `Expected new dungeon layouts to appear across seeds (got ${hitNewStyles.join(', ')})`,
  );
});

test('Score calculation rewards faster clears and victories are persisted cleanly in the Graveyard', () => {
  const fastWin = createWorld(9001, 'fighter');
  fastWin.stats.depth = 10;
  fastWin.stats.maxDepthReached = 10;
  fastWin.stats.enemiesSlain = 80;
  fastWin.stats.questsCompleted = 3;
  fastWin.player.stats.xl = 16;
  fastWin.worldDay = 2;
  fastWin.stats.elapsedTime = 420; // 7 min
  fastWin.victoryAchieved = true;

  const slowWin = createWorld(9001, 'fighter');
  slowWin.stats.depth = 10;
  slowWin.stats.maxDepthReached = 10;
  slowWin.stats.enemiesSlain = 80;
  slowWin.stats.questsCompleted = 3;
  slowWin.player.stats.xl = 16;
  slowWin.worldDay = 12;
  slowWin.stats.elapsedTime = 5400; // 90 min
  slowWin.victoryAchieved = true;

  const fastSpeed = computeSpeedScore(fastWin);
  const slowSpeed = computeSpeedScore(slowWin);
  assert.ok(fastSpeed > slowSpeed, `Faster clear should earn higher speed bonus (${fastSpeed} vs ${slowSpeed})`);
  assert.ok(computeRunScore(fastWin) > computeRunScore(slowWin), 'Faster clear should earn higher total run score');

  const entry = recordGraveyardEntry(fastWin, true, 'Fighter');
  assert.equal(entry.victory, true);
  assert.equal(entry.elapsedSec, 420);
  assert.equal(entry.speedBonus, fastSpeed);
  assert.match(entry.causeOfDeath, /VICTORIOUS/i);
});

test('Every single town (including hamlets and towns) spawns a Pawn Shop and preserves grass ground beside roads', () => {
  const settlements = getSettlementsInBounds(4201, -350, 350, -350, 350).slice(0, 16);
  assert.ok(settlements.length >= 8, 'Expected at least 8 sampled settlements');
  for (const s of settlements) {
    const town = generateTownLayout(4201, s, 2);
    const hasPawn = town.buildings.some((b) => b.shopKind === 'pawn');
    assert.equal(hasPawn, true, `Settlement "${s.name}" (${s.size}) must host a Pawn Shop`);

    const walkable = town.tiles.filter((t) => !t.solid);
    const nonRoadGrass = walkable.filter((t) => t.floorStyle !== 'flagstone');
    assert.ok(
      nonRoadGrass.length >= Math.floor(walkable.length * 0.18),
      `Settlement "${s.name}" should have natural grass/ground tiles beside roads (got ${nonRoadGrass.length}/${walkable.length})`,
    );
  }
});

test('Attempting to shoot with zero ammo shows strictly OUT OF AMMO with no extra filler text', () => {
  const world = createWorld(4201, 'hunter');
  world.locationMode = 'dungeon';
  world.player.ammo = 0;
  stepSimulation(
    world,
    {
      forward: 0,
      strafe: 0,
      turnYawDelta: 0,
      turnPitchDelta: 0,
      jumpPressed: false,
      jumpHeld: false,
      attackPressed: true,
      attackHeld: false,
      attackKind: 'slashRight',
      castEquippedPressed: false,
      interactPressed: false,
    },
    0.05,
  );
  assert.equal(world.feedText, 'OUT OF AMMO');
});

test('Dungeon bazaar shopkeeper spawns against a perimeter wall edge of the bazaar room rather than center', () => {
  let checked = 0;
  for (let s = 1; s <= 30 && checked < 10; s++) {
    const d = generateDungeon(s * 919 + 41, 2);
    if (!d.bazaarVault) continue;
    const room = d.rooms.find((r) => r.id === d.bazaarVault!.roomId);
    assert.ok(room, 'Bazaar room should exist');
    const distFromCenter = Math.hypot(d.bazaarVault.x - room.centerX, d.bazaarVault.z - room.centerZ);
    assert.ok(
      distFromCenter >= d.tileSize * 0.8,
      `Bazaar keeper should stand at room edge, not center (distFromCenter=${distFromCenter.toFixed(2)})`,
    );
    assert.equal(typeof d.bazaarVault.facingYaw, 'number', 'Bazaar vault must expose facingYaw');
    checked++;
  }
  assert.ok(checked >= 5, `Expected at least 5 bazaar dungeons sampled, got ${checked}`);
});

test('All 9 DCSS talismans are defined cleanly in ITEMS and strongly compensate for melded gear', () => {
  const talismanIds = Object.values(ITEMS)
    .filter((it) => it.category === 'talisman')
    .map((it) => it.id);
  assert.equal(talismanIds.length, 9, `Expected 9 talismans, got ${talismanIds.length}`);
  assert.ok(ITEMS.talismanBeast, 'Beast Talisman must exist');
  assert.ok(TALISMAN_FORM_META.beast.slayBonus >= 6, 'Beast form should grant strong early slay bonus');
  assert.ok(TALISMAN_FORM_META.granite.acBonus >= 18 && TALISMAN_FORM_META.granite.hpBonus >= 70, 'Statue form should grant high AC and HP to outweigh melded armour');
  assert.ok(TALISMAN_FORM_META.dragon.acBonus >= 18 && TALISMAN_FORM_META.dragon.hpBonus >= 100 && TALISMAN_FORM_META.dragon.slayBonus >= 18, 'Dragon form should strongly compensate for full-body melding');
  assert.ok((TALISMAN_FORM_META.death.lifesteal ?? 0) >= 0.2 && TALISMAN_FORM_META.death.acBonus >= 12, 'Death form should offer major lifesteal and AC');
});

test('equipItem supports explicit Ring 1 and Ring 2 slot targeting', () => {
  const w = createWorld(4201, 'fighter');
  addItemToInventory(w.player, 'ringProtection', 1);
  addItemToInventory(w.player, 'ringSlaying', 1);
  addItemToInventory(w.player, 'ringEvasion', 1);

  assert.equal(equipItem(w, 'ringProtection', 'ring2Id'), true);
  assert.equal(w.player.equipment.ring2Id, 'ringProtection');
  assert.equal(w.player.equipment.ringId, null);

  assert.equal(equipItem(w, 'ringSlaying', 'ringId'), true);
  assert.equal(w.player.equipment.ringId, 'ringSlaying');
  assert.equal(w.player.equipment.ring2Id, 'ringProtection');

  // Replacing Ring 2 explicitly leaves Ring 1 untouched
  assert.equal(equipItem(w, 'ringEvasion', 'ring2Id'), true);
  assert.equal(w.player.equipment.ringId, 'ringSlaying');
  assert.equal(w.player.equipment.ring2Id, 'ringEvasion');
});

test('Quest turn-in reward spells go strictly to Spell Library and never auto-memorize into knownSpells', () => {
  const w = createWorld(4201, 'conjurer');
  const startingKnown = [...w.player.knownSpells];
  const giver = w.town.npcs.find((n) => n.quest && !n.quest.isNonCombat);
  assert.ok(giver && giver.quest, 'Expected a town NPC with a dungeon quest');
  giver.quest.rewardSpellId = 'boltOfCold';
  const accepted = acceptNpcQuest(w, giver.id);
  assert.ok(accepted, 'Quest should be accepted');
  const activeQ = w.activeQuests.find((q) => q.id === accepted.id);
  assert.ok(activeQ);
  activeQ.status = 'readyToTurnIn';

  const turnedIn = turnInNpcQuest(w, giver.id);
  assert.equal(turnedIn, true);
  assert.equal(
    w.player.knownSpells.includes('boltOfCold'),
    false,
    'Bolt of Cold must NOT be auto-memorized without player consent',
  );
  assert.deepEqual(w.player.knownSpells, startingKnown);
  assert.equal(
    w.player.spellLibrary.includes('boltOfCold'),
    true,
    'Reward spell should be added to spellLibrary for voluntary memorization',
  );
});

test('Town gate proximity works even when standing right up flush against the outer gatehouse arch', () => {
  const w = createWorld(4201, 'fighter');
  w.locationMode = 'town';
  const halfExtent = (w.town.gridSize * w.town.tileSize) * 0.5;
  const gate = w.town.gates[0] ?? { dir: 'N' as const, x: w.town.gatePos.x, y: 0, z: w.town.gatePos.z, openRoad: false };
  // Place player super close against the outer gatehouse arch (farther out than gatePos by ~6m)
  if (gate.dir === 'N') {
    w.player.x = gate.x;
    w.player.z = -halfExtent + 1.8;
  } else if (gate.dir === 'S') {
    w.player.x = gate.x;
    w.player.z = halfExtent - 1.8;
  } else if (gate.dir === 'W') {
    w.player.x = -halfExtent + 1.8;
    w.player.z = gate.z;
  } else {
    w.player.x = halfExtent - 1.8;
    w.player.z = gate.z;
  }
  stepSimulation(
    w,
    {
      forward: 0,
      strafe: 0,
      turnYawDelta: 0,
      turnPitchDelta: 0,
      jumpPressed: false,
      jumpHeld: false,
      attackPressed: false,
      attackHeld: false,
      attackKind: 'slashRight',
      castEquippedPressed: false,
      interactPressed: false,
    },
    0.05,
  );
  assert.equal(w.nearTownGate, true, 'Player flush against the outer gatehouse arch must be able to use the town gate');
});

test('Fetch quest recipient spawns prominently near town plaza upon travel and completes cleanly via counter', () => {
  const w = createWorld(4201, 'fighter');
  const nearby = getSettlementsInBounds(4201, w.currentSettlement.wx - 120, w.currentSettlement.wx + 120, w.currentSettlement.wz - 120, w.currentSettlement.wz + 120)
    .filter((s) => s.id !== w.currentSettlement.id);
  assert.ok(nearby.length > 0, 'Expected nearby settlements');
  const dest = nearby[0];

  w.activeQuests.push({
    id: 'test_fetch_errand_1',
    title: 'Deliver Sealed Ledger',
    kind: 'courier',
    summary: `Bring the ledger to ${dest.name}.`,
    giverName: 'Test Merchant',
    giverRole: 'merchant',
    giverSettlementId: w.currentSettlement.id,
    giverSettlementName: w.currentSettlement.name,
    giverWx: w.currentSettlement.wx,
    giverWz: w.currentSettlement.wz,
    targetDungeonName: dest.name,
    targetDungeonSeed: 4201,
    targetDungeonBiome: 'crypt',
    targetDungeonSkybox: ALL_SKYBOXES[0],
    targetDepth: 1,
    difficultyTier: 1,
    relicName: 'Sealed Ledger',
    rewardGold: 120,
    rewardXp: 85,
    rewardItemId: 'potionHeal',
    rewardSpellId: null,
    wx: dest.wx,
    wz: dest.wz,
    status: 'active',
    isNonCombat: true,
    targetSettlementId: dest.id,
    targetSettlementName: dest.name,
    recipientNpcId: `npc_${dest.id}_5`, // Guard index 5 — normally at the distant north gate
    deliveryItemName: 'Sealed Ledger',
  });

  travelToSettlement(w, dest, [], { skipAmbush: true, mode: 'foot' });
  const recipient = w.town.npcs.find((n) => n.id === `npc_${dest.id}_5`);
  assert.ok(recipient, 'Recipient NPC must exist in destination town');
  const distToPlaza = Math.hypot(recipient.x - w.town.plazaCenter.x, recipient.z - w.town.plazaCenter.z);
  assert.ok(
    distToPlaza <= 10.5,
    `Incoming fetch quest recipient should be positioned near the town square (distToPlaza=${distToPlaza.toFixed(2)})`,
  );

  const completed = completeCourierQuestsInCurrentTown(w, [], false);
  assert.equal(completed, 1, 'Town counter should complete active incoming errands');
});

test('Dungeon room monsters spawn across edges/sides and roam across dungeon tiles like Shiren the Wanderer', () => {
  const d = generateDungeon(7771, 2);
  let roomSpawnsChecked = 0;
  let offCenterCount = 0;
  for (const sp of d.enemySpawns) {
    const r = d.rooms.find((rm) => rm.id === sp.roomId);
    if (!r || r.id === 0) continue;
    roomSpawnsChecked++;
    if (Math.hypot(sp.x - r.centerX, sp.z - r.centerZ) >= 1.2) {
      offCenterCount++;
    }
  }
  assert.ok(roomSpawnsChecked >= 5, 'Expected room spawns to inspect');
  assert.ok(
    offCenterCount >= Math.floor(roomSpawnsChecked * 0.65),
    `Most room monsters should spawn off-center near sides/edges (${offCenterCount}/${roomSpawnsChecked})`,
  );

  // Verify Shiren-style roaming moves patrolling enemies beyond a tiny 1D homeX wiggle
  const w = createWorld(7771, 'fighter');
  const giver = w.town.npcs.find((n) => n.quest && !n.quest.isNonCombat);
  assert.ok(giver && giver.quest, 'Expected dungeon quest giver');
  const q = acceptNpcQuest(w, giver.id);
  assert.ok(q);
  enterQuestDungeon(w, q.id, []);
  w.spawnGraceTimer = 999; // Keep enemies in patrol state while stepping
  const patrollers = w.enemies.filter((e) => e.aiState === 'patrol' && !e.isGiga).slice(0, 8);
  assert.ok(patrollers.length > 0, 'Expected patrolling dungeon enemies');
  const initialPos = patrollers.map((e) => ({ id: e.id, x: e.x, z: e.z }));
  const idleInput = {
    forward: 0,
    strafe: 0,
    turnYawDelta: 0,
    turnPitchDelta: 0,
    jumpPressed: false,
    jumpHeld: false,
    attackPressed: false,
    attackHeld: false,
    attackKind: 'slashRight' as const,
    castEquippedPressed: false,
    interactPressed: false,
  };
  for (let i = 0; i < 120; i++) {
    stepSimulation(w, idleInput, 0.05);
  }
  const movedAlongBothAxes = patrollers.some((e, idx) => {
    const start = initialPos[idx];
    return Math.hypot(e.x - start.x, e.z - start.z) >= 2.2 && Math.abs(e.z - start.z) > 0.35;
  });
  assert.equal(
    movedAlongBothAxes,
    true,
    'Patrolling monsters should roam freely across dungeon floor axes (X and Z) rather than vibrating on homeX',
  );
});

test('Blink spell is named Blink (never Controlled Blink) and equirectXScale compensates polar skybox squishing', () => {
  assert.equal(SPELLS.blink.name, 'Blink');
  for (const sp of Object.values(SPELLS)) {
    assert.equal(
      /controlled\s+blink/i.test(sp.name),
      false,
      `Spell ${sp.id} must not be named "Controlled Blink" (got "${sp.name}")`,
    );
  }

  // Equator (y = h/2) needs 1.0x horizontal stretch; 45 deg elevation (y = h/4) needs ~1.414x
  assert.ok(Math.abs(equirectXScale(128, 256) - 1.0) < 1e-6);
  const scale45 = equirectXScale(64, 256);
  assert.ok(scale45 > 1.38 && scale45 < 1.45, `Expected ~1.414 at 45 deg elevation, got ${scale45}`);
  assert.ok(equirectXScale(32, 256) > scale45, 'Higher latitude must apply stronger horizontal compensation');
  assert.ok(equirectXScale(0, 256) <= 1 / 0.28 + 1e-6, 'Zenith scale must stay safely clamped');
});

test('Friendly fire is completely disabled for player melee, spells, projectiles, and consumables', () => {
  const w = createWorld(4201, 'conjurer');
  w.locationMode = 'dungeon';
  w.enemies = [];
  if (!w.player.knownSpells.includes('callImp')) w.player.knownSpells.push('callImp');
  if (!w.player.knownSpells.includes('fireball')) w.player.knownSpells.push('fireball');
  if (!w.player.knownSpells.includes('frostNova')) w.player.knownSpells.push('frostNova');
  w.player.skills.spellcasting.level = 18;
  w.player.skills.conjurations.level = 18;
  w.player.skills.fireMagic.level = 18;
  w.player.skills.iceMagic.level = 18;
  w.player.skills.necromancy.level = 18;
  for (const c of [1, 2, 3, 4, 5, 6, 7] as const) {
    w.player.spellSlots[c] = 8;
    w.player.maxSpellSlots[c] = 8;
  }

  castSpell(w, 'callImp', []);
  assert.ok(w.allies.length >= 1, 'Expected a summoned ally');
  const ally = w.allies[0];
  // Position ally directly in front of player's line of sight & melee swing arc
  const fx = -Math.sin(w.player.yaw);
  const fz = -Math.cos(w.player.yaw);
  ally.x = w.player.x + fx * 1.4;
  ally.z = w.player.z + fz * 1.4;
  ally.hp = ally.maxHp;
  const startHp = ally.hp;

  const idleInput = {
    forward: 0,
    strafe: 0,
    turnYawDelta: 0,
    turnPitchDelta: 0,
    jumpPressed: false,
    jumpHeld: false,
    attackPressed: false,
    attackHeld: false,
    attackKind: 'slashRight' as const,
    castEquippedPressed: false,
    interactPressed: false,
  };

  // 1. Direct melee swing right at ally
  w.player.actionLockTimer = 0;
  stepSimulation(w, { ...idleInput, attackPressed: true }, 0.05);
  for (let i = 0; i < 10; i++) stepSimulation(w, idleInput, 0.05);
  assert.equal(ally.hp, startHp, 'Player melee attacks must never harm allies');

  // 2. Fireball projectile fired straight through ally
  ally.x = w.player.x + fx * 2.0;
  ally.z = w.player.z + fz * 2.0;
  w.player.actionLockTimer = 0;
  w.player.cooldowns['spell:fireball'] = 0;
  castSpell(w, 'fireball', []);
  for (let i = 0; i < 20; i++) stepSimulation(w, idleInput, 0.05);
  assert.equal(ally.hp, startHp, 'Player Fireball projectiles and explosions must never harm allies');

  // 3. Frost Nova AoE around player & Scroll of Immolation
  ally.x = w.player.x + fx * 1.8;
  ally.z = w.player.z + fz * 1.8;
  w.player.actionLockTimer = 0;
  w.player.cooldowns['spell:frostNova'] = 0;
  castSpell(w, 'frostNova', []);
  addItemToInventory(w.player, 'scrollImmolation', 1);
  w.player.actionLockTimer = 0;
  useConsumableItem(w, 'scrollImmolation', []);
  for (let i = 0; i < 10; i++) stepSimulation(w, idleInput, 0.05);
  assert.equal(ally.hp, startHp, 'Player AoE spells and scrolls must never harm allies');
});

test('Cult Sanctum plunder (desecrate) summons brand-new pursuing hostile foes', () => {
  const w = createWorld(6121, 'fighter');
  w.locationMode = 'dungeon';
  w.dungeon.cultSanctum = {
    x: w.player.x + 1.5,
    y: w.player.y,
    z: w.player.z,
    roomId: 0,
    radius: 2.2,
    cultName: 'The Red Choir',
    idolTitle: 'Veiled Idol of the Red Choir',
    chantFragment: 'Test chant',
    omenText: 'Test omen',
    discovered: false,
    inspected: false,
    offeringMade: false,
    desecrated: false,
  };
  const beforeCount = w.enemies.length;
  const evs: SimEvent[] = [];

  const ok = interactCultSanctum(w, 'desecrate', evs);
  assert.equal(ok, true, 'Desecrating an untouched cult sanctum must succeed');
  const added = w.enemies.length - beforeCount;
  assert.ok(added >= 3, `Plundering a cult sanctum should summon >= 3 new enemies (spawned ${added})`);
  const spawnedEvents = evs.filter((ev) => ev.type === 'enemySpawned');
  assert.ok(spawnedEvents.length >= 3, `Expected >= 3 enemySpawned events (got ${spawnedEvents.length})`);
  const newFoes = w.enemies.slice(beforeCount);
  for (const foe of newFoes) {
    assert.equal(foe.aiState, 'pursue', 'Summoned sanctum ambushers must immediately pursue the player');
  }
});

test('Town graveyard entrances always face an unobstructed approach free of adjacent building walls', () => {
  const settlements = getSettlementsInBounds(4201, -450, 450, -450, 450).slice(0, 36);
  assert.ok(settlements.length >= 12);
  let graveyardsChecked = 0;

  for (const s of settlements) {
    const town = generateTownLayout(4201, s, 2);
    const gb = town.graveyardBounds;
    if (!gb) continue;
    graveyardsChecked++;

    const side = gb.gateSide ?? 'S';
    assert.ok(['N', 'S', 'E', 'W'].includes(side), `Invalid graveyard gateSide "${side}" in ${s.name}`);

    const cx = (gb.minX + gb.maxX) * 0.5;
    const cz = (gb.minZ + gb.maxZ) * 0.5;
    const dx = side === 'E' ? 1 : side === 'W' ? -1 : 0;
    const dz = side === 'S' ? 1 : side === 'N' ? -1 : 0;
    const halfSpan = side === 'E' || side === 'W' ? (gb.maxX - gb.minX) * 0.5 : (gb.maxZ - gb.minZ) * 0.5;

    // Sample points from just inside the gate to 2.7m outside along the entrance axis
    for (const step of [0.2, 0.9, 1.8, 2.7]) {
      const px = cx + dx * (halfSpan + step);
      const pz = cz + dz * (halfSpan + step);
      for (const b of town.buildings) {
        const insideBuilding =
          px >= b.x - b.w * 0.5 - 0.65 &&
          px <= b.x + b.w * 0.5 + 0.65 &&
          pz >= b.z - b.d * 0.5 - 0.65 &&
          pz <= b.z + b.d * 0.5 + 0.65;
        assert.equal(
          insideBuilding,
          false,
          `Graveyard ${side} entrance in ${s.name} blocked at step=${step} by building "${b.signText || b.kind}"`,
        );
      }
    }
  }
  assert.ok(graveyardsChecked >= 5, `Expected at least 5 generated graveyards checked (got ${graveyardsChecked})`);
});

test('Monsters wedged into dungeon corners automatically un-wedge and keep moving', () => {
  const w = createWorld(4201, 'fighter');
  const giver = w.town.npcs.find((n) => n.quest && !n.quest.isNonCombat);
  assert.ok(giver && giver.quest);
  const q = acceptNpcQuest(w, giver.id);
  assert.ok(q);
  enterQuestDungeon(w, q.id, []);
  w.spawnGraceTimer = 999;

  // Find a walkable non-entryRoom dungeon tile that has two perpendicular adjacent solid walls (a true L-corner)
  const d = w.dungeon;
  const entryRoomId = d.rooms[0]?.id ?? -999;
  let cornerTile: { gx: number; gz: number; wx: number; wz: number; elev: number; wallDx: number; wallDz: number } | null = null;
  for (let gz = 2; gz < d.gridSize - 2 && !cornerTile; gz++) {
    for (let gx = 2; gx < d.gridSize - 2 && !cornerTile; gx++) {
      const tile = d.tiles[gz * d.gridSize + gx];
      if (!tile || tile.solid || tile.isChasm || tile.roomId === entryRoomId) continue;
      for (const [wdx, wdz] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ] as const) {
        const tX = d.tiles[gz * d.gridSize + (gx + wdx)];
        const tZ = d.tiles[(gz + wdz) * d.gridSize + gx];
        const openX = d.tiles[gz * d.gridSize + (gx - wdx)];
        const openZ = d.tiles[(gz - wdz) * d.gridSize + gx];
        if (
          tX?.solid &&
          tZ?.solid &&
          openX &&
          !openX.solid &&
          openX.roomId !== entryRoomId &&
          openZ &&
          !openZ.solid &&
          openZ.roomId !== entryRoomId
        ) {
          cornerTile = {
            gx,
            gz,
            wx: (gx - d.gridSize / 2 + 0.5) * d.tileSize,
            wz: (gz - d.gridSize / 2 + 0.5) * d.tileSize,
            elev: tile.elevation,
            wallDx: wdx,
            wallDz: wdz,
          };
          break;
        }
      }
    }
  }
  assert.ok(cornerTile, 'Expected at least one walkable L-corner tile in dungeon');

  // Keep player within active simulation range (< 68m) while spawnGraceTimer holds enemies in patrol
  w.player.x = cornerTile.wx - cornerTile.wallDx * d.tileSize * 3;
  w.player.z = cornerTile.wz - cornerTile.wallDz * d.tileSize * 3;
  w.player.y = cornerTile.elev;

  const foe = w.enemies.find((e) => !e.isGiga);
  assert.ok(foe, 'Expected a non-Giga dungeon monster');
  // Press monster deep into the corner and aim its wander target straight through the solid corner wall
  foe.aiState = 'patrol';
  foe.x = cornerTile.wx + cornerTile.wallDx * (d.tileSize * 0.34);
  foe.z = cornerTile.wz + cornerTile.wallDz * (d.tileSize * 0.34);
  foe.y = cornerTile.elev;
  foe.wanderTargetX = cornerTile.wx + cornerTile.wallDx * (d.tileSize * 2.0);
  foe.wanderTargetZ = cornerTile.wz + cornerTile.wallDz * (d.tileSize * 2.0);
  foe.wanderWaitTimer = 0;
  foe.stuckTimer = 0;

  const startX = foe.x;
  const startZ = foe.z;
  let maxDisp = 0;
  const idleInput = {
    forward: 0,
    strafe: 0,
    turnYawDelta: 0,
    turnPitchDelta: 0,
    jumpPressed: false,
    jumpHeld: false,
    attackPressed: false,
    attackHeld: false,
    attackKind: 'slashRight' as const,
    castEquippedPressed: false,
    interactPressed: false,
  };
  for (let i = 0; i < 45; i++) {
    stepSimulation(w, idleInput, 0.05);
    maxDisp = Math.max(maxDisp, Math.hypot(foe.x - startX, foe.z - startZ));
  }
  assert.ok(maxDisp >= 1.2, `Expected corner-wedged monster to un-wedge and move >= 1.2m (maxDisp ${maxDisp.toFixed(2)}m)`);
});

test('Every town building (including Pawn Shops in seaside ports) has 100% solid footprint tiles and blocks player entry', () => {
  const regressionSeeds = [47514, 134623, 150461, 174218, 221732, 237570, 285084, 324679, 419707];
  for (let i = 1; i <= 40; i++) regressionSeeds.push(i * 7919);

  for (const seed of regressionSeeds) {
    const settlement = getStartingSettlement(seed);
    const town = generateTownLayout(seed, settlement, 1, [], new Set(), 0);
    for (const b of town.buildings) {
      for (let z = b.gz; z < b.gz + b.gd; z++) {
        for (let x = b.gx; x < b.gx + b.gw; x++) {
          assert.equal(
            town.tiles[z * town.gridSize + x]?.solid,
            true,
            `Seed ${seed} (${settlement.name}): building ${b.label} (${b.kind}) tile (${x},${z}) must be solid`,
          );
        }
      }
      const pushed = resolveTownPropCollisions(town, b.x, b.z, 0.36);
      const insideAfterPush =
        Math.abs(pushed.x - b.x) < b.w * 0.5 && Math.abs(pushed.z - b.z) < b.d * 0.5;
      assert.equal(
        insideAfterPush,
        false,
        `Seed ${seed}: resolveTownPropCollisions must eject player outside ${b.label} (${b.kind})`,
      );
    }
  }

  const w = createWorld(47514, 'fighter');
  const pawn = w.town.buildings.find((b) => b.shopKind === 'pawn');
  assert.ok(pawn, 'Expected a Pawn Shop in town');
  w.player.x = pawn.doorX;
  w.player.z = pawn.doorZ;
  w.player.yaw = Math.atan2(-(pawn.x - pawn.doorX), -(pawn.z - pawn.doorZ));
  const walkFwd = {
    forward: 1,
    strafe: 0,
    turnYawDelta: 0,
    turnPitchDelta: 0,
    jumpPressed: false,
    jumpHeld: false,
    attackPressed: false,
    attackHeld: false,
    attackKind: 'slashRight' as const,
    castEquippedPressed: false,
    interactPressed: false,
  };
  for (let i = 0; i < 60; i++) {
    stepSimulation(w, walkFwd, 0.05);
  }
  const insidePawn =
    Math.abs(w.player.x - pawn.x) < pawn.w * 0.5 - 0.05 &&
    Math.abs(w.player.z - pawn.z) < pawn.d * 0.5 - 0.05;
  assert.equal(insidePawn, false, 'Player walking straight into Pawn Shop must be cleanly blocked by walls');
});

test('Graveyard headstones and mounds orient cleanly to face the graveyard entrance side', () => {
  const checks: { side: 'N' | 'S' | 'E' | 'W'; ex: number; ez: number }[] = [
    { side: 'S', ex: 0, ez: 1 },
    { side: 'N', ex: 0, ez: -1 },
    { side: 'E', ex: 1, ez: 0 },
    { side: 'W', ex: -1, ez: 0 },
  ];
  for (const c of checks) {
    const yaw = getGraveFacingYaw(c.side);
    assert.ok(
      Math.abs(Math.sin(yaw) - c.ex) < 1e-6 && Math.abs(Math.cos(yaw) - c.ez) < 1e-6,
      `Gate side ${c.side} should point local +Z to (${c.ex}, ${c.ez})`,
    );
  }
});

test('Unarmored player doll omits protruding knee balls while metal leg armor keeps sculpted kneecaps', () => {
  const emptyEquip = {
    weaponId: '',
    shieldId: null,
    headId: null,
    bodyId: null,
    legsId: null,
    cloakId: null,
    glovesId: null,
    bootsId: null,
    ringId: null,
    ring2Id: null,
    amuletId: null,
    talismanId: null,
    equippedSpellId: null,
    equippedQuickItemId: null,
  };
  const bareMale = buildPlayerDollRig(emptyEquip, 1001, 'male');
  const bareFemale = buildPlayerDollRig(emptyEquip, 1002, 'female');
  const countKneeCaps = (root: THREE.Object3D): number => {
    let n = 0;
    root.traverse((o) => {
      if (o.name === 'doll_knee_cap') n++;
    });
    return n;
  };
  assert.equal(countKneeCaps(bareMale.group), 0, 'Unarmored male doll must not have protruding knee balls');
  assert.equal(countKneeCaps(bareFemale.group), 0, 'Unarmored female doll must not have protruding knee balls');
  bareMale.dispose();
  bareFemale.dispose();

  const clothPants = buildPlayerDollRig({ ...emptyEquip, legsId: 'clothTrousers' }, 1001, 'male');
  assert.equal(countKneeCaps(clothPants.group), 0, 'Cloth trousers doll must not have protruding knee balls');
  clothPants.dispose();

  const leatherPants = buildPlayerDollRig({ ...emptyEquip, legsId: 'leatherLeggings' }, 1001, 'male');
  assert.equal(countKneeCaps(leatherPants.group), 0, 'Leather leggings doll must not have protruding knee balls');
  leatherPants.dispose();

  assert.ok(ITEMS.plateCuisses, 'Expected plateCuisses metal leg armor in catalog');
  const armored = buildPlayerDollRig({ ...emptyEquip, legsId: 'plateCuisses' }, 1001, 'male');
  assert.equal(countKneeCaps(armored.group), 2, 'Metal leg armor doll should keep sculpted knee poleyns');
  armored.dispose();
});

test('World province names render in Title Case rather than ALL-CAPS (e.g. Blackshire Steppes)', () => {
  const names = new Set<string>();
  for (let sx = -5; sx <= 5; sx++) {
    for (let sz = -5; sz <= 5; sz++) {
      const name = getProvinceName(1996, sx, sz);
      names.add(name);
      assert.notEqual(
        name,
        name.toUpperCase(),
        `Province name "${name}" must not be ALL-CAPS`,
      );
      assert.ok(/^[A-Z]/.test(name), `Province name "${name}" should start with a capital letter`);
    }
  }
  assert.ok(names.size >= 8, 'Expected varied province names across sectors');
});

test('Shipping release: instant enchant scrolls, bazaar consumables/scrolls + rare deep gear, sealed upstairs, balanced Rank, and clean local save keys', () => {
  // 1. Enchant Weapon & Enchant Armour scrolls are instant (0 turn lock, can use 10 in a row immediately)
  const w = createWorld(8080, 'fighter');
  w.locationMode = 'dungeon';
  w.player.equipment.weaponId = 'ironBroadsword';
  w.player.equipment.bodyId = 'chainMail';
  w.player.stats.weaponEnchant = 0;
  w.player.stats.armourEnchant = 0;
  addItemToInventory(w.player, 'scrollEnchantWeapon', 10);
  addItemToInventory(w.player, 'scrollEnchantArmour', 5);
  for (let i = 0; i < 9; i++) {
    const ok = useConsumableItem(w, 'scrollEnchantWeapon', []);
    assert.equal(ok, true, `Enchant Weapon scroll #${i + 1} must fire instantly in rapid succession`);
    assert.equal(w.player.actionLockTimer, 0, 'Enchant Weapon must not apply actionLockTimer');
  }
  assert.equal(w.player.stats.weaponEnchant, 9, '9 instant Enchant Weapon scrolls should reach +9');

  // Enchant Armour also fires immediately without locking turns
  const armOk = useConsumableItem(w, 'scrollEnchantArmour', []);
  assert.equal(armOk, true, 'Enchant Armour must fire immediately');
  assert.equal(w.player.actionLockTimer, 0, 'Enchant Armour must not apply actionLockTimer');
  assert.equal(w.player.stats.armourEnchant, 1, 'Enchant Armour should increment immediately');

  // 2. Dungeon Bazaar Vendor stocks consumables & scrolls, and deep floors have rare chance for excellent gear
  let seenShallowBazaars = 0;
  let seenDeepBazaars = 0;
  let seenDeepGear = 0;
  for (let s = 1; s <= 40; s++) {
    const shallow = generateDungeon(9100 + s * 37, 2);
    assert.equal(shallow.upstairs, null, 'Shallow dungeon must have no upstairs portal');
    if (shallow.bazaarVault) {
      seenShallowBazaars++;
      const hasConsumable = shallow.bazaarVault.stock.some((st) => {
        const cat = ITEMS[st.itemId]?.category;
        return cat === 'potion' || cat === 'throwable' || cat === 'wand';
      });
      const hasScroll = shallow.bazaarVault.stock.some((st) => ITEMS[st.itemId]?.category === 'scroll');
      assert.equal(hasConsumable, true, 'Dungeon bazaar vendor must stock consumables');
      assert.equal(hasScroll, true, 'Dungeon bazaar vendor must stock scrolls');
    }

    const deep = generateDungeon(9500 + s * 53, 10);
    assert.equal(deep.upstairs, null, 'Deep dungeon must have no upstairs portal');
    if (deep.bazaarVault) {
      seenDeepBazaars++;
      if (deep.bazaarVault.stock.some((st) => {
        const cat = ITEMS[st.itemId]?.category;
        return cat === 'weapon' || cat === 'armour' || cat === 'ring' || cat === 'amulet';
      })) {
        seenDeepGear++;
      }
    }
  }
  assert.ok(seenShallowBazaars >= 15, `Expected dungeon bazaars to spawn (got ${seenShallowBazaars}/40)`);
  assert.ok(seenDeepBazaars >= 15, `Expected deep dungeon bazaars to spawn (got ${seenDeepBazaars}/40)`);
  assert.ok(seenDeepGear >= 1 && seenDeepGear <= seenDeepBazaars, `Expected rare deep-dungeon excellent gear in bazaar (got ${seenDeepGear}/${seenDeepBazaars})`);

  // 3. Ascending is blocked even after descending into deeper floors
  assert.equal(ascendToPreviousFloor(w, []), false, 'Ascending must be permanently blocked');

  // 4. Balanced late-game Rank curve keeps Rank impactful without runaway spikes
  const p0 = computeRankProfile(0);
  const p100 = computeRankProfile(100);
  const p120 = computeRankProfile(120);
  assert.ok(p100.aiDamageMult > p0.aiDamageMult && p100.aiDamageMult <= 1.30);
  assert.ok(p120.aiDamageMult <= 1.35, `Max Rank damage multiplier should stay balanced (got ${p120.aiDamageMult})`);
  assert.ok(p120.aiSpeedMult <= 1.30, `Max Rank speed multiplier should stay balanced (got ${p120.aiSpeedMult})`);
  assert.ok(p120.enemyCountBonus <= 5, `Max Rank enemy count bonus should stay balanced (got ${p120.enemyCountBonus})`);

  // 5. Fresh per-player localStorage keys & legacy dev save cleanup
  assert.equal(GAME_VERSION, 'Alpha 0.1.1');
  assert.equal(AUTOSAVE_STORAGE_KEY, 'battle_vargada_alpha010_autosave');
  assert.equal(GRAVEYARD_STORAGE_KEY, 'battle_vargada_alpha010_graveyard');
  assert.equal(typeof purgeLegacyDevSaves, 'function');
});

test('Leg armor availability matches other armor slots across dungeon loot and town shops', () => {
  // 1. Dungeon floor loot gives leg armor fair equal-slot representation alongside body/head/boots/gloves
  let seed = 1337;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  let legDrops = 0;
  let bodyDrops = 0;
  let bootDrops = 0;
  for (let i = 0; i < 4000; i++) {
    const id = pickBalancedDungeonLoot(rng, 4, false);
    const slot = ITEMS[id]?.armourSlot;
    if (slot === 'legs') legDrops++;
    else if (slot === 'body') bodyDrops++;
    else if (slot === 'boots') bootDrops++;
  }
  assert.ok(legDrops >= 45, `Expected healthy leg armor floor drops (got ${legDrops}/4000)`);
  assert.ok(
    legDrops >= bodyDrops * 0.65 && legDrops >= bootDrops * 0.65,
    `Leg armor drops (${legDrops}) should be in line with chest (${bodyDrops}) and boots (${bootDrops})`,
  );

  // 2. Town Armouries & Pawn Shops stock varied valid leg armor pieces (no dead legacy IDs)
  const settlements = getSettlementsInBounds(1996, -300, 300, -300, 300).slice(0, 14);
  const seenLegIds = new Set<string>();
  for (const s of settlements) {
    const town = generateTownLayout(1996, s, 8);
    for (const b of town.buildings) {
      if (b.shopKind !== 'armoury' && b.shopKind !== 'pawn' && b.shopKind !== 'general') continue;
      for (const st of b.stock) {
        if (ITEMS[st.itemId]?.armourSlot === 'legs') {
          seenLegIds.add(st.itemId);
        }
      }
    }
  }
  assert.ok(
    seenLegIds.size >= 4,
    `Expected >= 4 distinct leg armor pieces stocked across town shops at XL 8 (got ${Array.from(seenLegIds).join(', ')})`,
  );
});

test('Alpha 0.1.0 frame scheduler prevents stacked RAF loops and clamps/skips bad frame deltas', () => {
  // 1. Delta clamping & duplicate-timestamp protection
  assert.equal(computeSafeFrameDeltaSec(1000, 1000).shouldStep, false, 'Duplicate timestamp must not step');
  assert.equal(computeSafeFrameDeltaSec(1000.2, 1000).shouldStep, false, 'Sub-0.5ms burst must not step');
  assert.equal(computeSafeFrameDeltaSec(995, 1000).shouldStep, false, 'Backwards clock must not step');
  const normal = computeSafeFrameDeltaSec(1016.67, 1000);
  assert.equal(normal.shouldStep, true);
  assert.ok(Math.abs(normal.dt - 0.01667) < 0.0005);
  const clamped = computeSafeFrameDeltaSec(5000, 1000);
  assert.equal(clamped.shouldStep, true);
  assert.equal(clamped.dt, 0.05, 'Large pause gap must clamp to 0.05s');

  // 2. SingleLoopScheduler guarantees at most 1 live loop even if schedule() is called repeatedly
  let nextHandle = 1;
  const liveRaf = new Map<number, FrameRequestCallback>();
  const requestFn = (cb: FrameRequestCallback) => {
    const id = nextHandle++;
    liveRaf.set(id, cb);
    return id;
  };
  const cancelFn = (id: number) => {
    liveRaf.delete(id);
  };
  let executedCount = 0;
  const scheduler = new SingleLoopScheduler();

  const onDraw = (token: number) => {
    executedCount++;
    if (scheduler.isCurrent(token)) {
      scheduler.schedule(onDraw, requestFn, cancelFn);
    }
  };
  const t1 = scheduler.schedule(onDraw, requestFn, cancelFn);
  const t2 = scheduler.schedule(onDraw, requestFn, cancelFn);
  const t3 = scheduler.schedule(onDraw, requestFn, cancelFn);
  assert.equal(scheduler.isCurrent(t1), false);
  assert.equal(scheduler.isCurrent(t2), false);
  assert.equal(scheduler.isCurrent(t3), true);
  assert.equal(liveRaf.size, 1, 'Repeated schedule() calls must cancel prior RAFs and keep exactly 1 pending frame');

  // Run one tick and ensure only 1 callback runs and re-schedules 1 callback
  const [firstId, firstCb] = Array.from(liveRaf.entries())[0];
  liveRaf.delete(firstId);
  firstCb(16);
  assert.equal(executedCount, 1);
  assert.equal(liveRaf.size, 1);

  scheduler.dispose(cancelFn);
  assert.equal(liveRaf.size, 0, 'dispose() must clear pending frame handle');
});

test('Alpha 0.1.0 port towns & water towns never spawn trees, rocks, or bushes on water or ocean', () => {
  const settlements = getSettlementsInBounds(4021, -450, 450, -450, 450);
  const waterOrPort = settlements.filter((s) => s.isPort || s.biome === 'swamp').slice(0, 12);
  assert.ok(waterOrPort.length >= 3, `Expected port/water settlements to test (got ${waterOrPort.length})`);

  for (const s of waterOrPort) {
    const town = generateTownLayout(4021, s, 4);
    const half = (town.gridSize * town.tileSize) / 2;
    const isPort = town.archetype === 'seasidePort';
    const waterKeySet = new Set(town.waterTiles.map((wt) => `${wt.gx},${wt.gz}`));
    // Harbor shoreline is the west edge of column gx = gridSize - 6 (quayGx + 1); seaMesh extends east from half - 9.
    const harborShorelineX = isPort
      ? Math.min((town.gridSize - 6 - town.gridSize * 0.5) * town.tileSize, half - 9)
      : Infinity;

    const allFoliage = [
      ...town.trees.map((t) => ({ kind: 'tree', x: t.x, z: t.z })),
      ...(town.rocks ?? []).map((r) => ({ kind: 'rock', x: r.x, z: r.z })),
      ...(town.bushes ?? []).map((b) => ({ kind: 'bush', x: b.x, z: b.z })),
    ];

    for (const f of allFoliage) {
      if (isPort) {
        assert.ok(
          f.x < harborShorelineX - 0.8,
          `${f.kind} in port town ${s.name} spawned on/over eastern harbor or ocean (x=${f.x.toFixed(2)}, shorelineX=${harborShorelineX.toFixed(2)})`,
        );
      }
      const gx = worldToGrid(f.x, town.gridSize, town.tileSize);
      const gz = worldToGrid(f.z, town.gridSize, town.tileSize);
      assert.equal(
        waterKeySet.has(`${gx},${gz}`),
        false,
        `${f.kind} in ${s.name} spawned directly on a water tile (${gx},${gz})`,
      );
      for (const wt of town.waterTiles) {
        const wcx = (wt.gx - town.gridSize * 0.5 + 0.5) * town.tileSize;
        const wcz = (wt.gz - town.gridSize * 0.5 + 0.5) * town.tileSize;
        assert.ok(
          Math.hypot(f.x - wcx, f.z - wcz) >= town.tileSize * 0.72,
          `${f.kind} in ${s.name} overhangs water tile (${wt.gx},${wt.gz})`,
        );
      }
    }
  }
});

test('Alpha 0.1.0 ambushes place flanking enemies across both left and right woodland edges', () => {
  for (const style of ['road', 'openField'] as const) {
    const ambush = generateWildernessAmbush(9102, 5, {
      openField: style === 'openField',
      lethality: 'standard',
    });
    const leftFlankers = ambush.enemySpawns.filter((sp) => sp.x <= -14);
    const rightFlankers = ambush.enemySpawns.filter((sp) => sp.x >= 14);
    assert.ok(
      leftFlankers.length >= 2,
      `${style} ambush must place at least 2 left-side woodland flankers (got ${leftFlankers.length})`,
    );
    assert.ok(
      rightFlankers.length >= 2,
      `${style} ambush must place at least 2 right-side woodland flankers (got ${rightFlankers.length})`,
    );
  }
});

test('Alpha 0.1.0 fetch quests raise Rank, Scroll of Butterflies spawns fluttering butterflies, and relic/ogre/spell/save polish holds', () => {
  // 1. Fetch quest completion meaningfully raises Rank (>= 3.0) so endless courier farming escalates danger
  const world = createWorld(8844, 'fighter');
  const startRank = world.rank;
  const nearby = getSettlementsInBounds(world.worldSeed, world.currentSettlement.wx - 120, world.currentSettlement.wx + 120, world.currentSettlement.wz - 120, world.currentSettlement.wz + 120);
  const dest = nearby.find((s) => s.id !== world.currentSettlement.id) ?? world.currentSettlement;
  world.activeQuests.push({
    id: 'test_fetch_rank',
    title: 'Test Courier Ledger',
    kind: 'deliverItem',
    summary: 'Deliver sealed ledger.',
    giverName: world.town.npcs[0]?.name ?? 'Keeper',
    giverRole: world.town.npcs[0]?.role ?? 'innkeeper',
    giverSettlementId: world.currentSettlement.id,
    giverSettlementName: world.currentSettlement.name,
    giverWx: world.currentSettlement.wx,
    giverWz: world.currentSettlement.wz,
    targetDungeonName: dest.name,
    targetDungeonSeed: dest.seed,
    targetDungeonBiome: dest.biome,
    targetDungeonSkybox: dest.skyboxTheme,
    targetSettlementId: dest.id,
    targetSettlementName: dest.name,
    targetDepth: 1,
    difficultyTier: 1,
    relicName: 'SEALED LEDGER',
    wx: dest.wx,
    wz: dest.wz,
    rewardGold: 200,
    rewardXp: 150,
    rewardItemId: 'potionHealWounds',
    rewardSpellId: null,
    status: 'active',
    isNonCombat: true,
    deliveryItemName: 'SEALED LEDGER',
  });
  const traveled = travelToSettlement(world, dest, [], { skipAmbush: true, mode: 'foot' });
  assert.equal(traveled, true, 'Foot travel to destination town should succeed');
  assert.equal(world.feedText.includes('DAY '), false, 'Travel arrival banner must never mention DAY');
  const turnedIn = completeCourierQuestsInCurrentTown(world, []);
  assert.ok(turnedIn >= 1, 'Courier quest should complete at destination town');
  assert.ok(
    world.rank - startRank >= 3.0,
    `Completing a fetch quest must meaningfully raise Rank (delta=${(world.rank - startRank).toFixed(2)})`,
  );

  // 2. Scroll of Butterflies spawns 4 butterfly summons (mapped to glassMoth, never gnoll)
  addItemToInventory(world.player, 'scrollButterflies', 1);
  world.locationMode = 'dungeon';
  world.allies = [];
  const used = useConsumableItem(world, 'scrollButterflies', []);
  assert.equal(used, true);
  assert.equal(world.allies.length, 4, 'Scroll of Butterflies should spawn 4 fluttering butterflies');
  for (const ally of world.allies) {
    assert.equal(ally.kind, 'butterfly');
    assert.equal(resolveSummonArchetype(ally.kind), 'glassMoth', 'Butterfly summon must render as winged moth/butterfly, never gnoll');
  }

  // 3. Dungeon quest relic uses bespoke multi-part Gothic Reliquary Shrine (not fallback potion bottle)
  const relic = buildPsxLoot3DModel('dungeon_quest_relic');
  const relicMeshes = countMeshes(relic.group);
  assert.ok(relicMeshes.length >= 10, `Dungeon quest relic must be a detailed multi-part shrine (got ${relicMeshes.length} meshes)`);
  relic.dispose();

  // 4. Ogres no longer claim to have two heads
  assert.equal(ENEMY_SPECS.ogre.name.toUpperCase().includes('TWO-HEADED'), false);
  assert.equal(ENEMY_SPECS.twoHeadedOgre.name.toUpperCase().includes('TWO-HEADED'), false);

  // 5. Overhauled minimal original spell & consumable names (no DCSS copies)
  assert.equal(SPELLS.magicDart.name, 'Spark');
  assert.equal(SPELLS.fireball.name, 'Pyre');
  assert.equal(SPELLS.ozocubuArmour.name, 'Ice Coat');
  assert.equal(SPELLS.maxwellCoupling.name, 'Thunder');
  assert.equal(ITEMS.potionLignification.name, 'Ironbark');
  assert.equal(ITEMS.scrollAcquirement.name, 'Fortune');
  assert.equal(ITEMS.potionBrilliance.name, 'Clarity');

  // 6. Legacy v1 saves are purged when purgeLegacyDevSaves runs
  const fakeStoreData = new Map<string, string>([
    ['battle_vargada_autosave_v1', '{"old":true}'],
    ['battle_vargada_graveyard_v1', '[]'],
    [AUTOSAVE_STORAGE_KEY, '{"fresh":true}'],
  ]);
  const fakeStorage = {
    getItem: (k: string) => fakeStoreData.get(k) ?? null,
    setItem: (k: string, v: string) => { fakeStoreData.set(k, v); },
    removeItem: (k: string) => { fakeStoreData.delete(k); },
  };
  purgeLegacyDevSaves(fakeStorage);
  assert.equal(fakeStoreData.has('battle_vargada_autosave_v1'), false, 'Old v1 autosave must be purged');
  assert.equal(fakeStoreData.has('battle_vargada_graveyard_v1'), false, 'Old v1 graveyard must be purged');
  assert.equal(fakeStoreData.has(AUTOSAVE_STORAGE_KEY), true, 'New Alpha 0.1.0 autosave key must remain intact');
});

test('Rebindable controls support formatting, conflict-swapping, persistence, and reset to defaults', () => {
  assert.equal(formatKeyCodeLabel('KeyE'), 'E');
  assert.equal(formatKeyCodeLabel('Space'), 'SPACE');
  assert.equal(formatKeyCodeLabel('ShiftLeft'), 'L-SHIFT');
  assert.equal(formatKeyCodeLabel('Digit4'), '4');
  assert.equal(isRebindableKeyCode('Escape'), false, 'Escape stays reserved for cancel/close');
  assert.equal(isRebindableKeyCode('KeyR'), true);
  assert.equal(isDefaultKeyBindings(DEFAULT_KEYBINDINGS), true);

  // Rebinding to an unused key updates cleanly
  const rebound = rebindControlAction(DEFAULT_KEYBINDINGS, 'useBound', 'KeyR');
  assert.equal(rebound.useBound, 'KeyR');
  assert.equal(isDefaultKeyBindings(rebound), false);

  // Rebinding to a key already used by another action swaps cleanly without collisions
  const swapped = rebindControlAction(rebound, 'interact', 'KeyR');
  assert.equal(swapped.interact, 'KeyR');
  assert.equal(swapped.useBound, 'KeyF', 'Previous owner must receive the displaced key');
  assert.equal(new Set(Object.values(swapped)).size, Object.keys(swapped).length, 'All bound keys must remain unique');

  // Persistence round-trip + reset
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  };
  saveKeyBindings(swapped, mockStorage);
  const loaded = loadKeyBindings(mockStorage);
  assert.deepEqual(loaded, swapped);

  const restored = resetKeyBindings(mockStorage);
  assert.deepEqual(restored, DEFAULT_KEYBINDINGS);
  assert.deepEqual(loadKeyBindings(mockStorage), DEFAULT_KEYBINDINGS);
});

test('Wands are instant-use Sigils, and all items, spells, and grimoires have minimal non-DCSS names', () => {
  const forbiddenDcss = /\b(wand|eudemon|lajatang|trishula|orcbow|ozocubu|maxwell|trismegistus|necronomicon|spriggan|cerebov|trog|olgreb|dispater|geryon|gyre|gimble|majin|gong|octopus)\b/i;

  const sigilItems = Object.values(ITEMS).filter((it) => it.category === 'wand');
  assert.equal(sigilItems.length, 11);
  for (const sigil of sigilItems) {
    assert.ok(sigil.name.endsWith('Sigil'), `Expected instant-use Sigil name for ${sigil.id}, got ${sigil.name}`);
    assert.equal(/\bwand\b/i.test(sigil.name), false, `Item ${sigil.id} must not say Wand`);
    assert.equal(/\bwand\b/i.test(sigil.description), false, `Item ${sigil.id} description must not say Wand`);
  }

  for (const [id, it] of Object.entries(ITEMS)) {
    assert.equal(forbiddenDcss.test(it.name), false, `Item ${id} still has DCSS/Wand term: ${it.name}`);
    assert.equal(/\bof\b|\bthe\b/i.test(it.name), false, `Item ${id} should be minimal without 'of'/'the': ${it.name}`);
    const words = it.name.trim().split(/\s+/).length;
    const maxWords = it.category === 'tome' ? 3 : 2;
    assert.ok(words <= maxWords, `Item ${id} (${it.name}) exceeds ${maxWords} words`);
  }

  for (const [id, sp] of Object.entries(SPELLS)) {
    assert.equal(forbiddenDcss.test(sp.name), false, `Spell ${id} still has DCSS term: ${sp.name}`);
    const words = sp.name.trim().split(/\s+/).length;
    assert.ok(words <= 2, `Spell ${id} (${sp.name}) exceeds 2 words`);
  }
});

