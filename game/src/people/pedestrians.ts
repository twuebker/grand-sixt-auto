import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { mulberry32 } from '../world/layout';
import { DEFAULT_CAR } from '../car/carSpec';
import { quality } from '../core/config';
import type { Obstacle } from '../traffic/traffic';
import { CharacterRig, prepareCharacter, type CharacterTemplate, type Tint } from './characterModel';
import type { WalkNetwork, WalkLink } from './walkNetwork';

/**
 * Pedestrians: spawned on the walk network around a focus point (the player) and despawned when far away,
 * keeping a target count from the quality tier. Kinematic (no physics bodies).
 *
 * Behaviour, GTA-style but friendly (Sixt brand demo: nobody gets hurt):
 *   walk along sidewalks, sometimes stop, round corners, optionally cross at junctions;
 *   a car coming at them fast → jump aside (dodge), then hurry off;
 *   a car closing in or a honk → hurry off (flee);
 *   actually bumped → stumble over, lie a moment, get back up, hurry off. `onHit` fires (→ `crash` event).
 *
 * Rendering: one skinned mesh per pedestrian (1 draw call), shared geometry and shader program, a material
 * clone per pedestrian for the clothing colours. Off-screen pedestrians are hidden and not animated;
 * distant ones animate at ½ or ¼ rate. Only the nearest few cast shadows.
 */

/** A vehicle that can bump into pedestrians. Car dimensions default to the test car. */
export interface Hitter {
  position: THREE.Vector3;
  forward: THREE.Vector3;
  velocity: THREE.Vector3;
  halfLength?: number;
  halfWidth?: number;
  /** fires `onHit` (the player's car) */
  player?: boolean;
  carId?: string;
}

export interface PedestrianOptions {
  /** target number of live pedestrians (default: quality tier) */
  count?: number;
  /** pedestrians cross roads at junctions (needs a network with crossing links) */
  crossings?: boolean;
  seed?: number;
}

type Mode = 'walk' | 'idle' | 'transfer' | 'flee' | 'dodge' | 'down' | 'getup' | 'rejoin';

interface Ped {
  id: number;
  live: boolean;
  model: number;
  rig: CharacterRig | null;
  tint: Tint;
  path: number;
  s: number;
  dir: 1 | -1;
  lateral: number;        // keep-right offset from the path centre, relative to the walking direction
  walkSpeed: number;
  speed: number;          // current ground speed (for the animation)
  pos: THREE.Vector3;
  yaw: number;
  mode: Mode;
  timer: number;
  next: Mode;             // mode after rejoin
  vel: THREE.Vector3;     // free motion while dodging / falling
  target: THREE.Vector3;  // transfer / rejoin destination
  link: WalkLink | null;
  crossing: boolean;
  animAcc: number;
  dist: number;           // to the camera
  visible: boolean;
  hitCooldown: number;
}

const SKIN = [0xf2cfa9, 0xe0b48c, 0xc68e62, 0x9a6440, 0x6e4528, 0xedc4a0];
const TOPS = [0x2b2d33, 0x6b7a8f, 0xe8e4da, 0x8e2f2f, 0x3d4f3a, 0x1f2a44, 0x55565a, 0xf3f1ec, 0x2f6c8f, 0x6d3f6b, 0x2e7d6b, 0xb5c7d9, 0xc23b3b]; // no skin-like tones
const BOTTOMS = [0x2c3e66, 0x2a2a2c, 0x6b5a45, 0x1f2a3a, 0x8a8a8a, 0x4a4036, 0x24324d];

const TIER = {
  low: { spawnMin: 18, spawnMax: 48, despawn: 62, shadows: 2 },
  medium: { spawnMin: 22, spawnMax: 55, despawn: 72, shadows: 4 },
  high: { spawnMin: 30, spawnMax: 75, despawn: 95, shadows: 10 },
};

const RUN = 4.6;
const _d = new THREE.Vector3(), _dir = new THREE.Vector3(), _p = new THREE.Vector3();
const _frustum = new THREE.Frustum(), _m = new THREE.Matrix4(), _sphere = new THREE.Sphere(new THREE.Vector3(), 1.1);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class Pedestrians {
  private peds: Ped[] = [];
  private templates: CharacterTemplate[] = [];
  private pool: CharacterRig[][] = [];
  private rnd: () => number;
  private spawnTimer = 0;
  private shadowTimer = 0;
  private frame = 0;
  private started = false;
  private debug: THREE.Object3D | null = null;
  readonly opts: Required<PedestrianOptions>;
  /** fired when the player's car bumps a pedestrian (speed in m/s) */
  onHit: ((speed: number, carId: string) => void) | null = null;

  constructor(private scene: THREE.Scene, private net: WalkNetwork, opts: PedestrianOptions = {}) {
    this.opts = { count: opts.count ?? quality.pedCount, crossings: opts.crossings ?? false, seed: opts.seed ?? 4242 };
    this.rnd = mulberry32(this.opts.seed);
  }

  /** Character models (pedestrians appear once these are set). */
  setModels(models: GLTF[]): void {
    this.templates = models.map((g) => prepareCharacter(g));
    this.pool = this.templates.map(() => []);
  }

  get count(): number { return this.opts.count; }
  set count(n: number) { this.opts.count = Math.max(0, Math.round(n)); }
  get liveCount(): number { return this.peds.filter((p) => p.live).length; }
  get network(): WalkNetwork { return this.net; }

  /** Show or hide the walk network and pedestrian targets (dev pages). */
  showDebug(on: boolean): void {
    if (on && !this.debug) { this.debug = this.net.debugObject(); this.scene.add(this.debug); }
    if (this.debug) this.debug.visible = on;
  }

  /** A honk (or anything loud): pedestrians within `radius` hurry away from `from`. */
  scare(from: THREE.Vector3, radius: number): void {
    for (const p of this.peds) {
      if (!p.live || p.mode === 'down' || p.mode === 'getup' || p.mode === 'dodge') continue;
      if (p.pos.distanceToSquared(from) < radius * radius) this.flee(p, from, 3 + this.rnd() * 2);
    }
  }

  /**
   * @param focus   where the player is (spawn ring centre)
   * @param camera  for culling and animation LOD
   * @param hitters vehicles that move (the player's car first)
   * @param playerPos the player on foot (pedestrians make way), or null when driving
   */
  update(dt: number, focus: THREE.Vector3, camera: THREE.Camera, hitters: Hitter[], playerPos: THREE.Vector3 | null): void {
    if (!this.templates.length) return;
    this.frame++;
    // ---------- spawn / despawn ----------
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0 || !this.started) {
      this.spawnTimer = 0.2;
      this.manage(focus, camera);
      this.started = true;
    }
    // ---------- behaviour ----------
    for (const p of this.peds) {
      if (!p.live) continue;
      p.hitCooldown = Math.max(0, p.hitCooldown - dt);
      this.react(p, hitters);
      this.move(p, dt, playerPos);
    }
    // ---------- visuals ----------
    _m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_m);
    const cam = camera.position;
    this.shadowTimer -= dt;
    const doShadows = this.shadowTimer <= 0;
    if (doShadows) this.shadowTimer = 0.25;
    for (const p of this.peds) {
      if (!p.live || !p.rig) continue;
      p.dist = p.pos.distanceTo(cam);
      _sphere.center.set(p.pos.x, p.pos.y + 0.9, p.pos.z);
      p.visible = p.dist < quality.fogFar && _frustum.intersectsSphere(_sphere);
      const rig = p.rig;
      rig.root.visible = p.visible;
      rig.root.position.copy(p.pos);
      rig.root.rotation.y = p.yaw;
      rig.setLocomotion(p.speed);
      p.animAcc = Math.min(p.animAcc + dt, 1);
      if (!p.visible) continue;
      const rate = p.dist < 18 ? 1 : p.dist < 40 ? 2 : 4;
      if ((this.frame + p.id) % rate === 0) { rig.update(dt * rate > p.animAcc ? p.animAcc : dt, p.animAcc); p.animAcc = 0; }
      else rig.update(dt, 0);
    }
    if (doShadows) {
      const n = TIER[quality.tier].shadows;
      const near = this.peds.filter((p) => p.live && p.rig && p.visible).sort((a, b) => a.dist - b.dist);
      near.forEach((p, i) => { p.rig!.castShadow = i < n && p.dist < quality.shadowRange; });
    }
  }

  /** Pedestrians traffic must stop for: anyone crossing, dodging or lying on the road. */
  obstacles(out: Obstacle[]): void {
    for (const p of this.peds) {
      if (!p.live) continue;
      if (p.crossing || p.mode === 'dodge' || p.mode === 'down' || p.mode === 'getup' || p.mode === 'rejoin') {
        out.push({ position: p.pos, radius: 0.6 });
      }
    }
  }

  // ---------- spawning ----------

  private manage(focus: THREE.Vector3, camera: THREE.Camera): void {
    const t = TIER[quality.tier];
    for (const p of this.peds) {
      if (!p.live) continue;
      const d = Math.hypot(p.pos.x - focus.x, p.pos.z - focus.z);
      if ((d > t.despawn && !p.visible) || d > t.despawn * 1.4) this.despawn(p);
    }
    let live = this.liveCount;
    // too many (count lowered): drop the farthest
    while (live > this.opts.count) {
      const far = this.peds.filter((p) => p.live).sort((a, b) => b.pos.distanceToSquared(focus) - a.pos.distanceToSquared(focus))[0];
      this.despawn(far); live--;
    }
    // first fill: everywhere around the player; later: out of sight, in a ring
    const first = !this.started;
    const budget = first ? this.opts.count : 3;
    _m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_m);
    for (let k = 0; k < budget && live < this.opts.count; k++) {
      let spot = null;
      for (let tries = 0; tries < 4 && !spot; tries++) {
        const c = this.net.randomPointNear(focus, first ? 5 : t.spawnMin, t.spawnMax, this.rnd);
        if (!c) continue;
        this.net.sample(c.path, c.s, _p);
        _sphere.center.set(_p.x, _p.y + 0.9, _p.z);
        const seen = _frustum.intersectsSphere(_sphere) && _p.distanceTo(camera.position) < 45;
        if (first || !seen || tries === 3) spot = c;
      }
      if (!spot) break;
      this.spawn(spot.path, spot.s);
      live++;
    }
  }

  private spawn(path: number, s: number): void {
    let p = this.peds.find((q) => !q.live);
    if (!p) {
      p = {
        id: this.peds.length, live: false, model: 0, rig: null, tint: {}, path: 0, s: 0, dir: 1, lateral: 0, walkSpeed: 1.3, speed: 0,
        pos: new THREE.Vector3(), yaw: 0, mode: 'walk', timer: 0, next: 'walk', vel: new THREE.Vector3(), target: new THREE.Vector3(),
        link: null, crossing: false, animAcc: 0, dist: 0, visible: false, hitCooldown: 0,
      };
      this.peds.push(p);
    }
    const r = this.rnd;
    const pick = <T>(a: T[]) => a[Math.floor(r() * a.length)];
    p.live = true;
    p.model = Math.floor(r() * this.templates.length);
    p.tint = { skin: pick(SKIN), top: pick(TOPS), bottom: pick(BOTTOMS) };
    p.rig = this.pool[p.model].pop() ?? this.makeRig(p.model);
    p.rig.setTint(p.tint);
    p.rig.root.visible = true;
    p.rig.pose.tilt = 0; p.rig.pose.roll = 0; p.rig.pose.hop = 0; p.rig.pose.duck = 0;
    p.path = path; p.s = s; p.dir = r() < 0.5 ? 1 : -1;
    p.lateral = 0.25 + r() * 0.7;
    p.walkSpeed = 1.05 + r() * 0.55;
    p.mode = 'walk'; p.timer = 0; p.crossing = false; p.link = null; p.hitCooldown = 0;
    this.placeOnPath(p, true);
  }

  private makeRig(model: number): CharacterRig {
    const rig = new CharacterRig(this.templates[model], { top: 0xffffff });
    this.scene.add(rig.root);
    return rig;
  }

  private despawn(p: Ped): void {
    p.live = false;
    if (p.rig) { p.rig.root.visible = false; p.rig.castShadow = false; this.pool[p.model].push(p.rig); p.rig = null; }
  }

  // ---------- behaviour ----------

  private react(p: Ped, hitters: Hitter[]): void {
    if (p.mode === 'down' || p.mode === 'getup') return;
    for (const h of hitters) {
      const sp = Math.hypot(h.velocity.x, h.velocity.z);
      if (sp < 1.2) continue;
      _d.subVectors(p.pos, h.position);
      if (Math.abs(_d.y) > 2.5 || _d.x * _d.x + _d.z * _d.z > 60 * 60) continue;
      const hl = h.halfLength ?? DEFAULT_CAR.dims.halfLength, hw = h.halfWidth ?? DEFAULT_CAR.dims.halfWidth;
      // contact: inside the car's footprint (+ the pedestrian's radius)
      const lon = _d.x * h.forward.x + _d.z * h.forward.z;
      const lat = _d.x * h.forward.z - _d.z * h.forward.x;
      if (Math.abs(lon) < hl + 0.3 && Math.abs(lat) < hw + 0.3) {
        if (p.hitCooldown <= 0 && sp > 1.5) this.knockDown(p, h, sp);
        return;
      }
      if (p.mode === 'dodge' || sp < 3.5) continue;
      // in the path of travel? (along the velocity, not the heading: reversing counts too)
      const vx = h.velocity.x / sp, vz = h.velocity.z / sp;
      const ahead = _d.x * vx + _d.z * vz;
      const side = _d.x * vz - _d.z * vx;
      if (ahead <= 0) continue;
      const tReach = (ahead - hl) / sp;
      if (tReach < 1.1 && Math.abs(side) < hw + 1.3) {
        this.dodge(p, vx, vz, Math.abs(side) < 0.25 ? (this.rnd() < 0.5 ? -1 : 1) : Math.sign(side));
        return;
      }
      if (tReach < 2.5 && Math.abs(side) < hw + 4 && sp > 7 && p.mode !== 'flee') this.flee(p, h.position, 2.5 + this.rnd() * 2);
    }
  }

  private dodge(p: Ped, vx: number, vz: number, side: number): void {
    p.mode = 'dodge';
    p.timer = 0.55;
    p.crossing = false;
    // jump perpendicular to the car's path, a little forward of it
    p.vel.set(vz * side * 5.2 + vx * 0.6, 0, -vx * side * 5.2 + vz * 0.6);
    p.yaw = Math.atan2(p.vel.x, p.vel.z);
    if (p.rig) { p.rig.pose.roll = -0.35; p.rig.pose.hop = 0.35; }
    p.next = 'flee';
  }

  private knockDown(p: Ped, h: Hitter, sp: number): void {
    p.mode = 'down';
    p.timer = 1.9;
    p.crossing = false;
    p.hitCooldown = 4;
    // shoved along the car's motion, gently (it's a stumble, not a launch)
    const push = Math.min(sp * 0.55, 4.5);
    p.vel.set(h.velocity.x / sp * push, 0, h.velocity.z / sp * push);
    // fall backwards, away from the car: face the car
    p.yaw = Math.atan2(-p.vel.x, -p.vel.z);
    if (p.rig) { p.rig.pose.tilt = Math.PI / 2 * 0.94; p.rig.pose.roll = 0; p.rig.pose.hop = 0; }
    p.next = 'flee';
    if (h.player) this.onHit?.(sp, h.carId ?? DEFAULT_CAR.id);
  }

  private flee(p: Ped, from: THREE.Vector3, seconds: number): void {
    // run along the sidewalk, away from `from`
    this.net.sample(p.path, p.s, _p, _dir);
    const away = (p.pos.x - from.x) * _dir.x + (p.pos.z - from.z) * _dir.z;
    if (p.mode === 'walk' || p.mode === 'idle' || p.mode === 'flee') {
      p.dir = away >= 0 ? 1 : -1;
      p.mode = 'flee';
      p.timer = seconds;
    } else {
      p.next = 'flee';
    }
  }

  private move(p: Ped, dt: number, playerPos: THREE.Vector3 | null): void {
    const rig = p.rig;
    switch (p.mode) {
      case 'idle':
        p.speed = 0;
        p.timer -= dt;
        if (p.timer <= 0) p.mode = 'walk';
        return;
      case 'walk':
      case 'flee': {
        const fleeing = p.mode === 'flee';
        let v = fleeing ? RUN : p.walkSpeed;
        if (playerPos && !fleeing) {
          _d.subVectors(playerPos, p.pos);
          if (_d.lengthSq() < 1.4 * 1.4 && _d.x * Math.sin(p.yaw) + _d.z * Math.cos(p.yaw) > 0) v *= 0.15;
        }
        if (fleeing) { p.timer -= dt; if (p.timer <= 0) p.mode = 'walk'; }
        else if (this.rnd() < dt * 0.03) { p.mode = 'idle'; p.timer = 1.5 + this.rnd() * 3.5; }
        p.speed += (v - p.speed) * (1 - Math.exp(-6 * dt));
        p.s += p.speed * p.dir * dt;
        const L = this.net.lengths[p.path];
        if (!this.net.paths[p.path].loop && (p.s <= 0 || p.s >= L)) this.atEnd(p);
        else this.placeOnPath(p, false, dt);
        return;
      }
      case 'transfer':
      case 'rejoin': {
        const runBack = p.mode === 'rejoin' && p.next === 'flee';
        const v = runBack ? RUN * 0.8 : p.walkSpeed * (p.crossing ? 1.25 : 1);
        p.speed += (v - p.speed) * (1 - Math.exp(-6 * dt));
        _d.subVectors(p.target, p.pos).setY(0);
        const len = _d.length();
        if (len < 0.25) { this.arrive(p); return; }
        _d.divideScalar(len);
        const step = Math.min(p.speed * dt, len);
        p.pos.x += _d.x * step; p.pos.z += _d.z * step;
        p.pos.y = this.net.heightAt(p.pos.x, p.pos.z, p.target.y);
        this.turnTo(p, Math.atan2(_d.x, _d.z), dt);
        return;
      }
      case 'dodge': {
        p.timer -= dt;
        p.speed = RUN;
        p.pos.addScaledVector(p.vel, dt);
        p.vel.multiplyScalar(Math.exp(-2.5 * dt));
        p.pos.y = this.net.heightAt(p.pos.x, p.pos.z, p.pos.y);
        if (rig) { rig.pose.hop = p.timer > 0.3 ? 0.35 : 0; }
        if (p.timer <= 0) { if (rig) { rig.pose.roll = 0; rig.pose.hop = 0; } this.startRejoin(p); }
        return;
      }
      case 'down': {
        p.timer -= dt;
        p.speed = 0;
        p.pos.addScaledVector(p.vel, dt);
        p.vel.multiplyScalar(Math.exp(-5 * dt));
        p.pos.y = this.net.heightAt(p.pos.x, p.pos.z, p.pos.y);
        if (p.timer <= 0) { p.mode = 'getup'; p.timer = 0.9; if (rig) rig.pose.tilt = 0; }
        return;
      }
      case 'getup':
        p.speed = 0;
        p.timer -= dt;
        if (p.timer <= 0) this.startRejoin(p);
        return;
    }
  }

  private turnTo(p: Ped, yaw: number, dt: number): void {
    p.yaw += wrap(yaw - p.yaw) * (1 - Math.exp(-8 * dt));
  }

  /** Path position (+ keep-right offset) at the current `s`. */
  private placeOnPath(p: Ped, snap: boolean, dt = 0): void {
    this.net.sample(p.path, p.s, _p, _dir);
    if (p.dir < 0) _dir.negate();
    // right of the walking direction: (-dz, dx) is left for yaw = atan2(dx, dz), so negate
    p.pos.set(_p.x - _dir.z * p.lateral, 0, _p.z + _dir.x * p.lateral);
    p.pos.y = this.net.heightAt(p.pos.x, p.pos.z, _p.y);
    const yaw = Math.atan2(_dir.x, _dir.z);
    if (snap) p.yaw = yaw; else this.turnTo(p, yaw, dt);
  }

  /** Reached the end of an open path: round the corner, cross, or turn back. */
  private atEnd(p: Ped): void {
    const L = this.net.lengths[p.path];
    const end: 0 | 1 = p.s >= L ? 1 : 0;
    p.s = end ? L : 0;
    const links = this.net.links[p.path][end].filter((l) => this.opts.crossings || !l.crossing);
    if (!links.length) { p.dir = end ? -1 : 1; this.placeOnPath(p, false); return; }
    const corners = links.filter((l) => !l.crossing);
    const pool = corners.length && (this.rnd() < 0.7 || corners.length === links.length) ? corners : links;
    const link = pool[Math.floor(this.rnd() * pool.length)];
    p.link = link;
    p.crossing = link.crossing;
    const q = this.net.paths[link.path].points;
    p.target.copy(link.end ? q[q.length - 1] : q[0]);
    p.mode = 'transfer';
  }

  private arrive(p: Ped): void {
    if (p.mode === 'transfer' && p.link) {
      p.path = p.link.path;
      p.s = p.link.end ? this.net.lengths[p.path] : 0;
      p.dir = p.link.end ? -1 : 1;
      p.link = null;
      p.crossing = false;
      p.mode = 'walk';
      return;
    }
    // rejoin: back on the sidewalk
    p.crossing = false;
    p.mode = p.next === 'flee' ? 'flee' : 'walk';
    if (p.mode === 'flee') p.timer = 2.5 + this.rnd() * 2;
  }

  /** After a dodge or a fall: walk back to the nearest point of the path we were on. */
  private startRejoin(p: Ped): void {
    // nearest s on the current path (coarse search around the old s, then local)
    const L = this.net.lengths[p.path];
    let best = p.s, bestD = Infinity;
    for (let ds = -12; ds <= 12; ds += 1) {
      const s = this.net.paths[p.path].loop ? p.s + ds : THREE.MathUtils.clamp(p.s + ds, 0, L);
      this.net.sample(p.path, s, _p);
      const d = _p.distanceToSquared(p.pos);
      if (d < bestD) { bestD = d; best = s; }
    }
    p.s = best;
    this.net.sample(p.path, p.s, p.target, _dir);
    if (p.dir < 0) _dir.negate();
    p.target.x -= _dir.z * p.lateral; p.target.z += _dir.x * p.lateral;
    p.mode = 'rejoin';
    p.crossing = true; // possibly on the road until back
  }
}
