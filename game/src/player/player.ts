import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import type { InputState } from '../input/input';
import { Figure } from './figure';
import { isTouch } from '../core/config';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { createCharacter } from '../people/animatedPeds';
import type { CharacterInstance } from '../people/characters';

const RADIUS = 0.32;
const HALF_H = 0.58; // capsule half-height (cylinder part) → total ≈ 1.8 m
const WALK = 4.2;
const RUN = 8.5;
const GRAVITY = 22;
const JUMP_V = 7.5;
const PUSH_MAX_MASS = 40; // kg: cones, crates and barrels can be shoved on foot, cars can't

/** On-foot player: Rapier kinematic character controller + blocky figure. */
export class Player {
  readonly figure = new Figure();
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  private readonly cc: RAPIER.KinematicCharacterController;
  private vy = 0;
  private grounded = false;
  private yaw = 0;
  private hSpeed = 0;
  active = true;
  private model: ReturnType<typeof createCharacter> | null = null;
  /** Rocketbox character (?chars=rocketbox) and the speeds its walk/run clips were recorded at (m/s) */
  private character: { ch: CharacterInstance; walk: number; run: number } | null = null;
  private walkSpeed = WALK;
  private runSpeed = RUN;
  private scene: THREE.Scene;

  constructor(scene: THREE.Scene, world: RAPIER.World, spawn: THREE.Vector3) {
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
    this.scene = scene;
  }

  /** Swap the blocky placeholder for an animated glTF character once it has loaded. */
  setModel(g: GLTF): void {
    this.model = createCharacter(g);
    this.model.root.traverse((o) => { o.castShadow = true; });
    this.model.root.visible = this.figure.root.visible;
    this.figure.root.visible = false;
    this.scene.add(this.model.root);
  }

  /**
   * Use a Rocketbox character. Moving speeds follow the clips (walk a bit brisker than recorded, run =
   * the sprint clip), and the clips play at the matching rate so the feet don't slide.
   */
  setCharacter(ch: CharacterInstance, clipWalk: number, clipSprint: number): void {
    if (this.model) this.model.root.visible = false;
    this.model = null;
    this.character = { ch, walk: clipWalk, run: clipSprint };
    this.walkSpeed = clipWalk * 1.45;
    this.runSpeed = clipSprint * 1.1;
    this.applyVisibility();
    ch.play('idle', 0);
    this.scene.add(ch.root);
  }

  /** cameraYaw: direction the camera is looking (rad, 0 = +Z). */
  update(dt: number, input: InputState, cameraYaw: number): void {
    if (!this.active) return;
    // camera-relative movement
    const fwdX = Math.sin(cameraYaw), fwdZ = Math.cos(cameraYaw);
    const rightX = -fwdZ, rightZ = fwdX;
    let mx = fwdX * input.moveY + rightX * input.moveX;
    let mz = fwdZ * input.moveY + rightZ * input.moveX;
    const len = Math.hypot(mx, mz);
    if (len > 1) { mx /= len; mz /= len; }
    // touch joystick pushed far = run
    const speed = input.sprint || (isTouch && len > 0.95) ? this.runSpeed : this.walkSpeed;
    const target = Math.min(len, 1) * speed;
    this.hSpeed += (target - this.hSpeed) * (1 - Math.exp(-10 * dt));
    if (len > 0.05) {
      const desiredYaw = Math.atan2(mx, mz);
      let d = desiredYaw - this.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.yaw += d * (1 - Math.exp(-12 * dt));
    }
    const dirX = len > 0.05 ? mx / len : Math.sin(this.yaw);
    const dirZ = len > 0.05 ? mz / len : Math.cos(this.yaw);

    if (this.grounded) {
      this.vy = -1;
      if (input.jump) { this.vy = JUMP_V; this.grounded = false; }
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

  /** Nudge light dynamic props (cones, crates) the capsule ran into up to walking speed; heavier bodies don't move. */
  private pushProps(dirX: number, dirZ: number): void {
    for (let i = 0, n = this.cc.numComputedCollisions(); i < n; i++) {
      const rb = this.cc.computedCollision(i)?.collider?.parent();
      if (!rb || !rb.isDynamic() || rb.mass() > PUSH_MAX_MASS) continue;
      const v = rb.linvel(), along = v.x * dirX + v.z * dirZ, dv = this.hSpeed - along;
      if (dv > 0) rb.applyImpulse({ x: dirX * dv * rb.mass(), y: 0, z: dirZ * dv * rb.mass() }, true);
    }
  }

  /** Visual sync after physics step. */
  sync(dt: number): void {
    const t = this.body.translation();
    this.figure.root.position.set(t.x, t.y - HALF_H - RADIUS, t.z);
    this.figure.root.rotation.y = this.yaw;
    this.figure.animate(dt, this.hSpeed, !this.grounded);
    if (this.character) {
      const { ch, walk, run } = this.character;
      ch.root.position.copy(this.figure.root.position);
      ch.root.rotation.y = this.yaw;
      const v = this.hSpeed;
      if (v < 0.25) ch.play('idle', 0.3);
      else if (v < (this.walkSpeed + this.runSpeed) / 2) ch.play('walk', 0.25).timeScale = Math.max(v / walk, 0.5);
      else ch.play('sprint', 0.2).timeScale = v / run;
      ch.update(dt);
    }
    if (this.model) {
      const m = this.model;
      m.root.position.copy(this.figure.root.position);
      m.root.rotation.y = this.yaw;
      const walking = this.hSpeed > 0.3;
      m.walk.setEffectiveWeight(walking ? 1 : 0);
      m.idle.setEffectiveWeight(walking ? 0 : 1);
      m.walk.timeScale = Math.max(this.hSpeed / 1.5, 0.6);
      m.mixer.update(dt);
    }
  }

  position(out: THREE.Vector3): THREE.Vector3 {
    const t = this.body.translation();
    return out.set(t.x, t.y - HALF_H - RADIUS, t.z);
  }

  /** Hide the figure while it keeps its place and collider (e.g. while a menu shows a car). Stays hidden across
   *  setActive (a scripted move re-places the player every frame) until setHidden(false). */
  /** the blocky figure is only a fallback, shown when no character could be loaded (main.ts) */
  private placeholder = false;
  usePlaceholder(): void { this.placeholder = true; this.applyVisibility(); }

  private hidden = false;
  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    this.applyVisibility();
  }

  /** Exactly one look is shown: the Rocketbox character, else the glTF model, else the blocky figure. */
  private applyVisibility(): void {
    const show = this.active && !this.hidden;
    this.figure.root.visible = show && this.placeholder && !this.model && !this.character;
    if (this.model) this.model.root.visible = show;
    if (this.character) this.character.ch.root.visible = show;
  }

  setActive(on: boolean, at?: THREE.Vector3, yaw?: number): void {
    this.active = on;
    this.applyVisibility();
    this.collider.setEnabled(on);
    if (on && at) {
      this.body.setTranslation({ x: at.x, y: at.y + HALF_H + RADIUS + 0.05, z: at.z }, true);
      this.body.setNextKinematicTranslation({ x: at.x, y: at.y + HALF_H + RADIUS + 0.05, z: at.z });
      this.vy = 0;
      this.hSpeed = 0;
      if (yaw !== undefined) this.yaw = yaw;
    }
  }

  get facingYaw(): number { return this.yaw; }
}
