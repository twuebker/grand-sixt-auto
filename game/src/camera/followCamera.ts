import * as THREE from 'three';
import { RAPIER, castStatic } from '../core/physics';
import type { InputState } from '../input/input';
import type { Vehicle } from '../car/vehicle';

export type CameraTarget =
  | { kind: 'car'; vehicle: Vehicle }
  | { kind: 'foot'; position: THREE.Vector3; facingYaw: number; moving: boolean };

/** Car camera presets cycled with C. The chase distances come from the driven car's CarSpec (a box truck needs the
 *  camera higher and further back than a coupé to see the road over its roof). */
const CAR_MODES = [
  { name: 'Chase', from: 'chase' },
  { name: 'Far chase', from: 'farChase' },
  { name: 'Cockpit', dist: 0, height: 0, lookUp: 0 },
  { name: 'Hood', dist: -1, height: 0, lookUp: 0 },
] as const;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _vel = new THREE.Vector3();
const _look = new THREE.Vector3();
const _desired = new THREE.Vector3();

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

/**
 * Third-person camera.
 *  - car: smoothed chase behind the heading, look-ahead with speed, speed FOV, temporary mouse orbit
 *  - foot: free orbit over the shoulder, gently auto-follows when walking
 * Both are pushed in front of walls with a ray-cast against static geometry.
 */
export class FollowCamera {
  readonly camera: THREE.PerspectiveCamera;
  private yaw = 0;           // world yaw the camera looks along (0 = +Z)
  private pitch = 0.18;      // radians, positive = looking down
  private orbitYaw = 0;      // user offset in car mode
  private orbitPitch = 0;
  private idle = 0;          // seconds since last look input
  private carMode = 0;
  private lastKind: CameraTarget['kind'] | null = null;
  private lookTarget = new THREE.Vector3();
  private prevVel = new THREE.Vector3();
  private headSway = new THREE.Vector3();

  constructor(private world: RAPIER.World, aspect: number, far = 1200) {
    this.camera = new THREE.PerspectiveCamera(65, aspect, 0.1, far);
    this.camera.position.set(0, 5, -10);
  }

  get viewYaw(): number { return this.yaw + this.orbitYaw; }
  get modeName(): string { return CAR_MODES[this.carMode].name; }

  setYaw(yaw: number): void { this.yaw = yaw; }
  /** on foot: follow the player exactly instead of easing after it. For scripted, already eased moves (a glide on the
   *  lot), where easing again lags the position behind the heading and swings the view. */
  snap = false;

  cycleMode(): void { this.carMode = (this.carMode + 1) % CAR_MODES.length; }

  update(dt: number, input: InputState, target: CameraTarget): void {
    const looking = Math.abs(input.lookX) + Math.abs(input.lookY) > 0.5;
    this.idle = looking ? 0 : this.idle + dt;
    if (target.kind !== this.lastKind) this.onSwitch(target);
    if (target.kind === 'car') this.updateCar(dt, input, target.vehicle);
    else this.updateFoot(dt, input, target);
    this.lastKind = target.kind;
  }

  private onSwitch(target: CameraTarget): void {
    if (target.kind === 'foot') {
      this.yaw = this.yaw + this.orbitYaw;
      this.pitch = 0.2;
    } else {
      target.vehicle.forward(_fwd);
      // keep current view yaw, then let it swing behind the car
      this.orbitYaw = 0;
      this.orbitPitch = 0;
    }
  }

  private updateCar(dt: number, input: InputState, v: Vehicle): void {
    const preset = CAR_MODES[this.carMode];
    const mode = 'from' in preset ? v.spec.camera[preset.from] : preset;
    const pos = v.position(_a);
    v.forward(_fwd);
    v.velocity(_vel);
    const speed = Math.hypot(_vel.x, _vel.z);
    const heading = Math.atan2(_fwd.x, _fwd.z);

    // temporary orbit with mouse / touch drag, springs back after a moment
    this.orbitYaw = wrap(this.orbitYaw - input.lookX * 0.005);
    this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + input.lookY * 0.003, -0.2, 0.6);
    if (this.idle > 1.2) {
      this.orbitYaw *= 1 - damp(3, dt);
      this.orbitPitch *= 1 - damp(3, dt);
    }

    if (mode.dist <= 0) {
      const q = v.group.quaternion;
      const cockpit = mode.dist === 0;
      // head sways a little with longitudinal / lateral acceleration (g-forces)
      const acc = _b.copy(_vel).sub(this.prevVel).divideScalar(Math.max(dt, 1e-3));
      this.prevVel.copy(_vel);
      this.headSway.lerp(acc.multiplyScalar(-0.004).clampLength(0, 0.06), damp(6, dt));
      const eye = _b.copy(cockpit ? v.spec.camera.cockpitEye : v.spec.camera.hoodEye);
      this.camera.position.copy(eye.applyQuaternion(q).add(pos)).add(this.headSway);
      _look.set(0, cockpit ? -0.05 : 0.1, 20).applyQuaternion(q).add(this.camera.position);
      this.camera.up.set(0, 1, 0).applyQuaternion(q);
      this.camera.lookAt(_look);
      this.camera.rotateOnWorldAxis(this.camera.up, this.orbitYaw);
      this.camera.up.set(0, 1, 0);
      this.camera.near = 0.05;
      this.yaw = heading;
      this.setFov(dt, (cockpit ? 70 : 68) + speed * 0.15);
      return;
    }
    this.camera.near = 0.1;

    // follow heading; swing faster when moving so drifts look dramatic but readable
    const followRate = 2.2 + Math.min(speed, 30) * 0.12;
    this.yaw += wrap(heading - this.yaw) * damp(followRate, dt);
    const yaw = this.yaw + this.orbitYaw;
    const pitch = 0.0 + this.orbitPitch;

    const dist = mode.dist + Math.min(speed, 40) * 0.045;
    const height = mode.height + pitch * dist;
    _desired.set(pos.x - Math.sin(yaw) * dist, pos.y + height, pos.z - Math.cos(yaw) * dist);

    // look-ahead along the velocity so you see where you are going
    const ahead = Math.min(speed * 0.18, 5);
    const vx = speed > 0.5 ? _vel.x / speed : _fwd.x, vz = speed > 0.5 ? _vel.z / speed : _fwd.z;
    _look.set(pos.x + vx * ahead, pos.y + mode.lookUp, pos.z + vz * ahead);

    this.applyCollision(_look, _desired);
    // pre-advance by the car's velocity so we don't lag, then damp the remaining offset
    this.camera.position.addScaledVector(_vel, dt);
    this.camera.position.lerp(_desired, damp(9, dt));
    if (this.camera.position.y < pos.y + 0.6) this.camera.position.y = pos.y + 0.6;
    this.lookTarget.lerp(_look, damp(14, dt));
    if (this.lookTarget.distanceToSquared(_look) > 400) this.lookTarget.copy(_look);
    this.camera.lookAt(this.lookTarget);
    this.setFov(dt, 63 + Math.min(speed, 45) * 0.38);
  }

  private updateFoot(dt: number, input: InputState, t: Extract<CameraTarget, { kind: 'foot' }>): void {
    this.yaw = wrap(this.yaw - input.lookX * 0.0045);
    this.pitch = THREE.MathUtils.clamp(this.pitch + input.lookY * 0.0035, -0.5, 1.1);
    if (t.moving && this.idle > 1.0) this.yaw += wrap(t.facingYaw - this.yaw) * damp(1.2, dt);

    const head = _a.copy(t.position).add(_b.set(0, 1.55, 0));
    const dist = 4.3;
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    // over-the-right-shoulder offset
    const rightX = -Math.cos(this.yaw), rightZ = Math.sin(this.yaw);
    const pivot = _look.copy(head).add(_b.set(rightX * 0.45, 0, rightZ * 0.45));
    _desired.set(
      pivot.x - Math.sin(this.yaw) * cp * dist,
      pivot.y + sp * dist,
      pivot.z - Math.cos(this.yaw) * cp * dist,
    );
    this.applyCollision(pivot, _desired);
    this.camera.position.lerp(_desired, this.snap ? 1 : damp(18, dt));
    if (this.camera.position.y < 0.3) this.camera.position.y = 0.3;
    this.lookTarget.copy(pivot);
    this.camera.lookAt(this.lookTarget);
    this.setFov(dt, 62);
  }

  /** Pull `to` in front of the first static obstacle between `from` and `to`. */
  private applyCollision(from: THREE.Vector3, to: THREE.Vector3): void {
    const d = _b.subVectors(to, from);
    const len = d.length();
    if (len < 0.01) return;
    d.divideScalar(len);
    const hit = castStatic(this.world, from.x, from.y, from.z, d.x, d.y, d.z, len);
    if (hit !== null) to.copy(from).addScaledVector(d, Math.max(hit - 0.35, 0.3));
  }

  private setFov(dt: number, fov: number): void {
    // portrait phones: widen vertical FOV so the horizontal view stays usable
    const aspect = this.camera.aspect;
    if (aspect < 1.2) fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(fov) / 2) * Math.min(1.2 / aspect, 1.9)));
    fov = Math.min(fov, 100);
    this.camera.fov += (fov - this.camera.fov) * damp(3, dt);
    this.camera.updateProjectionMatrix();
  }
}
