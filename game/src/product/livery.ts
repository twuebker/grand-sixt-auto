import * as THREE from 'three';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';
import type { LiverySpec } from '../car/carSpec';

/**
 * Sixt logos on vehicle bodies: a logo texture projected onto the body on both sides (mirrored), as ONE extra mesh
 * per car or per batch of cars. The drivable rental cars get it from their CarSpec (`livery`), the display cars of
 * the lot from src/product/showroom.ts. Traffic carries none. `?livery=none` turns it off.
 */
export const liveryEnabled = typeof location === 'undefined' || new URLSearchParams(location.search).get('livery') !== 'none';

const BASE = import.meta.env.BASE_URL + 'assets/';
/** the two logo textures: white letters (for dark paint) and black letters (for light paint); the arc is orange */
export const LOGO = {
  white: { texture: 'livery/sixt_white.webp', aspect: 983 / 440 },
  black: { texture: 'livery/sixt_black.webp', aspect: 1024 / 458 },
} as const;

const materials = new Map<string, THREE.MeshStandardMaterial>();
/** One shared material per logo texture. */
export function logoMaterial(texture: string): THREE.MeshStandardMaterial {
  let m = materials.get(texture);
  if (!m) {
    const tex = new THREE.TextureLoader().load(BASE + texture);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    m = new THREE.MeshStandardMaterial({
      map: tex, transparent: true, depthWrite: false, roughness: 0.32, metalness: 0,
      // sits exactly on the paint: pull it toward the camera so it never z-fights
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    });
    m.name = 'Livery';
    materials.set(texture, m);
  }
  return m;
}

/**
 * Logo geometry on both sides of a body (in the body's frame). `center` is the logo centre on the LEFT side (+X);
 * the right side mirrors it. The projector reaches `depth` metres across the surface around center.x, so it only
 * catches that side. Returns null when nothing was hit.
 */
export function sideLogoGeometry(body: THREE.BufferGeometry, center: readonly [number, number, number], width: number, aspect: number, depth = 0.5): THREE.BufferGeometry | null {
  const target = new THREE.Mesh(body);
  target.updateMatrixWorld(true);
  const [x, y, z] = center;
  const size = new THREE.Vector3(width, width / aspect, depth);
  const sides: THREE.BufferGeometry[] = [];
  // the projector looks along its local +Z: turned to face +X (left side) and -X (right side). On both sides the
  // texture's u then runs from the front of the car to the back, so the logo reads correctly from outside.
  for (const s of [1, -1]) {
    const g = new DecalGeometry(target, new THREE.Vector3(s * x, y, z), new THREE.Euler(0, s * Math.PI / 2, 0), size);
    if (g.getAttribute('position').count) sides.push(g);
  }
  if (sides.length < 2) return sides[0] ?? null;
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const a = sides[0].getAttribute(name), b = sides[1].getAttribute(name);
    const arr = new Float32Array((a.count + b.count) * a.itemSize);
    arr.set(a.array as Float32Array); arr.set(b.array as Float32Array, a.count * a.itemSize);
    out.setAttribute(name, new THREE.BufferAttribute(arr, a.itemSize));
  }
  return out;
}

/**
 * One logo on the front of a body (e.g. a motorbike's fairing), in the body's frame: the projector stands at `center`
 * and reaches `depth` metres along the vehicle, its texture reading left to right for someone facing the vehicle.
 */
export function frontLogoGeometry(body: THREE.BufferGeometry, center: readonly [number, number, number], width: number, aspect: number, depth = 0.25): THREE.BufferGeometry | null {
  const target = new THREE.Mesh(body);
  target.updateMatrixWorld(true);
  const g = new DecalGeometry(target, new THREE.Vector3(...center), new THREE.Euler(0, Math.PI, 0), new THREE.Vector3(width, width / aspect, depth));
  if (!g.getAttribute('position').count) return null;
  // the projector looks back at the vehicle, so its texture comes out mirrored for someone in front: flip it
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));
  return g;
}

/** A logo mesh (shadow-receiving, drawn after the paint). */
export function logoMesh(geo: THREE.BufferGeometry, texture: string): THREE.Mesh {
  const mesh = new THREE.Mesh(geo, logoMaterial(texture));
  mesh.name = 'Livery';
  mesh.receiveShadow = true;
  mesh.renderOrder = 1; // after the glass, which it never overlaps
  return mesh;
}

/** Decal geometry per paint geometry (all parked cars of a model share it). */
const cache = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry | null>();

/**
 * The door logo of a drivable car whose body paint is `paint` (in the car's own frame). `offsetY` shifts the
 * model-frame `spec.center` into that frame (e.g. -rideHeight for geometry already in the physics body frame).
 * Returns null when the car has no livery, the livery is switched off, or the projection hits no paint.
 */
export function buildLivery(paint: THREE.BufferGeometry | undefined, spec: LiverySpec | undefined, offsetY = 0): THREE.Mesh | null {
  if (!liveryEnabled || !spec || !paint) return null;
  if (!cache.has(paint)) cache.set(paint, sideLogoGeometry(paint, [spec.center[0], spec.center[1] + offsetY, spec.center[2]], spec.width, spec.aspect, spec.depth));
  const geo = cache.get(paint)!;
  if (!geo) { console.warn('livery: the projection missed the body paint', spec); return null; }
  return logoMesh(geo, spec.texture);
}
