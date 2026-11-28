import * as THREE from 'three';
import type { RAPIER } from '../core/physics';
import type { CarSpec, EscMode, TyreSpec } from './carSpec';

/**
 * Tyre model for the ray-cast vehicle. Rapier keeps the suspension and the ground contacts; its
 * own wheel friction is switched off (frictionSlip 0) and this applies every tyre force itself:
 *
 *  - Lateral force: Pacejka "magic formula" of the slip angle, peak μ·Fz at `peakSlipDeg`,
 *    falling to ~80 % when fully sliding.
 *  - Longitudinal force: drive / brake / rolling resistance as forces, capped by μLong·Fz.
 *  - Combined slip: friction ellipse. Drive or brake force uses up lateral grip, which is the
 *    real cause of power oversteer (RWD) and of understeer when braking into a corner. A spinning
 *    or locked wheel keeps only a small lateral force.
 *  - Load: static weight distribution + longitudinal and lateral load transfer from the measured
 *    body acceleration (m·a·h / wheelbase, m·a·h / track, split front/rear by the roll-stiffness
 *    distribution), scaled by the total suspension force so crests and dips count.
 *  - Load sensitivity: μ drops as a tyre's load rises, so an axle that takes more of the lateral
 *    load transfer grips less in total. This (with the tyre sizes) is what makes one car
 *    understeer and another neutral; there is no yaw torque anywhere.
 *  - Differential: open (equal torque: the unloaded inner wheel limits the axle) or limited-slip
 *    (torque bias ratio).
 *  - Driver aids: ABS (caps brake force near the peak), ASR (caps drive force), ESC (brakes one
 *    wheel and cuts torque when the yaw rate / body slip leaves the driver's intent). Modes:
 *    'normal' (early), 'sport' (allows ~8° body slip and a little wheelspin), 'off' (ABS stays,
 *    as in real cars).
 *  - Below ~3 m/s the slip-angle formula is ill-conditioned (α = atan(vy/vx) jumps), so forces
 *    blend into a static-friction "stick" force that cancels the contact velocity within one step,
 *    capped by μ·Fz: a stopped or parked car neither creeps nor shivers.
 */

/** s after a handbrake release in which ESC stays gentle (the drift exit) */
const DRIFT_GRACE = 1.5;
const G = 9.81;
const MF_C = 1.4;                                   // shape factor: sliding force ≈ sin(1.4·π/2) = 81 % of peak
const MF_PEAK_X = Math.tan(Math.PI / (2 * MF_C));   // B·α at the peak
const SLIDE = 0.82;                                 // sliding / peak friction for locked wheels
const SPIN_LAT = 0.18;                              // lateral share a spinning or locked wheel keeps
const STICK_LO = 1.5, STICK_HI = 4.0;               // m/s: static-friction blend range

export interface TyreInput {
  steer: number;            // road-wheel angle, rad (front)
  drive: number;            // total drive force at the wheels, N (+ forward, − in reverse)
  brake: number;            // total service brake force, N
  handbrake: number;        // rear handbrake force, N (locks the rears at speed)
  coast: number;            // engine braking + rolling resistance, N (opposes motion)
  brakeBiasFront: number;
}

export interface WheelState { fz: number; slipAngle: number; long: number; locked: boolean; spinning: boolean }

const _q = new THREE.Quaternion(), _qi = new THREE.Quaternion();
const _f = new THREE.Vector3(), _l = new THREE.Vector3(), _n = new THREE.Vector3(), _p = new THREE.Vector3();
const _hold = [0, 0, 0, 0];
const _v = new THREE.Vector3(), _vb = new THREE.Vector3(), _a = new THREE.Vector3(), _up = new THREE.Vector3();

export class TyreModel {
  readonly wheels: WheelState[] = [0, 1, 2, 3].map(() => ({ fz: 0, slipAngle: 0, long: 0, locked: false, spinning: false }));
  /** seconds left on each warning lamp (for a HUD) */
  readonly lamp = { abs: 0, asr: 0, esc: 0 };
  /** 0..1 tyre noise amount */
  slip = 0;
  /** body slip angle (rad, + = sliding toward +x), yaw rate (rad/s), lateral / longitudinal accel (m/s²) */
  beta = 0; yawRate = 0; ay = 0; ax = 0;
  /** multiplies every μ (wet / snow from an environment; 1 = dry) */
  surfaceGrip = 1;
  escMode: EscMode;
  private prevV = new THREE.Vector3();
  private hasPrev = false;
  private readonly L: number;
  private readonly track: number;
  private readonly fz0: number;
  private readonly B: [number, number];
  private fyFront = 0; // last step's front axle lateral force (for compliance steer)
  /** seconds of drift grace left: full while the handbrake is held, then it runs out over DRIFT_GRACE s */
  private grace = 0;
  /** the handbrake is held or was let go less than DRIFT_GRACE s ago */
  get drifting(): boolean { return this.grace > 0; }

  constructor(private readonly spec: CarSpec, escMode?: EscMode) {
    this.escMode = escMode ?? spec.handling.escMode;
    this.L = spec.dims.wheelZFront - spec.dims.wheelZRear;
    this.track = spec.dims.wheelX * 2;
    this.fz0 = (spec.tuning.mass * G) / 4;
    const peak = (t: TyreSpec) => MF_PEAK_X / THREE.MathUtils.degToRad(t.peakSlipDeg);
    this.B = [peak(spec.handling.tyres.front), peak(spec.handling.tyres.rear)];
  }

  /** normalised magic formula, 0..1 (signed with α) */
  private mf(b: number, alpha: number): number { return Math.sin(MF_C * Math.atan(b * alpha)); }

  apply(c: RAPIER.DynamicRayCastVehicleController, body: RAPIER.RigidBody, dt: number, inp: TyreInput): void {
    const h = this.spec.handling, m = this.spec.tuning.mass;
    const r = body.rotation();
    _q.set(r.x, r.y, r.z, r.w); _qi.copy(_q).invert();
    const lv = body.linvel(), av = body.angvel();
    _v.set(lv.x, lv.y, lv.z);
    _up.set(0, 1, 0).applyQuaternion(_q);
    this.yawRate = av.x * _up.x + av.y * _up.y + av.z * _up.z;

    // ---- body acceleration (low-passed) → load transfer ----
    if (this.hasPrev) {
      _a.subVectors(_v, this.prevV).divideScalar(dt).applyQuaternion(_qi);
      const k = Math.min(1, dt / 0.07);
      this.ax += (_a.z - this.ax) * k;
      this.ay += (_a.x - this.ay) * k;
    }
    this.prevV.copy(_v); this.hasPrev = true;
    _vb.copy(_v).applyQuaternion(_qi);
    const vFwd = _vb.z, speed = Math.hypot(_vb.x, _vb.z);
    this.beta = speed > 3 ? Math.atan2(_vb.x, Math.abs(vFwd)) : 0;

    const ch = h.chassis, mg = m * G;
    const ax = THREE.MathUtils.clamp(this.ax, -1.5 * G, 1.5 * G), ay = THREE.MathUtils.clamp(this.ay, -1.5 * G, 1.5 * G);
    const longT = (m * ax * ch.cgHeight) / this.L / 2;                  // per wheel, front loses under acceleration
    const latT = (m * ay * ch.cgHeight) / this.track;                    // whole car
    let susp = 0, contacts = 0;
    for (let i = 0; i < 4; i++) if (c.wheelIsInContact(i)) { susp += c.wheelSuspensionForce(i) ?? 0; contacts++; }
    const vScale = contacts ? THREE.MathUtils.clamp(susp / mg, 0, 2.5) : 0;
    const fz = [0, 0, 0, 0];
    for (let i = 0; i < 4; i++) {
      if (!c.wheelIsInContact(i)) continue;
      const front = i < 2, left = i % 2 === 0; // wheel 0/2 at +x
      const stat = (front ? ch.weightFront : 1 - ch.weightFront) * mg / 2;
      const lat = latT * (front ? ch.rollDistFront : 1 - ch.rollDistFront);
      // accel toward +x (turning toward +x): the −x (outer) wheels gain load
      fz[i] = Math.max(0, stat + (front ? -longT : longT) + (left ? -lat : lat)) * vScale;
    }

    // ---- per-wheel capacity ----
    const tyre = (i: number) => (i < 2 ? h.tyres.front : h.tyres.rear);
    const mu = (i: number) => {
      const t = tyre(i), ls = 1 - h.tyres.loadSensitivity * (fz[i] / this.fz0 - 1);
      return { lat: t.mu * THREE.MathUtils.clamp(ls, 0.6, 1.15) * this.surfaceGrip, long: t.muLong * THREE.MathUtils.clamp(ls, 0.6, 1.15) * this.surfaceGrip };
    };
    const caps = [0, 1, 2, 3].map((i) => { const u = mu(i); return { x: u.long * fz[i], y: u.lat * fz[i] }; });

    // ---- ESC: yaw-rate and body-slip check against the driver's steering ----
    let torqueCut = 0;
    const escBrake = [0, 0, 0, 0];
    const absV = Math.abs(vFwd);
    // a pulled handbrake is the driver asking for the slide: ESC is off while it is held. After the release a
    // drift grace (g: 1 → 0 over DRIFT_GRACE s) keeps ESC at its sport thresholds and only gentle, so the car can
    // power out of the slide; the full intervention fades back in as the grace runs out
    const held = inp.handbrake > 0;
    this.grace = held ? DRIFT_GRACE : Math.max(0, this.grace - dt);
    const g = this.grace / DRIFT_GRACE;
    if (this.escMode !== 'off' && absV > 5 && !held) {
      const sport = this.escMode === 'sport' || g > 0;
      const vch = h.escCharSpeed;
      let rRef = (vFwd * inp.steer) / (this.L * (1 + (vFwd * vFwd) / (vch * vch)));
      const rMax = (0.9 * h.tyres.front.mu * this.surfaceGrip * G) / absV;
      rRef = THREE.MathUtils.clamp(rRef, -rMax, rMax);
      const r = this.yawRate * Math.sign(vFwd || 1);
      const betaThr = THREE.MathUtils.degToRad(sport ? 8 : 3);
      const rThr = sport ? 0.16 + 0.25 * Math.abs(rRef) : 0.05 + 0.12 * Math.abs(rRef);
      // oversteer: turning more than asked, or the body slides beyond the threshold
      const over = Math.max(
        Math.sign(r) === Math.sign(rRef) || Math.abs(rRef) < 0.02 ? Math.abs(r) - Math.abs(rRef) - rThr : -1,
        (Math.abs(this.beta) - betaThr) * 2.5,
      );
      if (over > 0) {
        const k = Math.min(1, over * (sport ? 2.5 : 4));
        const outerFront = r > 0 ? 1 : 0; // yaw toward +x → the −x front (index 1) is outside
        escBrake[outerFront] = k * THREE.MathUtils.lerp(0.8, 0.3, g) * caps[outerFront].x;
        torqueCut = Math.max(torqueCut, Math.min(THREE.MathUtils.lerp(0.9, 0.2, g), k * 1.2));
        this.lamp.esc = 0.4;
      } else if (!sport) {
        // understeer (normal mode only): turning clearly less than asked → brake the inner rear, cut torque
        const under = Math.abs(rRef) - Math.abs(r) - (0.08 + 0.2 * Math.abs(rRef));
        if (under > 0 && Math.abs(rRef) > 0.08) {
          const k = Math.min(1, under * 3);
          const innerRear = rRef > 0 ? 2 : 3;
          escBrake[innerRear] = k * 0.5 * caps[innerRear].x;
          torqueCut = Math.max(torqueCut, k * 0.6);
          this.lamp.esc = 0.4;
        }
      }
    }

    // ---- drive distribution: axle split, then the differential ----
    const drive = inp.drive * (1 - torqueCut);
    const dt0 = h.drivetrain;
    // low grip (snow): 0 on dry asphalt, 1 at grip 0.35. Rental-car ASR is tuned for the dry; on snow a rear-driven
    // car's rears break loose under throttle, a front-driven car scrabbles a little, AWD shares the torque over four
    // tyres and stays planted. Dry (surface undefined or 1) is unchanged
    const low = THREE.MathUtils.clamp((1 - (h.surface ?? 1)) / 0.65, 0, 1);
    const demand = [0, 0, 0, 0];
    const axle = (a: 0 | 2, total: number) => {
      if (total === 0) return;
      const i = a, j = a + 1, half = total / 2;
      const weak = caps[i].x <= caps[j].x ? i : j, strong = weak === i ? j : i;
      if (Math.abs(half) <= caps[weak].x || dt0.diff === 'open') { demand[i] = half; demand[j] = half; return; }
      // limited slip: up to `lsdBias` × the weak wheel's torque goes to the strong side
      const wShare = total / (1 + dt0.lsdBias);
      demand[weak] = wShare; demand[strong] = total - wShare;
    };
    axle(0, drive * dt0.frontShare);
    axle(2, drive * (1 - dt0.frontShare));
    // ASR caps each driven wheel's force (acts like a brake-based diff lock on an open diff)
    const asrK = this.escMode === 'off' || !this.spec.aids.asr ? Infinity : this.escMode === 'sport' || this.grace > 0 ? 1.08 : 0.9;
    const asrLow = low === 0 ? 0 : dt0.layout === 'RWD' ? 0.6 * low : dt0.layout === 'FWD' ? 0.2 * low : 0;
    for (let i = 0; i < 4; i++) {
      const lim = (asrK + asrLow) * caps[i].x;
      if (absV > 0.5 && Math.abs(demand[i]) > lim) { demand[i] = Math.sign(demand[i]) * lim; this.lamp.asr = 0.4; }
    }
    // open diff: the axle can only transmit what its weaker wheel holds (equal torque), the rest spins it up
    if (dt0.diff === 'open') for (const a of [0, 2]) {
      const i = a, j = a + 1, lim = Math.min(Math.abs(demand[i]), Math.abs(demand[j]), Math.min(caps[i].x, caps[j].x));
      if (Math.abs(demand[i]) > caps[i].x || Math.abs(demand[j]) > caps[j].x) {
        // the weak wheel spins (demand stays above its cap); the other gets the same (limited) force
        const weak = caps[i].x <= caps[j].x ? i : j, strong = weak === i ? j : i;
        demand[strong] = Math.sign(demand[strong]) * lim;
      }
    }

    // ---- per wheel: forces at the contact patch ----
    const fzSum = fz[0] + fz[1] + fz[2] + fz[3];
    // slope hold: the car's whole downhill load is shared by the wheels that can brake, in proportion to the
    // force each can resist (handbrake = rears only, foot brake by load). Per-wheel weight shares alone would
    // leave the free-rolling fronts' share unheld, and a parked car would creep downhill
    const brakeShare = (i: number) => (fzSum > 0 && this.spec.aids.abs ? fz[i] / fzSum : (i < 2 ? inp.brakeBiasFront : 1 - inp.brakeBiasFront) / 2);
    let holdSum = 0;
    for (let i = 0; i < 4; i++) {
      _hold[i] = fz[i] > 0 ? inp.brake * brakeShare(i) + escBrake[i] + (i < 2 ? 0 : inp.handbrake / 2) + inp.coast / 4 : 0;
      holdSum += _hold[i];
    }
    const downhill = fzSum * _f.set(0, 0, 1).applyQuaternion(_q).y; // weight component along the car's axis
    let fyNew = 0;
    let slipMax = 0;
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      w.fz = fz[i]; w.locked = false; w.spinning = false; w.long = 0;
      if (!c.wheelIsInContact(i) || fz[i] <= 0) { w.slipAngle = 0; continue; }
      const front = i < 2;
      const p = c.wheelContactPoint(i)!, nn = c.wheelContactNormal(i)!;
      _n.set(nn.x, nn.y, nn.z);
      // compliance steer: the front wheels toe out a little under their own cornering force
      const comp = THREE.MathUtils.degToRad(h.chassis.complianceSteerDeg) * this.fyFront / (ch.weightFront * mg);
      const d = front ? inp.steer - comp : 0;
      _f.set(Math.sin(d), 0, Math.cos(d)).applyQuaternion(_q);
      _f.addScaledVector(_n, -_f.dot(_n)).normalize();
      _l.crossVectors(_n, _f).normalize(); // lateral axis (+x side of the wheel)
      const pv = body.velocityAtPoint(p);
      const vx = pv.x * _f.x + pv.y * _f.y + pv.z * _f.z;
      const vy = pv.x * _l.x + pv.y * _l.y + pv.z * _l.z;
      const cap = caps[i];
      const mEff = (0.5 * fz[i]) / G;                       // share of the car's inertia this wheel can stop per step
      const stickW = THREE.MathUtils.smoothstep(Math.hypot(vx, vy), STICK_LO, STICK_HI); // 0 = static friction

      // longitudinal demand: drive, brakes (oppose motion, never reverse it), rolling / engine drag
      // EBD (electronic brake-force distribution, standard with ABS): service brake shared by wheel load,
      // so the rears get less under heavy braking. Without ABS: the fixed hydraulic front bias
      const share = brakeShare(i);
      let brake = inp.brake * share + escBrake[i] + (front ? 0 : inp.handbrake / 2);
      const coast = inp.coast / 4;
      // ABS: keep the service brake below the lock point (not the handbrake: that is meant to lock)
      const absCap = Math.max(0, 0.95 * cap.x - coast); // ABS holds the wheel near the peak
      const handbrakeOnly = !front && inp.handbrake > 0;
      if (Math.abs(vx) > 2 && brake > absCap && !handbrakeOnly) { brake = absCap; this.lamp.abs = 0.3; }
      // force that stops the wheel's ground speed this step and holds this wheel's share of the
      // weight against the slope (static friction: a braked car on a hill does not creep)
      const mW = fz[i] / G;
      const hold = holdSum > 0 ? (downhill * _hold[i]) / holdSum : mW * G * _f.y;
      const stop = (vx * mEff * 2) / dt - hold;
      const resist = -THREE.MathUtils.clamp(stop, -(brake + coast), brake + coast);
      let fx = demand[i] + resist;
      const lockDemand = brake + coast > cap.x && Math.abs(vx) > 1;

      // lateral: magic formula blended into static friction at low speed
      const alpha = Math.atan2(vy, Math.max(Math.abs(vx), 1));
      w.slipAngle = alpha;
      // peak slip angle grows with load (cornering stiffness is sublinear in load)
      const bW = this.B[front ? 0 : 1] / Math.pow(THREE.MathUtils.clamp(fz[i] / this.fz0, 0.3, 2.5), h.tyres.stiffnessLoadExp);
      const fyMf = -cap.y * this.mf(bW, alpha);
      const fyStick = THREE.MathUtils.clamp((-vy * mEff) / dt + mW * G * _l.y, -cap.y, cap.y);
      let fy = fyStick + (fyMf - fyStick) * stickW;

      if (lockDemand) {
        // locked wheel: sliding friction along the slip velocity, no steering force left
        const vs = Math.hypot(vx, vy) || 1;
        fx = (-SLIDE * cap.x * vx) / vs;
        fy = (-SLIDE * cap.y * vy) / vs;
        w.locked = true;
      } else {
        const u = cap.x > 0 ? Math.abs(fx) / cap.x : 0;
        if (u > 1) {
          // demand above the grip: the wheel spins. Traction falls toward sliding friction and the
          // lateral grip collapses (fully once rolling; at walking pace it is still a launch)
          const e = Math.min(1, (u - 1) / 0.5) * stickW;
          // a spinning tyre polishes snow: less drive left than on asphalt (dry: SLIDE)
          const slide = low === 0 ? SLIDE : THREE.MathUtils.lerp(SLIDE, 0.55, low);
          fx = Math.sign(fx) * cap.x * (1 - (1 - slide) * e);
          fy *= SPIN_LAT + (1 - SPIN_LAT) * (1 - stickW);
          w.spinning = stickW > 0.5;
        } else {
          // friction ellipse: longitudinal force uses up lateral grip
          const uc = Math.min(u, 1);
          fy *= Math.max(Math.sqrt(1 - uc * uc), SPIN_LAT);
        }
      }
      w.long = cap.x > 0 ? fx / cap.x : 0;
      if (front) fyNew += fy;
      // apply at the roll-centre height above the contact patch
      _p.set(p.x, p.y, p.z).addScaledVector(_n, h.chassis.rollCentre);
      body.applyImpulseAtPoint({ x: (_f.x * fx + _l.x * fy) * dt, y: (_f.y * fx + _l.y * fy) * dt, z: (_f.z * fx + _l.z * fy) * dt }, _p, true);

      const peak = MF_PEAK_X / bW;
      const s = w.locked || w.spinning ? 1 : THREE.MathUtils.clamp((Math.abs(alpha) / peak - 0.7) * 1.6, 0, 1);
      slipMax = Math.max(slipMax, s * stickW);
    }
    this.slip = slipMax;
    this.fyFront = fyNew;

    // ---- aerodynamic drag at the centre of mass ----
    const dragK = 0.5 * 1.2 * h.chassis.dragArea * speed;
    if (speed > 0.5) body.applyImpulse({ x: -lv.x * dragK * dt, y: -lv.y * dragK * dt, z: -lv.z * dragK * dt }, true);

    for (const k of ['abs', 'asr', 'esc'] as const) if (this.lamp[k] > 0) this.lamp[k] = Math.max(0, this.lamp[k] - dt);
  }
}
