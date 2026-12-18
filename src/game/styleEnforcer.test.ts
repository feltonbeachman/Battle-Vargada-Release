import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { MAX_EMISSIVE_INTENSITY, MAX_POINT_LIGHT_INTENSITY, enforcePsxStyle } from './styleEnforcer';

function flushMeshes(mat: THREE.Material, count = 3): THREE.Group {
  const group = new THREE.Group();
  const geo = new THREE.BoxGeometry(0.2, 0.2, 0.2);
  for (let i = 0; i < count; i++) {
    group.add(new THREE.Mesh(geo, mat));
  }
  return group;
}

test('style enforcer clamps bloom-style emissive intensity on every material type', () => {
  const lambert = new THREE.MeshLambertMaterial({ emissive: 0xffffff, emissiveIntensity: 2.4 });
  const phong = new THREE.MeshPhongMaterial({ emissive: 0xffffff, emissiveIntensity: 1.8 });
  const standard = new THREE.MeshStandardMaterial({ emissive: 0xffffff, emissiveIntensity: 3.0 });

  const scene = new THREE.Scene();
  scene.add(flushMeshes(lambert, 2));
  scene.add(flushMeshes(phong, 2));
  scene.add(flushMeshes(standard, 2));

  const report = enforcePsxStyle(scene);
  assert.equal(report.emissiveClamps, 3, 'One clamp per emissive material instance, not per mesh');
  assert.equal(lambert.emissiveIntensity, MAX_EMISSIVE_INTENSITY);
  assert.equal(phong.emissiveIntensity, MAX_EMISSIVE_INTENSITY);
  assert.equal(standard.emissiveIntensity, MAX_EMISSIVE_INTENSITY);
  assert.ok(lambert.emissiveIntensity < 0.75, 'Clamp must stay below the faint-glow test threshold of 0.75');
});

test('style enforcer leaves faint glow and sanctioned shading untouched', () => {
  const faint = new THREE.MeshLambertMaterial({ emissive: 0x8be0ff, emissiveIntensity: 0.45 });
  const unlit = new THREE.MeshLambertMaterial({ color: 0x5a5852 });

  const scene = new THREE.Scene();
  scene.add(flushMeshes(faint));
  scene.add(flushMeshes(unlit));

  const report = enforcePsxStyle(scene);
  assert.equal(report.emissiveClamps, 0, 'Faint-glow and plain shading must not be modified');
  assert.equal(faint.emissiveIntensity, 0.45);
});

test('style enforcer dims oversized additive halo sprites but keeps small shimmer rings', () => {
  const scene = new THREE.Scene();

  const haloMat = new THREE.SpriteMaterial({
    color: 0x8be0ff,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
  });
  const halo = new THREE.Sprite(haloMat);
  halo.scale.setScalar(4.5);
  scene.add(halo);

  // Loot-style shimmer ring: additive mesh, small and faint — must be untouched
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x8be0ff,
    transparent: true,
    opacity: 0.3,
    blending: THREE.AdditiveBlending,
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.26, 0.52, 18), ringMat);
  scene.add(ring);

  const report = enforcePsxStyle(scene);
  assert.equal(report.haloSpriteClamps, 1, 'Only the oversized halo sprite should be clamped');
  assert.ok(halo.scale.x <= 2.2, 'Halo sprite scale must be capped');
  assert.ok(haloMat.opacity <= 0.5, 'Halo sprite opacity must be capped');
  assert.equal(ringMat.opacity, 0.3, 'Loot shimmer ring must keep its deliberate faint additive look');
});

test('style enforcer caps over-bright point lights below the stairs-glow ceiling', () => {
  const scene = new THREE.Scene();
  const wild = new THREE.PointLight(0xffffff, 6.0, 12, 1.6);
  const stairsGlow = new THREE.PointLight(0x8be0ff, MAX_POINT_LIGHT_INTENSITY, 10.5, 1.55);
  scene.add(wild, stairsGlow);

  const report = enforcePsxStyle(scene);
  assert.equal(report.lightClamps, 1, 'Only the over-bright light should be clamped');
  assert.equal(wild.intensity, MAX_POINT_LIGHT_INTENSITY);
  assert.equal(stairsGlow.intensity, MAX_POINT_LIGHT_INTENSITY, 'Sanctioned stairs glow stays untouched');
});

test('style enforcer caps over-opaque additive glow rings on scene rebuild artifacts', () => {
  const scene = new THREE.Scene();
  const hotRingMat = new THREE.MeshBasicMaterial({
    color: 0xffd166,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const hotRing = new THREE.Mesh(new THREE.RingGeometry(0.85, 1.25, 20), hotRingMat);
  scene.add(hotRing);

  const report = enforcePsxStyle(scene);
  assert.equal(report.ringOpacityClamps, 1);
  assert.ok(hotRingMat.opacity <= 0.78);
});
