import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { RAPIER } from '../core/physics';
import { quality } from '../core/config';
import { CAR, loCarParts, loMaterials, withLampMap, withPaintMaps, type LoCarParts } from '../car/carModel';
import { bodyMatrix, pickVariant, trafficCollider, wheelMatrix, SEDAN_VARIANT, type TrafficShape, type TrafficVariant } from '../traffic/variants';
import { mulberry32 } from '../world/layout';
import type { RoadGraph, RoadLane } from '../world/tilemap/types';
import type { PedView } from '../people/animatedPeds';

/**
 * Life on a scenic site's roads (src/scenic/): cars that drive its road graph and people who walk its pavements.
 * The city has its own traffic and pedestrians on its grid (traffic/, people/); these follow any CONTRACTS §3 road
 * graph and any footpath, so a map made of curves gets them too. Kept simple on purpose:
 *  - cars keep their distance to the car ahead, slow down for bends and junctions, enter a junction one at a time
 *    and stop for the player (in the car or on foot); kinematic bodies, so the player can hit them; the city's car
 *    types and sizes (traffic/variants.ts), instanced like the city's traffic;
 *  - people walk to and fro along their paths; the player's car knocks them over, and they get up again.
 * main.ts runs it through Site.ambient: step() every physics sub-step, sync() once per frame, walk() for the people.
 */
export interface Mover { pos: THREE.Vector3; vel: THREE.Vector3 }

export interface Ambient {
  /** advance the cars (every physics sub-step); `player`: the player's car, or the player on foot */
  step(h: number, player: Mover | null): void;
  /** draw the cars where they are (once per frame) */
  sync(): void;
  /** move the people (once per frame); `car`: the player's car; `onHit` when it knocks someone over */
  walk(dt: number, car: Mover | null, onHit: () => void): void;
  /** the people, for the animated crowd (people/) */
  peds(): PedView[];
  /** where traffic car `i` will be `d` metres further along its path (for tests: tools, window.game.ambient) */
  ahead(i: number, d: number): THREE.Vector3 | null;
}

const COLORS = [0xf2f2f2, 0x1b1d22, 0x8d939b, 0x2c4b7a, 0x7a1d1d, 0x3d5a44, 0xc9b28a, 0x5d6470, 0xd65a2a, 0x2f8f9d];
const _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _g = new THREE.Matrix4(), _m = new THREE.Matrix4(), _mw = new THREE.Matrix4();
const _s1 = new THREE.Vector3(1, 1, 1), _v = new THREE.Vector3(), _w = new THREE.Vector3();

interface Car {
  v: TrafficVariant; body: RAPIER.RigidBody;
  lane: RoadLane; s: number; speed: number; cruise: number; next: RoadLane | null;
  pos: THREE.Vector3; dir: THREE.Vector3; spin: number; color: THREE.Color;
}

/**
 * A standing queue (a traffic jam): `perLane` cars `spacing` m apart on each chain of `lanes`, back from the end of the
 * chain's first lane (where it meets a bottleneck: a lane with a low speed limit) and on up the lanes before it. A car that drives onto a lane named in `recycle` (past
 * the bottleneck) is moved to the lane given there, as near its end (the queue) as the player can't see, and drives up
 * to the queue's tail from there like any arriving car: the queue never drains.
 */
export interface Queue { lanes: string[][]; perLane: number; spacing: number; recycle: Record<string, string> }
/** cars further than this from the player aren't drawn (they're in the fog) */
const DRAW_DIST = () => quality.fogFar + 30;

/** Lanes with their running lengths, for "where is s metres along". */
class LaneIndex {
  private cum = new Map<string, number[]>();
  at(l: RoadLane, s: number, pos: THREE.Vector3, dir: THREE.Vector3): void {
    let c = this.cum.get(l.id);
    if (!c) { c = [0]; for (let i = 1; i < l.points.length; i++) c.push(c[i - 1] + l.points[i].distanceTo(l.points[i - 1])); this.cum.set(l.id, c); }
    s = Math.min(Math.max(s, 0), c[c.length - 1]);
    // the first point at or past s (binary search: a highway lane is thousands of points long)
    let lo = 1, hi = c.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (c[m] < s) lo = m + 1; else hi = m; }
    const i = lo;
    const a = l.points[i - 1], b = l.points[i], u = (s - c[i - 1]) / Math.max(c[i] - c[i - 1], 1e-6);
    pos.lerpVectors(a, b, u);
    dir.subVectors(b, a).normalize();
  }
}

export class GraphTraffic {
  private cars: Car[] = [];
  private lanes = new LaneIndex();
  private rnd = mulberry32(31);
  /** junction → the car inside it */
  private inside = new Map<string, Car>();
  private parts: THREE.InstancedMesh[] = [];
  private paintMesh!: THREE.InstancedMesh;
  private tyres: THREE.InstancedMesh;
  private rims: THREE.InstancedMesh;
  /** traffic shapes built in code (traffic/shapes.ts): an instanced paint and dark part each; their wheels are the
   *  sedan's (tyres / rims hold every car's wheels), as in the city's traffic */
  private shapes = new Map<TrafficShape, { paint: THREE.InstancedMesh; dark: THREE.InstancedMesh; n: number }>();
  /** where the player was last step (cars far from it aren't drawn), null before the first step */
  private focus: THREE.Vector3 | null = null;

  constructor(scene: THREE.Scene, world: RAPIER.World, private graph: RoadGraph, private junctionOf: Map<string, string>,
    carLo: GLTF, variants: TrafficVariant[], count: number, avoid: THREE.Vector3, private queue?: Queue) {
    const queued = queue ? queue.lanes.length * queue.perLane : 0;
    const capacity = count + queued;
    const nextVariant = pickVariant(variants.length ? variants : [SEDAN_VARIANT], mulberry32(12));
    // the same instanced sedan parts and own-model shapes as the city's traffic (traffic/traffic.ts)
    const lo = loCarParts(carLo, CAR) as LoCarParts & { rim: THREE.BufferGeometry };
    const brake = new THREE.MeshStandardMaterial({ color: 0x3a0505, emissive: 0xff1a10, emissiveIntensity: 1.2 });
    const head = new THREE.MeshStandardMaterial({ color: 0xdddddd, emissive: 0xfff4e0, emissiveIntensity: 1.5 });
    const paint = new THREE.MeshStandardMaterial({ metalness: 0.4, roughness: 0.27, envMapIntensity: 1.5 });
    for (const p of lo.body) {
      const mat = p.slot === 'paint' ? withPaintMaps(paint, p.material) : p.slot === 'glass' ? loMaterials.glass
        : p.slot === 'brake' ? withLampMap(brake, p.material) : p.slot === 'head' ? withLampMap(head, p.material) : p.material;
      const m = new THREE.InstancedMesh(p.geometry, mat, Math.max(1, capacity));
      m.castShadow = p.slot === 'paint';
      if (p.slot === 'paint') this.paintMesh = m;
      this.parts.push(m);
    }
    this.tyres = new THREE.InstancedMesh(simpleTyre(lo.wheel), loMaterials.tyre, Math.max(1, capacity) * 4);
    this.rims = new THREE.InstancedMesh(lo.rim, loMaterials.rim, Math.max(1, capacity) * 4);
    const shapePaint = new THREE.MeshStandardMaterial({ metalness: 0.4, roughness: 0.27, envMapIntensity: 1.5 });
    const shapeDark = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.15, metalness: 0.4, envMapIntensity: 1.5 });
    for (const v of variants) {
      if (!v.shape || this.shapes.has(v.shape)) continue;
      const paint = new THREE.InstancedMesh(v.shape.paint, shapePaint, Math.max(1, capacity));
      const dark = new THREE.InstancedMesh(v.shape.dark, shapeDark, Math.max(1, capacity));
      paint.castShadow = true;
      this.shapes.set(v.shape, { paint, dark, n: 0 });
    }
    for (const m of this.meshes()) { m.frustumCulled = false; m.receiveShadow = true; scene.add(m); }

    const add = (lane: RoadLane, s: number) => {
      const pos = new THREE.Vector3(), dir = new THREE.Vector3();
      this.lanes.at(lane, s, pos, dir);
      const v = nextVariant();
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(pos.x, pos.y + v.dims.rideHeight, pos.z));
      world.createCollider(trafficCollider(v), body);
      this.cars.push({ v, body, lane, s, speed: 0, cruise: 0.8 + this.rnd() * 0.25, next: null, pos, dir, spin: 0,
        color: new THREE.Color(COLORS[Math.floor(this.rnd() * COLORS.length)]) });
    };
    // the queue: back from each queue lane's end, close together
    if (queue) for (const chain of queue.lanes) {
      // back from the end of the chain's first lane, on into the lanes before it
      let back = 4, k = 0;
      for (const id of chain) {
        const lane = graph.lanes.find((l) => l.id === id);
        if (!lane) break;
        for (; k < queue.perLane && back < lane.length - 3; k++, back += queue.spacing) add(lane, lane.length - back);
        back -= lane.length;
        if (k >= queue.perLane) break;
      }
    }
    // spread the others over the roads (not inside junctions), apart from each other and from the player
    const roadLanes = graph.lanes.filter((l) => l.kind === 'road' && l.length > 25);
    const total = roadLanes.reduce((a, l) => a + l.length, 0);
    for (let tries = 0; this.cars.length < capacity && tries < 400; tries++) {
      let pick = this.rnd() * total, lane = roadLanes[0];
      for (const l of roadLanes) { if (pick < l.length) { lane = l; break; } pick -= l.length; }
      const s = 6 + this.rnd() * Math.max(1, lane.length - 12);
      const pos = new THREE.Vector3(), dir = new THREE.Vector3();
      this.lanes.at(lane, s, pos, dir);
      if (pos.distanceTo(avoid) < 30 || this.cars.some((c) => c.pos.distanceTo(pos) < 18)) continue;
      add(lane, s);
    }
  }

  /** a car past the bottleneck back upstream of its queue (see Queue), where the player can't see it appear */
  private recycle(car: Car): void {
    const to = this.queue?.recycle[car.lane.id];
    const lane = to ? this.graph.lanes.find((l) => l.id === to) : undefined;
    if (!lane) return;
    for (let s = lane.length - 20; s > 5; s -= 20) {
      this.lanes.at(lane, s, _w, _v);
      if (this.focus && _w.distanceTo(this.focus) < 250) continue; // the player would see it appear
      if (this.cars.some((o) => o !== car && o.lane === lane && Math.abs(o.s - s) < 16)) continue;
      car.lane = lane; car.s = s; car.speed = lane.speedLimit * 0.8; car.next = null;
      return;
    }
  }

  private meshes(): THREE.InstancedMesh[] {
    return [...this.parts, this.tyres, this.rims, ...[...this.shapes.values()].flatMap((s) => [s.paint, s.dark])];
  }

  private choose(lane: RoadLane): RoadLane {
    const out = this.graph.outgoing(lane.to);
    const ok = out.filter((l) => l.kind !== 'uturn');
    const from = ok.length ? ok : out;
    return from[Math.floor(this.rnd() * from.length)] ?? lane;
  }

  step(h: number, player: Mover | null): void {
    if (player) (this.focus ??= new THREE.Vector3()).copy(player.pos);
    for (const car of this.cars) {
      const L = car.lane;
      car.next ??= this.choose(L);
      const rem = L.length - car.s;
      // the gap to whatever is ahead: a car on this lane or the next, a busy junction, the player
      let gap = Infinity;
      for (const o of this.cars) {
        if (o === car) continue;
        if (o.lane === L && o.s > car.s) gap = Math.min(gap, o.s - car.s - o.v.dims.halfLength - car.v.dims.halfLength);
        else if (o.lane === car.next && rem < 40) gap = Math.min(gap, rem + o.s - o.v.dims.halfLength - car.v.dims.halfLength);
      }
      const j = this.junctionOf.get(car.next.id);
      const holder = j ? this.inside.get(j) : undefined;
      if (holder && holder !== car && L.kind === 'road') gap = Math.min(gap, rem - 1);
      if (player) {
        // the player (stopped, crawling or on foot) anywhere on the path this car is about to drive: along its lane and
        // on into the next one, so a bend doesn't hide them (a straight look ahead missed a car stopped in a curve)
        for (let d = 0; d <= 36; d += 2.5) {
          const onNext = car.s + d > L.length;
          this.lanes.at(onNext ? car.next : L, onNext ? car.s + d - L.length : car.s + d, _w, _v);
          if (Math.hypot(player.pos.x - _w.x, player.pos.z - _w.z) < 2.7 && Math.abs(player.pos.y - _w.y) < 3) {
            gap = Math.min(gap, d - car.v.dims.halfLength - 3);
            break;
          }
        }
      }
      // speed: the lane's limit (slower through junctions, gentler on the next lane's bends) and what the gap allows
      let target = L.speedLimit * car.cruise;
      if (rem < 25 && car.next.kind !== 'road' && car.next.kind !== 'straight') target = Math.min(target, 6 + rem * 0.4);
      const canStop = Math.sqrt(Math.max(0, 2 * 5 * (gap - 3)));
      // stop and go: a car standing in a queue waits until the gap ahead has opened up a little (as drivers do), so a
      // jam stands still and moves in waves instead of all of it creeping up nose to tail
      const want = car.speed < 0.3 && gap < 6 ? 0 : Math.min(target, canStop);
      car.speed += THREE.MathUtils.clamp(want - car.speed, -8 * h, 2.5 * h);
      car.speed = Math.max(0, car.speed);
      car.s += car.speed * h;
      car.spin += (car.speed / car.v.dims.wheelRadius) * h;
      // on to the next lane; hold the junction while inside it
      while (car.s > car.lane.length) {
        car.s -= car.lane.length;
        const left = this.junctionOf.get(car.lane.id);
        if (left && this.inside.get(left) === car) this.inside.delete(left);
        car.lane = car.next ?? this.choose(car.lane);
        car.next = null;
        const entered = this.junctionOf.get(car.lane.id);
        if (entered) this.inside.set(entered, car);
        if (this.queue) this.recycle(car);
        car.next = this.choose(car.lane);
      }
      this.lanes.at(car.lane, car.s, car.pos, car.dir);
      // kinematic body: on the road, pitched with its slope
      _e.set(-Math.asin(THREE.MathUtils.clamp(car.dir.y, -1, 1)), Math.atan2(car.dir.x, car.dir.z), 0);
      _q.setFromEuler(_e);
      _w.set(0, car.v.dims.rideHeight, 0).applyQuaternion(_q).add(car.pos);
      car.body.setNextKinematicTranslation(_w);
      car.body.setNextKinematicRotation(_q);
    }
  }

  /** where car `i` will be `d` m further along its lane (and the next one) */
  ahead(i: number, d: number): THREE.Vector3 | null {
    const car = this.cars[i];
    if (!car) return null;
    const L = car.lane, next = car.next ?? L, onNext = car.s + d > L.length, p = new THREE.Vector3();
    this.lanes.at(onNext ? next : L, onNext ? car.s + d - L.length : car.s + d, p, _v);
    return p;
  }

  sync(): void {
    let sedan = 0, k = 0;
    for (const s of this.shapes.values()) s.n = 0;
    const far = DRAW_DIST();
    for (const car of this.cars) {
      if (this.focus && car.pos.distanceTo(this.focus) > far) continue; // in the fog: not drawn
      _e.set(-Math.asin(THREE.MathUtils.clamp(car.dir.y, -1, 1)), Math.atan2(car.dir.x, car.dir.z), 0);
      _g.compose(car.pos, _q.setFromEuler(_e), _s1); // ground frame
      bodyMatrix(car.v, _g, _m);
      const shape = car.v.shape && this.shapes.get(car.v.shape);
      if (shape) {
        const j = shape.n++;
        shape.paint.setMatrixAt(j, _m);
        shape.dark.setMatrixAt(j, _m);
        shape.paint.setColorAt(j, car.color);
      } else {
        const j = sedan++;
        for (const m of this.parts) m.setMatrixAt(j, _m);
        this.paintMesh.setColorAt(j, car.color);
      }
      for (let w = 0; w < 4; w++) {
        wheelMatrix(car.v, w, car.spin, _g, _mw);
        this.tyres.setMatrixAt(k * 4 + w, _mw);
        this.rims.setMatrixAt(k * 4 + w, _mw);
      }
      k++;
    }
    for (const m of this.parts) { m.count = sedan; m.visible = sedan > 0; }
    this.tyres.count = this.rims.count = k * 4;
    this.tyres.visible = this.rims.visible = k > 0;
    for (const sh of this.shapes.values()) {
      sh.paint.count = sh.dark.count = sh.n;
      sh.paint.visible = sh.dark.visible = sh.n > 0;
      if (sh.paint.instanceColor) sh.paint.instanceColor.needsUpdate = true;
    }
    if (this.paintMesh.instanceColor) this.paintMesh.instanceColor.needsUpdate = true;
    for (const m of this.meshes()) m.instanceMatrix.needsUpdate = true;
  }
}

/** The sedan's tyre as a plain 14-sided cylinder of the same size and axis (~56 triangles instead of ~580): a queue of
 *  traffic shows a hundred of them, and from the driver's seat they look the same. */
function simpleTyre(wheel: THREE.BufferGeometry): THREE.BufferGeometry {
  wheel.computeBoundingBox();
  const bb = wheel.boundingBox!, size = bb.getSize(new THREE.Vector3()), c = bb.getCenter(new THREE.Vector3());
  // the axle runs along the thinnest side
  const axis = size.x <= size.y && size.x <= size.z ? 'x' : size.y <= size.z ? 'y' : 'z';
  const r = (axis === 'x' ? Math.max(size.y, size.z) : axis === 'y' ? Math.max(size.x, size.z) : Math.max(size.x, size.y)) / 2;
  const g = new THREE.CylinderGeometry(r, r, size[axis], 14, 1);
  if (axis === 'x') g.rotateZ(Math.PI / 2); else if (axis === 'z') g.rotateX(Math.PI / 2);
  return g.translate(c.x, c.y, c.z);
}

interface Walker extends PedView { path: number; s: number; way: 1 | -1; pace: number; side: number; downFor: number }

/** People walking to and fro along footpaths (polylines on the ground). */
export class Walkers {
  private list: Walker[] = [];
  private len: number[][];
  constructor(private paths: THREE.Vector3[][], count: number) {
    const rnd = mulberry32(5);
    this.len = paths.map((p) => { const c = [0]; for (let i = 1; i < p.length; i++) c.push(c[i - 1] + p[i].distanceTo(p[i - 1])); return c; });
    const total = this.len.reduce((a, c) => a + c[c.length - 1], 0);
    for (let k = 0; k < count && total > 0; k++) {
      let pick = rnd() * total, path = 0;
      while (path < paths.length - 1 && pick > this.len[path][this.len[path].length - 1]) { pick -= this.len[path][this.len[path].length - 1]; path++; }
      this.list.push({ path, s: pick, way: rnd() < 0.5 ? 1 : -1, pace: 1.1 + rnd() * 0.5, side: (rnd() - 0.5) * 1.6, downFor: 0,
        pos: new THREE.Vector3(), yaw: 0, speed: 0, model: Math.floor(rnd() * 1000), down: false, tilt: 0, airborne: false });
    }
    this.walk(0, null, () => {});
  }

  walk(dt: number, car: Mover | null, onHit: () => void): void {
    for (const w of this.list) {
      const c = this.len[w.path], L = c[c.length - 1], pts = this.paths[w.path];
      if (w.downFor > 0) {
        w.downFor -= dt;
        w.tilt = Math.min(Math.PI / 2, w.tilt + dt * 5);
        if (w.downFor <= 0) { w.down = false; w.tilt = 0; }
        w.speed = 0;
        continue;
      }
      w.s += w.way * w.pace * dt;
      if (w.s > L) { w.s = L; w.way = -1; } else if (w.s < 0) { w.s = 0; w.way = 1; }
      let i = 1;
      while (i < c.length - 1 && c[i] < w.s) i++;
      const a = pts[i - 1], b = pts[i], u = (w.s - c[i - 1]) / Math.max(c[i] - c[i - 1], 1e-6);
      _v.subVectors(b, a).setY(0).normalize();
      w.pos.lerpVectors(a, b, u).add(_w.set(-_v.z * w.side, 0, _v.x * w.side));
      w.yaw = Math.atan2(_v.x * w.way, _v.z * w.way);
      w.speed = w.pace;
      // knocked over by the player's car
      if (car && car.vel.length() > 3 && Math.hypot(car.pos.x - w.pos.x, car.pos.z - w.pos.z) < 1.6 && Math.abs(car.pos.y - w.pos.y) < 2) {
        w.down = true; w.tilt = 0.3; w.downFor = 4; onHit();
      }
    }
  }

  peds(): PedView[] { return this.list; }
}

/** The usual pair, for a site: its traffic (6 / 8 / 10 cars on Low / Medium / High, scaled by `trafficShare`) and its
 *  walkers. Not quality.trafficCount: main.ts sets that to 0 off the city (the city's own traffic). */
export function makeAmbient(scene: THREE.Scene, world: RAPIER.World, graph: RoadGraph, junctionOf: Map<string, string>,
  carLo: GLTF, variants: TrafficVariant[], avoid: THREE.Vector3, opts: { trafficShare: number; paths: THREE.Vector3[][]; walkers: number; queue?: Queue }): Ambient {
  const base = quality.tier === 'low' ? 6 : quality.tier === 'medium' ? 8 : 10;
  const traffic = new GraphTraffic(scene, world, graph, junctionOf, carLo, variants, Math.round(base * opts.trafficShare), avoid, opts.queue);
  const people = new Walkers(opts.paths, opts.paths.length ? opts.walkers : 0);
  return {
    step: (h, p) => traffic.step(h, p),
    sync: () => traffic.sync(),
    walk: (dt, car, onHit) => people.walk(dt, car, onHit),
    peds: () => people.peds(),
    ahead: (i, d) => traffic.ahead(i, d),
  };
}
