import * as THREE from 'three';
import { GRID, ROAD_W, LANE_OFFSET, roadCoord } from '../world/layout';

/** Directions on the grid: 0 = +X, 1 = +Z, 2 = -X, 3 = -Z. */
export const DIRS: readonly [number, number][] = [[1, 0], [0, 1], [-1, 0], [0, -1]];

export interface Node { i: number; j: number }

/** Quadratic Bézier leg, sampled by arc length (approx). Straight legs use the midpoint as control. */
export class Leg {
  readonly length: number;
  constructor(readonly p0: THREE.Vector3, readonly c: THREE.Vector3, readonly p2: THREE.Vector3, readonly isTurn: boolean) {
    // cheap length estimate
    let len = 0;
    const prev = p0.clone(), cur = new THREE.Vector3();
    for (let k = 1; k <= 8; k++) { this.point(k / 8, cur); len += cur.distanceTo(prev); prev.copy(cur); }
    this.length = len;
  }
  point(t: number, out: THREE.Vector3): THREE.Vector3 {
    const u = 1 - t;
    return out.set(
      u * u * this.p0.x + 2 * u * t * this.c.x + t * t * this.p2.x,
      0,
      u * u * this.p0.z + 2 * u * t * this.c.z + t * t * this.p2.z,
    );
  }
  tangent(t: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(
      2 * (1 - t) * (this.c.x - this.p0.x) + 2 * t * (this.p2.x - this.c.x),
      0,
      2 * (1 - t) * (this.c.z - this.p0.z) + 2 * t * (this.p2.z - this.c.z),
    ).normalize();
  }
}

export function nodePos(n: Node): THREE.Vector3 {
  return new THREE.Vector3(roadCoord(n.i), 0, roadCoord(n.j));
}

export function inGrid(n: Node): boolean {
  return n.i >= 0 && n.j >= 0 && n.i <= GRID && n.j <= GRID;
}

export function step(n: Node, dir: number): Node {
  return { i: n.i + DIRS[dir][0], j: n.j + DIRS[dir][1] };
}

/** Lane centre offset vector (to the right of travel direction). */
function right(dir: number): THREE.Vector3 {
  const [dx, dz] = DIRS[dir];
  return new THREE.Vector3(-dz, 0, dx).multiplyScalar(LANE_OFFSET);
}

const H = ROAD_W / 2;

/** Straight lane leg from intersection `from` to the next one along `dir`. */
export function straightLeg(from: Node, dir: number): Leg {
  const a = nodePos(from), b = nodePos(step(from, dir));
  const d = new THREE.Vector3(DIRS[dir][0], 0, DIRS[dir][1]);
  const r = right(dir);
  const p0 = a.clone().addScaledVector(d, H).add(r);
  const p2 = b.clone().addScaledVector(d, -H).add(r);
  return new Leg(p0, p0.clone().lerp(p2, 0.5), p2, false);
}

/** Curve through intersection `at`, entering with dirIn and leaving with dirOut. */
export function turnLeg(at: Node, dirIn: number, dirOut: number): Leg {
  const c = nodePos(at);
  const dIn = new THREE.Vector3(DIRS[dirIn][0], 0, DIRS[dirIn][1]);
  const dOut = new THREE.Vector3(DIRS[dirOut][0], 0, DIRS[dirOut][1]);
  const p0 = c.clone().addScaledVector(dIn, -H).add(right(dirIn));
  const p2 = c.clone().addScaledVector(dOut, H).add(right(dirOut));
  if (dirIn === dirOut) return new Leg(p0, p0.clone().lerp(p2, 0.5), p2, false);
  const ctrl = p0.clone().addScaledVector(dIn, p2.clone().sub(p0).dot(dIn));
  return new Leg(p0, ctrl, p2, true);
}

/** Random exit from an intersection: no U-turns, prefer straight a bit. */
export function chooseExit(at: Node, dirIn: number, rnd: () => number): number {
  const options: number[] = [];
  for (const d of [dirIn, (dirIn + 1) % 4, (dirIn + 3) % 4]) {
    if (inGrid(step(at, d))) options.push(d, ...(d === dirIn ? [d] : []));
  }
  if (options.length === 0) return (dirIn + 2) % 4; // dead end (can't happen on a grid)
  return options[Math.floor(rnd() * options.length)];
}
