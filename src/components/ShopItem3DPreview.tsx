import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { getItemDef } from '../game/content';
import {
  buildUniqueBodyArmor3D,
  buildUniqueHeadgear3D,
  buildUniqueShield3D,
  buildUniqueWeapon3D,
} from '../game/gearModels3d';
import { buildPsxLoot3DModel } from '../game/psxLootModels';
import { applyPsxHardwareEmulation, ps1InternalPixelRatio } from '../game/psxHardware';

interface ShopItem3DPreviewProps {
  itemId: string;
  className?: string;
}

function detectSoftwareGl(): boolean {
  if (typeof document === 'undefined') return true;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

const _box = new THREE.Box3();
const _size = new THREE.Vector3();
const _center = new THREE.Vector3();

interface ActivePreview {
  group: THREE.Group;
  dispose: () => void;
}

// Wearable gear uses the exact same builders as the player doll (buildPlayerDollRig);
// everything else (potions, scrolls, rings...) falls back to the loot-pickup model.
function buildShopPreviewModel(itemId: string): ActivePreview {
  const def = getItemDef(itemId);
  const slot = def?.category === 'armour' ? def.armourSlot ?? 'body' : null;
  if (def?.category === 'weapon') return buildUniqueWeapon3D(def);
  if (slot === 'shield') return buildUniqueShield3D(def);
  if (slot === 'head') {
    const head = buildUniqueHeadgear3D(def);
    if (head) return head;
  }
  if (slot === 'body') return buildUniqueBodyArmor3D(def);
  const loot = buildPsxLoot3DModel(itemId);
  loot.glowMesh.visible = false;
  return loot;
}

/**
 * Floating, auto-rotating PS1 3D item showcase for shops & bazaars (inspired by King's Field III).
 * Transparent backdrop so the 3D item floats directly over the shop interior & merchant.
 */
export const ShopItem3DPreview: React.FC<ShopItem3DPreviewProps> = ({
  itemId,
  className = 'w-[340px] h-[230px]',
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef<{ active: boolean; lastX: number }>({ active: false, lastX: 0 });
  const yawOffsetRef = useRef<number>(0);

  const sceneRefs = useRef<{
    scene: THREE.Scene | null;
    pivot: THREE.Group | null;
    activeModel: ActivePreview | null;
  }>({ scene: null, pivot: null, activeModel: null });

  useEffect(() => {
    const host = mountRef.current;
    if (!host) return;
    const isSoft = detectSoftwareGl();

    const w = Math.max(160, host.clientWidth || 320);
    const h = Math.max(140, host.clientHeight || 220);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoft,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setPixelRatio(isSoft ? 1 : ps1InternalPixelRatio(h));
    renderer.domElement.style.imageRendering = 'pixelated';
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(34, w / h, 0.1, 25);
    camera.position.set(0, 0.25, 3.15);
    camera.lookAt(0, 0, 0);

    // Flat PS1-era studio lighting identical to the player doll (no env map, no tone mapping)
    const hemi = new THREE.HemisphereLight(0xdce6f5, 0x2c2620, 0.9);
    const key = new THREE.DirectionalLight(0xfff0d4, 1.15);
    key.position.set(2.4, 3.6, 3.2);
    const rim = new THREE.DirectionalLight(0x88b4e8, 0.4);
    rim.position.set(-2.5, 2.2, -2.6);
    scene.add(hemi, key, rim);

    const pivot = new THREE.Group();
    scene.add(pivot);

    sceneRefs.current.scene = scene;
    sceneRefs.current.pivot = pivot;

    let disposed = false;
    let frameId = 0;
    let lastTime = performance.now() * 0.001;
    let autoYaw = 0.45;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const st = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (st === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 6);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 6);
    };

    const tick = () => {
      if (disposed) return;
      const now = performance.now() * 0.001;
      const dt = Math.min(0.12, Math.max(0.001, now - lastTime));
      lastTime = now;

      if (!draggingRef.current.active) {
        autoYaw += dt * 1.05;
      }
      pivot.rotation.y = autoYaw + yawOffsetRef.current;
      pivot.position.y = Math.sin(now * 2.1) * 0.055;

      renderer.render(scene, camera);

      if (isSoft) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    const ro = new ResizeObserver(() => {
      if (disposed || !mountRef.current) return;
      const nw = Math.max(140, mountRef.current.clientWidth || 320);
      const nh = Math.max(120, mountRef.current.clientHeight || 220);
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh, false);
    });
    ro.observe(host);

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      ro.disconnect();
      if (sceneRefs.current.activeModel) {
        pivot.remove(sceneRefs.current.activeModel.group);
        sceneRefs.current.activeModel.dispose();
        sceneRefs.current.activeModel = null;
      }
      sceneRefs.current.pivot = null;
      sceneRefs.current.scene = null;
      renderer.dispose();
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Swap 3D item geometry whenever the highlighted shop item changes
  useEffect(() => {
    const pivot = sceneRefs.current.pivot;
    if (!pivot) return;
    if (sceneRefs.current.activeModel) {
      pivot.remove(sceneRefs.current.activeModel.group);
      sceneRefs.current.activeModel.dispose();
      sceneRefs.current.activeModel = null;
    }

    const built = buildShopPreviewModel(itemId);
    applyPsxHardwareEmulation(built.group);

    // Normalize bounding box & center at pivot origin so every item fills the showcase cleanly
    built.group.updateMatrixWorld(true);
    _box.setFromObject(built.group);
    _box.getSize(_size);
    _box.getCenter(_center);

    const maxDim = Math.max(0.25, _size.x, _size.y, _size.z);
    const scale = 1.62 / maxDim;
    built.group.scale.setScalar(scale);
    built.group.position.set(
      -_center.x * scale,
      -_center.y * scale,
      -_center.z * scale,
    );

    pivot.add(built.group);
    sceneRefs.current.activeModel = built;
  }, [itemId]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current = { active: true, lastX: e.clientX };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current.active) return;
    const dx = e.clientX - draggingRef.current.lastX;
    draggingRef.current.lastX = e.clientX;
    yawOffsetRef.current += dx * 0.018;
  };

  const handlePointerUp = () => {
    draggingRef.current.active = false;
  };

  return (
    <div
      data-testid="shop-item-3d-preview"
      data-item-id={itemId}
      ref={mountRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      className={`cursor-grab active:cursor-grabbing ${className}`}
      title="Drag to inspect 3D item"
    />
  );
};
