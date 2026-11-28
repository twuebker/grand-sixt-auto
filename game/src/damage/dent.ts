import * as THREE from 'three';
import type { CarVisual } from '../car/carModel';
import type { LampRange } from '../car/lamps';

/**
 * Dents in a car visual: the vertices of the body (and of the logo and lamp decals on it) near the impact are pushed
 * into the car, most at the centre, fading to nothing at the edge, with a little noise so it reads as crumpled metal
 * rather than a smooth dimple. A lamp inside a hard dent breaks (its decal collapses, it no longer lights up).
 *
 * Done once per crash on the CPU: no extra draw calls and no shader cost. A visual's geometry is often shared (the
 * parked cars of a model, the logo cache), so a mesh gets its own copy the first time it is dented; `repair` puts the
 * shared one back.
 */
export interface Dent {
  /** impact point and the direction of the push (into the car), in the visual's frame (CarVisual.group) */
  center: THREE.Vector3;
  dir: THREE.Vector3;
  /** reach (m) and how deep the centre goes in (m) */
  radius: number;
  depth: number;
  /** a lamp this close to the impact breaks */
  breakLamps: boolean;
}

/** deepest a point of the body can be pushed in, in total over all crashes (m) */
const MAX_DENT = 0.35;
const originals = new WeakMap<THREE.Mesh, THREE.BufferGeometry>();

/** The visual's meshes that are part of the body shell: not the wheels, not the steering wheel. */
function shellMeshes(v: CarVisual): THREE.Mesh[] {
  const skip = new Set<THREE.Object3D>();
  for (const w of v.wheels) w.traverse((o) => skip.add(o));
  v.steering?.node.traverse((o) => skip.add(o));
  const out: THREE.Mesh[] = [];
  v.group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || skip.has(m)) return;
    const p = m.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (p && !(p as unknown as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute && p.array instanceof Float32Array) out.push(m);
  });
  return out;
}

const hash = (x: number, y: number, z: number) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
const _toGroup = new THREE.Matrix4(), _toMesh = new THREE.Matrix4(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
const _s = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _n = new THREE.Vector3();

/** Dents the visual; returns how many lamps broke. */
export function dent(v: CarVisual, d: Dent): number {
  v.group.updateMatrixWorld(true);
  const groupInv = new THREE.Matrix4().copy(v.group.matrixWorld).invert();
  let broken = 0;
  for (const mesh of shellMeshes(v)) {
    _toGroup.multiplyMatrices(groupInv, mesh.matrixWorld);
    _toMesh.copy(_toGroup).invert();
    const scale = _s.setFromMatrixScale(_toGroup).x || 1;
    _c.copy(d.center).applyMatrix4(_toMesh);
    _d.copy(d.dir).transformDirection(_toMesh);
    const R = d.radius / scale, depth = d.depth / scale, cap = MAX_DENT / scale;
    // most meshes are far from the impact: leave them (and their shared geometry) alone
    const g0 = mesh.geometry;
    if (!g0.boundingSphere) g0.computeBoundingSphere();
    if (g0.boundingSphere!.distanceToPoint(_c) > R) continue;
    if (!originals.has(mesh)) { originals.set(mesh, g0); mesh.geometry = g0.clone(); }
    const g = mesh.geometry;
    const pos = g.getAttribute('position') as THREE.BufferAttribute, p = pos.array as Float32Array;
    const total: Float32Array = g.userData.dentTotal ??= new Float32Array(pos.count);
    const moved = new Uint8Array(pos.count);
    let any = false;
    for (let i = 0; i < pos.count; i++) {
      const dx = p[i * 3] - _c.x, dy = p[i * 3 + 1] - _c.y, dz = p[i * 3 + 2] - _c.z;
      const dist = Math.sqrt(dx * dx + dz * dz + (dy * dy) / 0.64); // a little flatter than round: bumpers, doors
      if (dist >= R) continue;
      if (dx * _d.x + dy * _d.y + dz * _d.z > R * 0.8) continue; // deep inside the car: the far side, the cabin
      const f = 1 - dist / R;
      const n = hash(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
      let push = depth * f * f * (0.4 + n); // uneven: crumpled, not a smooth dimple
      push = Math.min(push, cap - total[i]);
      if (push <= 0) continue;
      total[i] += push;
      p[i * 3] += _d.x * push; p[i * 3 + 1] += _d.y * push - push * (0.35 * n - 0.1); p[i * 3 + 2] += _d.z * push;
      moved[i] = 1; any = true;
    }
    if (!any) continue;
    pos.needsUpdate = true;
    // dented triangles get flat normals: creased, catching the light like bent sheet metal
    const nor = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
    if (nor) {
      const idx = g.index, tris = (idx ? idx.count : pos.count) / 3;
      for (let t = 0; t < tris; t++) {
        const ia = idx ? idx.getX(t * 3) : t * 3, ib = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, ic = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        if (!moved[ia] && !moved[ib] && !moved[ic]) continue;
        _a.fromBufferAttribute(pos, ib).sub(_s.fromBufferAttribute(pos, ia));
        _b.fromBufferAttribute(pos, ic).sub(_s);
        _n.crossVectors(_a, _b).normalize();
        for (const k of [ia, ib, ic]) nor.setXYZ(k, _n.x, _n.y, _n.z);
      }
      nor.needsUpdate = true;
    }
    g.computeBoundingSphere();
    // lamps in a hard dent break: their decal collapses to a point
    const lamps = g.userData.lamps as (LampRange & { broken?: boolean })[] | undefined;
    if (lamps && d.breakLamps) {
      for (const l of lamps) {
        if (l.broken || _a.fromArray(l.center).distanceTo(_c) > R * 0.8 + 0.1) continue;
        l.broken = true; broken++;
        for (let i = l.start + 1; i < l.start + l.count; i++) pos.setXYZ(i, pos.getX(l.start), pos.getY(l.start), pos.getZ(l.start));
      }
    }
  }
  return broken;
}

/** Undoes every dent (and broken lamp) of the visual. */
export function repair(v: CarVisual): void {
  v.group.traverse((o) => {
    const m = o as THREE.Mesh;
    const g = m.isMesh ? originals.get(m) : undefined;
    if (!g) return;
    m.geometry.dispose();
    m.geometry = g;
    originals.delete(m);
  });
}
