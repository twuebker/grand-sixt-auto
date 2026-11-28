import * as THREE from 'three';
import type { RoadGraph, RoadLane, RoadNode, LaneKind } from '../world/tilemap/types';

/**
 * A road network from curves: junctions (nodes) and roads between them, each road a smooth curve through a few
 * points, with its own width and speed. From that it makes what a scenic site needs:
 *  - the asphalt (ribbons along the roads, a round patch at each junction), the markings (white edges, a dashed or
 *    solid centre line, zebra crossings where there is a pavement) and, where asked for, flat pavements beside it;
 *  - the road graph of CONTRACTS.md §3 (right-hand traffic, a lane per direction, a lane for every way through a
 *    junction, a turn-around at a dead end), so traffic can drive it. Lane points carry the road's height (y), which
 *    the contract has at 0 on the flat city;
 *  - "how far is the nearest road, and how high is it", for carving terrain and placing things beside the road.
 * Geometry is in world space and uses the world-UV materials (no UVs needed).
 */
export interface NetNode { id: string; pos: THREE.Vector3 }
export interface NetRoad {
  id: string;
  from: string;
  to: string;
  /** the curve passes through these between the two nodes (y = road height) */
  via?: THREE.Vector3[];
  /** m, default 8 */
  width?: number;
  /** m/s, default 50 km/h */
  speed?: number;
  /** centre line, default dashed */
  centre?: 'dashed' | 'solid' | 'none';
  /** pavement on both sides (m), default none */
  pavement?: number;
}

export interface BuiltRoad { def: NetRoad; points: THREE.Vector3[]; half: number }
export interface RoadNet {
  roads: BuiltRoad[];
  graph: RoadGraph;
  /** junction (node id) of each lane through a junction, for traffic that wants one car at a time in it */
  junctionOf: Map<string, string>;
  asphalt: THREE.BufferGeometry;
  markings: THREE.BufferGeometry;
  pavements: THREE.BufferGeometry | null;
  /** nearest road: distance from its centre line, its height there, its half width (+ pavement), its direction */
  nearest(x: number, z: number): { d: number; y: number; half: number; dx: number; dz: number };
}

const UP = new THREE.Vector3(0, 1, 0);
/** right of a horizontal direction (right-hand traffic drives there): t × up */
const rightOf = (t: THREE.Vector3, out = new THREE.Vector3()) => out.set(-t.z, 0, t.x);

export function buildRoadNet(nodes: NetNode[], roads: NetRoad[]): RoadNet {
  const node = new Map(nodes.map((n) => [n.id, n]));
  const degree = new Map<string, number>();
  for (const r of roads) for (const id of [r.from, r.to]) degree.set(id, (degree.get(id) ?? 0) + 1);
  // a junction's round patch: as wide as its widest road, plus room to turn
  const radius = new Map<string, number>();
  for (const n of nodes) {
    const ws = roads.filter((r) => r.from === n.id || r.to === n.id).map((r) => r.width ?? 8);
    const d = degree.get(n.id) ?? 0;
    radius.set(n.id, d >= 3 ? Math.max(...ws) / 2 + 3 : d === 2 ? Math.max(...ws) / 2 : 0);
  }

  // ---------- centre lines, trimmed back to the junction patches ----------
  const built: BuiltRoad[] = roads.map((def) => {
    const a = node.get(def.from)!.pos, b = node.get(def.to)!.pos;
    const curve = new THREE.CatmullRomCurve3([a, ...(def.via ?? []), b], false, 'centripetal');
    const n = Math.max(4, Math.ceil(curve.getLength() / 2));
    let pts = curve.getSpacedPoints(n);
    const ra = radius.get(def.from)!, rb = radius.get(def.to)!;
    const flat = (p: THREE.Vector3, q: THREE.Vector3) => Math.hypot(p.x - q.x, p.z - q.z);
    const i0 = ra ? Math.max(0, pts.findIndex((p) => flat(p, a) >= ra - 0.6)) : 0;
    let i1 = pts.length - 1;
    if (rb) while (i1 > i0 + 1 && flat(pts[i1], b) < rb - 0.6) i1--;
    pts = pts.slice(i0, i1 + 1);
    return { def, points: pts, half: (def.width ?? 8) / 2 };
  });

  // ---------- asphalt: ribbons + junction patches ----------
  const aPos: number[] = [], aIdx: number[] = [];
  const t = new THREE.Vector3(), s = new THREE.Vector3();
  const tangent = (pts: THREE.Vector3[], i: number, out: THREE.Vector3) =>
    out.subVectors(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)]).setY(0).normalize();
  const ribbon = (pts: THREE.Vector3[], o0: number, o1: number, dy: number, pos: number[], idx: number[]) => {
    const base = pos.length / 3;
    pts.forEach((p, i) => {
      rightOf(tangent(pts, i, t), s);
      // o0 (more to the left) then o1 across the road (positive = right); with the indices below, counter-clockwise
      // from above, so it faces up
      pos.push(p.x + s.x * o0, p.y + dy, p.z + s.z * o0, p.x + s.x * o1, p.y + dy, p.z + s.z * o1);
      if (i) { const k = base + (i - 1) * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    });
  };
  for (const r of built) ribbon(r.points, -r.half, r.half, 0.02, aPos, aIdx);
  const disc = (c: THREE.Vector3, rad: number, dy: number, pos: number[], idx: number[]) => {
    const base = pos.length / 3, SEG = 28;
    pos.push(c.x, c.y + dy, c.z);
    for (let k = 0; k <= SEG; k++) { const a = (k / SEG) * Math.PI * 2; pos.push(c.x + Math.cos(a) * rad, c.y + dy, c.z + Math.sin(a) * rad); }
    for (let k = 0; k < SEG; k++) idx.push(base, base + k + 2, base + k + 1);
  };
  for (const n of nodes) { const r = radius.get(n.id)!; if (r) disc(n.pos, r + 0.4, 0.025, aPos, aIdx); }
  const asphalt = geo(aPos, aIdx);

  // ---------- pavements (flat paved strips; a bigger paved patch under busy junctions fills the corners) ----------
  const pPos: number[] = [], pIdx: number[] = [];
  for (const r of built) {
    const pw = r.def.pavement ?? 0;
    if (!pw) continue;
    ribbon(r.points, r.half, r.half + pw, 0.012, pPos, pIdx);
    ribbon(r.points, -r.half - pw, -r.half, 0.012, pPos, pIdx);
  }
  for (const n of nodes) {
    const pw = Math.max(0, ...roads.filter((r) => r.from === n.id || r.to === n.id).map((r) => r.pavement ?? 0));
    if (pw && radius.get(n.id)) disc(n.pos, radius.get(n.id)! + pw + 0.6, 0.012, pPos, pIdx);
  }
  const pavements = pPos.length ? geo(pPos, pIdx) : null;

  // ---------- markings (one geometry, vertex colours) ----------
  const WHITE = new THREE.Color(0xe9e9e4), YELLOW = new THREE.Color(0xd9b23c);
  const mPos: number[] = [], mCol: number[] = [];
  const strip = (pts: THREE.Vector3[], i: number, off: number, hw: number, col: THREE.Color) => {
    const at = (j: number, o: number) => { const p = pts[j]; rightOf(tangent(pts, j, t), s); return [p.x + s.x * o, p.y + 0.045, p.z + s.z * o]; };
    const q = [at(i, off - hw), at(i, off + hw), at(i + 1, off + hw), at(i + 1, off - hw)]; // counter-clockwise from above
    for (const v of [q[0], q[1], q[2], q[0], q[2], q[3]]) { mPos.push(...v); mCol.push(col.r, col.g, col.b); }
  };
  for (const r of built) {
    const pts = r.points, centre = r.def.centre ?? 'dashed';
    let along = 0;
    for (let i = 0; i + 1 < pts.length; i++) {
      strip(pts, i, r.half - 0.35, 0.075, WHITE);
      strip(pts, i, -(r.half - 0.35), 0.075, WHITE);
      if (centre === 'solid' || (centre === 'dashed' && along % 9 < 3.5)) strip(pts, i, 0, 0.07, YELLOW);
      along += pts[i].distanceTo(pts[i + 1]);
    }
    // zebra crossings where pedestrians walk: just before each junction
    if (r.def.pavement) for (const end of [0, 1] as const) {
      if (!radius.get(end ? r.def.to : r.def.from)) continue;
      const i = end ? Math.max(0, pts.length - 3) : 1, j = end ? i - 1 : i + 1;
      if (j < 0 || j >= pts.length) continue;
      const p = pts[i], dir = t.subVectors(pts[j], p).setY(0).normalize(), side = rightOf(dir, new THREE.Vector3());
      for (let k = -r.half + 0.7; k < r.half - 0.5; k += 1.1) {
        const c = p.clone().addScaledVector(side, k);
        const a = (sx: number, sz: number) => [c.x + side.x * sx + dir.x * sz, c.y + 0.046, c.z + side.z * sx + dir.z * sz];
        const q = [a(-0.28, -1.4), a(0.28, -1.4), a(0.28, 1.4), a(-0.28, 1.4)];
        for (const v of [q[0], q[1], q[2], q[0], q[2], q[3]]) { mPos.push(...v); mCol.push(WHITE.r, WHITE.g, WHITE.b); }
      }
    }
  }
  const markings = new THREE.BufferGeometry();
  markings.setAttribute('position', new THREE.Float32BufferAttribute(mPos, 3));
  markings.setAttribute('color', new THREE.Float32BufferAttribute(mCol, 3));
  markings.computeVertexNormals();

  // ---------- the road graph ----------
  const gNodes = new Map<string, RoadNode>();
  const lanes: RoadLane[] = [];
  const junctionOf = new Map<string, string>();
  const gNode = (id: string, p: THREE.Vector3, junction: boolean) => {
    if (!gNodes.has(id)) gNodes.set(id, { id, position: p.clone(), junction });
    return id;
  };
  const length = (pts: THREE.Vector3[]) => { let l = 0; for (let i = 1; i < pts.length; i++) l += pts[i].distanceTo(pts[i - 1]); return l; };
  /** per road: its forward lane (from → to) and backward lane, offset to their right */
  const roadLanes = new Map<string, { fwd: RoadLane; back: RoadLane }>();
  for (const r of built) {
    const off = r.half / 2;
    const offset = (pts: THREE.Vector3[]) => pts.map((p, i) => p.clone().addScaledVector(rightOf(tangent(pts, i, t), s), off));
    const f = offset(r.points), b = offset(r.points.slice().reverse());
    const speed = r.def.speed ?? 50 / 3.6;
    const mk = (id: string, pts: THREE.Vector3[], atEnd: string): RoadLane => ({
      id, from: gNode(`${id}:in`, pts[0], false), to: gNode(`${id}:out`, pts[pts.length - 1], (degree.get(atEnd) ?? 0) !== 2),
      speedLimit: speed, points: pts, length: length(pts), kind: 'road',
    });
    const fwd = mk(`${r.def.id}>`, f, r.def.to), back = mk(`${r.def.id}<`, b, r.def.from);
    lanes.push(fwd, back);
    roadLanes.set(r.def.id, { fwd, back });
  }
  // through each node: from every lane arriving to every lane leaving on another road (a turn-around at a dead end)
  for (const n of nodes) {
    const arriving: RoadLane[] = [], leaving: RoadLane[] = [];
    for (const r of roads) {
      const l = roadLanes.get(r.id)!;
      if (r.to === n.id) { arriving.push(l.fwd); leaving.push(l.back); }
      if (r.from === n.id) { arriving.push(l.back); leaving.push(l.fwd); }
    }
    const roadOf = (l: RoadLane) => l.id.slice(0, -1);
    for (const a of arriving) for (const b of leaving) {
      // back the way it came (a road that ends where it starts, a loop, carries on instead)
      const uturn = roadOf(a) === roadOf(b) && a.id.endsWith('>') !== b.id.endsWith('>');
      if (uturn && leaving.length > 1) continue;
      const p0 = a.points[a.points.length - 1], p3 = b.points[0];
      const d0 = t.subVectors(p0, a.points[a.points.length - 2]).setY(0).normalize().clone();
      const d1 = s.subVectors(b.points[1], p3).setY(0).normalize().clone();
      const k = Math.max(2, p0.distanceTo(p3) * (uturn ? 0.9 : 0.45));
      const c1 = p0.clone().addScaledVector(d0, k), c2 = p3.clone().addScaledVector(d1, -k);
      const pts = Array.from({ length: 9 }, (_, i) => new THREE.Vector3().copy(cubic(p0, c1, c2, p3, i / 8)));
      const turn = d0.x * d1.z - d0.z * d1.x; // y of d0 × d1 with +X = left: > 0 turns left
      const kind: LaneKind = uturn ? 'uturn' : Math.abs(turn) < 0.35 ? 'straight' : turn < 0 ? 'left' : 'right';
      const id = `${a.id}~${b.id}`;
      lanes.push({ id, from: a.to, to: b.from, speedLimit: Math.min(a.speedLimit, kind === 'straight' ? a.speedLimit : 6), points: pts, length: length(pts), kind });
      if ((degree.get(n.id) ?? 0) >= 3) junctionOf.set(id, n.id);
    }
  }
  const nodeList = [...gNodes.values()];
  const byFrom = new Map<string, RoadLane[]>();
  for (const l of lanes) (byFrom.get(l.from) ?? byFrom.set(l.from, []).get(l.from)!).push(l);
  const graph: RoadGraph = {
    nodes: nodeList, lanes,
    node: (id) => gNodes.get(id)!,
    outgoing: (id) => byFrom.get(id) ?? [],
  };

  // ---------- nearest road ----------
  const CELL = 30, buckets = new Map<string, [BuiltRoad, number][]>();
  const key = (x: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
  for (const r of built) r.points.forEach((p, i) => { if (i + 1 < r.points.length) (buckets.get(key(p.x, p.z)) ?? buckets.set(key(p.x, p.z), []).get(key(p.x, p.z))!).push([r, i]); });
  const nearest = (x: number, z: number) => {
    let best = { d: Infinity, y: 0, half: 0, dx: 1, dz: 0 };
    for (const n of nodes) { const r = radius.get(n.id)!; if (r) { const d = Math.hypot(x - n.pos.x, z - n.pos.z) - r + 4; if (d < best.d) best = { d: Math.max(0, d), y: n.pos.y, half: 4, dx: 1, dz: 0 }; } }
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (const [r, i] of buckets.get(`${cx + dx},${cz + dz}`) ?? []) {
      const a = r.points[i], b = r.points[i + 1];
      const abx = b.x - a.x, abz = b.z - a.z, u = Math.min(1, Math.max(0, ((x - a.x) * abx + (z - a.z) * abz) / (abx * abx + abz * abz || 1)));
      const d = Math.hypot(x - (a.x + abx * u), z - (a.z + abz * u));
      if (d < best.d) { const l = Math.hypot(abx, abz) || 1; best = { d, y: a.y + (b.y - a.y) * u, half: r.half + (r.def.pavement ?? 0), dx: abx / l, dz: abz / l }; }
    }
    return best;
  };

  return { roads: built, graph, junctionOf, asphalt, markings, pavements, nearest };
}

function geo(pos: number[], idx: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const _c = new THREE.Vector3();
function cubic(p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3, p3: THREE.Vector3, u: number): THREE.Vector3 {
  const v = 1 - u;
  return _c.set(0, 0, 0).addScaledVector(p0, v * v * v).addScaledVector(p1, 3 * v * v * u).addScaledVector(p2, 3 * v * u * u).addScaledVector(p3, u * u * u);
}

export { UP };
