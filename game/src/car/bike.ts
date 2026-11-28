import * as THREE from 'three';
import type { World } from '../core/physics';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { Vehicle, type DriveInput, type VehicleOptions } from './vehicle';
import { LightSet, type CarVisual } from './carModel';
import { buildLamps } from './lamps';
import { toFloat32 } from './merge';
import type { CarSpec } from './carSpec';
import { seatRider } from '../player/riderPose';

/**
 * Motorbikes. A real two-wheeler balances by counter-steering, which is unplayable on keys or a thumb stick, so
 * the bike does what arcade-realistic games do: the physics body stays upright (only yaw is simulated, on a narrow
 * collider) and the lean is drawn. The lean is not a fixed angle: it is the angle a real bike needs for the turn it
 * is making: the share of the tyres' grip it uses, up to MAX_LEAN at full grip. Fast corners lean deep, a slow
 * U-turn barely. The grip is an arcade value (TURN_GRIP): the bike corners harder than any car, on purpose.
 *
 * Steering follows the two-wheel (bicycle) model: yaw rate = v · tan(lock) / wheelbase, capped by the grip of the
 * tyres at full lean. Rapier's ray-cast wheels only carry the bike on its suspension; this file does drive, brakes,
 * steering and grip.
 */

const G = 9.81;
/** deepest lean, rad: street riders rarely pass 40°, racers reach 55–60° */
const MAX_LEAN = THREE.MathUtils.degToRad(45);
/** sideways grip, in g. Real physics would be tan(45°) = 1 g; the cars' tyre model reaches 1.6–1.9 g at speed.
 *  The bike should out-corner every car, so it gets 3 g: at 100 km/h a ~26 m turn radius (sports car ~48 m),
 *  at 150 km/h ~59 m (sports car ~92 m) */
const TURN_GRIP = 3;
const MAX_LAT = TURN_GRIP * G;
/** handlebar lock at walking pace */
const LOCK = THREE.MathUtils.degToRad(30);
/** 1/s: how fast the yaw rate (and with it the lean) follows the bars; ~0.3 s to tip into a corner */
const TURN_IN = 5;
/** 1/s: how fast the tyres pull a sideways slide back onto the heading */
const SIDE_GRIP = 10;
/** rider on board, kg */
const RIDER = 80;
/** drag area, m² (rider tucked) */
const CDA = 0.4;
const RHO = 1.2;
/** launch is wheelie-limited, braking stoppie-limited (ABS) */
const MAX_ACCEL = 0.9 * G, MAX_BRAKE = 1.0 * G, REAR_BRAKE = 0.5 * G;
const REVERSE_SPEED = 2, REVERSE_ACCEL = 1.5;
/** down after a crash: the bike lies on its side at this angle (on the bar end and the peg, not flat), slides on
 *  with this friction (g) and spins down */
const DOWN_LEAN = THREE.MathUtils.degToRad(78), SLIDE = 0.55 * G;

const _q = new THREE.Quaternion();
const _x = new THREE.Vector3(1, 0, 0);

/** The rider's fixed points on the sport bike (fleet/motorbike.glb), model frame. */
const SPORT_BIKE = { seat: [0, 0.8, -0.3], grip: [0.27, 0.93, 0.43], peg: [0.22, 0.3, -0.25] } as const;

/** A motorbike's CarSpec from the car-file one: narrow colliders, a closer chase camera, the rider's points. */
export function bikeSpec(spec: CarSpec, powerKw: number, topSpeedKmh: number): CarSpec {
  const d = spec.dims, r = d.rideHeight;
  return {
    ...spec,
    // frame and engine in a box 0.44 m wide from 0.25 to 0.85 m; the rider (massless) above the seat
    dims: { ...d, halfWidth: 0.26, wheelX: 0.1, body: { lowY: 0.55 - r, lowHalfH: 0.3, cabY: 1.2 - r, cabHalfH: 0.3, cabHalfL: 0.32, cabZ: -0.2 } },
    camera: {
      ...spec.camera,
      chase: { dist: 5.2, height: 1.9, lookUp: 1.1 },
      farChase: { dist: 8, height: 3, lookUp: 1.3 },
      // the rider's eyes, over the tank
      cockpitEye: new THREE.Vector3(0, 1.42 - r, -0.12),
      hoodEye: new THREE.Vector3(0, 1.15 - r, 0.55),
    },
    bike: { seat: [...SPORT_BIKE.seat], grip: [...SPORT_BIKE.grip], peg: [...SPORT_BIKE.peg], powerW: powerKw * 1000, topSpeed: topSpeedKmh / 3.6 },
  };
}

export class Bike extends Vehicle {
  /** rad, + = to the left (+X) */
  private lean = 0;
  private yawRate = 0;
  private spin = 0;
  /** leans about the tyres' contact line (ground level, body frame); carries the visual and the rider */
  private tilt!: THREE.Group;
  private rider: THREE.Object3D | null = null;
  /** lying on its side after a crash: +1 on its left, −1 on its right, 0 upright (picked up when ridden again) */
  down = 0;
  /** the rider thrown off: flying from `from` to `to` (world) over `T` s, tumbling; its seat (tilt frame) to go back to */
  private flight: { t: number; T: number; from: THREE.Vector3; to: THREE.Vector3; seat: THREE.Vector3; seatQ: THREE.Quaternion; spin: THREE.Quaternion; q0: THREE.Quaternion } | null = null;

  constructor(scene: THREE.Scene, world: World, pos: THREE.Vector3, yaw: number, visual: CarVisual, spec: CarSpec, opts: VehicleOptions = {}) {
    super(scene, world, pos, yaw, visual, spec, { ...opts, legacyTyres: false });
    // upright: only the yaw is simulated, the lean is drawn
    this.body.setEnabledRotations(false, true, false, true);
    this.tilt = new THREE.Group();
    this.tilt.position.y = -spec.dims.rideHeight;
    this.group.add(this.tilt);
    this.attach(visual);
  }

  private attach(v: CarVisual): void {
    v.group.position.y = this.spec.dims.rideHeight;
    this.tilt.add(v.group);
  }

  setVisual(v: CarVisual): void {
    super.setVisual(v);
    if (this.tilt) this.attach(v);
  }

  /** The rider (a player avatar, shown while the bike is ridden): seated on the bike, hands on the grips. */
  setRider(root: THREE.Object3D): void {
    this.rider = root;
    root.traverse((o) => { o.castShadow = true; });
    root.visible = this.occupied;
    this.tilt.add(root);
    seatRider(root, this.spec.bike!, this.tilt);
  }

  /** Goes down in a crash, onto its left (`side` +1) or right (−1) side; it slides on and stops by itself. */
  fall(side: number): void {
    if (this.down) return;
    this.down = side >= 0 ? 1 : -1;
    this.yawRate += this.down * 1.2; // the slide turns it a little
  }

  /** The rider comes off: thrown from the seat to `to` (world, on the ground) in `seconds`, tumbling, then hidden
   *  (the player stands there). */
  throwRider(to: THREE.Vector3, seconds: number): void {
    const r = this.rider;
    if (!r || this.flight) return;
    const seat = r.position.clone(), seatQ = r.quaternion.clone();
    this.group.parent?.attach(r); // keeps where it is, now in the world
    const from = r.position.clone();
    // forward over the bars: a turn about the axis across the throw, and a little roll
    const dir = to.clone().sub(from).setY(0);
    if (dir.lengthSq() < 1e-4) dir.set(0, 0, 1);
    const across = new THREE.Vector3(dir.z, 0, -dir.x).normalize();
    this.flight = { t: 0, T: seconds, from, to: to.clone(), seat, seatQ, spin: new THREE.Quaternion().setFromAxisAngle(across, 1), q0: r.quaternion.clone() };
    this.rider = r;
  }

  private flyRider(dt: number): void {
    const f = this.flight, r = this.rider;
    if (!f || !r) return;
    f.t += dt;
    const x = Math.min(f.t / f.T, 1);
    // a throw: up and over, landing at `to` (the root a little above the ground, the figure is seated)
    r.position.lerpVectors(f.from, f.to, x);
    r.position.y = THREE.MathUtils.lerp(f.from.y, f.to.y + 0.3, x) + 4 * 1.1 * x * (1 - x);
    const axis = new THREE.Vector3(f.spin.x, f.spin.y, f.spin.z).normalize();
    r.quaternion.setFromAxisAngle(axis, x * Math.PI * 1.6).multiply(f.q0);
    if (x < 1) return;
    // landed: back on the seat, hidden until the bike is ridden again
    this.tilt.add(r);
    r.position.copy(f.seat);
    r.quaternion.copy(f.seatQ);
    this.flight = null;
  }

  flipUpright(): void {
    super.flipUpright();
    this.down = 0;
    this.lean = 0;
    this.yawRate = 0;
  }

  /** Down: no rider input, the bike slides on its side to a stop. */
  private slide(dt: number): void {
    const b = this.body, lv = b.linvel(), tel = this.telemetry;
    const v = Math.hypot(lv.x, lv.z), k = v > 1e-3 ? Math.max(0, v - SLIDE * dt) / v : 0;
    b.setLinvel({ x: lv.x * k, y: lv.y, z: lv.z * k }, true);
    this.yawRate *= Math.exp(-1.5 * dt);
    b.setAngvel({ x: 0, y: this.yawRate, z: 0 }, true);
    this.lean += (this.down * DOWN_LEAN - this.lean) * (1 - Math.exp(-7 * dt));
    const r = b.rotation(), yaw = 2 * Math.atan2(r.y, r.w);
    tel.speed = (lv.x * Math.sin(yaw) + lv.z * Math.cos(yaw)) * k;
    tel.rpm += (this.spec.tuning.idleRpm - tel.rpm) * Math.min(1, dt * 4);
    tel.gear = 'N'; tel.throttle = 0; tel.brake = 0; tel.slip = v > 2 ? 0.5 : 0;
  }

  prePhysics(dt: number, input: DriveInput | null): void {
    const c = this.controller, b = this.body, tel = this.telemetry, bk = this.spec.bike!;
    // ridden again: picked up (the lean below eases it upright)
    if (this.down && this.occupied) this.down = 0;
    if (this.down) { c.updateVehicle(dt); this.slide(dt); return; }
    const inp = input ?? { throttle: 0, brake: 0, steer: 0, handbrake: true };
    c.updateVehicle(dt); // suspension only: the wheels have no friction (see Vehicle), the rest is done here
    let grounded = 0;
    for (let i = 0; i < 4; i++) if (c.wheelIsInContact(i)) grounded++;
    const onGround = grounded >= 2;

    const r = b.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    const yaw = 2 * Math.atan2(r.y, r.w); // the body only turns about Y
    const fx = Math.sin(yaw), fz = Math.cos(yaw);   // forward
    const sx = fz, sz = -fx;                        // left (+X of the bike)
    const lv = b.linvel();
    let vF = lv.x * fx + lv.z * fz, vS = lv.x * sx + lv.z * sz;
    const absV = Math.abs(vF);

    // ---- drive, brakes, reverse ----
    const m = this.spec.tuning.mass + RIDER;
    const reversing = vF < 0.8 && inp.brake > 0.05 && inp.throttle < 0.05;
    let a = 0;
    if (onGround) {
      if (reversing) a = vF > -REVERSE_SPEED ? -REVERSE_ACCEL * inp.brake : 0;
      else {
        if (inp.throttle > 0.02 && !this.engineDead && vF < bk.topSpeed) a += inp.throttle * Math.min(MAX_ACCEL, bk.powerW / (m * Math.max(vF, 1)));
        if (inp.brake > 0.02 && vF > 0) a -= inp.brake * MAX_BRAKE;
        if (inp.handbrake && vF > 0) a -= REAR_BRAKE;
        if (inp.throttle <= 0.02 && vF > 0) a -= 0.15 + (vF > 2 ? 0.6 : 0); // rolling resistance, engine braking
      }
      a -= (0.5 * RHO * CDA * vF * Math.abs(vF)) / m;
      const before = vF;
      vF += a * dt;
      // braking stops the bike, it does not reverse it
      if (!reversing && before > 0 && vF < 0) vF = 0;
      if (reversing && before < 0 && inp.brake <= 0.05) vF = Math.min(vF, 0);
      vS *= Math.exp(-SIDE_GRIP * dt);
    }

    // ---- steering: the bars' lock at low speed, the tyres' grip at full lean at speed ----
    const kinematic = Math.abs(vF) * Math.tan(LOCK) / (this.spec.dims.wheelZFront - this.spec.dims.wheelZRear);
    const yawMax = Math.min(kinematic, MAX_LAT / Math.max(absV, 0.1));
    const target = onGround ? -inp.steer * yawMax * Math.sign(vF) : this.yawRate;
    this.yawRate += (target - this.yawRate) * (1 - Math.exp(-TURN_IN * dt));

    b.setLinvel({ x: fx * vF + sx * vS, y: lv.y, z: fz * vF + sz * vS }, true);
    b.setAngvel({ x: 0, y: this.yawRate, z: 0 }, true);

    // ---- lean: what this turn needs, smoothed like the yaw ----
    const leanWant = THREE.MathUtils.clamp((vF * this.yawRate) / MAX_LAT, -1, 1) * MAX_LEAN;
    this.lean += (leanWant - this.lean) * (1 - Math.exp(-6 * dt));

    // ---- telemetry (HUD, engine sound): a six-speed box spread over the top speed ----
    const band = bk.topSpeed / 6.5;
    const gear = Math.min(6, Math.floor(absV / band) + 1);
    const frac = THREE.MathUtils.clamp((absV - (gear - 1) * band) / band, 0, 1);
    const idle = this.spec.tuning.idleRpm, red = this.spec.tuning.redline;
    const rpm = absV < 0.5 ? idle + inp.throttle * (red - idle) * 0.4 : idle + (red - idle) * (gear === 1 ? frac : 0.45 + 0.55 * frac);
    tel.speed = vF;
    tel.rpm += (rpm - tel.rpm) * Math.min(1, dt * 12);
    tel.gear = vF < -0.3 || reversing ? 'R' : absV < 0.3 && inp.throttle < 0.05 ? 'N' : gear;
    tel.throttle = reversing ? inp.brake : inp.throttle;
    tel.brake = reversing ? 0 : inp.brake;
    tel.slip = onGround && inp.brake > 0.8 && absV > 8 ? 0.4 : 0;
    tel.grounded = onGround;
  }

  sync(dt: number): void {
    if (!this.tilt) return; // the base constructor syncs once before this class has set up
    const t = this.body.translation(), r = this.body.rotation();
    this.group.position.set(t.x, t.y, t.z);
    this.group.quaternion.set(r.x, r.y, r.z, r.w);
    this.tilt.rotation.z = -this.lean; // about +Z, a positive angle tips the top to −X: lean left = −angle
    this.spin += (this.telemetry.speed / this.spec.dims.wheelRadius) * dt;
    for (const i of [0, 2]) {
      const w = this.visual.wheels[i]?.children[0];
      if (w) w.quaternion.copy(w.userData.base as THREE.Quaternion ?? w.quaternion).multiply(_q.setFromAxisAngle(_x, this.spin));
    }
    this.flyRider(dt);
    if (this.rider) this.rider.visible = this.occupied || !!this.flight;
    const tel = this.telemetry;
    this.visual.setLights(this.occupied ? tel.brake : 0, this.occupied, tel.gear === 'R');
  }

  /** Get off on the left, next to the bike. */
  exitPoint(out: THREE.Vector3): THREE.Vector3 {
    const r = this.body.rotation(), t = this.body.translation();
    return out.set(1.0, 0, -0.2).applyQuaternion(_q.set(r.x, r.y, r.z, r.w)).add(new THREE.Vector3(t.x, t.y, t.z));
  }
}

/**
 * The visual of a motorbike model with the nodes 'Body', 'WheelF' and 'WheelR' (each wheel's origin at its centre,
 * tools/build-motorbike.mjs). Body frame like the cars' (ground at −rideHeight); the wheels spin in Bike.sync.
 */
export function buildBikeVisual(gltf: GLTF, spec: CarSpec): CarVisual {
  const group = new THREE.Group();
  const model = gltf.scene.clone(true);
  model.position.y = -spec.dims.rideHeight;
  model.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  group.add(model);
  const pivot = (name: string) => {
    const p = new THREE.Object3D();
    const n = model.getObjectByName(name);
    if (n) {
      n.parent!.add(p);
      p.position.copy(n.position);
      n.position.set(0, 0, 0);
      n.userData.base = n.quaternion.clone();
      p.add(n);
    } else p.add(new THREE.Object3D());
    return p;
  };
  const front = pivot('WheelF'), rear = pivot('WheelR');
  const none = () => { const p = new THREE.Object3D(); p.add(new THREE.Object3D()); return p; };
  // head lamp and tail / brake lamp: glow decals where the car file puts them (car/lamps.ts), like the cars'. The body
  // in the model's own frame first (the file stores it compressed, its scale in the node)
  const lights = new LightSet();
  const body = model.getObjectByName('Body') as THREE.Mesh | undefined;
  if (body?.isMesh) body.userData.dentable = true; // damage/dent.ts may dent it (it makes a plain copy first)
  if (spec.lamps && body?.isMesh) {
    model.updateMatrixWorld(true);
    const toModel = new THREE.Matrix4().copy(model.matrixWorld).invert().multiply(body.matrixWorld);
    lights.add(buildLamps(toFloat32(body.geometry).applyMatrix4(toModel), spec.lamps, lights.headGlow, lights.rearGlow), model);
  }
  return lights.bind({
    group,
    wheels: [front, none(), rear, none()],
    steering: null,
    setLights: (b: number, h: boolean, r: boolean) => lights.set(b, h, r),
    dashboard: null,
    dispose: () => {},
  });
}
