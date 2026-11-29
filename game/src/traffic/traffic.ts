import { contactShadows } from '../car/contactShadow';
import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { loCarParts, loMaterials, withLampMap, withPaintMaps, type LoCarParts } from '../car/carModel';
import { quality } from '../core/config';
import { CITY_EXTENT, GRID, ROAD_W, mulberry32 } from '../world/layout';
import { STOP_LINE, type TrafficSignals } from './signals';
import { Leg, straightLeg, turnLeg, chooseExit, step, inGrid, type Node } from './laneGraph';
import { TrafficKnock, type KnockState } from './knock';
import { SEDAN_VARIANT, bodyMatrix, farMatrix, pickVariant, sedanStandIn, trafficCollider, wheelMatrix, type TrafficShape, type TrafficVariant } from './variants';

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
  color: THREE.Color;   // paint, written with the instance each frame (only visible cars get a slot)
  farBody: THREE.Matrix4 | null; // the sedan stand-in stretched to this car (null: a shape car, already low-poly)
  lod: boolean;         // drawn as the far stand-in (no shadow, plain wheels)
  far: boolean;         // simulation LOD: far from the camera, no collider, moved every FAR_EVERY sub-steps
  acc: number;          // s of sub-steps a far car skipped (spent at its next update)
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
const _kl = new THREE.Vector3();
const _fr = new THREE.Frustum();
const _sph = new THREE.Sphere(new THREE.Vector3(), 3);
const _col = new THREE.Color();
const REJOIN_YAW = THREE.MathUtils.degToRad(35), REJOIN_LAT = 2.5; // a knock within these steers back to the lane
const REJOIN_V = 4;          // m/s (~15 km/h) while steering back
const RECYCLE_T = 12;        // s parked before a hidden, nearby car is recycled (a far hidden one goes at once)

// --- simulation LOD: only cars near the camera are solid and simulated every physics sub-step ---
const NEAR_IN = 90, NEAR_OUT = 110; // m from the camera: a far car turns near inside NEAR_IN, back to far beyond NEAR_OUT
const FAR_EVERY = 4;                // a far car is moved every 4th sub-step (staggered, so the work is spread evenly)
// --- drawing: only cars in view (or close, for their shadows) and nearer than the fog get an instance ---
const SHADOW_NEAR = 30;             // m: drawn even out of view (their sun shadow can fall into it)
const BLOB_FAR = 90;                // m: contact shadows only up to here
// mesh LOD: beyond the sun-shadow range a car is drawn as a low-poly stand-in (~400 instead of ~6000 triangles, and none
// in the shadow pass); 4 m of hysteresis so a car at the edge doesn't flicker between the two
const LOD_IN = Math.max(35, quality.shadowRange), LOD_OUT = LOD_IN + 4;
// --- spatial hash for the car ahead: the lookahead is ≤ 16 m + a car length, so the 3×3 cells around a car cover it ---
const CELL = 20;
const CELLS = Math.ceil((CITY_EXTENT * 2 + 80) / CELL);
const ORIGIN = -(CELLS * CELL) / 2;
const cellOf = (v: number) => Math.min(CELLS - 1, Math.max(0, Math.floor((v - ORIGIN) / CELL)));

/** Waypoint traffic on the lane graph. Cars are kinematic Rapier bodies (solid) rendered with 4 InstancedMeshes. */
export class Traffic {
  readonly cars: AICar[] = [];
  /** crash knocks (knock.ts); set `knock.onKnock` to hear about hits */
  readonly knock: TrafficKnock;
  /** the camera, so a parked crash car is only recycled out of sight */
  view: THREE.Camera | null = null;
  private rnd = mulberry32(7);
  private head = new Int32Array(CELLS * CELLS);
  private next = new Int32Array(0);
  private tick = 0;
  private drawFar = Math.min(quality.fogFar, quality.cameraFar);
  private parts: THREE.InstancedMesh[] = [];
  private paintMesh!: THREE.InstancedMesh;
  private tyres: THREE.InstancedMesh;
  private rims: THREE.InstancedMesh;
  /** the far stand-ins: sedan body (paint + dark parts) and plain wheels for every far car */
  private farPaint: THREE.InstancedMesh;
  private farDark: THREE.InstancedMesh;
  private farWheels: THREE.InstancedMesh;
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
    const standIn = sedanStandIn();
    this.farPaint = new THREE.InstancedMesh(standIn.body.paint, shapePaint, COUNT);
    this.farDark = new THREE.InstancedMesh(standIn.body.dark, shapeDark, COUNT);
    this.farWheels = new THREE.InstancedMesh(standIn.wheel, loMaterials.tyre, COUNT * 4);
    for (const m of this.meshes()) {
      m.frustumCulled = false; // instances spread over the whole city
      m.receiveShadow = !this.isFar(m);
      scene.add(m);
    }
    const farOf = new Map<TrafficVariant, THREE.Matrix4>();

    const taken: THREE.Vector3[] = [];
    let guard = 0;
    while (this.cars.length < COUNT && guard++ < COUNT * 60) {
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
        knock, color: new THREE.Color(COLORS[Math.floor(this.rnd() * COLORS.length)]), far: false, acc: 0, lod: false,
        farBody: v.shape ? null : farOf.get(v) ?? farOf.set(v, farMatrix(v)).get(v)!,
        body, v, leg, t, node, dir, onTurn: false, speed: 8, cruise: 10 + this.rnd() * 4, stuck: 0, impatient: 0, beforeLine: false, waitingRed: false,
        pos, fwd: leg.tangent(t, new THREE.Vector3()), wheelSpin: 0,
      };
      if (v.shape) this.shapes.get(v.shape)!.n++;
      this.cars.push(car);
    }
    this.next = new Int32Array(this.cars.length);
    // an unused shape costs no draw; colour buffers exist from the start (setColorAt creates them)
    for (const s of this.shapes.values()) { s.paint.visible = s.dark.visible = s.n > 0; if (s.n) s.paint.setColorAt(0, _col); }
    this.paintMesh.setColorAt(0, _col);
    this.farPaint.setColorAt(0, _col);
  }

  private isFar(m: THREE.InstancedMesh): boolean { return m === this.farPaint || m === this.farDark || m === this.farWheels; }

  private meshes(): THREE.InstancedMesh[] {
    return [...this.parts, this.tyres, this.rims, ...[...this.shapes.values()].flatMap((s) => [s.paint, s.dark]),
      this.farPaint, this.farDark, this.farWheels];
  }

  /** Cars bucketed by grid cell (linked lists in `head` / `next`), rebuilt every sub-step: O(n). */
  private buildHash(): void {
    this.head.fill(-1);
    this.cars.forEach((c, i) => {
      const k = cellOf(c.pos.x) * CELLS + cellOf(c.pos.z);
      this.next[i] = this.head[k];
      this.head[k] = i;
    });
  }

  /**
   * Near or far (with hysteresis). A far car has its body switched off (no collider, nothing for Rapier to
   * track) and is moved less often; it is far from the camera, so nobody sees the difference.
   * A crashed car (knocked, steering back or parked) is always near.
   */
  private updateLod(car: AICar): void {
    const cam = this.view;
    const d2 = cam ? (car.pos.x - cam.position.x) ** 2 + (car.pos.z - cam.position.z) ** 2 : 0;
    const crash = car.knock.knocked >= 0 || car.knock.mode !== 'lane';
    if (car.far && (crash || d2 < NEAR_IN * NEAR_IN)) {
      car.far = false;
      car.acc = 0;
      _q.setFromAxisAngle(_up, Math.atan2(car.fwd.x, car.fwd.z));
      car.body.setTranslation({ x: car.pos.x, y: car.v.dims.rideHeight, z: car.pos.z }, true); // a jump, not a sweep
      car.body.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }, true);
      car.body.setEnabled(true);
    } else if (!car.far && !crash && d2 > NEAR_OUT * NEAR_OUT) {
      car.far = true;
      car.body.setEnabled(false);
    }
  }

  /**
   * Advance every car. `obstacles` are things AI must brake for (player car, player on foot).
   * Called once per physics sub-step so kinematic bodies push the player car properly.
   */
  update(subStep: number, obstacles: Obstacle[]): void {
    this.buildHash();
    const tick = this.tick++;
    for (let ci = 0; ci < this.cars.length; ci++) {
      const car = this.cars[ci];
      this.updateLod(car);
      // a far car skips sub-steps and catches up with their time at its turn
      let dt = subStep;
      if (car.far) {
        if ((ci + tick) % FAR_EVERY !== 0) { car.acc += subStep; continue; }
        dt += car.acc;
        car.acc = 0;
      }
      // --- crash: a knocked car is moved by physics until it settles (knock.ts) ---
      const wasKnocked = car.knock.knocked >= 0;
      if (this.knock.step(car.knock, car.body, dt, _kv.copy(car.fwd).multiplyScalar(car.speed), car.pos, car.fwd)) { car.speed = 0; continue; }
      if (wasKnocked) this.afterKnock(car);
      if (car.knock.mode === 'parked') { this.parked(car, dt); continue; }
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
      // other cars: only those in the 3×3 grid cells around this one can be within the lookahead
      const cx = cellOf(car.pos.x), cz = cellOf(car.pos.z);
      for (let x = Math.max(0, cx - 1); x <= Math.min(CELLS - 1, cx + 1); x++) for (let z = Math.max(0, cz - 1); z <= Math.min(CELLS - 1, cz + 1); z++) {
        for (let oi = this.head[x * CELLS + z]; oi >= 0; oi = this.next[oi]) {
          const other = this.cars[oi];
          if (other !== car && (car.impatient <= 0 || other.fwd.dot(car.fwd) > 0.7)) check(other.pos, other.v.dims.halfLength - (CAR.halfLength - 1.2)); // 1.2 for a sedan
        }
      }

      // --- speed control ---
      if (car.knock.wait > 0) { car.knock.wait -= dt; limit = 0; } // shaken after a hard hit
      if (car.knock.mode === 'rejoin') limit = Math.min(limit, REJOIN_V);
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
      if (car.knock.mode === 'rejoin') { this.steerBack(car, dist); dist = 0; }
      else while (dist > 0) {
        const left = (1 - car.t) * car.leg.length;
        if (dist < left) { car.t += dist / car.leg.length; dist = 0; break; }
        dist -= left;
        this.nextLeg(car);
      }
      if (car.knock.mode === 'lane') { car.leg.point(car.t, car.pos); car.leg.tangent(car.t, car.fwd); }
      if (car.far) continue; // no body to move
      const yaw = Math.atan2(car.fwd.x, car.fwd.z);
      _q.setFromAxisAngle(_up, yaw);
      car.body.setNextKinematicTranslation({ x: car.pos.x, y: car.v.dims.rideHeight, z: car.pos.z });
      car.body.setNextKinematicRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w });
    }
  }

  /** A knocked car has settled: steer back if it is only a little off its lane, else leave it parked. */
  private afterKnock(car: AICar): void {
    this.repath(car);
    const p = car.leg.point(car.t, _kp), t = car.leg.tangent(car.t, _kf);
    _d.subVectors(car.pos, p);
    const lat = Math.abs(_d.x * t.z - _d.z * t.x);
    const small = car.fwd.dot(t) > Math.cos(REJOIN_YAW) && lat < REJOIN_LAT;
    car.knock.mode = small ? 'rejoin' : 'parked';
    car.knock.parked = 0;
    car.speed = 0;
  }

  /** Drive back onto the lane like a driver would: aim at a lane point ~7 m ahead, the car points where it goes. */
  private steerBack(car: AICar, dist: number): void {
    const len = car.leg.length;
    const aim = car.leg.point(Math.min(car.t + 7 / len, 1), _kl).sub(car.pos).setY(0);
    if (aim.lengthSq() > 0.01 && dist > 0) {
      aim.normalize();
      const ang = Math.atan2(car.fwd.x * aim.z - car.fwd.z * aim.x, car.fwd.dot(aim)); // < 0: the aim is to the +yaw side
      const max = dist / 6; // turning circle of ~6 m radius
      car.fwd.applyAxisAngle(_up, -THREE.MathUtils.clamp(ang, -max, max)).setY(0).normalize();
    }
    car.pos.addScaledVector(car.fwd, dist);
    // keep t at the foot of the perpendicular from the car to its lane
    const p = car.leg.point(car.t, _kp), t = car.leg.tangent(car.t, _kf);
    _d.subVectors(car.pos, p).setY(0);
    car.t += _d.dot(t) / car.leg.length;
    if (car.t >= 1) { car.t -= 1; this.nextLeg(car); return; }
    const lat = Math.abs(_d.x * t.z - _d.z * t.x);
    if (lat < 0.08 && car.fwd.dot(t) > 0.9994) { car.knock.mode = 'lane'; car.leg.point(car.t, car.pos); car.leg.tangent(car.t, car.fwd); }
  }

  /** A badly knocked car stays where it stopped (others brake for it) until it can vanish out of sight. */
  private parked(car: AICar, dt: number): void {
    const k = car.knock;
    car.speed = 0;
    k.parked += dt;
    const cam = this.view;
    if (!cam) { if (k.parked > RECYCLE_T * 2) this.recycle(car, null); return; }
    if (k.parked < 1 || this.seen(cam, car.pos)) return;
    if (k.parked > RECYCLE_T || car.pos.distanceTo(cam.position) > 40) this.recycle(car, cam);
  }

  private seen(cam: THREE.Camera, p: THREE.Vector3): boolean {
    _c.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    _fr.setFromProjectionMatrix(_c);
    _sph.center.set(p.x, 1, p.z);
    return _fr.intersectsSphere(_sph) && p.distanceTo(cam.position) < 250;
  }

  /** Put a parked crash car back into traffic on a free lane out of sight. */
  private recycle(car: AICar, cam: THREE.Camera | null): void {
    for (let tries = 0; tries < 30; tries++) {
      const node = { i: Math.floor(this.rnd() * (GRID + 1)), j: Math.floor(this.rnd() * (GRID + 1)) };
      const dir = Math.floor(this.rnd() * 4);
      if (!inGrid(step(node, dir))) continue;
      const leg = straightLeg(node, dir), t = this.rnd() * 0.6 + 0.2;
      const p = leg.point(t, _kp);
      if (cam && (this.seen(cam, p) || p.distanceTo(cam.position) < 40)) continue;
      if (this.cars.some((o) => o !== car && o.pos.distanceTo(p) < 14)) continue;
      car.leg = leg; car.t = t; car.node = node; car.dir = dir; car.onTurn = false;
      car.pos.copy(p); leg.tangent(t, car.fwd);
      car.speed = 0; car.stuck = 0; car.knock.mode = 'lane'; car.knock.wait = 0;
      _q.setFromAxisAngle(_up, Math.atan2(car.fwd.x, car.fwd.z));
      car.body.setTranslation({ x: p.x, y: car.v.dims.rideHeight, z: p.z }, true); // a jump, not a sweep
      car.body.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }, true);
      return;
    }
  }

  /**
   * After a crash: carry on from where the car ended up. The nearest point on any straight lane that runs
   * roughly the way the car now faces.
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
    car.t = best.t;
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

  /**
   * Write instance matrices; call once per frame. Only cars in view (or close enough for their shadow to
   * show) and nearer than the fog get an instance, so the GPU cost follows what is on screen, not how many
   * cars there are.
   */
  sync(): void {
    const cam = this.view;
    if (cam) { _c.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); _fr.setFromProjectionMatrix(_c); }
    let sedan = 0, wheels = 0, blobs = 0, farN = 0, farW = 0;
    for (const s of this.shapes.values()) s.n = 0;
    contactShadows.setExternalCount(this.cars.length);
    for (const car of this.cars) {
      const d = cam ? Math.hypot(car.pos.x - cam.position.x, car.pos.z - cam.position.z) : 0;
      if (d > this.drawFar) continue;
      if (cam && d > SHADOW_NEAR) {
        _sph.center.set(car.pos.x, 1, car.pos.z);
        _sph.radius = car.v.dims.halfLength + 1;
        if (!_fr.intersectsSphere(_sph)) continue;
      }
      car.lod = car.lod ? d > LOD_IN : d > LOD_OUT;
      const yaw = Math.atan2(car.fwd.x, car.fwd.z);
      _q.setFromAxisAngle(_up, yaw);
      _g.compose(_p.set(car.pos.x, 0, car.pos.z), _q, _s); // ground frame
      bodyMatrix(car.v, _g, _m);
      const shape = car.v.shape && this.shapes.get(car.v.shape);
      // contact shadow: the body pose in the sedan's body frame (the blob is sized from it), scaled to this car
      if (d < BLOB_FAR) contactShadows.setExternal(blobs++, _c.multiplyMatrices(_g, car.v.shadow));
      if (shape) {
        const j = shape.n++;
        shape.paint.setMatrixAt(j, _m);
        shape.paint.setColorAt(j, car.color);
        shape.dark.setMatrixAt(j, _m);
      } else if (car.lod) {
        const j = farN++;
        _m.multiplyMatrices(_g, car.farBody!);
        this.farPaint.setMatrixAt(j, _m);
        this.farPaint.setColorAt(j, car.color);
        this.farDark.setMatrixAt(j, _m);
      } else {
        const j = sedan++;
        for (const m of this.parts) m.setMatrixAt(j, _m);
        this.paintMesh.setColorAt(j, car.color);
      }
      for (let k = 0; k < 4; k++) {
        wheelMatrix(car.v, k, car.wheelSpin, _g, _mw);
        if (car.lod) this.farWheels.setMatrixAt(farW++, _mw);
        else { this.tyres.setMatrixAt(wheels, _mw); this.rims.setMatrixAt(wheels++, _mw); }
      }
    }
    contactShadows.setExternalCount(blobs);
    for (const m of this.parts) m.count = sedan;
    this.tyres.count = this.rims.count = wheels;
    this.farPaint.count = this.farDark.count = farN;
    this.farWheels.count = farW;
    if (this.farPaint.instanceColor) this.farPaint.instanceColor.needsUpdate = true;
    for (const s of this.shapes.values()) {
      s.paint.count = s.dark.count = s.n;
      if (s.paint.instanceColor) s.paint.instanceColor.needsUpdate = true;
    }
    if (this.paintMesh.instanceColor) this.paintMesh.instanceColor.needsUpdate = true;
    for (const m of this.meshes()) {
      m.instanceMatrix.needsUpdate = true;
      m.visible = m.count > 0; // an empty instanced mesh would still cost a draw call (per pass)
    }
  }

  /** Positions of AI cars, for pedestrians / other systems. */
  positions(): THREE.Vector3[] { return this.cars.map((c) => c.pos); }
}
