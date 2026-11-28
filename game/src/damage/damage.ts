import * as THREE from 'three';
import type { Vehicle } from '../car/vehicle';
import type { CarVisual } from '../car/carModel';
import { dent, repair } from './dent';
import { Debris } from './debris';
import { DamageHud, ZONES, type Zone } from './damageHud';
import { CrashFocus } from './crashFocus';
import { TotalLoss, isTotalLoss } from './totalLoss';
import { RAPIER } from '../core/physics';
import { Bike } from '../car/bike';
import { bendBike, unbend } from './bikeBend';
export type { Zone };

/**
 * Crash damage (`?damage=1`, off by default): the car you drive dents where it hits something, lamps in the dent
 * break, sparks and shards fly, the camera shakes, and a small panel shows the damage per side. Looks only: the car
 * drives the same however battered it is.
 *
 * A crash is read from the car body's motion, so the physics stay untouched: a sudden change of the horizontal
 * velocity in one frame that no brake or engine can cause (> ~7 km/h) is an impact. What was hit, and where, is
 * found with short rays out of the car's sides (locate()): anything solid at bumper height counts (buildings, poles,
 * trees, benches, walls, cars); kerbs, the road, ramps and the ground never do. Light props (cones, crates) only
 * make a knock (lightKnocks()).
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
  /** the game's audio output, to muffle it at a total loss */
  audio?(): { ctx: AudioContext; bus: AudioNode } | null;
  /** a motorbike went down in a crash: its rider is thrown off (`velocity`: the bike's just before, world) */
  eject?(bike: Bike, velocity: THREE.Vector3): void;
}

/** a crash this fast (km/h) gets the close-up */
const CLOSE_UP_KMH = 10;
/**
 * A motorbike is forgiving, so riding it is fun rather than one touch and out (km/h): below `knock` a bump is only a
 * knock (sound, a little shake, no damage); damage per side builds up at `zoneRate` × a car's; it goes down and
 * throws the rider off only from `fallFront` head-on, or `fallSide` from the side or behind (a scrape doesn't);
 * the close-up and offer come from `closeUp`; a single hit is a total loss only from `total`.
 */
const BIKE = { knock: 15, zoneRate: 0.45, fallFront: 45, fallSide: 60, closeUp: 30, total: 95 };

/** below this, a change of velocity in one frame is driving, not a crash (m/s, plus what 15 m/s² adds in the frame) */
const MIN_HIT = 2;
const ZONE_NAME: Record<Zone, string> = { front: 'Front', rear: 'Rear', left: 'Left side', right: 'Right side' };

const _q = new THREE.Quaternion(), _dv = new THREE.Vector3(), _j = new THREE.Vector3(), _c = new THREE.Vector3();
const _w = new THREE.Vector3(), _out = new THREE.Vector3(), _vel = new THREE.Vector3(), _e = new THREE.Euler();
const _pv = new THREE.Vector3(), _ro = new THREE.Vector3(), _rd = new THREE.Vector3(), _n = new THREE.Vector3();

/** a dynamic body lighter than this (kg) is a prop: a cone, crate or barrel gets a knock, never a crash */
const LIGHT_KG = 300;
/** the rays of locate(): heights above the ground (m; a kerb is 15–20 cm), reach outside the body (m), spacing (m) */
const RAY_H = [0.35, 0.6], RAY_OUT = 0.5, RAY_STEP = 0.15;
const SQ = Math.SQRT1_2;
/** the car's sides (outward normal, car frame: +Z forward, +X left), corners included */
const SIDES: [number, number][] = [[0, 1], [0, -1], [1, 0], [-1, 0], [SQ, SQ], [-SQ, SQ], [SQ, -SQ], [-SQ, -SQ]];

export class DamageSystem {
  readonly zones: Record<Zone, number> = { front: 0, rear: 0, left: 0, right: 0 };
  private debris: Debris;
  private hud = new DamageHud();
  private car: Vehicle | null = null;
  private lastCar: Vehicle | null = null;
  private dented = new Set<CarVisual>();
  private prevVel = new THREE.Vector3();
  private prevPos = new THREE.Vector3();
  private touching = new Set<number>(); // light props touching the car (body handles), for lightKnocks()
  private quiet = 0;   // seconds to ignore motion (just got in, just hit)
  private shake = 0;
  private hudOn = false;
  private focus: CrashFocus;
  private total: TotalLoss;

  constructor(scene: THREE.Scene, private world: RAPIER.World, private hooks: DamageHooks) {
    this.debris = new Debris(scene);
    this.focus = new CrashFocus(world);
    this.total = new TotalLoss(scene, world, hooks.audio);
  }

  /** the crash close-up (and what it shows) is on: the game takes no driving input */
  get busy(): boolean { return this.focus.active || this.total.open; }

  /** the game's time scale (the total-loss slow motion, totalLoss.ts): main.ts applies it */
  get timeScale(): number { return this.total.timeScale; }

  /** Once per frame, after the camera has been placed. `car` is the car the player drives, or null on foot. */
  update(dt: number, car: Vehicle | null, camera: THREE.PerspectiveCamera): void {
    this.debris.update(dt);
    this.focus.update(dt, camera);
    this.total.update(dt, camera);
    if (this.total.open) this.shake = 0; // the moment holds the camera still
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
    if (shown !== this.hudOn || shown) { this.hud.show(shown ? this.zones : null, this.total.active); this.hudOn = shown; }
    if (!car) return;

    this.lightKnocks(car);
    const b = car.body, lv = b.linvel(), t = b.translation();
    _dv.set(lv.x - this.prevVel.x, 0, lv.z - this.prevVel.z);
    const travel = Math.hypot(t.x - this.prevPos.x, t.z - this.prevPos.z);
    const expected = (Math.hypot(lv.x, lv.z) + Math.hypot(this.prevVel.x, this.prevVel.z)) * dt + 0.5;
    const teleport = travel > expected || Math.abs(t.y - this.prevPos.y) > 0.6; // reset (R), respawn
    if (this.quiet > 0) this.quiet -= dt;
    else if (!teleport && _dv.length() > MIN_HIT + 15 * dt) this.hit(car, _dv);
    this.prevVel.set(lv.x, lv.y, lv.z);
    this.prevPos.set(t.x, t.y, t.z);
  }

  private remember(car: Vehicle): void {
    const lv = car.body.linvel(), t = car.body.translation();
    this.prevVel.set(lv.x, lv.y, lv.z);
    this.prevPos.set(t.x, t.y, t.z);
  }

  private damaged(): boolean { return ZONES.some((z) => this.zones[z] > 0); }

  private hit(car: Vehicle, dvWorld: THREE.Vector3): void {
    const b = car.body, r = b.rotation();
    _q.set(r.x, r.y, r.z, r.w).invert();
    // the push on the car, in the car's frame (+Z forward, +X left), horizontal
    _j.copy(dvWorld).applyQuaternion(_q).setY(0);
    const dv = _j.length();
    if (dv < 1e-3) return;
    _j.divideScalar(dv);
    _pv.copy(this.prevVel).applyQuaternion(_q).setY(0);
    // what was hit, and where (_c, and _n toward it); a kerb or the ground finds nothing, a cone only knocks
    if (this.locate(car, _j, _pv) !== 'solid') return;
    // Impact speed: how fast the car was closing in on what it hit, i.e. its velocity just before, toward it.
    // The change of velocity itself overstates it on a bouncy hit (up to 2× with a full rebound). When something hit a
    // car that stood (almost) still, there is no closing speed of its own: half the change is a fair guess.
    const speed = Math.min(dv, Math.max(_pv.dot(_n), dv / 2));
    if (speed < 1.5) return;
    _j.copy(_n).negate(); // the dent goes into the car, away from what was hit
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
    const bike = car instanceof Bike ? car : null;
    const kmh = speed * 3.6;
    if (bike && kmh < BIKE.knock) { // a motorbike's bump: just a knock
      const k = Math.min(0.35, speed / 12);
      this.hooks.sound(k);
      this.shake = Math.min(1, this.shake + k * 0.5);
      return;
    }
    const size = bike ? 0.6 : 1; // a motorbike's panels are small and thin
    const broken = dent(vis, {
      center: _c, dir: _j,
      radius: THREE.MathUtils.clamp(0.35 + speed * 0.045, 0.35, 0.95) * size,
      depth: THREE.MathUtils.clamp((speed - 1.5) * 0.035, 0.03, 0.3) * size,
      breakLamps: speed > 3.5,
    });
    this.dented.add(vis);

    // which side took it
    const nx = _c.x / D.halfWidth, nz = (_c.z - D.centerZ) / D.halfLength;
    const zone: Zone = Math.abs(nz) >= Math.abs(nx) ? (nz > 0 ? 'front' : 'rear') : nx > 0 ? 'left' : 'right';
    this.zones[zone] = Math.min(1, this.zones[zone] + (speed / 22) * (bike ? BIKE.zoneRate : 1));
    // a motorbike: bent fork, bar and frame; hard enough, it goes down (away from the hit) and the rider comes off
    if (bike) {
      bendBike(vis, bike.spec.bike!, D.rideHeight, zone, speed, -_j.x);
      if (kmh >= (zone === 'front' ? BIKE.fallFront : BIKE.fallSide) && !bike.down) {
        bike.fall(zone === 'left' ? -1 : zone === 'right' ? 1 : Math.random() < 0.5 ? -1 : 1);
        this.hooks.eject?.(bike, this.prevVel.clone());
      }
    }

    if (isTotalLoss(kmh, this.zones, bike ? BIKE.total : undefined)) this.total.start(car); // the engine dies (totalLoss.ts)
    if (kmh >= (bike ? BIKE.closeUp : CLOSE_UP_KMH) && !this.focus.active && !this.total.active) { // a total loss has its own moment
      const info: CrashInfo = { zone, kmh, zones: { ...this.zones }, lampsBroken: broken };
      const offer = this.hooks.offer;
      this.focus.start(car, _c.clone(), _j.clone(), offer ? () => offer(info) : null);
    }
    const strength = Math.min(1, speed / 12);
    this.shake = Math.min(1, this.shake + strength);
    this.hooks.sound(strength);
    // short: the toast is big; the panel shows the details
    if (!this.total.active) this.hooks.toast(broken ? (zone === 'front' ? 'CRASH! Headlight broken' : zone === 'rear' ? 'CRASH! Tail light broken' : 'CRASH! Light broken') : `CRASH! ${ZONE_NAME[zone]}`);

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
   * What did the car hit, and where? Rays straight out of each side and corner of the car, every 15 cm along it, from
   * up to 1 m inside the body (a thin pole can end up a little inside) to 0.5 m outside, world-horizontal, 0.35 and
   * 0.6 m above the ground: a kerb (15–20 cm), the road, a ramp or the ground never meets them, and a surface facing
   * up is ignored too. Only the sides facing against the push (`j`) or the way the car was going (`pv`) are searched;
   * the nearest hit on the best of them wins. Sets _c (the impact point on the footprint's edge at bumper height) and
   * _n (that side's outward normal), car frame. 'light': only a prop (lighter than LIGHT_KG) is there.
   */
  private locate(car: Vehicle, j: THREE.Vector3, pv: THREE.Vector3): 'solid' | 'light' | null {
    const D = car.spec.dims, g = car.visual.group;
    g.updateMatrixWorld(true);
    const zf = D.centerZ + D.halfLength, zr = D.centerZ - D.halfLength, hw = D.halfWidth;
    const v = pv.length();
    const ray = new RAPIER.Ray(_ro, _rd);
    const y = THREE.MathUtils.clamp(D.height * 0.38, 0.42, 0.8) - D.rideHeight; // bumper and door height
    let best = -Infinity, light = false;
    for (const [nx, nz] of SIDES) {
      const facing = Math.max(-(nx * j.x + nz * j.z), v > 2 ? (nx * pv.x + nz * pv.z) / v : -1);
      if (facing < 0.3) continue;
      // points along this side's edge (a corner: the corner alone)
      const corner = nx !== 0 && nz !== 0;
      const along = corner ? 0 : nz !== 0 ? hw : (zf - zr) / 2;
      const n = corner ? 1 : Math.max(1, Math.ceil((2 * along) / RAY_STEP));
      const inset = corner ? 0.5 : Math.min(1, nz !== 0 ? D.halfLength : hw);
      _rd.set(nx, 0, nz).transformDirection(g.matrixWorld).setY(0).normalize();
      for (let i = 0; i <= n; i++) {
        const u = corner ? 0 : -along + (2 * along * i) / n;
        const px = corner ? Math.sign(nx) * hw : nz !== 0 ? u : Math.sign(nx) * hw;
        const pz = corner ? (nz > 0 ? zf : zr) : nz !== 0 ? (nz > 0 ? zf : zr) : D.centerZ + u;
        for (const h of RAY_H) {
          _ro.set(px - nx * inset, h - D.rideHeight, pz - nz * inset).applyMatrix4(g.matrixWorld);
          ray.origin = _ro; ray.dir = _rd;
          const hit = this.world.castRayAndGetNormal(ray, inset + RAY_OUT, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, undefined, car.body);
          if (!hit || hit.normal.y > 0.6) continue;
          const o = hit.collider.parent();
          if (o && o.isDynamic() && o.mass() < LIGHT_KG) { light = true; continue; }
          const score = facing - hit.timeOfImpact * 0.1;
          if (score > best) { best = score; _c.set(px, y, pz); _n.set(nx, 0, nz); }
        }
      }
    }
    return best > -Infinity ? 'solid' : light ? 'light' : null;
  }

  /**
   * Cones, crates and barrels: a knock when the car touches one it wasn't touching (sound only, no dent, no crash
   * effects). Read from the car's contact pairs, so it needs no jolt.
   */
  private lightKnocks(car: Vehicle): void {
    const b = car.body, lv = b.linvel(), v = Math.hypot(lv.x, lv.z);
    const now = new Set<number>();
    for (let i = 0; i < b.numColliders(); i++) {
      const c = b.collider(i);
      this.world.contactPairsWith(c, (o) => {
        const ob = o.parent();
        if (!ob || !ob.isDynamic() || ob.mass() >= LIGHT_KG || o.isSensor()) return;
        let touch = false;
        this.world.contactPair(c, o, (m) => { if (m.numContacts() > 0) touch = true; });
        if (!touch) return;
        now.add(ob.handle);
        if (!this.touching.has(ob.handle) && v > 2) this.hooks.sound(Math.min(0.25, v / 50));
      });
    }
    this.touching = now;
  }

  private repairAll(): void {
    for (const v of this.dented) { repair(v); unbend(v); }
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
