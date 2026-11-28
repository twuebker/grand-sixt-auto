import * as THREE from 'three';
import { allBlocks, SIDEWALK, CURB_H } from '../world/layout';
import type { RoadGraph } from '../world/tilemap/types';

/**
 * Where pedestrians may walk: a set of polylines on sidewalks. Open paths link to nearby path ends
 * (round a corner, or across the road at a junction); closed loops just go round.
 * Any map can provide one; builders below cover the grid city and any `RoadGraph` (tile map).
 */
export interface WalkPath {
  points: THREE.Vector3[];
  loop: boolean;
}

export interface WalkLink {
  path: number;
  /** which end of that path: 0 = start, 1 = end */
  end: 0 | 1;
  /** walking there crosses a road: the walker is an obstacle for traffic until across */
  crossing: boolean;
}

/** Position along a path. */
export interface PathPos { path: number; s: number }

const _v = new THREE.Vector3();

export class WalkNetwork {
  readonly paths: WalkPath[];
  /** cumulative length per path point */
  private cum: number[][] = [];
  readonly lengths: number[] = [];
  /** links[path][end] */
  readonly links: WalkLink[][][] = [];
  /** segment grid for spawning: cell key → [path, segment] */
  private grid = new Map<string, [number, number][]>();
  private static CELL = 24;

  /**
   * @param groundAt optional surface height (else the path's own y is used)
   * @param cornerLink max distance between path ends that continue round a corner
   * @param crossLink  max distance for a road crossing (0 = no crossings)
   */
  constructor(paths: WalkPath[], readonly groundAt: ((x: number, z: number) => number) | null = null, cornerLink = 9, crossLink = 0) {
    this.paths = paths.filter((p) => p.points.length >= 2);
    this.paths.forEach((p, pi) => {
      const pts = p.loop ? [...p.points, p.points[0]] : p.points;
      const c = [0];
      for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + pts[i].distanceTo(pts[i - 1]));
      this.cum.push(c);
      this.lengths.push(c[c.length - 1]);
      for (let i = 1; i < pts.length; i++) {
        const m = _v.addVectors(pts[i], pts[i - 1]).multiplyScalar(0.5);
        const key = this.key(m.x, m.z);
        let cell = this.grid.get(key);
        if (!cell) this.grid.set(key, cell = []);
        cell.push([pi, i - 1]);
      }
    });
    // links between open path ends
    // `dir` = walking direction when leaving the path at that end (outwards)
    const ends: { path: number; end: 0 | 1; p: THREE.Vector3; dir: THREE.Vector3 }[] = [];
    this.paths.forEach((p, pi) => {
      this.links.push([[], []]);
      if (p.loop) return;
      const a = p.points, n = a.length;
      ends.push({ path: pi, end: 0, p: a[0], dir: a[0].clone().sub(a[1]).setY(0).normalize() });
      ends.push({ path: pi, end: 1, p: a[n - 1], dir: a[n - 1].clone().sub(a[n - 2]).setY(0).normalize() });
    });
    const to = new THREE.Vector3();
    for (const e of ends) {
      const crossings: { link: WalkLink; d: number }[] = [];
      for (const o of ends) {
        if (o.path === e.path) continue;
        const d = e.p.distanceTo(o.p);
        if (d <= cornerLink) { this.links[e.path][e.end].push({ path: o.path, end: o.end, crossing: false }); continue; }
        if (d > crossLink) continue;
        // only straight crossings: carry on across the side street, or cross the street we're on;
        // no diagonals over the middle of a junction
        to.subVectors(o.p, e.p).setY(0).divideScalar(d);
        const c = Math.abs(to.dot(e.dir));
        if (c > 0.9 && to.dot(e.dir) > 0) crossings.push({ link: { path: o.path, end: o.end, crossing: true }, d });
        else if (c < 0.35) crossings.push({ link: { path: o.path, end: o.end, crossing: true }, d });
      }
      crossings.sort((a, b) => a.d - b.d);
      for (const c of crossings.slice(0, 2)) this.links[e.path][e.end].push(c.link);
    }
  }

  private key(x: number, z: number): string {
    return `${Math.floor(x / WalkNetwork.CELL)},${Math.floor(z / WalkNetwork.CELL)}`;
  }

  /** World position and walking direction (towards +s) at `s` along `path`. */
  sample(path: number, s: number, out: THREE.Vector3, dir?: THREE.Vector3): THREE.Vector3 {
    const p = this.paths[path], c = this.cum[path], L = this.lengths[path];
    if (p.loop) s = ((s % L) + L) % L; else s = THREE.MathUtils.clamp(s, 0, L);
    // binary search the segment
    let lo = 0, hi = c.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (c[mid] <= s) lo = mid; else hi = mid; }
    const n = p.points.length;
    const a = p.points[lo % n], b = p.points[hi % n];
    const f = (s - c[lo]) / Math.max(c[hi] - c[lo], 1e-6);
    out.lerpVectors(a, b, f);
    if (dir) dir.subVectors(b, a).setY(0).normalize();
    return out;
  }

  /** Surface height at (x, z) for a walker on the network. */
  heightAt(x: number, z: number, fallback: number): number {
    return this.groundAt ? this.groundAt(x, z) : fallback;
  }

  /** A random point on the network between rMin and rMax from `center` (null if none nearby). */
  randomPointNear(center: THREE.Vector3, rMin: number, rMax: number, rnd: () => number, tries = 6): PathPos | null {
    const C = WalkNetwork.CELL;
    const r = Math.ceil(rMax / C);
    const cx = Math.floor(center.x / C), cz = Math.floor(center.z / C);
    const cand: [number, number][] = [];
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
      const cell = this.grid.get(`${cx + i},${cz + j}`);
      if (cell) cand.push(...cell);
    }
    if (!cand.length) return null;
    for (let t = 0; t < tries; t++) {
      const [pi, seg] = cand[Math.floor(rnd() * cand.length)];
      const c = this.cum[pi];
      const s = c[seg] + rnd() * (c[seg + 1] - c[seg]);
      this.sample(pi, s, _v);
      const d = Math.hypot(_v.x - center.x, _v.z - center.z);
      if (d >= rMin && d <= rMax) return { path: pi, s };
    }
    return null;
  }

  /** Debug lines of every path (cyan) and every crossing (orange). */
  debugObject(y = 0.25): THREE.Group {
    const g = new THREE.Group();
    const pts: number[] = [], cross: number[] = [];
    this.paths.forEach((p) => {
      const a = p.loop ? [...p.points, p.points[0]] : p.points;
      for (let i = 1; i < a.length; i++) pts.push(a[i - 1].x, a[i - 1].y + y, a[i - 1].z, a[i].x, a[i].y + y, a[i].z);
    });
    this.links.forEach((byEnd, pi) => byEnd.forEach((ls, end) => {
      const p = this.paths[pi].points, a = end ? p[p.length - 1] : p[0];
      for (const l of ls) {
        const q = this.paths[l.path].points, b = l.end ? q[q.length - 1] : q[0];
        (l.crossing ? cross : pts).push(a.x, a.y + y, a.z, b.x, b.y + y, b.z);
      }
    }));
    const line = (arr: number[], color: number) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
      const m = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }));
      m.renderOrder = 10;
      return m;
    };
    g.add(line(pts, 0x33e0ff), line(cross, 0xff8a3d));
    return g;
  }
}

// ---------- builders ----------

/** Grid city (`world/city.ts`): one loop round the middle of each block's sidewalk. */
export function gridCityWalkNetwork(): WalkNetwork {
  const inset = SIDEWALK / 2;
  const paths: WalkPath[] = allBlocks().map((b) => ({
    loop: true,
    points: [
      new THREE.Vector3(b.x0 + inset, CURB_H, b.z0 + inset),
      new THREE.Vector3(b.x1 - inset, CURB_H, b.z0 + inset),
      new THREE.Vector3(b.x1 - inset, CURB_H, b.z1 - inset),
      new THREE.Vector3(b.x0 + inset, CURB_H, b.z1 - inset),
    ],
  }));
  return new WalkNetwork(paths);
}

/**
 * Any map with a road graph and a ground height: offset every road lane (between junctions) to its right
 * until the ground rises onto the kerb, then walk down the middle of that sidewalk. Right-hand traffic,
 * so each side of a street comes from one lane. Stopgap until the map exports sidewalk paths itself
 * (see NOTES-for-world.md).
 */
export function roadGraphWalkNetwork(graph: RoadGraph, groundAt: (x: number, z: number) => number): WalkNetwork {
  const paths: WalkPath[] = [];
  const right = new THREE.Vector3(), p = new THREE.Vector3();
  for (const lane of graph.lanes) {
    if (lane.kind !== 'road' || lane.length < 6) continue;
    const pts = lane.points;
    const mid = pts[Math.floor(pts.length / 2)];
    const a = pts[Math.max(0, Math.floor(pts.length / 2) - 1)], b = pts[Math.min(pts.length - 1, Math.floor(pts.length / 2) + 1)];
    right.set(-(b.z - a.z), 0, b.x - a.x).normalize().negate(); // right of the driving direction
    // find the kerb: first offset where the surface is raised
    let kerb = -1;
    for (let d = 1; d < 14; d += 0.25) {
      p.copy(mid).addScaledVector(right, d);
      if (groundAt(p.x, p.z) > 0.05) { kerb = d; break; }
    }
    if (kerb < 0) continue;
    // sidewalk width at the middle: where the raised surface ends (building / lot) or max 3.5 m
    let width = 3.5;
    for (let d = kerb + 0.5; d < kerb + 6; d += 0.5) {
      p.copy(mid).addScaledVector(right, d);
      if (groundAt(p.x, p.z) < 0.05) { width = d - kerb; break; }
    }
    const off = kerb + Math.min(width, 4) * 0.45;
    const out: THREE.Vector3[] = [];
    for (let i = 0; i < pts.length; i++) {
      const prev = pts[Math.max(i - 1, 0)], next = pts[Math.min(i + 1, pts.length - 1)];
      right.set(-(next.z - prev.z), 0, next.x - prev.x).normalize().negate();
      const q = pts[i].clone().addScaledVector(right, off);
      q.y = groundAt(q.x, q.z);
      out.push(q);
    }
    // only keep the run of points that is actually on a raised surface (lots and driveways break it)
    let run: THREE.Vector3[] = [];
    const flush = () => { if (run.length >= 2 && polyLen(run) > 5) paths.push({ loop: false, points: run }); run = []; };
    for (const q of out) { if (q.y > 0.05) run.push(q); else flush(); }
    flush();
  }
  return new WalkNetwork(paths, groundAt, 14, 24);
}

function polyLen(p: THREE.Vector3[]): number {
  let l = 0;
  for (let i = 1; i < p.length; i++) l += p[i].distanceTo(p[i - 1]);
  return l;
}

/** A flat test area: a ring and a few squares (dev page). */
export function testWalkNetwork(): WalkNetwork {
  const paths: WalkPath[] = [];
  const ring: THREE.Vector3[] = [];
  for (let i = 0; i < 32; i++) { const a = (i / 32) * Math.PI * 2; ring.push(new THREE.Vector3(Math.cos(a) * 34, 0, Math.sin(a) * 34)); }
  paths.push({ loop: true, points: ring });
  for (const [cx, cz] of [[-55, -55], [55, -55], [-55, 55], [55, 55]]) {
    const h = 14;
    paths.push({ loop: true, points: [
      new THREE.Vector3(cx - h, 0, cz - h), new THREE.Vector3(cx + h, 0, cz - h),
      new THREE.Vector3(cx + h, 0, cz + h), new THREE.Vector3(cx - h, 0, cz + h),
    ] });
  }
  // straight avenues that link up at their ends
  paths.push({ loop: false, points: [new THREE.Vector3(-90, 0, 0), new THREE.Vector3(-40, 0, 0)] });
  paths.push({ loop: false, points: [new THREE.Vector3(-40, 0, 6), new THREE.Vector3(-90, 0, 6)] });
  return new WalkNetwork(paths, null, 9, 0);
}
