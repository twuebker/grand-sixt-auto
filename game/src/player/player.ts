import * as THREE from 'three';
import { RAPIER, castStatic } from '../core/physics';
import type { InputState } from '../input/input';
import { Figure } from './figure';
import { isTouch } from '../core/config';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { createCharacter, type CharacterRig } from '../people/characterModel';

const RADIUS = 0.32;
const HALF_H = 0.58; // capsule half-height (cylinder part) → total ≈ 1.8 m
const WALK = 2.2;    // m/s, keyboard W / joystick part-way
const RUN = 6.5;     // shift / joystick pushed fully
const GRAVITY = 22;
const JUMP_V = 6.5;
const PUSH_MAX_MASS = 40; // kg: cones, crates and barrels can be shoved on foot, cars can't
const ENTER_TIMEOUT = 1.8; // s: walking to the door takes at most this long, then the player just gets in
const DUCK_TIME = 0.35;    // s: ducking into / out of the car

export interface Pose { position: THREE.Vector3; yaw: number }

/** What the player needs from a car to get in and out. `Vehicle` fits. */
export interface EnterableVehicle {
  position(out: THREE.Vector3): THREE.Vector3;
  forward(out: THREE.Vector3): THREE.Vector3;
  /** standing spot next to the driver door */
  exitPoint(out: THREE.Vector3): THREE.Vector3;
  readonly body?: RAPIER.RigidBody;
  readonly spec?: { id: string; dims: { halfWidth: number; halfLength: number } };
}

export type PlayerState = 'foot' | 'entering' | 'inCar' | 'exiting';

export interface PlayerOptions { scene: THREE.Scene; world: RAPIER.World; spawn: Pose | THREE.Vector3; model?: GLTF }

/** The on-foot player. The showroom reuses it: `createPlayer({ scene, world, spawn })`. */
export function createPlayer(opts: PlayerOptions): Player {
  const pose = opts.spawn instanceof THREE.Vector3 ? { position: opts.spawn, yaw: 0 } : opts.spawn;
  const p = new Player(opts.scene, opts.world, pose.position);
  p.spawn(pose);
  if (opts.model) p.setModel(opts.model);
  return p;
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * On-foot player: Rapier kinematic character controller (collides with the map's colliders and cars, steps
 * up kerbs, snaps to the ground) and the animated character (blocky placeholder until the model loads).
 * Movement is camera-relative. Getting in: walk to the driver door, duck in, then `onSeated`. Getting out:
 * appear at a free spot next to the car and straighten up.
 */
export class Player {
  readonly figure = new Figure();
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  private readonly cc: RAPIER.KinematicCharacterController;
  private vy = 0;
  private grounded = false;
  private yaw = 0;
  private hSpeed = 0;
  private rig: CharacterRig | null = null;
  private _state: PlayerState = 'foot';
  private stateTime = 0;
  private car: EnterableVehicle | null = null;
  private onSeated: (() => void) | null = null;

  constructor(private scene: THREE.Scene, private world: RAPIER.World, spawn: THREE.Vector3) {
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, spawn.y + HALF_H + RADIUS, spawn.z));
    this.collider = world.createCollider(RAPIER.ColliderDesc.capsule(HALF_H, RADIUS), this.body);
    this.cc = world.createCharacterController(0.02);
    this.cc.enableAutostep(0.4, 0.2, true);
    this.cc.enableSnapToGround(0.4);
    this.cc.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
    // Rapier's built-in push ignores the other body's mass (a sprint moved a 1.3 t car 7 m): pushes are done
    // in pushProps() instead, light props only; cars and anything heavier are walls.
    this.cc.setApplyImpulsesToDynamicBodies(false);
    scene.add(this.figure.root);
  }

  get state(): PlayerState { return this._state; }
  /** On foot and controllable (not in or getting into a car). */
  get active(): boolean { return this._state === 'foot' || this._state === 'exiting'; }
  get facingYaw(): number { return this.yaw; }
  get speed(): number { return this.hSpeed; }

  /** Swap the blocky placeholder for the animated character once the model has loaded. */
  setModel(g: GLTF): void {
    this.rig = createCharacter(g);
    this.rig.castShadow = true;
    this.rig.root.visible = this.figure.root.visible;
    this.figure.root.visible = false;
    this.scene.add(this.rig.root);
  }

  /** Put the player at a pose, on foot. */
  spawn(pose: Pose): void {
    this.setVisible(true);
    this.collider.setEnabled(true);
    const y = pose.position.y + HALF_H + RADIUS + 0.05;
    this.body.setTranslation({ x: pose.position.x, y, z: pose.position.z }, true);
    this.body.setNextKinematicTranslation({ x: pose.position.x, y, z: pose.position.z });
    this.vy = 0;
    this.hSpeed = 0;
    this.yaw = pose.yaw;
    this.car = null;
    this.setState('foot');
  }

  /**
   * Start getting into `v`: walk to the driver door, duck in, then hide and call `onSeated`
   * (where the caller hands control to the car). Returns false if not on foot.
   */
  enterVehicle(v: EnterableVehicle, onSeated: () => void): boolean {
    if (!this.active) return false;
    if (this.rig) this.rig.pose.duck = 0;
    this.car = v;
    this.onSeated = onSeated;
    this.setState('entering');
    return true;
  }

  /** Get out of `v`: appears at the first free spot (driver door, passenger door, behind, in front). */
  exitVehicle(v: EnterableVehicle): Pose {
    const pose = this.findExitSpot(v);
    this.spawn(pose);
    this.setState('exiting');
    if (this.rig) { this.rig.pose.duck = 1; }
    return pose;
  }

  /** Physics substep. cameraYaw: direction the camera is looking (rad, 0 = +Z). */
  update(dt: number, input: InputState, cameraYaw: number): void {
    if (this._state === 'inCar') return;
    this.stateTime += dt;
    let mx = 0, mz = 0, len = 0, speed = WALK;
    if (this._state === 'entering') {
      // auto-walk to the door, then duck in
      const door = this.car!.exitPoint(_a);
      const t = this.body.translation();
      mx = door.x - t.x; mz = door.z - t.z;
      const d = Math.hypot(mx, mz);
      const atDoor = d < 0.35 || this.stateTime > ENTER_TIMEOUT;
      if (atDoor) {
        mx = mz = 0;
        const c = this.car!.position(_b);
        this.turnTo(Math.atan2(c.x - t.x, c.z - t.z), dt, 14);
        if (this.rig) this.rig.pose.duck = 1;
        if (this.duckTimer(dt) > DUCK_TIME) this.seat();
        if ((this._state as PlayerState) === 'inCar') return;
      } else {
        mx /= d; mz /= d; len = 1;
        speed = d > 4 ? RUN : WALK;
      }
    } else if (this._state === 'exiting') {
      if (this.stateTime > DUCK_TIME) { this.setState('foot'); if (this.rig) this.rig.pose.duck = 0; }
    } else {
      // camera-relative movement
      const fwdX = Math.sin(cameraYaw), fwdZ = Math.cos(cameraYaw);
      const rightX = -fwdZ, rightZ = fwdX;
      mx = fwdX * input.moveY + rightX * input.moveX;
      mz = fwdZ * input.moveY + rightZ * input.moveX;
      len = Math.hypot(mx, mz);
      if (len > 1) { mx /= len; mz /= len; len = 1; }
      const sprint = input.sprint || (isTouch && len > 0.95);
      speed = sprint ? RUN : WALK;
    }
    const target = Math.min(len, 1) * speed;
    this.hSpeed += (target - this.hSpeed) * (1 - Math.exp(-(target > this.hSpeed ? 8 : 12) * dt));
    if (len > 0.05) this.turnTo(Math.atan2(mx, mz), dt, 12);
    const dirX = len > 0.05 ? mx / len : Math.sin(this.yaw);
    const dirZ = len > 0.05 ? mz / len : Math.cos(this.yaw);

    if (this.grounded) {
      this.vy = -1;
      if (input.jump && this._state === 'foot') { this.vy = JUMP_V; this.grounded = false; }
    } else {
      this.vy -= GRAVITY * dt;
    }
    const desired = { x: dirX * this.hSpeed * dt, y: this.vy * dt, z: dirZ * this.hSpeed * dt };
    this.cc.computeColliderMovement(this.collider, desired, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS);
    const mv = this.cc.computedMovement();
    if (this.hSpeed > 0.1) this.pushProps(dirX, dirZ);
    this.grounded = this.cc.computedGrounded();
    const t = this.body.translation();
    this.body.setNextKinematicTranslation({ x: t.x + mv.x, y: t.y + mv.y, z: t.z + mv.z });
    if (this.vy > 0 && mv.y < desired.y * 0.5) this.vy = 0; // bonked head
    // fell through the world? put back
    if (t.y < -10) this.body.setTranslation({ x: 0, y: 5, z: 0 }, true);
  }

  /** Visual sync after the physics step. */
  sync(dt: number): void {
    if (this._state === 'inCar') return;
    const t = this.body.translation();
    this.figure.root.position.set(t.x, t.y - HALF_H - RADIUS, t.z);
    this.figure.root.rotation.y = this.yaw;
    this.figure.animate(dt, this.hSpeed, !this.grounded);
    if (this.rig) {
      const r = this.rig;
      r.root.position.copy(this.figure.root.position);
      r.root.rotation.y = this.yaw;
      r.setLocomotion(this.hSpeed);
      r.pose.hop = 0;
      r.update(dt);
    }
  }

  position(out: THREE.Vector3): THREE.Vector3 {
    const t = this.body.translation();
    return out.set(t.x, t.y - HALF_H - RADIUS, t.z);
  }

  /** Low-level: hide (in a car) or show at a spot. Prefer enterVehicle / exitVehicle / spawn. */
  setActive(on: boolean, at?: THREE.Vector3, yaw?: number): void {
    if (on) this.spawn({ position: at ?? this.position(new THREE.Vector3()), yaw: yaw ?? this.yaw });
    else { this.setVisible(false); this.collider.setEnabled(false); this.setState('inCar'); }
  }

  // ---------- internals ----------

  private duckT = 0;
  private duckTimer(dt: number): number { this.duckT += dt; return this.duckT; }

  private setState(s: PlayerState): void {
    this._state = s;
    this.stateTime = 0;
    this.duckT = 0;
  }

  private seat(): void {
    this.setVisible(false);
    this.collider.setEnabled(false);
    this.hSpeed = 0;
    if (this.rig) this.rig.pose.duck = 0;
    this.setState('inCar');
    const cb = this.onSeated;
    this.onSeated = null;
    cb?.();
  }

  private setVisible(on: boolean): void {
    this.figure.root.visible = on && !this.rig;
    if (this.rig) this.rig.root.visible = on;
  }

  private turnTo(yaw: number, dt: number, rate: number): void {
    this.yaw += wrap(yaw - this.yaw) * (1 - Math.exp(-rate * dt));
  }

  /** First free standing spot round the car; the player faces the way the car faces. */
  private findExitSpot(v: EnterableVehicle): Pose {
    const c = v.position(new THREE.Vector3());
    const fwd = v.forward(new THREE.Vector3()).setY(0).normalize();
    const left = new THREE.Vector3(fwd.z, 0, -fwd.x); // +X when facing +Z (driver side, left-hand drive)
    const hw = v.spec?.dims.halfWidth ?? 0.95, hl = v.spec?.dims.halfLength ?? 2.2;
    const spots = [
      v.exitPoint(new THREE.Vector3()),
      c.clone().addScaledVector(left, -(hw + 0.9)),
      c.clone().addScaledVector(fwd, -(hl + 0.8)),
      c.clone().addScaledVector(fwd, hl + 0.8),
    ];
    const shape = new RAPIER.Capsule(HALF_H, RADIUS);
    const rot = { x: 0, y: 0, z: 0, w: 1 };
    let spot = spots[0];
    for (const s of spots) {
      // ground under the spot
      const hit = castStatic(this.world, s.x, c.y + 1.5, s.z, 0, -1, 0, 6);
      s.y = hit !== null ? c.y + 1.5 - hit : Math.max(c.y - 0.5, 0);
      const pos = { x: s.x, y: s.y + HALF_H + RADIUS + 0.05, z: s.z };
      const blocked = this.world.intersectionWithShape(pos, rot, shape, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, this.collider, v.body);
      // and nothing solid between the car and the spot (don't step through a wall)
      _c.subVectors(s, c).setY(0);
      const dist = _c.length();
      _c.divideScalar(Math.max(dist, 1e-3));
      const wall = castStatic(this.world, c.x, c.y + 0.3, c.z, _c.x, 0, _c.z, dist + RADIUS);
      if (!blocked && wall === null) { spot = s; break; }
    }
    return { position: spot, yaw: Math.atan2(fwd.x, fwd.z) };
  }

  /** Nudge light dynamic props (cones, crates) the capsule ran into up to walking speed; heavier bodies don't move. */
  private pushProps(dirX: number, dirZ: number): void {
    for (let i = 0, n = this.cc.numComputedCollisions(); i < n; i++) {
      const rb = this.cc.computedCollision(i)?.collider?.parent();
      if (!rb || !rb.isDynamic() || rb.mass() > PUSH_MAX_MASS) continue;
      const v = rb.linvel(), along = v.x * dirX + v.z * dirZ, dv = this.hSpeed - along;
      if (dv > 0) rb.applyImpulse({ x: dirX * dv * rb.mass(), y: 0, z: dirZ * dv * rb.mass() }, true);
    }
  }
}
