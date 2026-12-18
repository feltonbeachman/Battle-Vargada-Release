import * as THREE from 'three';
import type { RoomTextureSet } from './textures';

export interface TitleLakeBundle {
  group: THREE.Group;
  waterMesh: THREE.Mesh;
  waterTexture: THREE.Texture;
  mistPlanes: {
    mesh: THREE.Mesh;
    baseX: number;
    baseY: number;
    baseZ: number;
    speed: number;
    phase: number;
  }[];
  ashPoints: THREE.Points;
  ashPositions: Float32Array;
  ripples: { mesh: THREE.Mesh; phase: number; baseScale: number }[];
  skyDome: THREE.Mesh;
  update: (timeSec: number, dt: number, camera: THREE.PerspectiveCamera) => void;
  dispose: () => void;
}

/**
 * Pure pitch-black King's Field PS1 Title Screen Void:
 * Solid black expanse with zero floating particles or objects.
 */
export function buildTitleBlastedLake(
  textures: RoomTextureSet,
  _isSoftwareGl = false,
): TitleLakeBundle {
  const group = new THREE.Group();

  const skyGeo = new THREE.SphereGeometry(90, 12, 8);
  const skyMat = new THREE.MeshBasicMaterial({
    color: 0x000000,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  group.add(skyDome);

  // Subtle dummy waterMesh to preserve TitleLakeBundle contract
  const dummyTex = textures.rustWallColor;
  const waterMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(0.01, 0.01),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  waterMesh.visible = false;
  group.add(waterMesh);

  // Pure solid black title screen — no floating particles or specks
  const ashPositions = new Float32Array(0);
  const ashGeo = new THREE.BufferGeometry();
  ashGeo.setAttribute('position', new THREE.BufferAttribute(ashPositions, 3));
  const ashMat = new THREE.PointsMaterial({
    color: 0x000000,
    size: 0,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const ashPoints = new THREE.Points(ashGeo, ashMat);
  ashPoints.visible = false;
  group.add(ashPoints);

  const mistPlanes: TitleLakeBundle['mistPlanes'] = [];
  const ripples: TitleLakeBundle['ripples'] = [];

  const update = (_timeSec: number, _dt: number, camera: THREE.PerspectiveCamera): void => {
    camera.position.set(0, 0.25, 0);
    camera.lookAt(0, 0.15, -13.5);
  };

  const dispose = (): void => {
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m.dispose();
      }
    });
  };

  return {
    group,
    waterMesh,
    waterTexture: dummyTex,
    mistPlanes,
    ashPoints,
    ashPositions,
    ripples,
    skyDome,
    update,
    dispose,
  };
}
