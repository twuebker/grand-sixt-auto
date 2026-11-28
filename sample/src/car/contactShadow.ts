import * as THREE from 'three';
import type { CarSpec } from './carSpec';

/**
 * Soft contact shadow under a car: one flat quad with a baked radial gradient (multiply-darkened ground,
 * reads as ambient occlusion). Works on every tier, also where the sun shadow is cut short, and costs one
 * draw per car (or one per instanced traffic set).
 */
let tex: THREE.CanvasTexture | null = null;
function blobTexture(): THREE.CanvasTexture {
  if (tex) return tex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 8, 64, 64, 64);
  grad.addColorStop(0, 'rgba(0,0,0,1)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.85)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  tex = new THREE.CanvasTexture(c);
  return tex;
}

const material = new THREE.MeshBasicMaterial({
  color: 0x000000, transparent: true, opacity: 0.62, depthWrite: false,
  polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
});

/** Quad in the body frame (origin = physics body, ground at -rideHeight). */
function blobGeometry(dims: CarSpec['dims']): THREE.PlaneGeometry {
  return new THREE.PlaneGeometry(dims.halfWidth * 2 * 1.22, dims.halfLength * 2 * 1.12)
    .rotateX(-Math.PI / 2)
    .translate(0, -dims.rideHeight + 0.015, dims.centerZ);
}

/**
 * Every car's blob in ONE instanced draw: tracked objects (hero, parked cars) are read from their world
 * matrices each frame, traffic writes its own range of slots.
 */
class ContactShadows {
  private mesh: THREE.InstancedMesh | null = null;
  private tracked: THREE.Object3D[] = [];
  private external: THREE.Matrix4[] = [];
  private externalCount = 0;

  /** Add the shared mesh to the scene (once). */
  attach(scene: THREE.Scene, dims: CarSpec['dims'], capacity = 64): void {
    material.alphaMap = blobTexture();
    const m = new THREE.InstancedMesh(blobGeometry(dims), material, capacity);
    m.frustumCulled = false;
    m.renderOrder = -1;
    m.count = 0;
    m.name = 'contactShadows';
    scene.add(m);
    this.mesh = m;
  }

  /** A car visual group whose origin is the physics body; its blob shows while it is in the scene and visible. */
  track(obj: THREE.Object3D): void { this.tracked.push(obj); }

  /** Traffic: number of externally written slots this frame and their matrices (body pose). */
  setExternalCount(n: number): void {
    while (this.external.length < n) this.external.push(new THREE.Matrix4());
    this.externalCount = n;
  }
  setExternal(i: number, m: THREE.Matrix4): void { this.external[i].copy(m); }

  /** Call once per frame before rendering. */
  update(): void {
    const mesh = this.mesh;
    if (!mesh) return;
    const cap = mesh.instanceMatrix.count;
    let k = 0;
    for (const o of this.tracked) {
      if (k >= cap) break;
      if (!o.parent || !o.visible) continue;
      o.updateWorldMatrix(true, false);
      mesh.setMatrixAt(k++, o.matrixWorld);
    }
    for (let i = 0; i < this.externalCount && k < cap; i++) mesh.setMatrixAt(k++, this.external[i]);
    mesh.count = k;
    mesh.instanceMatrix.needsUpdate = true;
  }
}

export const contactShadows = new ContactShadows();
