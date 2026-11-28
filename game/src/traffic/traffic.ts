import { contactShadows } from '../car/contactShadow';
import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { loCarParts, loMaterials, withLampMap, withPaintMaps, type LoCarParts } from '../car/carModel';
import { quality } from '../core/config';
import { GRID, ROAD_W, mulberry32 } from '../world/layout';
import { STOP_LINE, type TrafficSignals } from './signals';
import { Leg, straightLeg, turnLeg, chooseExit, step, inGrid, type Node } from './laneGraph';
import { TrafficKnock, type KnockState } from './knock';
import { SEDAN_VARIANT, bodyMatrix, pickVariant, trafficCollider, wheelMatrix, type TrafficShape, type TrafficVariant } from './variants';

/** Traffic is other people's cars: the car files without their own model, whichever car the player test-drives. */
const CAR = SEDAN_VARIANT.dims; // reference size: the instanced model's geometry is the sedan's

// realistic car paint distribution: lots of white / black / silver / grey, a few colours
const COLORS = [0xe8e8e6, 0x16171a, 0xa9adb3, 0x5d6168, 0xf2f2ee, 0x1f2a44, 0x7a1418, 0x2c2e30, 0xc8ccd0, 0x3b4a3a, 0x8c8f94, 0x0f1012];

interface AICar {
  body: RAPIER.RigidBody;
  v: TrafficVariant;    // size: body scale, wheel positions and radius, collider
  leg: Leg;
  t: number;            // 0..1 along leg
  node: Node;           // straight: start node; turn: the intersection
  dir: number;          // current travel dir (for turns: outgoing)
  onTurn: boolean;
  speed: number;
  cruise: number;
  stuck: number;        // seconds stopped
  impatient: number;    // seconds ignoring other AI cars (deadlock breaker)
  waitingRed: boolean;
  beforeLine: boolean;  // front bumper still before the next stop line (red-light-run detection)
  pos: THREE.Vector3;
  fwd: THREE.Vector3;
  wheelSpin: number;
  knock: KnockState;    // crash state (knock.ts): shoved by the player's car, then back to its lane
}

export interface Obstacle { position: THREE.Vector3; radius: number }

const _m = new THREE.Matrix4();
const _mw = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _g = new THREE.Matrix4();
const _c = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);
const _d = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _kv = new THREE.Vector3();
const _kp = new THREE.Vector3();
const _kf = new THREE.Vector3();

/** Waypoint traffic on the lane graph. Cars are kinematic Rapier bodies (solid) rendered with 4 InstancedMeshes. */
export class Traffic {
  readonly cars: AICar[] = [];
  /** crash knocks (knock.ts); set `knock.onKnock` to hear about hits */
  readonly knock: TrafficKnock;
  private rnd = mulberry32(7);
  private parts: THREE.InstancedMesh[] = [];
  private paintMesh!: THREE.InstancedMesh;
  private tyres: THREE.InstancedMesh;
  private rims: THREE.InstancedMesh;
  /** traffic shapes built in code (shapes.ts): one instanced paint + one instanced dark part each; their wheels are
   *  the sedan's (tyres / rims hold every car's wheels) */
  private shapes = new Map<TrafficShape, { paint: THREE.InstancedMesh; dark: THREE.InstancedMesh; n: number }>();
  /** red-light statistics for the function test: cars that stopped for red, and cars that crossed a stop line on red */
  readonly signalStats = { redStops: 0, redRuns: 0 };

  constructor(scene: THREE.Scene, world: RAPIER.World, avoid: THREE.Vector3, carLo: GLTF, private signals: TrafficSignals | null = null,
    variants: TrafficVariant[] = [SEDAN_VARIANT]) {
    const nextVariant = pickVariant(variants, mulberry32(11)); // its own stream: the spawn positions stay as they were
    const COUNT = quality.trafficCount;
    this.knock = new TrafficKnock(world);
    const lo = loCarParts(carLo, CAR) as LoCarParts & { rim: THREE.BufferGeometry };
    const brake = new THREE.MeshStandardMaterial({ color: 0x3a0505, emissive: 0xff1a10, emissiveIntensity: 1.2 });
    const head = new THREE.MeshStandardMaterial({ color: 0xdddddd, emissive: 0xfff4e0, emissiveIntensity: 1.5 });
    const paintMaterial = () => quality.tier === 'high'
      ? new THREE.MeshPhysicalMaterial({ metalness: 0.35, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.3 })
      : new THREE.MeshStandardMaterial({ metalness: 0.4, roughness: 0.27, envMapIntensity: 1.5 });
    const paint = paintMaterial();
    for (const p of lo.body) {
      const mat = p.slot === 'paint' ? withPaintMaps(paint, p.material) : p.slot === 'glass' ? loMaterials.glass
        : p.slot === 'brake' ? withLampMap(brake, p.material) : p.slot === 'head' ? withLampMap(head, p.material) : p.material;
      const m = new THREE.InstancedMesh(p.geometry, mat, COUNT);
      m.castShadow = p.slot === 'paint';
      if (p.slot === 'paint') this.paintMesh = m;
      this.parts.push(m);
    }
    this.tyres = new THREE.InstancedMesh(lo.wheel, loMaterials.tyre, COUNT * 4);
    this.rims = new THREE.InstancedMesh(lo.rim, loMaterials.rim, COUNT * 4);
    this.tyres.castShadow = true;
    const shapePaint = paintMaterial(); // the shapes' panels: plain paint (they have no UVs for the sedan's paint maps)
    const shapeDark = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.15, metalness: 0.4, envMapIntensity: 1.5 });
    for (const v of variants) {
      if (!v.shape || this.shapes.has(v.shape)) continue;
      const body = new THREE.InstancedMesh(v.shape.paint, shapePaint, COUNT);
      const dark = new THREE.InstancedMesh(v.shape.dark, shapeDark, COUNT);
      body.castShadow = true;
      this.shapes.set(v.shape, { paint: body, dark, n: 0 });
    }
    for (const m of this.meshes()) {
      m.frustumCulled = false; // instances spread over the whole city
      m.receiveShadow = true;
      scene.add(m);
    }

    const taken: THREE.Vector3[] = [];
    let guard = 0;
    while (this.cars.length < COUNT && guard++ < 500) {
      const node = { i: Math.floor(this.rnd() * (GRID + 1)), j: Math.floor(this.rnd() * (GRID + 1)) };
      const dir = Math.floor(this.rnd() * 4);
      if (!inGrid(step(node, dir))) continue;
      const leg = straightLeg(node, dir);
      const t = this.rnd() * 0.8 + 0.1;
      const pos = leg.point(t, new THREE.Vector3());
      if (taken.some((p) => p.distanceTo(pos) < 14) || pos.distanceTo(avoid) < 20) continue;
      taken.push(pos);
      const v = nextVariant();
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(pos.x, v.dims.rideHeight, pos.z));
      const collider = world.createCollider(trafficCollider(v), body);
      const knock = this.knock.attach(body, collider, { x: v.dims.halfWidth, y: v.box.halfY, z: v.dims.halfLength }, { y: v.box.y, z: v.dims.centerZ });
      const car: AICar = {
        knock,
        body, v, leg, t, node, dir, onTurn: false, speed: 8, cruise: 10 + this.rnd() * 4, stuck: 0, impatient: 0, beforeLine: false, waitingRed: false,
        pos, fwd: leg.tangent(t, new THREE.Vector3()), wheelSpin: 0,
      };
      const color = new THREE.Color(COLORS[Math.floor(this.rnd() * COLORS.length)]);
      if (v.shape) { const sh = this.shapes.get(v.shape)!; sh.paint.setColorAt(sh.n++, color); }
      else this.paintMesh.setColorAt(this.cars.length - this.shapeCars(), color);
      this.cars.push(car);
    }
    const sedans = this.cars.length - this.shapeCars();
    for (const m of this.parts) m.count = sedans;
    this.tyres.count = this.rims.count = this.cars.length * 4;
    for (const s of this.shapes.values()) {
      s.paint.count = s.dark.count = s.n;
      s.paint.visible = s.dark.visible = s.n > 0; // an unused shape costs no draw
      if (s.paint.instanceColor) s.paint.instanceColor.needsUpdate = true;
    }
    if (this.paintMesh.instanceColor) this.paintMesh.instanceColor.needsUpdate = true;
  }

  private meshes(): THREE.InstancedMesh[] {
    return [...this.parts, this.tyres, this.rims, ...[...this.shapes.values()].flatMap((s) => [s.paint, s.dark])];
  }

  private shapeCars(): number { let n = 0; for (const s of this.shapes.values()) n += s.n; return n; }

  /**
   * Advance every car. `obstacles` are things AI must brake for (player car, player on foot).
   * Called once per physics sub-step so kinematic bodies push the player car properly.
   */
  update(dt: number, obstacles: Obstacle[]): void {
    for (const car of this.cars) {
      // --- crash: a knocked car is moved by physics until it settles (knock.ts) ---
      const wasKnocked = car.knock.knocked >= 0;
      if (this.knock.step(car.knock, car.body, dt, _kv.copy(car.fwd).multiplyScalar(car.speed), car.pos, car.fwd)) { car.speed = 0; continue; }
      if (wasKnocked) { this.repath(car); this.knock.settle(car.knock, car.body, car.leg.point(car.t, _kp), car.leg.tangent(car.t, _kf)); }
      // --- look ahead for anything in our lane ---
      let limit = car.cruise * (car.leg.isTurn ? 0.55 : 1);
      // slow before reaching the end of a straight (approaching an intersection)
      const remain = (1 - car.t) * car.leg.length;
      if (!car.onTurn && remain < 10) limit = Math.min(limit, 6 + remain * 0.5);
      // traffic light: stop with the front bumper at the stop line on red, and on amber if there's room to stop
      let held = false;
      const at = car.onTurn ? null : step(car.node, car.dir);
      if (at && this.signals?.has(at)) {
        const toLine = remain - (STOP_LINE - ROAD_W / 2) - (car.v.dims.halfLength + car.v.dims.centerZ) - 0.3;
        const light = this.signals.state(at, car.dir);
        const before = toLine > -0.2;
        if (car.beforeLine && !before && light === 'red') this.signalStats.redRuns++;
        car.beforeLine = before;
        if (before && (light === 'red' || (light === 'amber' && toLine > (car.speed * car.speed) / (2 * 4.5)))) {
          limit = Math.min(limit, Math.sqrt(2 * 3 * Math.max(toLine, 0)));
          held = true;
        }
      } else car.beforeLine = false;
      const check = (p: THREE.Vector3, r: number) => {
        _d.subVectors(p, car.pos);
        const ahead = _d.dot(car.fwd);
        if (ahead <= 0 || ahead > 16) return;
        const lateral = Math.abs(_d.x * car.fwd.z - _d.z * car.fwd.x);
        if (lateral > 1.6 + r) return;
        const gap = ahead - car.v.dims.halfLength - r - 1.5;
        limit = Math.min(limit, Math.max(gap, 0) * 1.1);
      };
      for (const o of obstacles) check(o.position, o.radius);
      // impatience only breaks crossing deadlocks at junctions: never drive through a car ahead in the same lane
      for (const other of this.cars) if (other !== car && (car.impatient <= 0 || other.fwd.dot(car.fwd) > 0.7)) check(other.pos, other.v.dims.halfLength - (CAR.halfLength - 1.2)); // 1.2 for a sedan

      // --- speed control ---
      if (car.knock.wait > 0) { car.knock.wait -= dt; limit = 0; } // shaken after a hard hit
      const accel = limit > car.speed ? 5 : 14;
      car.speed += Math.sign(limit - car.speed) * Math.min(Math.abs(limit - car.speed), accel * dt);
      if (held && car.speed < 0.3 && car.stuck === 0 && !car.waitingRed) { this.signalStats.redStops++; car.waitingRed = true; }
      if (!held) car.waitingRed = false;
      // waiting at a red light is not a deadlock
      if (car.speed < 0.3 && !held) car.stuck += dt; else car.stuck = 0;
      if (car.stuck > 3) { car.impatient = 1.5; car.stuck = 0; }
      car.impatient -= dt;

      // --- advance along the lane graph ---
      let dist = car.speed * dt;
      car.wheelSpin += dist / car.v.dims.wheelRadius;
      while (dist > 0) {
        const left = (1 - car.t) * car.leg.length;
        if (dist < left) { car.t += dist / car.leg.length; dist = 0; break; }
        dist -= left;
        this.nextLeg(car);
      }
      car.leg.point(car.t, car.pos);
      car.leg.tangent(car.t, car.fwd);
      const yawOff = this.knock.blend(car.knock, car.speed * dt, car.pos);
      if (yawOff !== 0) car.fwd.applyAxisAngle(_up, yawOff);
      const yaw = Math.atan2(car.fwd.x, car.fwd.z);
      _q.setFromAxisAngle(_up, yaw);
      car.body.setNextKinematicTranslation({ x: car.pos.x, y: car.v.dims.rideHeight, z: car.pos.z });
      car.body.setNextKinematicRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w });
    }
  }

  /**
   * After a crash: carry on from where the car ended up. The nearest point on any straight lane that runs
   * roughly the way the car now faces (so a car spun round takes the opposite lane), a few metres ahead.
   */
  private repath(car: AICar): void {
    type Pick = { node: Node; dir: number; t: number; d: number };
    let best = null as Pick | null;
    for (const need of [0.3, -2]) { // first lanes it faces, else any
      for (let i = 0; i <= GRID; i++) for (let j = 0; j <= GRID; j++) for (let dir = 0; dir < 4; dir++) {
        const node = { i, j };
        if (!inGrid(step(node, dir))) continue;
        const leg = straightLeg(node, dir), n = Math.ceil(leg.length / 2);
        for (let k = 0; k <= n; k++) {
          const t = k / n, d = leg.point(t, _kp).setY(car.pos.y).distanceToSquared(car.pos);
          if (best && d >= best.d) continue;
          if (leg.tangent(t, _kf).dot(car.fwd) < need) continue;
          best = { node, dir, t, d };
        }
      }
      if (best) break;
    }
    if (!best) return;
    car.node = best.node; car.dir = best.dir; car.onTurn = false;
    car.leg = straightLeg(best.node, best.dir);
    car.t = Math.min(best.t + 3 / car.leg.length, 0.999);
  }

  private nextLeg(car: AICar): void {
    car.t = 0;
    if (!car.onTurn) {
      // finished a straight: we are entering intersection at step(node, dir)
      const at = step(car.node, car.dir);
      const out = chooseExit(at, car.dir, this.rnd);
      car.leg = turnLeg(at, car.dir, out);
      car.node = at;
      car.dir = out;
      car.onTurn = true;
    } else {
      car.leg = straightLeg(car.node, car.dir);
      car.onTurn = false;
    }
  }

  /** Write instance matrices; call once per frame. */
  sync(): void {
    contactShadows.setExternalCount(this.cars.length);
    let sedan = 0;
    for (const s of this.shapes.values()) s.n = 0;
    this.cars.forEach((car, i) => {
      const yaw = Math.atan2(car.fwd.x, car.fwd.z);
      _q.setFromAxisAngle(_up, yaw);
      _g.compose(_p.set(car.pos.x, 0, car.pos.z), _q, _s); // ground frame
      bodyMatrix(car.v, _g, _m);
      const shape = car.v.shape && this.shapes.get(car.v.shape);
      // contact shadow: the body pose in the sedan's body frame (the blob is sized from it), scaled to this car
      contactShadows.setExternal(i, _c.multiplyMatrices(_g, car.v.shadow));
      if (shape) {
        const j = shape.n++;
        shape.paint.setMatrixAt(j, _m);
        shape.dark.setMatrixAt(j, _m);
      } else {
        const j = sedan++;
        for (const m of this.parts) m.setMatrixAt(j, _m);
      }
      for (let k = 0; k < 4; k++) {
        wheelMatrix(car.v, k, car.wheelSpin, _g, _mw);
        this.tyres.setMatrixAt(i * 4 + k, _mw);
        this.rims.setMatrixAt(i * 4 + k, _mw);
      }
    });
    for (const m of this.meshes()) m.instanceMatrix.needsUpdate = true;
  }

  /** Positions of AI cars, for pedestrians / other systems. */
  positions(): THREE.Vector3[] { return this.cars.map((c) => c.pos); }
}
