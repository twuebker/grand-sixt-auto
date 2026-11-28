import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RAPIER } from '../core/physics';
import { quality } from '../core/config';
import { GRID, ROAD_W, CURB_H, roadCoord } from '../world/layout';
import { DIRS, inGrid, step, type Node } from './laneGraph';

/**
 * Traffic lights at every junction with three or more roads. One signal head per approach, on the near-right
 * corner just before the stop line. Each junction alternates its two axes:
 *   green GREEN s → amber AMBER s → all red ALL_RED s → the other axis …
 * with a per-junction offset so the city doesn't switch in lockstep.
 *
 * The lamps are one InstancedMesh (one draw call). Which lamp is lit is computed in the vertex shader from a
 * shared clock and a static per-instance (offset, axis) attribute, so nothing is uploaded per frame and the
 * InstanceCuller can repack the instances freely. `state()` evaluates the same function for the AI.
 */
export const GREEN = 13, AMBER = 3, ALL_RED = 2;
const HALF_CYCLE = GREEN + AMBER + ALL_RED;
const CYCLE = HALF_CYCLE * 2;

export type SignalState = 'green' | 'amber' | 'red';

/** Distance from the junction centre to the stop line (matches the road markings in world/city.ts). */
export const STOP_LINE = ROAD_W / 2 + 3.6;

const H = ROAD_W / 2;
const key = (n: Node) => n.i * 64 + n.j;

export class TrafficSignals {
  readonly mesh: THREE.InstancedMesh;
  private offsets = new Map<number, number>();
  private time = { value: 0 };
  /** for debugging / tests: number of signal heads */
  readonly heads: number;

  /** `model`: another signal to draw (e.g. the city kit's, world/kitCity.ts), with vertex colours and a `lamp`
   *  attribute like signalGeometry(), lenses toward local +Z; default the built-in one */
  constructor(world: RAPIER.World, model?: THREE.BufferGeometry) {
    const fixed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const mats: THREE.Matrix4[] = [];
    const sig: number[] = [];
    for (let i = 0; i <= GRID; i++) for (let j = 0; j <= GRID; j++) {
      const at = { i, j };
      const roads = [0, 1, 2, 3].filter((d) => inGrid(step(at, d)));
      if (roads.length < 3) continue; // city corners: just a bend
      // deterministic pseudo-random offset per junction
      const off = ((i * 7.31 + j * 3.17) % 1) * CYCLE;
      this.offsets.set(key(at), off);
      const cx = roadCoord(i), cz = roadCoord(j);
      for (let d = 0; d < 4; d++) {
        // traffic travelling in direction d approaches from the opposite side
        if (!inGrid(step(at, (d + 2) % 4))) continue;
        const [dx, dz] = DIRS[d];
        const rx = -dz, rz = dx; // right of travel
        const back = STOP_LINE - 0.3, side = H + 0.55;
        const x = cx - dx * back + rx * side, z = cz - dz * back + rz * side;
        // local +z faces the approaching drivers (i.e. against the travel direction)
        const m = new THREE.Matrix4().compose(new THREE.Vector3(x, CURB_H, z),
          new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-dx, -dz)), new THREE.Vector3(1, 1, 1));
        mats.push(m);
        sig.push(off, d % 2);
        world.createCollider(RAPIER.ColliderDesc.cylinder(1.6, 0.1).setTranslation(x, CURB_H + 1.6, z), fixed);
      }
    }
    this.heads = mats.length;

    const geo = model ? model.clone() : signalGeometry();
    geo.setAttribute('aSig', new THREE.InstancedBufferAttribute(new Float32Array(sig), 2));
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.2, side: THREE.DoubleSide });
    const time = this.time;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uSigTime = time;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
attribute float lamp;
attribute vec2 aSig;
uniform float uSigTime;
varying vec3 vLampGlow;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  float t = mod(uSigTime + aSig.x + aSig.y * ${HALF_CYCLE.toFixed(1)}, ${CYCLE.toFixed(1)});
  float st = t < ${GREEN.toFixed(1)} ? 3.0 : (t < ${(GREEN + AMBER).toFixed(1)} ? 2.0 : 1.0);
  vec3 c = lamp < 1.5 ? vec3(1.0, 0.07, 0.03) : (lamp < 2.5 ? vec3(1.0, 0.5, 0.03) : vec3(0.08, 1.0, 0.45));
  vLampGlow = (lamp > 0.5 && abs(lamp - st) < 0.1) ? c * 2.2 : vec3(0.0);
}`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
varying vec3 vLampGlow;`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance += vLampGlow;`);
    };
    mat.customProgramCacheKey = () => 'traffic-signals';

    this.mesh = new THREE.InstancedMesh(geo, mat, mats.length);
    mats.forEach((m, k) => this.mesh.setMatrixAt(k, m));
    this.mesh.castShadow = quality.tier === 'high';
    this.mesh.receiveShadow = true;
    this.mesh.computeBoundingSphere();
    this.mesh.name = 'trafficSignals';
  }

  update(dt: number): void {
    this.time.value = (this.time.value + dt) % (CYCLE * 100);
  }

  /** Is there a signal for traffic entering junction `at`? */
  has(at: Node): boolean { return this.offsets.has(key(at)); }

  /** Signal shown to traffic entering junction `at` while travelling in direction `dir`. */
  state(at: Node, dir: number): SignalState {
    const off = this.offsets.get(key(at));
    if (off === undefined) return 'green';
    const t = (((this.time.value + off + (dir % 2) * HALF_CYCLE) % CYCLE) + CYCLE) % CYCLE;
    return t < GREEN ? 'green' : t < GREEN + AMBER ? 'amber' : 'red';
  }

  /** seconds the clock has run (tests skip ahead with `skip`) */
  get clock(): number { return this.time.value; }
  skip(s: number): void { this.update(s); }
}

/** Pole, housing with backplate and three lamps (red top). Attributes: position, normal, color, lamp (0 = body). */
function signalGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, color: number, lamp: number) => {
    const ng = g.index ? g.toNonIndexed() : g;
    ng.deleteAttribute('uv');
    const n = ng.attributes.position.count, c = new THREE.Color(color);
    const col = new Float32Array(n * 3), lp = new Float32Array(n).fill(lamp);
    for (let k = 0; k < n; k++) c.toArray(col, k * 3);
    ng.setAttribute('color', new THREE.BufferAttribute(col, 3));
    ng.setAttribute('lamp', new THREE.BufferAttribute(lp, 1));
    parts.push(ng);
  };
  const top = 3.2;
  add(new THREE.CylinderGeometry(0.065, 0.075, top, 8, 1, true).translate(0, top / 2, 0), 0x3c4046, 0);
  add(new THREE.BoxGeometry(0.34, 1.02, 0.24).translate(0, top + 0.35, 0), 0x17191c, 0);
  add(new THREE.BoxGeometry(0.52, 1.2, 0.02).translate(0, top + 0.35, -0.13), 0x0e0f11, 0);
  const lamps: [number, number, number][] = [[1, 0.68, 0x3a0b08], [2, 0.35, 0x3a2a07], [3, 0.02, 0x07301a]];
  for (const [id, y, dark] of lamps) {
    add(new THREE.CircleGeometry(0.115, 12).translate(0, top + y, 0.121), dark, id);
    // visor
    add(new THREE.CylinderGeometry(0.135, 0.135, 0.16, 10, 1, true, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).translate(0, top + y + 0.005, 0.2), 0x17191c, 0);
  }
  const g = mergeGeometries(parts)!;
  g.computeBoundingSphere();
  return g;
}
