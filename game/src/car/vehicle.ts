import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import type { CarVisual } from './carModel';
import { DEFAULT_CAR, curveTorque, torqueAt, type CarSpec, type EscMode } from './carSpec';
import { TyreModel } from './tyres';
import { fitPlaceholder } from './placeholderFit';

/** Driving input for one physics step. */
export interface DriveInput {
  throttle: number; // 0..1
  brake: number;    // 0..1 (reverse when (almost) stopped)
  steer: number;    // -1 left .. +1 right
  handbrake: boolean;
}

/** Kept for existing imports: the default car's tuning. Per-car values live in `CarSpec` (carSpec.ts). */
export const TUNING = DEFAULT_CAR.tuning;

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qs = new THREE.Quaternion();
/** s from straight to full lock on a key press at low speed */
const KEY_LOCK_TIME = 0.25;
/** share of the speed a drift scrubs off that it keeps (fun demo, not realism) */
const DRIFT_KEEP = 0.6;
/** rad/s the drift's path swings toward the car's nose */
const DRIFT_ALIGN = 1.0;
const _up = new THREE.Vector3(0, 1, 0);
const _x = new THREE.Vector3(1, 0, 0);

/** Telemetry for HUD, dashboard and audio. */
export interface Telemetry {
  speed: number;       // signed forward m/s
  rpm: number;
  gear: number | 'R' | 'N';
  throttle: number;
  brake: number;
  slip: number;        // 0..1 tyre squeal amount
  grounded: boolean;
  /** driver-aid lamps (new tyre model only): true while ABS / ASR / ESC intervene */
  abs?: boolean; asr?: boolean; esc?: boolean;
  /** body slip angle, rad (new tyre model only) */
  beta?: number;
}

export interface VehicleOptions {
  /** override the spec's ESC/ASR mode */
  esc?: EscMode;
  /** use Rapier's built-in wheel friction (the pre-handling model) instead of car/tyres.ts */
  legacyTyres?: boolean;
}

export class Vehicle {
  readonly body: RAPIER.RigidBody;
  readonly controller: RAPIER.DynamicRayCastVehicleController;
  readonly group = new THREE.Group();
  visual: CarVisual;
  private steerAngle = 0;
  /** 0–1: how far the steering lock is measured from the front axle's travel (a slide) instead of the body, see steerNew. */
  private slideSteer = 0;
  private upsideDownTime = 0;
  /** last sub-step's velocity, and the direction + seconds left of an impact whose rebound is being absorbed */
  private prevVel = new THREE.Vector3();
  private prevSpeed = 0;
  private impactN = new THREE.Vector3();
  private impactT = 0;
  private gearIdx = 0;          // index into gears, -1 = reverse
  private shiftTimer = 0;
  private wheelSpin = [0, 0, 0, 0];
  occupied = false;
  /** total loss (damage/totalLoss.ts): the engine gives no drive; brakes, steering and the rest work as before */
  engineDead = false;
  /** null on the legacy path */
  readonly tyres: TyreModel | null;
  readonly telemetry: Telemetry = { speed: 0, rpm: 0, gear: 'N', throttle: 0, brake: 0, slip: 0, grounded: true };
  get speed(): number { return this.telemetry.speed; }

  constructor(scene: THREE.Scene, private readonly world: RAPIER.World, pos: THREE.Vector3, yaw: number, visual: CarVisual, readonly spec: CarSpec = DEFAULT_CAR, opts: VehicleOptions = {}) {
    this.telemetry.rpm = spec.tuning.idleRpm;
    this.tyres = opts.legacyTyres ? null : new TyreModel(spec, opts.esc);
    const q = new THREE.Quaternion().setFromAxisAngle(_up, yaw);
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(pos.x, pos.y + this.spec.dims.rideHeight, pos.z)
        .setRotation(q)
        // legacy: damping stood in for drag and tyre yaw damping. New model: aero drag and the tyres do it
        .setLinearDamping(this.tyres ? 0 : 0.02)
        .setAngularDamping(this.tyres ? 0.1 : 0.4)
        .setCanSleep(false)
        .setCcdEnabled(true), // 12 m/s = 20 cm per step: without CCD the bumper tunnels over 50 cm cones
    );
    const m = this.spec.tuning.mass;
    // moments of inertia of a solid box; the real body size when the spec has one (catalog cars on the sedan model)
    const size = this.spec.handling.chassis.size;
    const w = size ? size.width : this.spec.dims.halfWidth * 2, h = size ? size.height * 0.82 : 1.1, l = size ? size.length : this.spec.dims.halfLength * 2;
    // collider heights: the sedan's, or the spec-sheet car's scaled ones (car/carCatalog.ts)
    const bd = this.spec.dims.body ?? { lowY: -0.12, lowHalfH: 0.27, cabY: 0.35, cabHalfH: 0.2, cabHalfL: 1.15, cabZ: -0.05 };
    // centre of mass along the car: the new tyre model splits the static load by `weightFront`, so the body's
    // centre of mass must sit at that split too (a = (1 − wf)·L behind the front axle). A centre of mass
    // midway between the axles with a 61:39 load split asked the lightly loaded rears for half the
    // cornering force: they let go first and the economy sedan spun on a full steering press.
    // Legacy (?tyre=legacy) keeps the position it was tuned on.
    const wf = this.spec.handling.chassis.weightFront;
    const comZ = this.tyres ? this.spec.dims.wheelZRear + wf * (this.spec.dims.wheelZFront - this.spec.dims.wheelZRear) : 0.05;
    // lower body box carries all the mass
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(this.spec.dims.halfWidth - 0.04, bd.lowHalfH, this.spec.dims.halfLength - 0.05)
        .setTranslation(0, bd.lowY, this.spec.dims.centerZ)
        .setFriction(0.35)
        .setRestitution(0.05)
        .setMassProperties(m, { x: 0, y: this.spec.tuning.comHeight - bd.lowY, z: comZ - this.spec.dims.centerZ },
          { x: (m / 12) * (h * h + l * l), y: (m / 12) * (w * w + l * l), z: (m / 12) * (w * w + h * h) }, { x: 0, y: 0, z: 0, w: 1 }),
      this.body,
    );
    // greenhouse (massless)
    world.createCollider(RAPIER.ColliderDesc.cuboid(this.spec.dims.halfWidth - 0.2, bd.cabHalfH, bd.cabHalfL).setTranslation(0, bd.cabY, bd.cabZ).setMass(0).setFriction(0.3), this.body);

    this.controller = world.createVehicleController(this.body);
    this.controller.indexUpAxis = 1;
    this.controller.setIndexForwardAxis = 2;
    const positions: [number, number][] = [
      [this.spec.dims.wheelX, this.spec.dims.wheelZFront], [-this.spec.dims.wheelX, this.spec.dims.wheelZFront],
      [this.spec.dims.wheelX, this.spec.dims.wheelZRear], [-this.spec.dims.wheelX, this.spec.dims.wheelZRear],
    ];
    positions.forEach(([x, z], i) => {
      this.controller.addWheel({ x, y: this.spec.tuning.connectionY, z }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, this.spec.tuning.suspRest, this.spec.dims.wheelRadius);
      // springs and dampers per axle in proportion to the static load, so both axles settle by the same
      // amount (no nose-down stance) and keep the same ride frequency. Legacy: equal on all four
      const k = this.tyres ? 2 * (i < 2 ? wf : 1 - wf) : 1;
      this.controller.setWheelSuspensionStiffness(i, this.spec.tuning.suspStiffness * k);
      this.controller.setWheelSuspensionCompression(i, this.spec.tuning.suspCompression * k);
      this.controller.setWheelSuspensionRelaxation(i, this.spec.tuning.suspRelaxation * k);
      this.controller.setWheelMaxSuspensionTravel(i, this.spec.tuning.maxTravel);
      this.controller.setWheelMaxSuspensionForce(i, 200000);
      // new model: Rapier only does suspension and contacts, car/tyres.ts applies every tyre force
      this.controller.setWheelFrictionSlip(i, this.tyres ? 0 : i < 2 ? this.spec.tyreGrip.front : this.spec.tyreGrip.rear);
      this.controller.setWheelSideFrictionStiffness(i, this.tyres ? 0 : this.spec.tuning.sideFrictionStiffness);
    });

    this.visual = visual;
    fitPlaceholder(visual, this.spec);
    this.group.add(visual.group);
    scene.add(this.group);
    this.sync(0);
  }

  /** Swap hi/lo detail visuals (only the driven car carries the full hero model). */
  setVisual(v: CarVisual): void {
    this.visual.group.removeFromParent();
    this.visual = v;
    fitPlaceholder(v, this.spec);
    this.group.add(v.group);
  }

  /** Call once per physics sub-step, before world.step(). */
  prePhysics(dt: number, input: DriveInput | null): void {
    const c = this.controller;
    const inp = input ?? { throttle: 0, brake: 0, steer: 0, handbrake: true };
    const v = c.currentVehicleSpeed();
    const absV = Math.abs(v);
    const tel = this.telemetry;
    this.absorbRebound(dt);
    this.keepDriftSpeed(inp, dt);

    // ---- steering: speed-sensitive lock, rate-limited like a real rack ----
    if (this.tyres) this.steerNew(dt, inp.steer, absV, inp.handbrake);
    else {
      const lock = this.spec.tuning.steerLock / (1 + absV * this.spec.tuning.steerSpeedFalloff);
      const target = -inp.steer * lock;
      const rate = (inp.steer === 0 ? this.spec.tuning.steerReturn : this.spec.tuning.steerRate) * dt;
      this.steerAngle += THREE.MathUtils.clamp(target - this.steerAngle, -rate, rate);
    }
    c.setWheelSteering(0, this.steerAngle);
    c.setWheelSteering(1, this.steerAngle);

    // ---- automatic gearbox ----
    const wheelRpm = (absV / (2 * Math.PI * this.spec.dims.wheelRadius)) * 60;
    const wantReverse = inp.brake > 0.05 && v < 0.8 && inp.throttle < 0.05;
    if (wantReverse && this.gearIdx !== -1 && absV < 0.8) this.gearIdx = -1;
    if (!wantReverse && this.gearIdx === -1 && (inp.throttle > 0.05 || v > 0.5)) this.gearIdx = 0;
    const ratio = this.gearIdx === -1 ? this.spec.tuning.reverseRatio : this.spec.tuning.gears[this.gearIdx];
    let rpm = Math.max(this.spec.tuning.idleRpm, wheelRpm * ratio * this.spec.tuning.finalDrive);
    if (this.shiftTimer > 0) this.shiftTimer -= dt;
    else if (this.gearIdx >= 0) {
      if (rpm > this.spec.tuning.shiftUpRpm && this.gearIdx < this.spec.tuning.gears.length - 1) { this.gearIdx++; this.shiftTimer = this.spec.tuning.shiftTime; }
      else if (rpm < this.spec.tuning.shiftDownRpm && this.gearIdx > 0) { this.gearIdx--; this.shiftTimer = this.spec.tuning.shiftTime * 0.6; }
    }
    // launch: let the clutch slip so revs rise from standstill
    const launchRpm = 1400 + inp.throttle * 2200;
    if (this.gearIdx <= 0 && rpm < launchRpm && (inp.throttle > 0.05 || wantReverse)) rpm = THREE.MathUtils.lerp(rpm, launchRpm, 0.7);
    rpm = Math.min(rpm, this.spec.tuning.redline);

    // ---- engine / brakes ----
    let drive = 0;
    let brakeF = 0;
    const pedal = this.gearIdx === -1 ? inp.brake : inp.throttle;
    if (!this.engineDead && this.shiftTimer <= 0 && pedal > 0.02 && absV < this.spec.tuning.maxSpeed && rpm < this.spec.tuning.redline - 50) {
      const torque = this.tyres ? curveTorque(this.spec.handling.torqueCurve, rpm) : torqueAt(this.spec.tuning, rpm);
      drive = (torque * ratio * this.spec.tuning.finalDrive * this.spec.tuning.drivetrainEff / this.spec.dims.wheelRadius) * pedal;
      if (this.gearIdx === -1) drive = -drive * 0.6;
    }
    if (this.gearIdx >= 0 && inp.brake > 0.02) brakeF = this.spec.tuning.brakeForce * inp.brake;
    if (this.gearIdx === -1 && inp.throttle > 0.02) brakeF = this.spec.tuning.brakeForce * inp.throttle;
    // off the gas the engine drags the car in gear (fuel cut): already strong at low revs, more near the redline.
    // Below walking pace the converter slips and only the tyres' rolling resistance is left
    const engineDrag = this.spec.tuning.engineBrake * (0.8 + rpm / this.spec.tuning.redline) * THREE.MathUtils.smoothstep(absV, 1, 4);
    const coast = pedal <= 0.02 ? engineDrag + this.spec.tuning.rollingResistance : this.spec.tuning.rollingResistance;
    if (this.tyres) {
      for (let i = 0; i < 4; i++) { c.setWheelEngineForce(i, 0); c.setWheelBrake(i, 0); }
      c.updateVehicle(dt);
      // service brakes and drive never fight: braking cuts the drive, like the legacy path
      this.tyres.apply(c, this.body, dt, {
        steer: this.steerAngle,
        drive: brakeF > 0 || inp.handbrake ? 0 : drive,
        brake: brakeF,
        handbrake: inp.handbrake ? this.spec.handling.handbrakeForce : 0,
        coast: drive === 0 ? coast : this.spec.tuning.rollingResistance,
        brakeBiasFront: this.spec.tuning.brakeBiasFront,
      });
    } else {
    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      const share = front ? this.spec.tuning.frontDriveShare / 2 : (1 - this.spec.tuning.frontDriveShare) / 2;
      const bias = front ? this.spec.tuning.brakeBiasFront / 2 : (1 - this.spec.tuning.brakeBiasFront) / 2;
      const braking = brakeF > 0;
      c.setWheelEngineForce(i, braking ? 0 : drive * share);
      // Rapier's brake value is an impulse cap per step → force × dt
      c.setWheelBrake(i, braking ? brakeF * bias * dt : drive === 0 ? (coast / 4) * dt : 0);
    }
    const rearSlip = inp.handbrake ? this.spec.tyreGrip.rearDrift : this.spec.tyreGrip.rear;
    c.setWheelFrictionSlip(2, rearSlip);
    c.setWheelFrictionSlip(3, rearSlip);
    if (inp.handbrake) {
      c.setWheelEngineForce(2, 0); c.setWheelEngineForce(3, 0);
      c.setWheelBrake(2, (this.spec.tuning.handbrakeForce / 2) * dt); c.setWheelBrake(3, (this.spec.tuning.handbrakeForce / 2) * dt);
    }

    c.updateVehicle(dt);
    }

    // ---- body: roll/pitch spring + damping, light downforce ----
    let grounded = 0;
    for (let i = 0; i < 4; i++) if (c.wheelIsInContact(i)) grounded++;
    const r = this.body.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    const up = _v.set(0, 1, 0).applyQuaternion(_q);
    const gain = (grounded >= 2 ? 1 : 0.4) * this.spec.tuning.mass * dt;
    const av = this.body.angvel();
    this.body.applyTorqueImpulse({
      x: (this.spec.tuning.rollStiffness * -up.z - this.spec.tuning.rollDamping * av.x) * gain,
      y: 0,
      z: (this.spec.tuning.rollStiffness * up.x - this.spec.tuning.rollDamping * av.z) * gain,
    }, true);
    if (grounded >= 2) {
      const df = this.spec.tuning.downforce * absV * absV * dt;
      this.body.applyImpulse({ x: -up.x * df, y: -up.y * df, z: -up.z * df }, true);
    }

    // ---- telemetry ----
    const lv = this.body.linvel();
    _w.set(lv.x, lv.y, lv.z).applyQuaternion(_qs.copy(_q).invert());
    const lateral = Math.abs(_w.x), forward = Math.abs(_w.z);
    const slipAngle = Math.atan2(lateral, Math.max(forward, 1));
    let slip = THREE.MathUtils.clamp((slipAngle - 0.06) * 5, 0, 1) * THREE.MathUtils.clamp((absV - 3) / 6, 0, 1);
    if (brakeF > this.spec.tuning.brakeForce * 0.75 && absV > 6) slip = Math.max(slip, 0.5);
    if (inp.handbrake && absV > 5) slip = Math.max(slip, 0.7);
    if (this.gearIdx === 0 && inp.throttle > 0.9 && absV < 6 && drive > 9000) slip = Math.max(slip, 0.35); // launch chirp
    tel.speed = v;
    tel.rpm += (rpm - tel.rpm) * Math.min(1, dt * 12);
    tel.gear = this.gearIdx === -1 ? 'R' : absV < 0.3 && inp.throttle < 0.05 ? 'N' : this.gearIdx + 1;
    tel.throttle = pedal;
    tel.brake = this.gearIdx === -1 ? inp.throttle : inp.brake;
    if (this.tyres) {
      slip = this.tyres.slip;
      tel.abs = this.tyres.lamp.abs > 0; tel.asr = this.tyres.lamp.asr > 0; tel.esc = this.tyres.lamp.esc > 0;
      tel.beta = this.tyres.beta;
    }
    tel.slip = grounded >= 2 ? slip : 0;
    tel.grounded = grounded >= 2;

    // ---- auto-recover when flipped ----
    this.upsideDownTime = up.y < 0.3 && absV < 2 ? this.upsideDownTime + dt : 0;
    if (this.upsideDownTime > 2.5) this.flipUpright();
  }

  /**
   * Steering for the new tyre model. Keyboard and touch are on/off, so a key press asks for a
   * road-wheel angle, not a wheel position:
   *  - Lock: the static lock, or at speed the angle whose steady-state turn just reaches
   *    `limitG` lateral g plus the front tyres' peak slip angle (δ = L·a/v² + α_peak). A full key
   *    press therefore uses the tyres' grip but does not ask for more than they have. This is an
   *    input aid (like speed-dependent steering in console racing games); it adds no grip.
   *  - Rate: limited by the steering ratio and a fast hand (`handSpeedDeg`) at low speed, and by
   *    `rampTime` (press → full angle) at speed, so a tap gives a small, smooth correction.
   *  - Release: the wheel self-centres 1.5× faster (the tyres' aligning torque).
   */
  private steerNew(dt: number, steer: number, absV: number, handbrake: boolean): void {
    const st = this.spec.handling.steering;
    const L = this.spec.dims.wheelZFront - this.spec.dims.wheelZRear;
    const lockStatic = THREE.MathUtils.degToRad(st.lockDeg);
    const alphaPeak = THREE.MathUtils.degToRad(this.spec.handling.tyres.front.peakSlipDeg);
    const v2 = Math.max(absV * absV, 1);
    // the speed cap keeps the front tyres near their peak slip angle: lock past that only scrubs speed
    const lock = Math.min(lockStatic, (L * st.limitG * 9.81) / v2 + alphaPeak);
    // that slip angle is measured from where the front axle travels. Gripping, that is the body's heading;
    // in a slide (handbrake held or just released, or the rear axle beyond 10°) the axle travels sideways
    // and the driver can steer into the corner or counter-steer by the same slip angle from there
    const front = this.frontTravel(), rearSlip = Math.abs(front.rear);
    const slide = handbrake ? 1 : THREE.MathUtils.smoothstep(rearSlip, 0.17, 0.35);
    this.slideSteer = slide >= this.slideSteer ? slide : Math.max(slide, this.slideSteer - dt / 0.8);
    const centre = this.slideSteer * front.angle * THREE.MathUtils.smoothstep(absV, 3, 6);
    const target = THREE.MathUtils.clamp(-steer * lock + centre, -lockStatic, lockStatic);
    // a key can't turn a wheel "a bit faster": at city speeds the full lock must come quickly (≤ 0.25 s), or a
    // 90° corner is half over before the car turns. The hand-speed limit only slows it if that is quicker still.
    const hand = Math.max(THREE.MathUtils.degToRad(st.handSpeedDeg) / st.ratio, lockStatic / KEY_LOCK_TIME);
    let rate = Math.min(hand, Math.max(lock / st.rampTime, 0.05));
    if (steer === 0 || Math.sign(target) !== Math.sign(this.steerAngle)) rate *= 1.5;
    this.steerAngle += THREE.MathUtils.clamp(target - this.steerAngle, -rate * dt, rate * dt);
  }

  /**
   * A crash: the body box only has a tiny restitution, but Rapier pushes the overlapping boxes apart over the
   * next steps, which threw the car several metres back after a fast hit. A sudden velocity change (> 3 m/s in
   * one sub-step against the motion, an 18 g+ hit) starts a 0.6 s window in which the speed away from the obstacle is soaked up
   * (the crumple zone), down to a small bounce. Sliding along a wall keeps its speed.
   */
  /**
   * Fun over realism: a drift (handbrake just used, or throttle held while sliding past 12°) keeps most of its
   * speed. A real slide scrubs a lot; here DRIFT_KEEP of the speed lost to the sliding tyres is given back, and
   * once the lever is down the path swings round toward the nose at DRIFT_ALIGN rad/s (the rears biting back), so the car comes out of
   * the corner instead of sliding wide. The foot brake and crashes still slow the car as usual.
   */
  private keepDriftSpeed(inp: DriveInput, dt: number): void {
    const lv = this.body.linvel(), speed = Math.hypot(lv.x, lv.z), prev = this.prevSpeed;
    this.prevSpeed = speed;
    const t = this.tyres;
    if (!t || inp.brake > 0 || this.impactT > 0 || speed < 3) return;
    const slide = Math.abs(t.beta);
    if (slide < 0.1 || !(t.drifting || (inp.throttle > 0.3 && slide > 0.21))) return;
    const fwd = this.forward(_w);
    if (fwd.x * lv.x + fwd.z * lv.z <= 0) return; // going backwards or spun past 90°
    const k = speed < prev ? (speed + (prev - speed) * DRIFT_KEEP) / speed : 1;
    const d = Math.atan2(fwd.x, fwd.z) - Math.atan2(lv.x, lv.z);
    const al = inp.handbrake ? 0 : DRIFT_ALIGN * dt; // while the lever is up the car is meant to rotate freely
    const rot = THREE.MathUtils.clamp(Math.atan2(Math.sin(d), Math.cos(d)), -al, al);
    const c = Math.cos(rot) * k, sn = Math.sin(rot) * k; // rotate about +y: x' = x cos + z sin, z' = -x sin + z cos
    this.body.setLinvel({ x: lv.x * c + lv.z * sn, y: lv.y, z: -lv.x * sn + lv.z * c }, true);
    this.prevSpeed = speed * k;
  }

  private absorbRebound(dt: number): void {
    const lv = this.body.linvel();
    _w.set(lv.x - this.prevVel.x, 0, lv.z - this.prevVel.z);
    const against = _w.x * this.prevVel.x + _w.z * this.prevVel.z < 0; // it slowed the car (not a reset or a test placing it)
    this.prevVel.set(lv.x, lv.y, lv.z);
    if (_w.length() > 3 && against) { this.impactN.copy(_w).normalize(); this.impactT = 0.6; }
    if (this.impactT <= 0) return;
    this.impactT -= dt;
    const vn = lv.x * this.impactN.x + lv.z * this.impactN.z;
    if (vn <= 0.5) return;
    const cut = (vn - 0.5) * 0.5;
    this.body.setLinvel({ x: lv.x - this.impactN.x * cut, y: lv.y, z: lv.z - this.impactN.z * cut }, true);
    this.prevVel.set(lv.x - this.impactN.x * cut, lv.y, lv.z - this.impactN.z * cut);
  }

  /** Direction of travel of the front and rear axle centres relative to the body (rad, + = left, car frame +X left). */
  private frontTravel(): { angle: number; rear: number } {
    const r = this.body.rotation();
    _qs.set(r.x, r.y, r.z, r.w).invert();
    const lv = this.body.linvel(), av = this.body.angvel();
    const vb = _w.set(lv.x, lv.y, lv.z).applyQuaternion(_qs);
    const yawRate = _v.set(av.x, av.y, av.z).applyQuaternion(_qs).y;
    const d = this.spec.dims, com = this.body.localCom();
    const vz = Math.max(Math.abs(vb.z), 1);
    // ω × r for a yaw rate about +Y: a point at +Z gains +X velocity
    return {
      angle: Math.atan2(vb.x + yawRate * (d.wheelZFront - com.z), vz),
      rear: Math.atan2(vb.x + yawRate * (d.wheelZRear - com.z), vz),
    };
  }


  /** Copy physics state to the visual. */
  sync(dt: number): void {
    const t = this.body.translation(), r = this.body.rotation();
    this.group.position.set(t.x, t.y, t.z);
    this.group.quaternion.set(r.x, r.y, r.z, r.w);
    const c = this.controller;
    const vis = this.visual;
    for (let i = 0; i < 4; i++) {
      const cp = c.wheelChassisConnectionPointCs(i)!;
      const susp = c.wheelSuspensionLength(i) ?? this.spec.tuning.suspRest;
      const pivot = vis.wheels[i];
      pivot.position.set(cp.x, cp.y - susp, cp.z);
      pivot.quaternion.setFromAxisAngle(_up, c.wheelSteering(i) ?? 0);
      // integrate spin from ground speed (Rapier's wheelRotation is fine too, this is smoother)
      this.wheelSpin[i] += (this.telemetry.speed / this.spec.dims.wheelRadius) * dt;
      pivot.children[0].quaternion.setFromAxisAngle(_x, this.wheelSpin[i]);
    }
    if (vis.steering) {
      // ~14:1 steering ratio, rotate about the column (local Y of the steering node)
      vis.steering.node.quaternion.copy(vis.steering.base).multiply(_qs.setFromAxisAngle(_up, -this.steerAngle * (this.tyres ? this.spec.handling.steering.ratio : 14) * 0.5));
    }
    const tel = this.telemetry;
    vis.setLights(this.occupied ? tel.brake : 0, this.occupied, tel.gear === 'R');
    if (vis.dashboard && this.occupied) vis.dashboard.draw(Math.abs(tel.speed) * 3.6, tel.rpm, tel.gear);
  }

  flipUpright(): void {
    const t = this.body.translation();
    const fwd = this.forward(new THREE.Vector3());
    const yaw = Math.atan2(fwd.x, fwd.z);
    // stand on the ground under the car (not on top of the last reset: spamming R must not stack upward).
    // The ray starts a little above the car so a body sunk into a kerb or slope still finds the surface.
    const ray = new RAPIER.Ray({ x: t.x, y: t.y + 2, z: t.z }, { x: 0, y: -1, z: 0 });
    const hit = this.world.castRay(ray, 50, true, undefined, undefined, undefined, this.body, (c) => !c.isSensor());
    const ground = hit ? t.y + 2 - hit.timeOfImpact : t.y - this.spec.dims.rideHeight;
    this.body.setTranslation({ x: t.x, y: ground + this.spec.dims.rideHeight + 0.05, z: t.z }, true);
    const q = new THREE.Quaternion().setFromAxisAngle(_up, yaw);
    this.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.upsideDownTime = 0;
  }

  position(out: THREE.Vector3): THREE.Vector3 {
    const t = this.body.translation();
    return out.set(t.x, t.y, t.z);
  }

  forward(out: THREE.Vector3): THREE.Vector3 {
    const r = this.body.rotation();
    return out.set(0, 0, 1).applyQuaternion(_q.set(r.x, r.y, r.z, r.w));
  }

  velocity(out: THREE.Vector3): THREE.Vector3 {
    const v = this.body.linvel();
    return out.set(v.x, v.y, v.z);
  }

  /** Where the driver gets out (left side of the car). */
  exitPoint(out: THREE.Vector3): THREE.Vector3 {
    const r = this.body.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    const t = this.body.translation();
    return out.set(this.spec.dims.halfWidth + 0.9, 0, 0.2).applyQuaternion(_q).add(_v.set(t.x, t.y, t.z));
  }
}
