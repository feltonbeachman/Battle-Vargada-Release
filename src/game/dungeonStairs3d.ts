import * as THREE from 'three';

export type DungeonStairsState = 'open' | 'sealed' | 'return';

export interface BuiltDungeonStairs3D {
  group: THREE.Group;
  direction: 'down' | 'up';
  stepCount: number;
  setVisualState: (state: DungeonStairsState, nowSec: number) => void;
  dispose: () => void;
}

function createNearestDataTexture(data: Uint8Array, size: number, repeatX = 1, repeatY = 1): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makePortalStoneTexture(seed: number, darkTone: boolean): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  let s = seed >>> 0;
  const rng = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const row = Math.floor(y / 16);
      const sx = (x + (row % 2) * 16) % size;
      const mortar = y % 16 === 0 || sx % 32 === 0;
      const base = mortar ? (darkTone ? 0.24 : 0.34) : darkTone ? 0.46 : 0.64;
      const grain = (rng() - 0.5) * 0.14;
      const v = Math.max(0.1, Math.min(0.92, base + grain));
      const q = Math.round(v * 31) / 31;
      const c = Math.round(q * 255);
      data[idx] = c;
      data[idx + 1] = c;
      data[idx + 2] = c;
      data[idx + 3] = 255;
    }
  }
  return createNearestDataTexture(data, size, 1, 2);
}

function makePortalSurfaceTexture(direction: 'down' | 'up'): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  const cx = size * 0.5;
  const cy = size * 0.5;
  const isUp = direction === 'up';

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const dx = (x - cx) / (size * 0.5);
      const dy = (y - cy) / (size * 0.5);
      const r = Math.hypot(dx, dy);
      const angle = Math.atan2(dy, dx);
      // Low-res stepped concentric PS1 swirl bands (matte, no harsh neon glow)
      const wave = Math.sin(r * 13.0 - angle * 2.0) * 0.5 + 0.5;
      const band = Math.floor((1.0 - Math.min(1, r * 0.92)) * 4 + wave * 1.4) / 5;
      const edgeFade = Math.max(0.15, 1.0 - r * 0.72);
      const lum = Math.max(0.12, Math.min(0.88, (0.2 + band * 0.62) * edgeFade));

      const rCh = isUp ? lum * 0.78 : lum * 0.52;
      const gCh = isUp ? lum * 0.88 : lum * 0.62;
      const bCh = isUp ? lum * 0.82 : lum * 0.86;

      data[idx] = Math.round((Math.round(rCh * 31) / 31) * 255);
      data[idx + 1] = Math.round((Math.round(gCh * 31) / 31) * 255);
      data[idx + 2] = Math.round((Math.round(bCh * 31) / 31) * 255);
      data[idx + 3] = 255;
    }
  }
  return createNearestDataTexture(data, size, 1, 1);
}

/**
 * Builds a simple PS1-era matte stone portal archway (descending or ascending)
 * using low-res nearest-filtered procedural textures and matte Lambert materials.
 * No glow sprites, no additive rings, no flashing point lights.
 *
 * Local origin (0, 0, 0) sits flush on the dungeon floor tile.
 * Local +Z faces the open floor approach.
 */
export function buildDungeonStairs3D(direction: 'down' | 'up' = 'down'): BuiltDungeonStairs3D {
  const group = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const texs: THREE.Texture[] = [];

  const regGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const regMat = <T extends THREE.Material>(m: T): T => {
    mats.push(m);
    return m;
  };
  const regTex = <T extends THREE.Texture>(t: T): T => {
    texs.push(t);
    return t;
  };

  const isUp = direction === 'up';
  const stoneTex = regTex(makePortalStoneTexture(isUp ? 4011 : 2029, false));
  const darkStoneTex = regTex(makePortalStoneTexture(isUp ? 7103 : 5119, true));
  const portalTex = regTex(makePortalSurfaceTexture(direction));

  const stoneMat = regMat(
    new THREE.MeshLambertMaterial({
      map: stoneTex,
      color: isUp ? 0x9b9586 : 0x767572,
      flatShading: true,
    }),
  );
  const darkStoneMat = regMat(
    new THREE.MeshLambertMaterial({
      map: darkStoneTex,
      color: isUp ? 0x6b675d : 0x4b4b4c,
      flatShading: true,
    }),
  );
  const sealGateMat = regMat(
    new THREE.MeshLambertMaterial({
      map: darkStoneTex,
      color: 0x5c412c,
      flatShading: true,
    }),
  );
  const portalMat = regMat(
    new THREE.MeshLambertMaterial({
      map: portalTex,
      color: isUp ? 0x8aa89c : 0x5d7094,
      emissive: new THREE.Color(isUp ? 0x263830 : 0x1c263b),
      emissiveIntensity: 0.28,
      flatShading: true,
      side: THREE.DoubleSide,
    }),
  );

  const addMesh = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    pos: [number, number, number],
    rot: [number, number, number] = [0, 0, 0],
    parent: THREE.Object3D = group,
  ): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(pos[0], pos[1], pos[2]);
    m.rotation.set(rot[0], rot[1], rot[2]);
    m.frustumCulled = false;
    parent.add(m);
    return m;
  };

  // 1. Simple Stone Threshold Plinth
  addMesh(regGeo(new THREE.BoxGeometry(2.36, 0.16, 0.94)), darkStoneMat, [0, 0.08, 0]);

  // 2. Simple Stone Portal Frame (two rough pillars + solid lintel + capstone)
  for (const sx of [-1, 1]) {
    addMesh(regGeo(new THREE.BoxGeometry(0.46, 0.24, 0.72)), darkStoneMat, [sx * 0.98, 0.24, 0]);
    addMesh(regGeo(new THREE.BoxGeometry(0.36, 2.34, 0.58)), stoneMat, [sx * 0.98, 1.52, 0]);
    addMesh(regGeo(new THREE.BoxGeometry(0.46, 0.2, 0.68)), darkStoneMat, [sx * 0.98, 2.74, 0]);
  }
  addMesh(regGeo(new THREE.BoxGeometry(2.48, 0.34, 0.68)), stoneMat, [0, 2.98, 0]);
  addMesh(regGeo(new THREE.BoxGeometry(2.14, 0.14, 0.54)), darkStoneMat, [0, 3.22, 0]);

  // 3. Recessed Flat Portal Plane (double-sided matte PSX vortex texture)
  addMesh(regGeo(new THREE.BoxGeometry(1.6, 2.52, 0.1)), portalMat, [0, 1.42, 0]);

  // 4. Iron Portcullis Bars (shown only when sealed for a boss/relic floor)
  const sealGate = new THREE.Group();
  sealGate.position.set(0, 0, 0.22);
  for (let bx = -0.64; bx <= 0.64; bx += 0.32) {
    addMesh(regGeo(new THREE.BoxGeometry(0.07, 2.48, 0.07)), sealGateMat, [bx, 1.4, 0], [0, 0, 0], sealGate);
  }
  addMesh(regGeo(new THREE.BoxGeometry(1.62, 0.09, 0.08)), sealGateMat, [0, 0.95, 0], [0, 0, 0], sealGate);
  addMesh(regGeo(new THREE.BoxGeometry(1.62, 0.09, 0.08)), sealGateMat, [0, 1.95, 0], [0, 0, 0], sealGate);
  sealGate.visible = false;
  group.add(sealGate);

  const setVisualState = (state: DungeonStairsState, _nowSec: number) => {
    sealGate.visible = state === 'sealed';
    if (state === 'sealed') {
      portalMat.color.setHex(0x2d3038);
      portalMat.emissive.setHex(0x101218);
      portalMat.emissiveIntensity = 0.08;
    } else if (state === 'return') {
      portalMat.color.setHex(0x9a8458);
      portalMat.emissive.setHex(0x3a2e18);
      portalMat.emissiveIntensity = 0.28;
    } else {
      portalMat.color.setHex(isUp ? 0x8aa89c : 0x5d7094);
      portalMat.emissive.setHex(isUp ? 0x263830 : 0x1c263b);
      portalMat.emissiveIntensity = 0.28;
    }
  };

  return {
    group,
    direction,
    stepCount: 0,
    setVisualState,
    dispose: () => {
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      for (const t of texs) t.dispose();
    },
  };
}
