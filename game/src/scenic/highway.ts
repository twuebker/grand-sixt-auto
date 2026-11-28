import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import { quality } from '../core/config';
import type { Assets } from '../core/assets';
import type { Site } from '../world/site';
import { InstanceCuller } from '../world/instanceCuller';
import { makeInstanced, trs, type InstanceSpec } from '../world/instancing';
import { worldUVMaterial } from '../world/materials';
import { streetLightPole, streetLightHead, treeTrunk, treeCrown } from '../world/city';
import { mulberry32 } from '../world/layout';
import type { RoadGraph, RoadLane, RoadNode, LaneKind } from '../world/tilemap/types';
import { makeAmbient } from './ambient';

/**
 * The highway (`?env=highway`): a normal summer day on a motorway through farmland. Two kinds: the open road (a
 * handful of cars, room to drive fast) and with `&traffic=jam` rush hour (the westbound side jammed before roadworks
 * just past the ramp the test drive takes: stop and go at walking pace; the other side flows). A loop of ~6 km, two lanes and a
 * hard shoulder each way, a concrete barrier in the middle and lamps on it. On the north straight it climbs onto a
 * viaduct (10 m, on piers) over a river and a local road, with a diamond interchange: four ramps, each joining or
 * leaving by a right turn, so nothing crosses (traffic only merges and diverges). Overhead signs before the exits,
 * guardrails at grade and parapets on the bridges, fields in patches, rows of trees, farms and wind turbines.
 * The test drive starts on the ramp onto the highway, a little before it joins the loop (which never ends).
 *
 * Everything is generated here; traffic drives a road graph built here too (scenic/ambient.ts): the cars keep to
 * their lane, take the exits now and then, and let each other in where a ramp joins.
 */

// ---------- the plan ----------
const STRAIGHT = 900;          // the north straight (z = 0) runs from x = -900 to 900
const R = 380;                 // the turns at both ends
const BACK_Z = -2 * R;         // the south straight
const VIADUCT_Y = 10, V_TOP = 400, V_FOOT = 640; // the viaduct: 10 m up for |x| < 400, back on the ground at |x| = 640
const HW_HALF = 12.5;          // the highway's half width: 1.5 m median half + 1 m inner shoulder + 2 × 3.75 m lanes + 2.5 m hard shoulder
const FAST = 4.375, SLOW = 8.125; // lane centres from the middle
const RAMP_HALF = 3, LOCAL_HALF = 4;
const DS = 4;                  // spacing of the highway's points (m)
const rnd = mulberry32(4242);
/** the two highways: `?traffic=jam` rush hour (westbound jammed before roadworks), otherwise the open road (a few cars) */
const JAM = typeof location !== 'undefined' && new URLSearchParams(location.search).get('traffic') === 'jam';
/** rush hour: where the roadworks are on carriageway B, as point counts (DS m each) west of where the ramp joins */
/** rush hour: cars in each lane's queue (fewer on weaker phones), their spacing (m), the first one's distance before
 *  the works (m), a car's length (m), and the room between the queue's last car and the player's at the start (m) */
const queueCars = () => (quality.tier === 'low' ? 14 : quality.tier === 'medium' ? 18 : 30);
const QUEUE_SPACING = 8.5, QUEUE_HEAD = 4, CAR_LEN = 4.6, JAM_GAP = 10;
const WORKS_FROM = 15, WORKS_TO = 27; // 60 m past where the ramp joins, 48 m long: the queue reaches back past the ramp onto the viaduct
const P = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const UP = new THREE.Vector3(0, 1, 0);
function smooth(a: number, b: number, x: number): number { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }

// ---------- the land ----------
const riverX = (z: number) => -260 + 35 * Math.sin(z / 95);
/** the land without the river: gently rolling, a hill on the south straight, hills all round beyond the roads */
function base(x: number, z: number): number {
  const hill = 9 * Math.exp(-(((x - 350) / 330) ** 2) - (((z - BACK_Z - 20) / 220) ** 2));
  const rim = Math.max(Math.abs(x) - 1300, z - 420, -1180 - z, 0);
  return 1.1 * Math.sin(x / 140) * Math.cos(z / 110) + hill + 30 * smooth(0, 320, rim) + 5 * Math.sin(x / 90 + z / 70) * smooth(0, 160, rim);
}
/** the land with the river's valley */
function natural(x: number, z: number): number { return base(x, z) - 5.5 * Math.exp(-(((x - riverX(z)) / 13) ** 2)); }
const waterY = (z: number) => base(riverX(z), z) - 3.1;
/** a road this high above the land is a bridge (piers, a deck, parapets); lower, the land is built up under it */
const BRIDGE = 2.5;

// ---------- roads ----------
interface Road { id: string; pts: THREE.Vector3[]; half: number; closed?: boolean; disc?: boolean }

/** the highway's middle line, every DS m, starting at the west end of the north straight (heading +x) */
function highwayLine(): THREE.Vector3[] {
  const arc = Math.PI * R, L = 2 * (2 * STRAIGHT) + 2 * arc, n = Math.round(L / DS), out: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const s = (i * L) / n;
    let x: number, z: number;
    if (s < 2 * STRAIGHT) { x = -STRAIGHT + s; z = 0; }
    else if (s < 2 * STRAIGHT + arc) { const a = (s - 2 * STRAIGHT) / R; x = STRAIGHT + R * Math.sin(a); z = -R + R * Math.cos(a); }
    else if (s < 4 * STRAIGHT + arc) { const u = s - 2 * STRAIGHT - arc; x = STRAIGHT - u; z = BACK_Z - 40 * Math.sin((Math.PI * u) / (2 * STRAIGHT)) ** 2; }
    else { const a = (s - 4 * STRAIGHT - arc) / R; x = -STRAIGHT - R * Math.sin(a); z = -R - R * Math.cos(a); }
    // up onto the viaduct on the north straight
    const y = z === 0 && Math.abs(x) < V_FOOT ? THREE.MathUtils.lerp(base(x, 0), VIADUCT_Y, smooth(V_FOOT, V_TOP, Math.abs(x))) : base(x, z);
    out.push(P(x, y, z));
  }
  return out;
}
/** the index of the highway point at x on the north straight */
const onStraight = (x: number) => Math.round((x + STRAIGHT) / DS);

function tangentOf(pts: THREE.Vector3[], i: number, closed: boolean, out = new THREE.Vector3()): THREE.Vector3 {
  const n = pts.length;
  const a = closed ? pts[(i - 1 + n) % n] : pts[Math.max(0, i - 1)], b = closed ? pts[(i + 1) % n] : pts[Math.min(n - 1, i + 1)];
  return out.subVectors(b, a).setY(0).normalize();
}
/** right of a horizontal direction (right-hand traffic drives there) */
const rightOf = (t: THREE.Vector3, out = new THREE.Vector3()) => out.set(-t.z, 0, t.x);
/** a road's points moved sideways (positive: to the right of its direction), heights kept */
const offset = (pts: THREE.Vector3[], d: number, closed = false) => pts.map((p, i) => p.clone().addScaledVector(rightOf(tangentOf(pts, i, closed)), d));

/** a smooth curve through control points, every ~3 m, on the land's height (without the river: bridges cross it) */
function curve(ctrl: THREE.Vector3[]): THREE.Vector3[] {
  const c = new THREE.CatmullRomCurve3(ctrl.map((p) => p.clone().setY(0)), false, 'centripetal');
  return c.getSpacedPoints(Math.max(4, Math.round(c.getLength() / 3))).map((p) => p.setY(base(p.x, p.z)));
}
const straightLine = (x: number, z0: number, z1: number) => {
  const out: THREE.Vector3[] = [], n = Math.round(Math.abs(z1 - z0) / 2);
  for (let i = 0; i <= n; i++) { const z = z0 + ((z1 - z0) * i) / n; out.push(P(x, base(0, z), z)); }
  return out;
};

interface Plan {
  L: number; pts: THREE.Vector3[]; roads: Road[]; graph: RoadGraph; junctionOf: Map<string, string>;
  /** rush hour: the roadworks' points on the highway's line (from, to), for the cones */
  works: [number, number] | null;
  ramps: { id: string; pts: THREE.Vector3[] }[]; start: { pos: THREE.Vector3; yaw: number; player: THREE.Vector3 };
}
let planCache: Plan | null = null;
function highwayPlan(): Plan { return (planCache ??= makePlan()); }

function makePlan(): Plan {
  const pts = highwayLine(), n = pts.length, L = n * DS;
  const A0 = offset(pts, SLOW, true), A1 = offset(pts, FAST, true), B0 = offset(pts, -SLOW, true), B1 = offset(pts, -FAST, true);
  const iDA = onStraight(-700), iMAz = onStraight(640), iMA = onStraight(700);
  const iDB = onStraight(700), iMBz = onStraight(-640), iMB = onStraight(-700);

  // the four ramps (right-hand traffic: each leaves and joins by a right turn), the local road at x = 0 under the viaduct
  const ramps = [
    { id: 'EB-off', pts: curve([A0[iDA], P(-670, 0, 11), P(-635, 0, 20), P(-600, 0, 28), P(-540, 0, 30), P(-200, 0, 30), P(-120, 0, 30), P(-62, 0, 32), P(-28, 0, 42), P(-8, 0, 58), P(-2, 0, 80)]) },
    { id: 'EB-on', pts: curve([P(2, 0, 80), P(8, 0, 58), P(28, 0, 42), P(62, 0, 32), P(120, 0, 30), P(540, 0, 30), P(600, 0, 28), P(635, 0, 20), P(670, 0, 11), A0[iMA]]) },
    { id: 'WB-off', pts: curve([B0[iDB], P(670, 0, -11), P(635, 0, -20), P(600, 0, -28), P(540, 0, -30), P(200, 0, -30), P(120, 0, -30), P(62, 0, -32), P(28, 0, -42), P(8, 0, -58), P(2, 0, -80)]) },
    { id: 'WB-on', pts: curve([P(-2, 0, -80), P(-8, 0, -58), P(-28, 0, -42), P(-62, 0, -32), P(-120, 0, -30), P(-540, 0, -30), P(-600, 0, -28), P(-635, 0, -20), P(-670, 0, -11), B0[iMB]]) },
  ];
  const END = 312; // the local road's turning circles
  const roads: Road[] = [
    { id: 'highway', pts, half: HW_HALF, closed: true },
    ...ramps.map((r) => ({ id: r.id, pts: r.pts, half: RAMP_HALF })),
    { id: 'local', pts: straightLine(0, -300, 300), half: LOCAL_HALF },
    { id: 'turn-n', pts: [P(0, base(0, END), END)], half: 14, disc: true },
    { id: 'turn-s', pts: [P(0, base(0, -END), -END)], half: 14, disc: true },
  ];

  // ---------- the road graph ----------
  const nodes = new Map<string, RoadNode>(), lanes: RoadLane[] = [], junctionOf = new Map<string, string>();
  const node = (id: string, p: THREE.Vector3) => { if (!nodes.has(id)) nodes.set(id, { id, position: p.clone(), junction: false }); return id; };
  const length = (q: THREE.Vector3[]) => { let l = 0; for (let i = 1; i < q.length; i++) l += q[i].distanceTo(q[i - 1]); return l; };
  const lane = (id: string, from: string, to: string, q: THREE.Vector3[], kmh: number, kind: LaneKind = 'road', junction?: string) => {
    lanes.push({ id, from, to, speedLimit: kmh / 3.6, points: q, length: length(q), kind });
    if (junction) junctionOf.set(id, junction);
  };
  /** points i0 → i1 of a closed line, forwards (step 1) or backwards (-1), wrapping round */
  const run = (line: THREE.Vector3[], i0: number, i1: number, step: 1 | -1) => {
    const out: THREE.Vector3[] = [];
    for (let i = i0; ; i = (i + step + n) % n) { out.push(line[i]); if (i === i1) break; }
    return out;
  };
  const HW = 120, MERGE = 100, RAMP = 60, LOCAL = 50;
  // carriageway A (+x on the north straight): slow lane split where the exit leaves and where the ramp joins
  node('A:D', A0[iDA]); node('A:Mz', A0[iMAz]); node('A:M', A0[iMA]); node('A1', A1[0]);
  lane('A0:main', 'A:M', 'A:D', run(A0, iMA, iDA, 1), HW);
  lane('A0:mid', 'A:D', 'A:Mz', run(A0, iDA, iMAz, 1), HW);
  lane('A0:merge', 'A:Mz', 'A:M', run(A0, iMAz, iMA, 1), MERGE, 'straight', 'MA');
  lane('A1', 'A1', 'A1', [...A1, A1[0]], HW);
  // carriageway B (-x on the north straight)
  node('B:D', B0[iDB]); node('B:Mz', B0[iMBz]); node('B:M', B0[iMB]); node('B1', B1[0]);
  const w0 = (iMB - WORKS_FROM + n) % n, w1 = (iMB - WORKS_TO + n) % n;
  if (JAM) {
    // rush hour: roadworks a little past the ramp, at walking pace; the queue stands on the lanes before them
    const WORKS = 6;
    node('B:W0', B0[w0]); node('B:W1', B0[w1]); node('B1:Q', B1[iMB]); node('B1:W0', B1[w0]); node('B1:W1', B1[w1]);
    lane('B0:main', 'B:M', 'B:W0', run(B0, iMB, w0, -1), 50);
    lane('B0:works', 'B:W0', 'B:W1', run(B0, w0, w1, -1), WORKS);
    lane('B0:after', 'B:W1', 'B:D', run(B0, w1, iDB, -1), HW);
    lane('B1:queue', 'B1:Q', 'B1:W0', run(B1, iMB, w0, -1), 50);
    lane('B1:works', 'B1:W0', 'B1:W1', run(B1, w0, w1, -1), WORKS);
    lane('B1:after', 'B1:W1', 'B1:Q', run(B1, w1, iMB, -1), HW);
  } else {
    lane('B0:main', 'B:M', 'B:D', run(B0, iMB, iDB, -1), HW);
    lane('B1', 'B1', 'B1', [B1[0], ...run(B1, n - 1, 0, -1)], HW);
  }
  lane('B0:mid', 'B:D', 'B:Mz', run(B0, iDB, iMBz, -1), HW);
  lane('B0:merge', 'B:Mz', 'B:M', run(B0, iMBz, iMB, -1), MERGE, 'straight', 'MB');
  // the local road: northbound at x = -2, southbound at x = +2, split where ramps leave and join
  const NB = straightLine(-2, -300, 300), SB = straightLine(2, 300, -300);
  const cut = (q: THREE.Vector3[], z0: number, z1: number) => q.filter((p) => (p.z - z0) * (p.z - z1) <= 1e-6);
  node('N:s', NB[0]); node('N:-80', P(-2, 0, -80)); node('N:50', P(-2, 0, 50)); node('N:80', P(-2, 0, 80)); node('N:e', NB[NB.length - 1]);
  node('S:s', SB[0]); node('S:80', P(2, 0, 80)); node('S:-50', P(2, 0, -50)); node('S:-80', P(2, 0, -80)); node('S:e', SB[SB.length - 1]);
  lane('NB1', 'N:s', 'N:-80', cut(NB, -300, -80), LOCAL);
  lane('NB2', 'N:-80', 'N:50', cut(NB, -80, 50), LOCAL);
  lane('NB:merge', 'N:50', 'N:80', cut(NB, 50, 80), LOCAL, 'straight', 'LN');
  lane('NB3', 'N:80', 'N:e', cut(NB, 80, 300), LOCAL);
  lane('SB1', 'S:s', 'S:80', cut(SB, 300, 80), LOCAL);
  lane('SB2', 'S:80', 'S:-50', cut(SB, 80, -50), LOCAL);
  lane('SB:merge', 'S:-50', 'S:-80', cut(SB, -50, -80), LOCAL, 'straight', 'LS');
  lane('SB3', 'S:-80', 'S:e', cut(SB, -80, -300), LOCAL);
  // round the turning circles at both ends
  const turn = (zc: number, from: THREE.Vector3, to: THREE.Vector3) => {
    const k = Math.sign(zc);
    return curve([from, P(-9, 0, zc - 6 * k), P(-10, 0, zc + 2 * k), P(-5, 0, zc + 10 * k), P(0, 0, zc + 12 * k), P(5, 0, zc + 10 * k), P(10, 0, zc + 2 * k), P(9, 0, zc - 6 * k), to]);
  };
  lane('turn-n', 'N:e', 'S:s', turn(END, NB[NB.length - 1], SB[0]), 20, 'uturn');
  lane('turn-s', 'S:e', 'N:s', turn(-END, SB[SB.length - 1], NB[0]), 20, 'uturn');
  // the ramps: the last 30–60 m where one joins the other road is shared with it, one car at a time
  const tail = (q: THREE.Vector3[], m: number) => { let l = 0, i = q.length - 1; while (i > 0 && l < m) { l += q[i].distanceTo(q[i - 1]); i--; } return i; };
  const rampLanes = (id: string, q: THREE.Vector3[], from: string, to: string, mergeM: number, junction: string, kmh: number) => {
    const k = tail(q, mergeM);
    node(`${id}:mz`, q[k]);
    lane(`${id}`, from, `${id}:mz`, q.slice(0, k + 1), kmh);
    lane(`${id}:merge`, `${id}:mz`, to, q.slice(k), kmh, 'straight', junction);
  };
  rampLanes('EB-off', ramps[0].pts, 'A:D', 'N:80', 30, 'LN', RAMP);
  rampLanes('EB-on', ramps[1].pts, 'S:80', 'A:M', 60, 'MA', RAMP);
  rampLanes('WB-off', ramps[2].pts, 'B:D', 'S:-80', 30, 'LS', RAMP);
  rampLanes('WB-on', ramps[3].pts, 'N:-80', 'B:M', 60, 'MB', RAMP);
  const byFrom = new Map<string, RoadLane[]>();
  for (const l of lanes) (byFrom.get(l.from) ?? byFrom.set(l.from, []).get(l.from)!).push(l);
  for (const [id, out] of byFrom) if (out.length > 1) nodes.get(id)!.junction = true;
  const graph: RoadGraph = { nodes: [...nodes.values()], lanes, node: (id) => nodes.get(id)!, outgoing: (id) => byFrom.get(id) ?? [] };

  // the open road: the test drive starts on the ramp onto the highway (westbound), ~250 m before it joins: straight
  // onto the loop, which never ends (the local road does, in turning circles). Rush hour: in the slow lane, the jam's
  // last car JAM_GAP m ahead
  let a: THREE.Vector3, b: THREE.Vector3;
  if (JAM) {
    const back = QUEUE_HEAD + (queueCars() - 1) * QUEUE_SPACING + CAR_LEN + JAM_GAP; // from the works, up the slow lane
    // walk up the slow lane from the works (against the traffic: up the point index) to exactly `back` m
    let i = w0, left = back;
    for (;;) {
      const j = (i + 1) % n, d = B0[i].distanceTo(B0[j]);
      if (d >= left) { a = B0[i].clone().lerp(B0[j], left / d); b = B0[i]; break; }
      left -= d; i = j;
    }
  } else {
    const wbOn = ramps[3].pts, k = wbOn.findIndex((p) => p.x < -450);
    a = wbOn[k]; b = wbOn[k + 1];
  }
  const yaw = Math.atan2(b.x - a.x, b.z - a.z), left = P(Math.cos(yaw), 0, -Math.sin(yaw)); // the driver's left
  const player = a.clone().addScaledVector(left, 2.2);
  return { L, pts, roads, graph, junctionOf, ramps, works: JAM ? [w0, w1] : null, start: { pos: a.clone().setY(a.y + 0.1), yaw, player: player.setY(player.y + 0.3) } };
}

// ---------- distances to the roads ----------
/** For each road near (x, z): how far from its middle line, and its height there. */
class RoadIndex {
  private cells = new Map<string, [number, number][]>();
  private static CELL = 32;
  constructor(private roads: Road[]) {
    roads.forEach((r, k) => {
      const segs = r.disc ? 1 : r.closed ? r.pts.length : r.pts.length - 1;
      for (let i = 0; i < segs; i++) {
        const a = r.pts[i], b = r.disc ? a : r.pts[(i + 1) % r.pts.length], pad = r.disc ? r.half : 0;
        for (let cx = Math.floor((Math.min(a.x, b.x) - pad) / RoadIndex.CELL); cx <= Math.floor((Math.max(a.x, b.x) + pad) / RoadIndex.CELL); cx++)
          for (let cz = Math.floor((Math.min(a.z, b.z) - pad) / RoadIndex.CELL); cz <= Math.floor((Math.max(a.z, b.z) + pad) / RoadIndex.CELL); cz++) {
            const key = `${cx},${cz}`;
            (this.cells.get(key) ?? this.cells.set(key, []).get(key)!).push([k, i]);
          }
      }
    });
  }
  /** per road within ~32 m: [road, distance from its middle, its height] */
  near(x: number, z: number): { k: number; d: number; y: number }[] {
    const best = new Map<number, { k: number; d: number; y: number }>();
    const cx = Math.floor(x / RoadIndex.CELL), cz = Math.floor(z / RoadIndex.CELL);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (const [k, i] of this.cells.get(`${cx + dx},${cz + dz}`) ?? []) {
      const r = this.roads[k], a = r.pts[i];
      let d: number, y: number;
      if (r.disc) { d = Math.hypot(x - a.x, z - a.z); y = a.y; }
      else {
        const b = r.pts[(i + 1) % r.pts.length], abx = b.x - a.x, abz = b.z - a.z;
        const u = Math.min(1, Math.max(0, ((x - a.x) * abx + (z - a.z) * abz) / (abx * abx + abz * abz || 1)));
        d = Math.hypot(x - (a.x + abx * u), z - (a.z + abz * u)); y = a.y + (b.y - a.y) * u;
      }
      const o = best.get(k);
      if (!o || d < o.d) best.set(k, { k, d, y });
    }
    return [...best.values()];
  }
  /** on another road's surface than road `self` (with a margin, positive = further in) */
  onOther(x: number, z: number, self: number, margin = 0.2): boolean {
    return this.near(x, z).some((n) => n.k !== self && n.d < this.roads[n.k].half - margin);
  }
}

// ---------- triangles in ~400 m chunks, with a colour each (structures: barriers, bridges, piers, gantries) ----------
class Tris {
  chunks = new Map<string, { pos: number[]; col: number[] }>();
  tri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, col: THREE.Color): void {
    const key = `${Math.floor(a.x / 400)},${Math.floor(a.z / 400)}`;
    let ch = this.chunks.get(key);
    if (!ch) this.chunks.set(key, ch = { pos: [], col: [] });
    for (const p of [a, b, c]) { ch.pos.push(p.x, p.y, p.z); ch.col.push(col.r, col.g, col.b); }
  }
  /** four corners in order round the face (drawn from both sides) */
  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, col: THREE.Color): void { this.tri(a, b, c, col); this.tri(a, c, d, col); }
  /** a box: half sizes along its local x (across), y, z (along), turned by yaw; `bottom` false leaves out the floor */
  box(c: THREE.Vector3, hx: number, hy: number, hz: number, yaw: number, col: THREE.Color, bottom = false): void {
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    const v = (lx: number, ly: number, lz: number) => P(c.x + lx * cs + lz * sn, c.y + ly, c.z - lx * sn + lz * cs);
    const p = [v(-hx, -hy, -hz), v(hx, -hy, -hz), v(hx, -hy, hz), v(-hx, -hy, hz), v(-hx, hy, -hz), v(hx, hy, -hz), v(hx, hy, hz), v(-hx, hy, hz)];
    this.quad(p[4], p[5], p[6], p[7], col);
    this.quad(p[0], p[1], p[5], p[4], col); this.quad(p[1], p[2], p[6], p[5], col);
    this.quad(p[2], p[3], p[7], p[6], col); this.quad(p[3], p[0], p[4], p[7], col);
    if (bottom) this.quad(p[0], p[3], p[2], p[1], col);
  }
  meshes(material: THREE.Material): THREE.Mesh[] {
    return [...this.chunks.values()].map((ch) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(ch.pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(ch.col, 3));
      g.computeVertexNormals(); // not indexed: flat
      const m = new THREE.Mesh(g, material);
      m.castShadow = m.receiveShadow = true;
      return m;
    });
  }
}

const CONCRETE = new THREE.Color(0xa9a8a2), CONCRETE_DARK = new THREE.Color(0x8d8c87), STEEL = new THREE.Color(0xb4b9bd), POST = new THREE.Color(0x7d8287);

let rotors: { mesh: THREE.InstancedMesh; hubs: { pos: THREE.Vector3; yaw: number; phase: number }[] } | null = null;
let rotorAngle = 0;

function buildHighway(scene: THREE.Scene, world: RAPIER.World, assets: Assets) {
  const plan = highwayPlan(), roads = plan.roads, index = new RoadIndex(roads);
  const culler = new InstanceCuller();
  culler.shadowRadius = quality.shadowRange;
  const fixed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const far = quality.fogFar + 20;
  const lo = quality.tier === 'low', high = quality.tier === 'high';
  const t = new THREE.Vector3(), r = new THREE.Vector3();
  const cuboid = (c: THREE.Vector3, hx: number, hy: number, hz: number, yaw: number) =>
    world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(c.x, c.y, c.z).setRotation(new THREE.Quaternion().setFromAxisAngle(UP, yaw)).setFriction(0.6), fixed);

  // ---------- the land: built up under roads near the ground, left alone under bridges; fields in patches ----------
  const ground = (x: number, z: number) => {
    const h = natural(x, z);
    let best: { edge: number; y: number } | null = null;
    for (const n of index.near(x, z)) {
      if (n.y - h >= BRIDGE) continue; // a bridge: the land stays as it is
      const edge = n.d - roads[n.k].half;
      if (!best || edge < best.edge) best = { edge, y: n.y };
    }
    if (!best) return h;
    return THREE.MathUtils.lerp(best.y - 0.12, h, smooth(1, 14, best.edge));
  };
  const CROPS = [0x7fa456, 0xcdb76a, 0x96b85c, 0x8c6f4f, 0x6e9a4a, 0xb9c46a, 0x7fa456, 0xd8cc4a].map((c) => new THREE.Color(c));
  const VERGE = new THREE.Color(0x7d9c58), BANK = new THREE.Color(0x857a62), MUD = new THREE.Color(0x6b6450), WOOD = new THREE.Color(0x4f6e3c);
  const fieldOf = (x: number, z: number) => { const fx = Math.floor((x + 5000) / 95), fz = Math.floor((z + 5000) / 72); return mulberry32(fx * 7919 + fz * 104729)(); };
  const X0 = -1500, X1 = 1500, Z0 = -1380, Z1 = 580, TILE_X = 4, TILE_Z = 3, cell = lo ? 12 : high ? 6 : 10; // the land rolls gently: coarse is fine on phones
  const dirt = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
  const col = new THREE.Color();
  for (let tx = 0; tx < TILE_X; tx++) for (let tz = 0; tz < TILE_Z; tz++) {
    const w = (X1 - X0) / TILE_X, d = (Z1 - Z0) / TILE_Z, cx = X0 + w * (tx + 0.5), cz = Z0 + d * (tz + 0.5);
    const g = new THREE.PlaneGeometry(w, d, Math.round(w / cell), Math.round(d / cell)).rotateX(-Math.PI / 2).translate(cx, 0, cz);
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) p.setY(i, ground(p.getX(i), p.getZ(i)));
    g.computeVertexNormals();
    const nrm = g.getAttribute('normal') as THREE.BufferAttribute, cols = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i), y = p.getY(i), f = fieldOf(x, z);
      col.copy(CROPS[Math.floor(f * CROPS.length)]).multiplyScalar(0.92 + 0.12 * Math.sin(x * 0.07 + z * 0.05));
      const edge = Math.min(...index.near(x, z).map((n) => n.d - roads[n.k].half), 99);
      col.lerp(VERGE, smooth(16, 4, edge));
      const rim = Math.max(Math.abs(x) - 1300, z - 420, -1180 - z, 0);
      col.lerp(WOOD, smooth(40, 200, rim) * 0.85);
      col.lerp(BANK, smooth(0.93, 0.75, nrm.getY(i)) * 0.8);
      if (y < waterY(z) + 0.6 && Math.abs(x - riverX(z)) < 22) col.copy(MUD);
      cols.set([col.r, col.g, col.b], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const m = new THREE.Mesh(g, dirt);
    m.receiveShadow = true;
    scene.add(m);
    world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(p.array), new Uint32Array(g.index!.array)).setFriction(0.7), fixed);
  }

  // ---------- the river ----------
  {
    const pos: number[] = [], idx: number[] = [];
    for (let z = Z0, k = 0; z <= Z1; z += 8, k++) {
      const x = riverX(z), y = waterY(z), dx = 35 * Math.cos(z / 95) / 95, l = Math.hypot(1, dx);
      pos.push(x - 15 / l, y, z + (15 * dx) / l, x + 15 / l, y, z - (15 * dx) / l);
      if (k) { const b = (k - 1) * 2; idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const water = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x2f6f84, roughness: 0.08, metalness: 0.1, envMapIntensity: 1.2, side: THREE.DoubleSide }));
    water.receiveShadow = true;
    scene.add(water);
  }

  // ---------- asphalt (one mesh and its collider) and markings ----------
  const aPos: number[] = [], aIdx: number[] = [];
  roads.forEach((road) => {
    const base0 = aPos.length / 3;
    if (road.disc) {
      const c = road.pts[0], SEG = 32;
      aPos.push(c.x, c.y + 0.02, c.z);
      for (let k = 0; k <= SEG; k++) { const a = (k / SEG) * Math.PI * 2; aPos.push(c.x + Math.cos(a) * road.half, c.y + 0.02, c.z + Math.sin(a) * road.half); }
      for (let k = 0; k < SEG; k++) aIdx.push(base0, base0 + k + 2, base0 + k + 1);
      return;
    }
    const n = road.pts.length, steps = road.closed ? n + 1 : n;
    for (let j = 0; j < steps; j++) {
      const i = j % n, p = road.pts[i];
      rightOf(tangentOf(road.pts, i, !!road.closed, t), r);
      aPos.push(p.x - r.x * road.half, p.y + 0.02, p.z - r.z * road.half, p.x + r.x * road.half, p.y + 0.02, p.z + r.z * road.half);
      if (j) { const k = base0 + (j - 1) * 2; aIdx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    }
  });
  const asphaltGeo = new THREE.BufferGeometry();
  asphaltGeo.setAttribute('position', new THREE.Float32BufferAttribute(aPos, 3));
  asphaltGeo.setIndex(aIdx);
  asphaltGeo.computeVertexNormals();
  const asphalt = new THREE.Mesh(asphaltGeo, worldUVMaterial({ c: assets.tex.asphalt_c, n: assets.tex.asphalt_n, orm: assets.tex.asphalt_orm }, 4.5, { macro: 0.35, normalScale: 0.8 }));
  asphalt.receiveShadow = true;
  scene.add(asphalt);
  world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(aPos), new Uint32Array(aIdx)).setFriction(0.9), fixed);

  // markings: white; solid edge lines, dashed lane lines (6 m on, 12 m off), dashed edges where a ramp leaves or joins
  const mPos: number[] = [];
  const WHITE = [0.91, 0.91, 0.89];
  const strip = (road: Road, k: number, i: number, off: number, hw: number) => {
    const n = road.pts.length, j = (i + 1) % n;
    const at = (q: number, o: number) => { const p = road.pts[q]; rightOf(tangentOf(road.pts, q, !!road.closed, t), r); return [p.x + r.x * o, p.y + 0.05, p.z + r.z * o]; };
    const a = at(i, off - hw), b = at(i, off + hw), c = at(j, off + hw), d = at(j, off - hw);
    const mid = at(i, off);
    if (index.onOther(mid[0], mid[2], k, 0.3)) return;
    mPos.push(...a, ...b, ...c, ...a, ...c, ...d);
  };
  const rampNear = (x: number, z: number) => index.near(x, z).some((n) => roads[n.k].id.includes('-o') && n.d < 9);
  roads.forEach((road, k) => {
    if (road.disc) return;
    const n = road.pts.length, segs = road.closed ? n : n - 1;
    let along = 0;
    for (let i = 0; i < segs; i++) {
      const p = road.pts[i];
      if (road.id === 'highway') {
        for (const s of [1, -1]) {
          strip(road, k, i, s * 2.5, 0.08);
          if (along % 18 < 6) strip(road, k, i, s * 6.25, 0.07);
          const outer = s * 10.0;
          rightOf(tangentOf(road.pts, i, true, t), r);
          const near = rampNear(p.x + r.x * (outer + s * 3), p.z + r.z * (outer + s * 3));
          if (!near || along % 6 < 3) strip(road, k, i, outer, near ? 0.15 : 0.1);
        }
      } else if (road.id === 'local') {
        if (along % 9 < 3) strip(road, k, i, 0, 0.07);
        strip(road, k, i, 3.7, 0.07); strip(road, k, i, -3.7, 0.07);
      } else {
        strip(road, k, i, RAMP_HALF - 0.45, 0.08); strip(road, k, i, -(RAMP_HALF - 0.45), 0.08);
      }
      along += p.distanceTo(road.pts[(i + 1) % n]);
    }
  });
  const markGeo = new THREE.BufferGeometry();
  markGeo.setAttribute('position', new THREE.Float32BufferAttribute(mPos, 3));
  markGeo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(mPos.length).map((_, i) => WHITE[i % 3]), 3));
  markGeo.computeVertexNormals();
  scene.add(new THREE.Mesh(markGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })));

  // ---------- structures: bridges (deck, piers), barriers, guardrails, gantries ----------
  const tris = new Tris();
  /** a profile [across, up] swept along a run of points `off` metres to the side (positive: right of the road) */
  const sweep = (road: Road, idx: number[], off: number, profile: [number, number][], color: THREE.Color) => {
    for (let q = 0; q + 1 < idx.length; q++) {
      const ring = (i: number) => {
        const p = road.pts[i];
        rightOf(tangentOf(road.pts, i, !!road.closed, t), r);
        return profile.map(([a, h]) => P(p.x + r.x * (off + a), p.y + h, p.z + r.z * (off + a)));
      };
      const A = ring(idx[q]), B = ring(idx[q + 1]);
      for (let j = 0; j + 1 < profile.length; j++) tris.quad(A[j], A[j + 1], B[j + 1], B[j], color);
    }
  };
  /** colliders along a run: boxes as long as the barrier stays within 12 cm of them (up to 30 m: long on the straights,
   *  short in tight bends), so a few thousand points make a few hundred colliders */
  const wall = (road: Road, idx: number[], off: number, h: number, thick: number) => {
    const at = (i: number) => { const p = road.pts[i]; rightOf(tangentOf(road.pts, i, !!road.closed, t), r); return P(p.x + r.x * off, p.y, p.z + r.z * off); };
    const pts = idx.map(at);
    let q0 = 0;
    while (q0 < pts.length - 1) {
      let q1 = q0 + 1;
      for (let k = q0 + 2; k < pts.length; k++) {
        const a = pts[q0], b = pts[k], dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz);
        if (len > 30) break;
        let ok = true;
        for (let m = q0 + 1; m < k && ok; m++) ok = Math.abs((pts[m].x - a.x) * dz - (pts[m].z - a.z) * dx) / (len || 1) < 0.12;
        if (!ok) break;
        q1 = k;
      }
      const a = pts[q0], b = pts[q1], dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz);
      if (len > 0.3) cuboid(P((a.x + b.x) / 2, (Math.min(a.y, b.y) + Math.max(a.y, b.y)) / 2 + h / 2, (a.z + b.z) / 2), thick, h / 2 + Math.abs(b.y - a.y) / 2, len / 2 + 0.2, Math.atan2(dx, dz));
      q0 = q1;
    }
  };
  const JERSEY: [number, number][] = [[-0.3, 0], [-0.2, 0.25], [-0.1, 0.82], [0.1, 0.82], [0.2, 0.25], [0.3, 0]];
  const PARAPET: [number, number][] = [[-0.25, 0], [-0.25, 1.05], [0.25, 1.05], [0.25, 0]];
  const runs = (road: Road, keep: (i: number) => boolean) => {
    const out: number[][] = [];
    const n = road.pts.length, count = road.closed ? n + 1 : n;
    let cur: number[] = [];
    for (let j = 0; j < count; j++) { const i = j % n; if (keep(i)) cur.push(i); else { if (cur.length > 1) out.push(cur); cur = []; } }
    if (cur.length > 1) out.push(cur);
    return out;
  };
  const elevated = (road: Road, i: number) => { const p = road.pts[i]; return p.y - natural(p.x, p.z) >= BRIDGE; };
  const side = (road: Road, i: number, off: number) => { const p = road.pts[i]; rightOf(tangentOf(road.pts, i, !!road.closed, t), r); return [p.x + r.x * off, p.z + r.z * off]; };
  let piers = 0;
  roads.forEach((road, k) => {
    if (road.disc || road.id === 'local') return;
    const half = road.half, isHw = road.id === 'highway';
    // the median barrier, all the way round
    if (isHw) for (const idx of runs(road, () => true)) { sweep(road, idx, 0, JERSEY, CONCRETE); wall(road, idx, 0, 0.82, 0.3); }
    // bridges: the deck's sides and underside, piers every ~32 m, parapets
    const lift = runs(road, (i) => elevated(road, i) || elevated(road, (i + 1) % road.pts.length) || elevated(road, (i - 1 + road.pts.length) % road.pts.length));
    for (const idx of lift) {
      for (let q = 0; q + 1 < idx.length; q++) {
        const ring = (i: number) => {
          const p = road.pts[i]; rightOf(tangentOf(road.pts, i, !!road.closed, t), r);
          return [P(p.x - r.x * half, p.y + 0.02, p.z - r.z * half), P(p.x - r.x * half, p.y - 1.6, p.z - r.z * half), P(p.x + r.x * half, p.y - 1.6, p.z + r.z * half), P(p.x + r.x * half, p.y + 0.02, p.z + r.z * half)];
        };
        const a = ring(idx[q]), b = ring(idx[q + 1]);
        tris.quad(a[0], a[1], b[1], b[0], CONCRETE_DARK); tris.quad(a[1], a[2], b[2], b[1], CONCRETE_DARK); tris.quad(a[2], a[3], b[3], b[2], CONCRETE_DARK);
      }
      let since = 16;
      for (let q = 1; q + 1 < idx.length; q++) {
        const i = idx[q], p = road.pts[i];
        since += p.distanceTo(road.pts[idx[q - 1]]);
        if (since < 32 || p.y - natural(p.x, p.z) < BRIDGE + 0.5) continue;
        since = 0;
        tangentOf(road.pts, i, !!road.closed, t); rightOf(t, r);
        const yaw = Math.atan2(t.x, t.z), top = p.y - 1.6;
        for (const o of isHw ? [-7, 7] : [0]) {
          const x = p.x + r.x * o, z = p.z + r.z * o, g = Math.min(natural(x, z), waterY(z)) - 0.5;
          tris.box(P(x, (g + top - 1.2) / 2, z), 0.8, (top - 1.2 - g) / 2, 0.8, yaw, CONCRETE);
          cuboid(P(x, (g + top) / 2, z), 0.8, (top - g) / 2, 0.8, yaw);
        }
        tris.box(P(p.x, top - 0.6, p.z), half - 0.6, 0.6, 1.0, yaw, CONCRETE, true);
        piers++;
      }
    }
    // the edges: parapets on bridges, guardrails on the ground, open where another road joins
    for (const s of [1, -1]) {
      const off = s * (half - 0.25);
      const free = (i: number) => { const [x, z] = side(road, i, off); return !index.onOther(x, z, k, 0.1); };
      for (const idx of runs(road, (i) => free(i) && elevated(road, i))) { sweep(road, idx, off, PARAPET, CONCRETE); wall(road, idx, off, 1.05, 0.25); }
      for (const idx of runs(road, (i) => free(i) && !elevated(road, i))) {
        // a steel band on posts every ~6 m
        sweep(road, idx, off, [[0, 0.45], [0, 0.78]], STEEL);
        for (let q = 0; q < idx.length; q += 2) {
          const i = idx[q], p = road.pts[i];
          rightOf(tangentOf(road.pts, i, !!road.closed, t), r);
          tris.box(P(p.x + r.x * (off + s * 0.15), p.y + 0.38, p.z + r.z * (off + s * 0.15)), 0.06, 0.4, 0.06, Math.atan2(t.x, t.z), POST);
        }
        wall(road, idx, off, 0.8, 0.12);
      }
    }
  });

  // rush hour: the roadworks on carriageway B: cones along its hard shoulder and a yellow works trailer
  if (plan.works) {
    const cones: InstanceSpec[] = [], n = plan.pts.length;
    const [w0, w1] = plan.works;
    for (let i = w0; i !== w1; i = (i - 1 + n) % n) {
      const p = plan.pts[i];
      rightOf(tangentOf(plan.pts, i, true, t), r);
      if (i % 2 === 0) cones.push({ matrix: trs(p.x - r.x * 10.2, p.y, p.z - r.z * 10.2) });
    }
    const c = plan.pts[(w0 - 8 + n) % n];
    rightOf(tangentOf(plan.pts, (w0 - 8 + n) % n, true, t), r);
    const yaw = Math.atan2(-t.x, -t.z), at = P(c.x - r.x * 11.2, c.y, c.z - r.z * 11.2);
    tris.box(P(at.x, at.y + 1.0, at.z), 1.0, 0.6, 1.8, yaw, new THREE.Color(0xe3b21c), true);
    tris.box(P(at.x, at.y + 2.6, at.z), 1.1, 1.0, 0.08, yaw, new THREE.Color(0x1a1a1a));
    cuboid(P(at.x, at.y + 1.2, at.z), 1.0, 1.2, 1.8, yaw);
    // the arrow board's lamps: a bright chevron pointing away from the hard shoulder
    const lamps: InstanceSpec[] = [];
    for (const [lx, ly] of [[0.6, 0], [0.3, 0.3], [0.3, -0.3], [0, 0.6], [0, -0.6], [-0.3, 0], [-0.6, 0]]) {
      const lat = -lx; // toward the lanes
      lamps.push({ matrix: trs(at.x + r.x * lat + t.x * 0.1, at.y + 2.6 + ly * 0.8, at.z + r.z * lat + t.z * 0.1, 0.16, 0.16, 0.05, yaw) });
    }
    scene.add(makeInstanced(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xffd060, emissive: 0xffb020, emissiveIntensity: 2.2 }), lamps));
    const cone = new THREE.ConeGeometry(0.17, 0.7, 10).translate(0, 0.35, 0);
    scene.add(makeInstanced(cone, new THREE.MeshStandardMaterial({ color: 0xff5a10, roughness: 0.6 }), cones, { castShadow: !lo }));
  }

  // overhead signs before the exits (one per carriageway): a steel frame and two blue boards
  const signTex = signTexture();
  const sPos: number[] = [], sUv: number[] = [];
  const gantry = (x: number, dir: 1 | -1) => {
    const i = onStraight(x), p = plan.pts[i];
    tangentOf(plan.pts, i, true, t).multiplyScalar(dir); rightOf(t, r);
    const at = (a: number, h: number, f = 0) => P(p.x + r.x * a + t.x * f, p.y + h, p.z + r.z * a + t.z * f);
    const yaw = Math.atan2(t.x, t.z);
    for (const a of [1.2, 13.8]) { tris.box(at(a, 4.1, 0.4), 0.22, 4.1, 0.22, yaw, POST); cuboid(at(a, 4.1, 0.4), 0.25, 4.1, 0.25, yaw); }
    tris.box(at(7.5, 7.4, 0.4), 6.3, 0.35, 0.3, yaw, POST);
    const panel = (a0: number, a1: number, u0: number, u1: number) => {
      const BL = at(a0, 5.7), BR = at(a1, 5.7), TR = at(a1, 8.2), TL = at(a0, 8.2);
      for (const [v, u, w] of [[BL, u0, 0], [BR, u1, 0], [TR, u1, 1], [BL, u0, 0], [TR, u1, 1], [TL, u0, 1]] as [THREE.Vector3, number, number][]) { sPos.push(v.x, v.y, v.z); sUv.push(u, w); }
      tris.quad(at(a0, 5.7, 0.08), at(a1, 5.7, 0.08), at(a1, 8.2, 0.08), at(a0, 8.2, 0.08), POST); // its back
    };
    panel(2.4, 6.3, 0, 0.5);
    panel(6.7, 12.2, 0.5, 1);
  };
  gantry(-860, 1);
  gantry(860, -1);
  const signGeo = new THREE.BufferGeometry();
  signGeo.setAttribute('position', new THREE.Float32BufferAttribute(sPos, 3));
  signGeo.setAttribute('uv', new THREE.Float32BufferAttribute(sUv, 2));
  signGeo.computeVertexNormals();
  scene.add(new THREE.Mesh(signGeo, new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.5, emissive: 0xffffff, emissiveMap: signTex, emissiveIntensity: 0.12 })));
  for (const m of tris.meshes(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05, side: THREE.DoubleSide }))) scene.add(m);

  // ---------- lamps on the median, every 64 m ----------
  const poles: InstanceSpec[] = [], heads: InstanceSpec[] = [];
  for (let i = 0; i < plan.pts.length; i += 16) {
    const p = plan.pts[i];
    rightOf(tangentOf(plan.pts, i, true, t), r);
    poles.push({ matrix: trs(p.x, p.y + 0.8, p.z, 1, 1.15, 1) });
    for (const s of [1, -1]) heads.push({ matrix: trs(p.x, p.y + 0.8, p.z, 1, 1.15, 1, Math.atan2(r.x * s, r.z * s)) });
  }
  const metal = new THREE.MeshStandardMaterial({ color: 0x8c9096, roughness: 0.45, metalness: 0.6 });
  const addCulled = (m: THREE.InstancedMesh, dist: number) => { scene.add(m); culler.register(m, dist); };
  addCulled(makeInstanced(streetLightPole(), metal, poles, { castShadow: !lo }), far);
  addCulled(makeInstanced(streetLightHead(), metal, heads), far * 0.8);

  // ---------- trees: woods, rows along the fields, a few alone; farms; wind turbines ----------
  const edgeOf = (x: number, z: number) => Math.min(...index.near(x, z).map((n) => n.d - roads[n.k].half), 99);
  const trunks: InstanceSpec[] = [], crowns: InstanceSpec[] = [];
  const taken: THREE.Vector3[] = [];
  const tree = (x: number, z: number, s: number) => {
    if (edgeOf(x, z) < 9 || Math.abs(x - riverX(z)) < 16 || x < X0 + 10 || x > X1 - 10 || z < Z0 + 10 || z > Z1 - 10) return false;
    const y = ground(x, z) - 0.1;
    trunks.push({ matrix: trs(x, y, z, s, s, s, rnd() * 6) });
    const gcol = 0.75 + rnd() * 0.35;
    crowns.push({ matrix: trs(x, y + 2.3 * s, z, s * (0.9 + rnd() * 0.3), s * (0.9 + rnd() * 0.35), s * (0.9 + rnd() * 0.3), rnd() * 6), color: new THREE.Color(0.62 * gcol, 0.8 * gcol, 0.5 * gcol) });
    if (edgeOf(x, z) < 25) world.createCollider(RAPIER.ColliderDesc.cylinder(1.2, 0.25 * s).setTranslation(x, y + 1.2, z), fixed);
    return true;
  };
  const target = lo ? 450 : high ? 1400 : 650;
  // woods: where a slow wave says so, thick
  for (let k = 0; k < target * 6 && trunks.length < target * 0.55; k++) {
    const x = X0 + rnd() * (X1 - X0), z = Z0 + rnd() * (Z1 - Z0);
    if (Math.sin(x / 230 + 1.3) * Math.cos(z / 180 - 0.4) < 0.55) continue;
    tree(x, z, 1.1 + rnd() * 0.8);
  }
  // rows along field edges, and along the river
  for (let k = 0; k < target * 4 && trunks.length < target * 0.9; k++) {
    const alongX = rnd() < 0.5, x0 = X0 + rnd() * (X1 - X0), z0 = Z0 + rnd() * (Z1 - Z0);
    const x = alongX ? x0 : Math.round((x0 + 5000) / 95) * 95 - 5000, z = alongX ? Math.round((z0 + 5000) / 72) * 72 - 5000 : z0;
    tree(x + (rnd() - 0.5) * 2, z + (rnd() - 0.5) * 2, 0.9 + rnd() * 0.6);
  }
  for (let z = Z0 + 20; z < Z1 - 20 && trunks.length < target; z += 14 + rnd() * 20) for (const s of [-1, 1]) tree(riverX(z) + s * (17 + rnd() * 5), z, 1 + rnd() * 0.5);
  addCulled(makeInstanced(treeTrunk(), new THREE.MeshStandardMaterial({ color: 0x4e3d2e, roughness: 1 }), trunks, { castShadow: true }), far);
  addCulled(makeInstanced(high ? treeCrown(quality.treeDetail) : lightCrown(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), crowns, { castShadow: true }), far);

  // farms: a house and a barn each, away from the roads
  const walls: InstanceSpec[] = [], roofs: InstanceSpec[] = [];
  for (let k = 0, farms = 0; k < 400 && farms < 9; k++) {
    const x = X0 + 200 + rnd() * (X1 - X0 - 400), z = Z0 + 200 + rnd() * (Z1 - Z0 - 400);
    if (edgeOf(x, z) < 45 || Math.abs(x - riverX(z)) < 40 || taken.some((q) => Math.hypot(q.x - x, q.z - z) < 150)) continue;
    taken.push(P(x, 0, z)); farms++;
    const yaw = rnd() * Math.PI;
    for (const [dx, dz, w, d, h, c] of [[0, 0, 11, 9, 6.5, 0xf1ebe0], [16, 6, 18, 11, 7.5, 0x9a5b3d]] as [number, number, number, number, number, number][]) {
      const px = x + dx * Math.cos(yaw) + dz * Math.sin(yaw), pz = z - dx * Math.sin(yaw) + dz * Math.cos(yaw), y = ground(px, pz) - 0.3;
      walls.push({ matrix: trs(px, y + h / 2, pz, w, h, d, yaw), color: c });
      roofs.push({ matrix: trs(px, y + h, pz, w * 1.08, 3.2, d * 1.15, yaw), color: new THREE.Color(0x7a3b2c).multiplyScalar(0.8 + rnd() * 0.3) });
      cuboid(P(px, y + h / 2, pz), w / 2, h / 2, d / 2, yaw);
    }
  }
  // a gable roof: a triangular prism along z, 1 wide and 1 high
  const gable = new THREE.CylinderGeometry(0.5, 0.5, 1, 3).rotateX(-Math.PI / 2).scale(1 / 0.866, 1 / 0.75, 1).translate(0, 1 / 3, 0);
  addCulled(makeInstanced(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.85 }), walls, { castShadow: true }), far);
  addCulled(makeInstanced(gable, new THREE.MeshStandardMaterial({ roughness: 0.8, flatShading: true }), roofs, { castShadow: !lo }), far);

  // wind turbines on the hills and fields: towers, and rotors that turn (update)
  const towers: InstanceSpec[] = [], hubs: { pos: THREE.Vector3; yaw: number; phase: number }[] = [];
  for (const [x, z] of [[420, -380], [580, -440], [-560, -300], [150, -520], [-720, 330], [700, 340], [-1100, -900], [1150, 200]] as [number, number][]) {
    if (edgeOf(x, z) < 40) continue;
    const y = ground(x, z), yaw = 0.6;
    towers.push({ matrix: trs(x, y, z, 1, 1, 1, yaw) });
    world.createCollider(RAPIER.ColliderDesc.cylinder(35, 2).setTranslation(x, y + 35, z), fixed);
    hubs.push({ pos: P(x - Math.sin(yaw) * 3.2, y + 72, z - Math.cos(yaw) * 3.2), yaw, phase: rnd() * 6 });
  }
  scene.add(makeInstanced(turbineTower(), new THREE.MeshStandardMaterial({ color: 0xeef0f1, roughness: 0.5 }), towers, { castShadow: !lo }));
  const rotorMesh = new THREE.InstancedMesh(turbineRotor(), new THREE.MeshStandardMaterial({ color: 0xf3f4f5, roughness: 0.45 }), Math.max(1, hubs.length));
  rotorMesh.count = hubs.length;
  rotorMesh.castShadow = !lo;
  scene.add(rotorMesh);
  rotors = { mesh: rotorMesh, hubs };
  spinRotors(0);

  console.info(`highway: ${(plan.L / 1000).toFixed(1)} km loop, ${piers} piers, ${trunks.length} trees, ${plan.graph.lanes.length} lanes`);
  return { culler, addFurniture: () => { /* no city furniture here */ } };
}

function spinRotors(dt: number): void {
  if (!rotors) return;
  rotorAngle += dt * 1.1;
  const q = new THREE.Quaternion(), turn = new THREE.Quaternion(), m = new THREE.Matrix4(), one = new THREE.Vector3(1, 1, 1);
  rotors.hubs.forEach((h, i) => {
    q.setFromAxisAngle(UP, h.yaw).multiply(turn.setFromAxisAngle(new THREE.Vector3(0, 0, 1), rotorAngle + h.phase));
    rotors!.mesh.setMatrixAt(i, m.compose(h.pos, q, one));
  });
  rotors.mesh.instanceMatrix.needsUpdate = true;
}

// ---------- shapes ----------
/** A tree crown of two blobs (~100 triangles; the city's has five, ~580): seen from a passing car that's plenty.
 *  Same size and place as world/city.ts treeCrown, darker underneath. */
function lightCrown(): THREE.BufferGeometry {
  const parts = ([[0, 0.4, 0, 1.75, 1], [0.45, 1.15, -0.1, 1.15, 0]] as const).map(([x, y, z, rad, detail]) => {
    const g = new THREE.IcosahedronGeometry(rad, detail);
    const p = g.getAttribute('position') as THREE.BufferAttribute, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      v.multiplyScalar(1 + 0.1 * Math.sin(v.x * 3.1 + v.y * 1.7) * Math.cos(v.z * 2.3 - v.y * 2.9));
      p.setXYZ(i, v.x + x, v.y + y, v.z + z);
    }
    return g;
  });
  const g = mergeNonIndexed(parts), p = g.getAttribute('position') as THREE.BufferAttribute, col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { const k = THREE.MathUtils.clamp(0.62 + p.getY(i) * 0.18, 0.5, 1); col.set([k, k, k], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
/** a tapered tower 70 m tall with the nacelle on top (facing -Z) */
function turbineTower(): THREE.BufferGeometry {
  const tower = new THREE.CylinderGeometry(1.3, 2.1, 70, 12).translate(0, 35, 0);
  const nacelle = new THREE.BoxGeometry(2.6, 2.8, 8).translate(0, 72, 0.6);
  return mergeNonIndexed([tower, nacelle]);
}
/** three blades and a hub, turning about Z */
function turbineRotor(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [new THREE.SphereGeometry(1.3, 10, 8).scale(1, 1, 1.4)];
  for (let k = 0; k < 3; k++) {
    const blade = new THREE.BoxGeometry(1.6, 30, 0.35).translate(0, 16, 0);
    const p = blade.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setX(i, p.getX(i) * (1.1 - (y / 31) * 0.75)); }
    parts.push(blade.rotateZ((k * Math.PI * 2) / 3));
  }
  return mergeNonIndexed(parts);
}
function mergeNonIndexed(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [];
  for (const g of parts) { const ng = g.index ? g.toNonIndexed() : g; pos.push(...(ng.getAttribute('position').array as Float32Array)); }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.computeVertexNormals();
  return out;
}

/** two blue motorway boards side by side: the road ahead, and the exit */
function signTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 320;
  const g = c.getContext('2d')!;
  const board = (x0: number, w: number) => {
    g.fillStyle = '#1d4f9c'; g.fillRect(x0, 0, w, 320);
    g.strokeStyle = '#ffffff'; g.lineWidth = 8; g.strokeRect(x0 + 12, 12, w - 24, 296);
  };
  board(0, 512);
  g.fillStyle = '#ffffff'; g.textBaseline = 'middle';
  g.font = 'bold 78px system-ui, sans-serif'; g.fillText('Munich', 40, 110);
  g.font = 'bold 54px system-ui, sans-serif'; g.fillText('Airport', 40, 210);
  arrow(g, 430, 160, 0);
  board(512, 512);
  g.fillStyle = '#ffffff'; g.fillRect(548, 40, 150, 82);
  g.fillStyle = '#1d4f9c'; g.font = 'bold 58px system-ui, sans-serif'; g.fillText('Exit', 562, 82);
  g.fillStyle = '#ffffff'; g.font = 'bold 66px system-ui, sans-serif'; g.fillText('Garching', 548, 200);
  g.font = '600 40px system-ui, sans-serif'; g.fillText('Freising  12 km', 548, 268);
  arrow(g, 940, 140, Math.PI / 4);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
function arrow(g: CanvasRenderingContext2D, x: number, y: number, turn: number): void {
  g.save(); g.translate(x, y); g.rotate(turn); g.fillStyle = '#ffffff';
  g.beginPath(); g.moveTo(0, -80); g.lineTo(40, -30); g.lineTo(14, -30); g.lineTo(14, 80); g.lineTo(-14, 80); g.lineTo(-14, -30); g.lineTo(-40, -30); g.closePath(); g.fill();
  g.restore();
}

export const HIGHWAY_SITE: Site = {
  id: 'highway',
  build: (scene, world, assets) => buildHighway(scene, world, assets),
  get cars() { const s = highwayPlan().start; return [{ pos: s.pos, yaw: s.yaw }]; },
  get player() { return highwayPlan().start.player; },
  get cameraYaw() { return highwayPlan().start.yaw; },
  streetLife: false,
  ambient: ({ scene, world, trafficLo, variants, avoid }) => {
    const p = highwayPlan();
    // the open road: a handful of cars on 6 km; rush hour: the queue before the works, and some traffic everywhere
    return makeAmbient(scene, world, p.graph, p.junctionOf, trafficLo, variants, avoid, JAM
      ? { trafficShare: 1.5, paths: [], walkers: 0, queue: { lanes: [['B0:main', 'B0:merge', 'B0:mid'], ['B1:queue', 'B1:after']], perLane: queueCars(), spacing: QUEUE_SPACING, recycle: { 'B0:after': 'B0:mid', 'B1:after': 'B1:after' } } }
      : { trafficShare: 0.5, paths: [], walkers: 0 });
  },
  update: (dt) => spinRotors(dt),
};
