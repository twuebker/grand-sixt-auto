import * as THREE from 'three';
import type { Vehicle } from '../car/vehicle';
import type { CarVisual } from '../car/carModel';
import { dent, repair } from './dent';
import { Debris } from './debris';
import { DamageHud, ZONES, type Zone } from './damageHud';
import { CrashFocus } from './crashFocus';
import { RAPIER } from '../core/physics';
export type { Zone };

/**
 * Crash damage (`?damage=1`, off by default): the car you drive dents where it hits something, lamps in the dent
 * break, sparks and shards fly, the camera shakes, and a small panel shows the damage per side. Looks only: the car
 * drives the same however battered it is.
 *
 * A crash is read from the car body's motion, so the physics stay untouched: a sudden change of the horizontal
 * velocity in one frame that no brake or engine can cause (> ~7 km/h) is an impact. Its direction says which way the
 * car was pushed; the change of the yaw rate says how far off-centre: an impulse J at lateral offset b turns the car
 * by Δω = J·b / I. The impact point is where that line leaves the car's footprint.
 *
 * A real crash (from 10 km/h) also gets a close-up: a second later the camera glides to the dent (crashFocus.ts),
 * and a second after that `hooks.offer` can show something about it (the Sixt protection offer, src/product/); the
 * camera goes back when that is closed. Meanwhile the game takes no driving input (`busy`).
 *
 * Getting into another car repairs the old damage (the detailed model moves with you to the new car).
 */
export const damageEnabled = typeof location !== 'undefined' && new URLSearchParams(location.search).get('damage') === '1';

/** One crash, for whatever is shown about it. */
export interface CrashInfo {
  zone: Zone;
  kmh: number;
  /** damage per side after this crash, 0..1 */
  zones: Record<Zone, number>;
  lampsBroken: number;
}

/** Every impact the damage system accepts (onHit). */
export interface HitInfo {
  /** impact speed, m/s: how fast the car closed in on what it hit (see hit()) */
  speed: number;
  kmh: number;
  /** the way the car was pushed, world frame, horizontal unit vector (away from what it hit) */
  dir: THREE.Vector3;
  zone: Zone;
  /** impact point on the body, world frame */
  point: THREE.Vector3;
  /** 0..1, as used for the shake and the sound (12 m/s and more is 1) */
  strength: number;
  lampsBroken: number;
}

export interface DamageHooks {
  toast(text: string): void;
  sound(strength: number): void;
  /** every accepted impact, after the dent; for effects of other systems (slow motion, vibration, sound, ...) */
  onHit?(hit: HitInfo): void;
  /** shown at the close-up of a crash from 10 km/h; the camera goes back when the promise settles */
  offer?(crash: CrashInfo): Promise<void>;
}

/** a crash this fast (km/h) gets the close-up */
const CLOSE_UP_KMH = 10;

/** below this, a change of velocity in one frame is driving, not a crash (m/s, plus what 15 m/s² adds in the frame) */
const MIN_HIT = 2;
const ZONE_NAME: Record<Zone, string> = { front: 'Front', rear: 'Rear', left: 'Left side', right: 'Right side' };

const _q = new THREE.Quaternion(), _dv = new THREE.Vector3(), _j = new THREE.Vector3(), _c = new THREE.Vector3();
const _w = new THREE.Vector3(), _out = new THREE.Vector3(), _vel = new THREE.Vector3(), _e = new THREE.Euler();
const _pv = new THREE.Vector3(), _ro = new THREE.Vector3(), _rd = new THREE.Vector3(), _side = new THREE.Vector3();

export class DamageSystem {
  readonly zones: Record<Zone, number> = { front: 0, rear: 0, left: 0, right: 0 };
  private debris: Debris;
  private hud = new DamageHud();
  private car: Vehicle | null = null;
  private lastCar: Vehicle | null = null;
  private dented = new Set<CarVisual>();
  private prevVel = new THREE.Vector3();
  private prevPos = new THREE.Vector3();
  private prevYawRate = 0;
  private quiet = 0;   // seconds to ignore motion (just got in, just hit)
  private shake = 0;
  private hudOn = false;
  private focus: CrashFocus;

  constructor(scene: THREE.Scene, private world: RAPIER.World, private hooks: DamageHooks) {
    this.debris = new Debris(scene);
    this.focus = new CrashFocus(world);
  }

  /** the crash close-up (and what it shows) is on: the game takes no driving input */
  get busy(): boolean { return this.focus.active; }

  /** Once per frame, after the camera has been placed. `car` is the car the player drives, or null on foot. */
  update(dt: number, car: Vehicle | null, camera: THREE.PerspectiveCamera): void {
    this.debris.update(dt);
    this.focus.update(dt, camera);
    if (this.shake > 0.001) {
      // the follow camera aims afresh every frame, so a small extra turn here never accumulates
      const k = this.shake * this.shake * 0.035;
      camera.quaternion.multiply(_q.setFromEuler(_e.set((Math.random() - 0.5) * k, (Math.random() - 0.5) * k, (Math.random() - 0.5) * k * 1.5)));
      this.shake = Math.max(0, this.shake - dt * 2.2);
    }
    if (car !== this.car) {
      if (car && this.lastCar && car !== this.lastCar) this.repairAll();
      this.car = car;
      if (car) { this.lastCar = car; this.remember(car); this.quiet = 0.4; }
    }
    const shown = !!car && this.damaged();
    if (shown !== this.hudOn || shown) { this.hud.show(shown ? this.zones : null); this.hudOn = shown; }
    if (!car) return;

    const b = car.body, lv = b.linvel(), av = b.angvel(), t = b.translation();
    _dv.set(lv.x - this.prevVel.x, 0, lv.z - this.prevVel.z);
    const travel = Math.hypot(t.x - this.prevPos.x, t.z - this.prevPos.z);
    const expected = (Math.hypot(lv.x, lv.z) + Math.hypot(this.prevVel.x, this.prevVel.z)) * dt + 0.5;
    const teleport = travel > expected || Math.abs(t.y - this.prevPos.y) > 0.6; // reset (R), respawn
    const yawRate = av.y;
    if (this.quiet > 0) this.quiet -= dt;
    else if (!teleport && _dv.length() > MIN_HIT + 15 * dt) this.hit(car, _dv, yawRate - this.prevYawRate);
    this.prevVel.set(lv.x, lv.y, lv.z);
    this.prevPos.set(t.x, t.y, t.z);
    this.prevYawRate = yawRate;
  }

  private remember(car: Vehicle): void {
    const lv = car.body.linvel(), t = car.body.translation();
    this.prevVel.set(lv.x, lv.y, lv.z);
    this.prevPos.set(t.x, t.y, t.z);
    this.prevYawRate = car.body.angvel().y;
  }

  private damaged(): boolean { return ZONES.some((z) => this.zones[z] > 0); }

  private hit(car: Vehicle, dvWorld: THREE.Vector3, dYaw: number): void {
    const D = car.spec.dims, b = car.body, r = b.rotation();
    _q.set(r.x, r.y, r.z, r.w).invert();
    // the push on the car, in the car's frame (+Z forward, +X left), horizontal
    _j.copy(dvWorld).applyQuaternion(_q).setY(0);
    const dv = _j.length();
    if (dv < 1e-3) return;
    _j.divideScalar(dv);
    // Impact speed: how fast the car was closing in on what it hit, i.e. its velocity just before, against the push.
    // The change of velocity itself overstates it on a bouncy hit (up to 2× with a full rebound). When something hit a
    // car that stood (almost) still, there is no closing speed of its own: half the change is a fair guess.
    const approach = -_pv.copy(this.prevVel).applyQuaternion(_q).setY(0).dot(_j);
    const speed = Math.min(dv, Math.max(approach, dv / 2));
    if (speed < 1.5) return;
    // off-centre distance of the line of the push (perpendicular to it, positive toward up × push); the impulse is
    // the whole change of momentum, rebound included
    const J = b.mass() * dv, I = b.principalInertia().y;
    const off = THREE.MathUtils.clamp((-I * dYaw) / J, -D.halfLength, D.halfLength);
    const px = _j.z, pz = -_j.x;
    // from that line's point nearest the centre of mass (z ≈ 0.05, car/vehicle.ts), go toward what was hit (against
    // the push) to the footprint's edge
    const ox = THREE.MathUtils.clamp(off * px, -D.halfWidth, D.halfWidth);
    const oz = THREE.MathUtils.clamp(0.05 + off * pz, D.centerZ - D.halfLength, D.centerZ + D.halfLength);
    const tx = Math.abs(_j.x) > 1e-4 ? (Math.sign(-_j.x) * D.halfWidth - ox) / -_j.x : Infinity;
    const tz = Math.abs(_j.z) > 1e-4 ? (D.centerZ + Math.sign(-_j.z) * D.halfLength - oz) / -_j.z : Infinity;
    const s = Math.max(0, Math.min(tx, tz));
    // bumper and door height; the visual's frame has the ground at y = -rideHeight
    const y = THREE.MathUtils.clamp(D.height * 0.38, 0.42, 0.8) - D.rideHeight;
    _c.set(ox - _j.x * s, y, oz - _j.z * s);
    // a kerb (or a wheel dropping off one) also jolts the car sideways: only something at bumper height is a crash
    if (!this.obstacleAt(car, _c, _j)) return;
    this.quiet = 0.2; // one crash, not one per frame of it
    this.apply(car, speed);
  }

  /**
   * A traffic car the player's car ran into (traffic/knock.ts onKnock: the hit body, the closing speed in m/s, a
   * point between the two cars, the hitter). The knocked car turns dynamic and gives way, so the motion detector
   * may see too small a jolt: the dent is placed here from where the other car is. One crash per knock.
   */
  knock(hitter: RAPIER.RigidBody, speed: number, point: THREE.Vector3): void {
    const car = this.car;
    if (!car || hitter !== car.body || speed < 1.5) return;
    const D = car.spec.dims, b = car.body, r = b.rotation(), t = b.translation();
    _q.set(r.x, r.y, r.z, r.w).invert();
    // the push: from the other car toward this one, in the car's frame
    _j.set(t.x - point.x, 0, t.z - point.z).applyQuaternion(_q).setY(0);
    if (_j.lengthSq() < 1e-6) return;
    _j.normalize();
    // from the centre of mass toward the other car, to the footprint's edge
    const tx = Math.abs(_j.x) > 1e-4 ? (Math.sign(-_j.x) * D.halfWidth) / -_j.x : Infinity;
    const tz = Math.abs(_j.z) > 1e-4 ? (D.centerZ + Math.sign(-_j.z) * D.halfLength - 0.05) / -_j.z : Infinity;
    const s = Math.max(0, Math.min(tx, tz));
    const y = THREE.MathUtils.clamp(D.height * 0.38, 0.42, 0.8) - D.rideHeight;
    _c.set(-_j.x * s, y, 0.05 - _j.z * s);
    this.quiet = 0.4; // the motion detector leaves this crash alone
    this.apply(car, speed);
  }

  /** Dent, zone, close-up, shake, sound, toast, particles and onHit for a crash at _c (car frame), pushed along _j. */
  private apply(car: Vehicle, speed: number): void {
    const D = car.spec.dims, b = car.body;
    const vis = car.visual;
    const broken = dent(vis, {
      center: _c, dir: _j,
      radius: THREE.MathUtils.clamp(0.35 + speed * 0.045, 0.35, 0.95),
      depth: THREE.MathUtils.clamp((speed - 1.5) * 0.035, 0.03, 0.3),
      breakLamps: speed > 3.5,
    });
    this.dented.add(vis);

    // which side took it
    const nx = _c.x / D.halfWidth, nz = (_c.z - D.centerZ) / D.halfLength;
    const zone: Zone = Math.abs(nz) >= Math.abs(nx) ? (nz > 0 ? 'front' : 'rear') : nx > 0 ? 'left' : 'right';
    this.zones[zone] = Math.min(1, this.zones[zone] + speed / 22);

    const kmh = speed * 3.6;
    if (kmh >= CLOSE_UP_KMH && !this.focus.active) {
      const info: CrashInfo = { zone, kmh, zones: { ...this.zones }, lampsBroken: broken };
      const offer = this.hooks.offer;
      this.focus.start(car, _c.clone(), _j.clone(), offer ? () => offer(info) : null);
    }
    const strength = Math.min(1, speed / 12);
    this.shake = Math.min(1, this.shake + strength);
    this.hooks.sound(strength);
    // short: the toast is big; the panel shows the details
    this.hooks.toast(broken ? (zone === 'front' ? 'CRASH! Headlight broken' : zone === 'rear' ? 'CRASH! Tail light broken' : 'CRASH! Light broken') : `CRASH! ${ZONE_NAME[zone]}`);

    // particles in the world, thrown back toward what was hit
    vis.group.updateMatrixWorld(true);
    const at = _w.copy(_c).applyMatrix4(vis.group.matrixWorld);
    _out.copy(_j).negate().applyQuaternion(_q.invert()); // back to world
    const lv = b.linvel();
    const ground = b.translation().y - D.rideHeight;
    this.debris.burst(at, _out, _vel.set(lv.x, lv.y, lv.z), ground, strength, paintOf(vis), broken);
    this.hooks.onHit?.({ speed, kmh, dir: _out.clone().negate(), zone, point: at.clone(), strength, lampsBroken: broken });
  }

  /**
   * Is there something to have hit, at bumper height, where the impact was? Rays from just inside the impact point
   * toward what was hit (against the push), 0.32, 0.55 and 0.8 m above the ground, at the point and 45 cm to either
   * side; a kerb (15–20 cm) is below all of them. The car itself is left out.
   */
  private obstacleAt(car: Vehicle, c: THREE.Vector3, j: THREE.Vector3): boolean {
    const D = car.spec.dims, g = car.visual.group;
    g.updateMatrixWorld(true);
    _rd.copy(j).negate().transformDirection(g.matrixWorld);
    _side.set(j.z, 0, -j.x);
    const ray = new RAPIER.Ray(_ro, _rd);
    for (const h of [0.32, 0.55, 0.8]) {
      for (const s of [0, -0.45, 0.45]) {
        _ro.set(c.x + _side.x * s + j.x * 0.5, h - D.rideHeight, c.z + _side.z * s + j.z * 0.5).applyMatrix4(g.matrixWorld);
        ray.origin = _ro;
        if (this.world.castRay(ray, 1.4, true, undefined, undefined, undefined, car.body)) return true;
      }
    }
    return false;
  }

  private repairAll(): void {
    for (const v of this.dented) repair(v);
    this.dented.clear();
    for (const z of ZONES) this.zones[z] = 0;
  }
}

/** The car's paint colour for the shards: the largest coloured material of the body, else a neutral grey. */
function paintOf(v: CarVisual): THREE.Color {
  let best: THREE.Color | null = null, most = 0;
  v.group.traverse((o) => {
    const m = o as THREE.Mesh;
    const mat = m.isMesh ? (m.material as THREE.MeshStandardMaterial) : null;
    if (!mat?.color || mat.transparent || mat.vertexColors) return;
    const n = m.geometry.getAttribute('position')?.count ?? 0;
    if (n > most) { most = n; best = mat.color; }
  });
  return (best as THREE.Color | null)?.clone() ?? new THREE.Color(0.5, 0.5, 0.52);
}
