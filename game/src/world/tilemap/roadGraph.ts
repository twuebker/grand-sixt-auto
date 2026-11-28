import * as THREE from 'three';
import { DIRS, TILE, rightOf } from './layout';
import { RoadTiles, type RoadTile } from './roads';
import type { LaneKind, RoadGraph, RoadLane, RoadNode } from './types';

/**
 * Builds the traffic road graph from the road tiles.
 *
 * Every road tile edge has two nodes, one per travel direction, on the lane centre (right-hand traffic).
 * Inside each tile, a lane joins every entry to every exit (no U-turns, except at dead ends): straight
 * lines, quarter circles in bends, quadratic curves in junctions. Chains of tiles without a choice are
 * then merged into one 'road' lane, so the graph only has nodes where traffic has to decide something.
 */
export function buildRoadGraph(tiles: RoadTiles): RoadGraph {
  const H = TILE / 2;
  const nodes = new Map<string, RoadNode>();
  const raw: RoadLane[] = [];

  // the node where traffic leaves tile t through side s
  const exitId = (t: { i: number; j: number }, s: number) => `${t.i},${t.j}>${s}`;
  const nodeAt = (id: string, p: THREE.Vector3) => {
    if (!nodes.has(id)) nodes.set(id, { id, position: p.clone(), junction: false });
    return id;
  };
  // point on edge `side` of tile t, on the lane that travels in direction `dir`
  const edgePoint = (t: RoadTile, side: number, dir: number) => {
    const [rx, rz] = rightOf(dir);
    const o = t.edge[side]!.laneOffset;
    return new THREE.Vector3(t.cx + DIRS[side][0] * H + rx * o, 0, t.cz + DIRS[side][1] * H + rz * o);
  };

  for (const t of tiles.list) {
    if (t.kind === 'isolated') continue;
    for (let a = 0; a < 4; a++) {
      if (!t.arms[a]) continue;
      const din = (a + 2) % 4; // entering through side a means travelling away from it
      const p0 = edgePoint(t, a, din);
      const from = nodeAt(exitId({ i: t.i + DIRS[a][0], j: t.j + DIRS[a][1] }, din), p0);
      for (let b = 0; b < 4; b++) {
        if (!t.arms[b]) continue;
        if (b === a && t.kind !== 'deadend') continue;
        const p2 = edgePoint(t, b, b);
        const to = nodeAt(exitId(t, b), p2);
        let points: THREE.Vector3[];
        let kind: LaneKind;
        if (b === din) {
          points = [p0, p2];
          kind = 'straight';
        } else if (b === a) {
          // dead end: turn around in the tile
          const d = new THREE.Vector3(DIRS[din][0], 0, DIRS[din][1]).multiplyScalar(H * 0.8);
          points = cubic(p0, p0.clone().add(d), p2.clone().add(d), p2, 12);
          kind = 'uturn';
        } else if (t.kind === 'corner') {
          const { sx, sz } = RoadTiles.cornerOf(t);
          points = arc(new THREE.Vector3(t.cx + sx * H, 0, t.cz + sz * H), p0, p2, 10);
          kind = b === (din + 1) % 4 ? 'right' : 'left';
        } else {
          const dIn = new THREE.Vector3(DIRS[din][0], 0, DIRS[din][1]);
          const ctrl = p0.clone().addScaledVector(dIn, p2.clone().sub(p0).dot(dIn));
          points = quadratic(p0, ctrl, p2, 10);
          kind = b === (din + 1) % 4 ? 'right' : 'left';
        }
        if (t.kind !== 'junction') kind = 'road';
        raw.push({ id: '', from, to, speedLimit: t.spec.speedLimit, points, length: polyLength(points), kind });
      }
    }
  }

  const lanes = mergeChains(raw);
  lanes.forEach((l, k) => { l.id = `L${k}`; });

  // keep only nodes still in use; mark decision points
  const outs = new Map<string, RoadLane[]>();
  const ins = new Map<string, number>();
  for (const l of lanes) {
    if (!outs.has(l.from)) outs.set(l.from, []);
    outs.get(l.from)!.push(l);
    ins.set(l.to, (ins.get(l.to) ?? 0) + 1);
  }
  const used = [...nodes.values()].filter((n) => outs.has(n.id) || ins.has(n.id));
  for (const n of used) n.junction = (outs.get(n.id)?.length ?? 0) > 1 || (ins.get(n.id) ?? 0) > 1;
  const byId = new Map(used.map((n) => [n.id, n]));

  return {
    nodes: used,
    lanes,
    node: (id) => byId.get(id)!,
    outgoing: (id) => outs.get(id) ?? [],
  };
}

/** Merge lane A → node → lane B when the node has exactly one way in and one way out. */
function mergeChains(lanes: RoadLane[]): RoadLane[] {
  const outs = new Map<string, RoadLane[]>();
  const ins = new Map<string, RoadLane[]>();
  for (const l of lanes) {
    (outs.get(l.from) ?? outs.set(l.from, []).get(l.from)!).push(l);
    (ins.get(l.to) ?? ins.set(l.to, []).get(l.to)!).push(l);
  }
  const passThrough = (node: string) => outs.get(node)?.length === 1 && ins.get(node)?.length === 1;
  const consumed = new Set<RoadLane>();
  const out: RoadLane[] = [];
  const startOf = (l: RoadLane) => {
    // walk back to the start of the chain (guard against closed loops with no junction)
    let cur = l;
    for (let k = 0; k < lanes.length && passThrough(cur.from); k++) {
      const prev = ins.get(cur.from)![0];
      if (prev === l) break;
      cur = prev;
    }
    return cur;
  };
  for (const l of lanes) {
    if (consumed.has(l)) continue;
    let cur = startOf(l);
    if (consumed.has(cur)) continue;
    const merged: RoadLane = { ...cur, points: [...cur.points] };
    consumed.add(cur);
    while (passThrough(merged.to)) {
      const next = outs.get(merged.to)![0];
      if (consumed.has(next)) break;
      consumed.add(next);
      merged.points.push(...next.points.slice(1));
      merged.to = next.to;
      merged.length += next.length;
      merged.speedLimit = Math.min(merged.speedLimit, next.speedLimit);
      if (next.kind === 'road') merged.kind = 'road';
      cur = next;
    }
    out.push(merged);
  }
  return out.map(simplify);
}

/** Drop interior points that lie on a straight line (long straights become two points). */
function simplify(l: RoadLane): RoadLane {
  const p = l.points;
  const keep = [p[0]];
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  for (let k = 1; k < p.length - 1; k++) {
    a.subVectors(p[k], keep[keep.length - 1]).normalize();
    b.subVectors(p[k + 1], p[k]).normalize();
    if (a.dot(b) < 0.99995) keep.push(p[k]);
  }
  keep.push(p[p.length - 1]);
  l.points = keep;
  return l;
}

export function polyLength(p: THREE.Vector3[]): number {
  let s = 0;
  for (let k = 1; k < p.length; k++) s += p[k].distanceTo(p[k - 1]);
  return s;
}

function quadratic(p0: THREE.Vector3, c: THREE.Vector3, p2: THREE.Vector3, n: number): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n, u = 1 - t;
    out.push(new THREE.Vector3(u * u * p0.x + 2 * u * t * c.x + t * t * p2.x, 0, u * u * p0.z + 2 * u * t * c.z + t * t * p2.z));
  }
  return out;
}

function cubic(p0: THREE.Vector3, c1: THREE.Vector3, c2: THREE.Vector3, p3: THREE.Vector3, n: number): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n, u = 1 - t;
    const w0 = u * u * u, w1 = 3 * u * u * t, w2 = 3 * u * t * t, w3 = t * t * t;
    out.push(new THREE.Vector3(w0 * p0.x + w1 * c1.x + w2 * c2.x + w3 * p3.x, 0, w0 * p0.z + w1 * c1.z + w2 * c2.z + w3 * p3.z));
  }
  return out;
}

/** Circular arc around `c` from p0 to p2 (the short way); the radius blends if the ends differ. */
function arc(c: THREE.Vector3, p0: THREE.Vector3, p2: THREE.Vector3, n: number): THREE.Vector3[] {
  const a0 = Math.atan2(p0.z - c.z, p0.x - c.x), a2 = Math.atan2(p2.z - c.z, p2.x - c.x);
  let da = a2 - a0;
  while (da > Math.PI) da -= Math.PI * 2;
  while (da < -Math.PI) da += Math.PI * 2;
  const r0 = Math.hypot(p0.x - c.x, p0.z - c.z), r2 = Math.hypot(p2.x - c.x, p2.z - c.z);
  const out: THREE.Vector3[] = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n, a = a0 + da * t, r = r0 + (r2 - r0) * t;
    out.push(new THREE.Vector3(c.x + Math.cos(a) * r, 0, c.z + Math.sin(a) * r));
  }
  return out;
}
