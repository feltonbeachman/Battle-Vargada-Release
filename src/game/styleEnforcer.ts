import * as THREE from 'three';

/**
 * Central PS1-era style enforcement pass. Scans an entire scene graph and
 * clamps anything that breaks the project-wide rendering norms:
 *  - bloom-style self-illumination (emissive intensity over the faint-glow cap)
 *  - oversized additive halo / flare sprites (only the loot shimmer ring keeps
 *    its deliberate, small additive treatment)
 *  - over-bright point lights punching through the torch-lit look
 * Everything must shade with the shared scene/torch lighting instead.
 */

/** Emissive cap shared with the "faint glow" rule in psxModels.test.ts (< 0.75). */
export const MAX_EMISSIVE_INTENSITY = 0.55;

/** Point-light cap — the stairs glow light (2.3) is the brightest sanctioned static light. */
export const MAX_POINT_LIGHT_INTENSITY = 1.6;

/** Any additive sprite larger than this is treated as a halo/flare and dimmed. */
const MAX_HALO_SPRITE_SCALE = 2.2;

/** Halo sprites must stay subtle; loot shimmer rings use meshes, not sprites. */
const MAX_HALO_SPRITE_OPACITY = 0.35;

/** Additive-blended glow ring/mesh opacity cap (loot shimmer rings, portal rings). */
const MAX_ADDITIVE_RING_OPACITY = 0.55;

export interface StyleEnforcementReport {
  emissiveClamps: number;
  haloSpriteClamps: number;
  ringOpacityClamps: number;
  lightClamps: number;
}

const isLambertLike = (mat: THREE.Material): mat is THREE.MeshLambertMaterial | THREE.MeshPhongMaterial | THREE.MeshStandardMaterial =>
  mat instanceof THREE.MeshLambertMaterial ||
  mat instanceof THREE.MeshPhongMaterial ||
  mat instanceof THREE.MeshStandardMaterial;

/**
 * Walks the full scene graph and clamps violations in place. Returns a report
 * of how many objects were corrected, so dev overlays/tests can surface it.
 */
export function enforcePsxStyle(scene: THREE.Object3D): StyleEnforcementReport {
  const report: StyleEnforcementReport = {
    emissiveClamps: 0,
    haloSpriteClamps: 0,
    ringOpacityClamps: 0,
    lightClamps: 0,
  };

  scene.traverse((obj) => {
    if (obj instanceof THREE.Light) {
      if (obj instanceof THREE.PointLight && obj.intensity > MAX_POINT_LIGHT_INTENSITY) {
        obj.intensity = MAX_POINT_LIGHT_INTENSITY;
        report.lightClamps++;
      }
      return;
    }

    if (obj instanceof THREE.Sprite) {
      const mat = obj.material as THREE.SpriteMaterial;
      if (mat instanceof THREE.SpriteMaterial && mat.blending === THREE.AdditiveBlending) {
        const scale = Math.max(obj.scale.x, obj.scale.y);
        if (scale > MAX_HALO_SPRITE_SCALE || mat.opacity > MAX_HALO_SPRITE_OPACITY) {
          obj.scale.setScalar(Math.min(scale, MAX_HALO_SPRITE_SCALE));
          mat.opacity = Math.min(mat.opacity, MAX_HALO_SPRITE_OPACITY);
          report.haloSpriteClamps++;
        }
      }
      return;
    }

    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat) continue;
      if (
        isLambertLike(mat) &&
        (mat.emissive.r > 0 || mat.emissive.g > 0 || mat.emissive.b > 0) &&
        mat.emissiveIntensity > MAX_EMISSIVE_INTENSITY
      ) {
        mat.emissiveIntensity = MAX_EMISSIVE_INTENSITY;
        report.emissiveClamps++;
      }
      if (
        (mat instanceof THREE.MeshBasicMaterial ||
          (mat instanceof THREE.SpriteMaterial && mat.blending === THREE.AdditiveBlending) ||
          (isLambertLike(mat) && mat.transparent)) &&
        mat.blending === THREE.AdditiveBlending &&
        mat.opacity > MAX_ADDITIVE_RING_OPACITY
      ) {
        mat.opacity = MAX_ADDITIVE_RING_OPACITY;
        report.ringOpacityClamps++;
      }
    }
  });

  return report;
}
