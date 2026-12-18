import * as THREE from 'three';

/**
 * Emulates classic PS1-era hardware & software limitations on top of WebGL:
 *  - Fixed-point vertex snapping (the signature PS1 polygon wobble) — no subpixel
 *    vertex precision, so geometry jitters between a coarse screen-space grid.
 *  - Affine texture mapping — the PS1 had no perspective correction, so textures
 *    swim and warp across large polygons. Emulated with the uv*w / w trick.
 *  - Low internal render resolution (~240p) upscaled with hard pixels.
 *  - 15-bit color output (32 levels per channel) with 4x4 ordered dithering,
 *    exactly like the PS1's framebuffer dither.
 */

/** Coarse screen-space grid vertices snap to (PS1 had no subpixel precision). */
const PS1_JITTER_GRID = 240.0;

/** Internal render target height in lines — classic 240p console mode. */
export const PS1_INTERNAL_HEIGHT = 240;

const WOBBLE_KEY = 'psxWobble';
const AFFINE_KEY = 'psxAffine';

/**
 * Patches a material's vertex shader to snap vertices to a fixed-point
 * screen-space grid. Safe to call repeatedly (idempotent via userData).
 */
export function applyPs1VertexWobble(material: THREE.Material): boolean {
  const data = material.userData as Record<string, unknown>;
  if (data[WOBBLE_KEY]) return false;
  data[WOBBLE_KEY] = true;

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uPsxJitterGrid = { value: PS1_JITTER_GRID };
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'uniform float uPsxJitterGrid;\nvoid main() {')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
	// PS1 fixed-point vertex snapping: no subpixel vertex precision
	gl_Position.xy = floor(gl_Position.xy / gl_Position.w * uPsxJitterGrid) / uPsxJitterGrid * gl_Position.w;
`,
      );
  };
  material.customProgramCacheKey = () => 'psx-wobble';
  material.needsUpdate = true;
  return true;
}

/**
 * Patches a mapped material to interpolate its diffuse texture affinely
 * (no perspective correction). Retained for optional use — affine warping
 * disorients on large close-up triangles, so it is not applied by default.
 */
export function applyPs1AffineMapping(material: THREE.Material): boolean {
  if (!('map' in material) || !(material as THREE.MeshLambertMaterial).map) return false;
  const data = material.userData as Record<string, unknown>;
  if (data[AFFINE_KEY]) return false;
  data[AFFINE_KEY] = true;

  const prevOnBeforeCompile = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    prevOnBeforeCompile.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'varying vec2 vPsxMapUv;\nvarying float vPsxW;\nvoid main() {')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
	vPsxW = gl_Position.w;
	vPsxMapUv = vMapUv * gl_Position.w;
`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        'void main() {',
        'varying vec2 vPsxMapUv;\nvarying float vPsxW;\nvoid main() {',
      )
      .replace(
        '#include <map_fragment>',
        `	vec2 psxUv = vPsxMapUv / vPsxW;
	#define vMapUv psxUv
	#include <map_fragment>
	#undef vMapUv
`,
      );
  };
  material.customProgramCacheKey = () => 'psx-wobble-affine';
  material.needsUpdate = true;
  return true;
}

export interface PsxHardwareReport {
  wobbled: number;
  nearestFiltered: number;
}

/**
 * Applies PS1 hardware emulation to every material in the scene graph:
 * fixed-point vertex snapping plus nearest-neighbor texture sampling
 * (no bilinear smoothing — chunky 1:1 pixels like real PS1 hardware).
 */
export function applyPsxHardwareEmulation(root: THREE.Object3D): PsxHardwareReport {
  const report: PsxHardwareReport = { wobbled: 0, nearestFiltered: 0 };
  const seen = new Set<THREE.Material>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (obj instanceof THREE.Sprite || !mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat || seen.has(mat)) continue;
      seen.add(mat);
      if (applyPs1VertexWobble(mat)) report.wobbled++;
      const mapped = mat as THREE.MeshLambertMaterial;
      if (mapped.map && mapped.map.magFilter !== THREE.NearestFilter) {
        mapped.map.magFilter = THREE.NearestFilter;
        mapped.map.minFilter = THREE.NearestFilter;
        mapped.map.generateMipmaps = false;
        mapped.map.needsUpdate = true;
        report.nearestFiltered++;
      }
    }
  });
  return report;
}

/** Pixel ratio that renders internally at ~240 lines regardless of window size. */
export function ps1InternalPixelRatio(cssHeight: number): number {
  return Math.min(1, PS1_INTERNAL_HEIGHT / Math.max(1, cssHeight));
}

/**
 * Final framebuffer pass: 15-bit color quantization (5 bits per channel) —
 * the PS1's output-stage color depth. Ordered dithering removed per user
 * request: the Bayer crosshatch read as a visible "ball" mesh pattern.
 */
export const PS1_DITHER_SHADER = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;

    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      c = floor(clamp(c, 0.0, 1.0) * 31.0 + 0.5) / 31.0;
      gl_FragColor = vec4(c, 1.0);
    }
  `,
};
