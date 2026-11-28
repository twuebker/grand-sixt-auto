import * as THREE from 'three';

/**
 * Everything that defines one drivable car model, in one typed object. A second car later is just a
 * second spec (the product layer will pick one; there is no car selection yet).
 * Units: N, Nm, kg, m, s, rpm. Rapier suspension stiffness / damping are per unit chassis mass.
 */
export interface CarSpec {
  id: string;
  name: string;
  /** model URLs relative to the assets base: full-detail (driven / hero) and LOD (parked, traffic) */
  models: { hi: string; lo: string };
  /** measured from the glTF (model frame: +Z forward, +Y up, ground at y=0) */
  dims: {
    halfWidth: number;
    halfLength: number;
    centerZ: number;        // body box centre along Z
    height: number;
    wheelRadius: number;
    wheelX: number;
    wheelZFront: number;
    wheelZRear: number;
    wheelCenterY: number;   // model frame (ground = 0)
    rideHeight: number;     // physics body origin above ground
  };
  /** body + drivetrain + brakes + steering + suspension */
  tuning: {
    mass: number;
    comHeight: number;      // centre of mass relative to body origin
    gears: number[];
    reverseRatio: number;
    finalDrive: number;
    drivetrainEff: number;
    idleRpm: number;
    redline: number;
    shiftUpRpm: number;
    shiftDownRpm: number;
    shiftTime: number;
    peakTorque: number;     // Nm at torquePeakRpm
    torquePeakRpm: number;
    torqueFloor: number;    // the curve never drops below this fraction of peak
    torqueFalloff: number;  // fraction lost at torqueWidth rpm away from the peak
    torqueWidth: number;    // rpm
    frontDriveShare: number;
    brakeForce: number;
    brakeBiasFront: number;
    handbrakeForce: number;
    engineBrake: number;
    rollingResistance: number;
    steerLock: number;      // rad at standstill
    steerSpeedFalloff: number;
    steerRate: number;      // rad/s at the wheels
    steerReturn: number;
    sideFrictionStiffness: number;
    suspStiffness: number;
    suspCompression: number;
    suspRelaxation: number;
    suspRest: number;
    maxTravel: number;
    connectionY: number;
    rollStiffness: number;
    rollDamping: number;
    downforce: number;
    maxSpeed: number;       // m/s limiter
  };
  /** body colour override for this preset (hex); the base scene picks the colour otherwise */
  paint?: number;
  /** tyre friction slip (Rapier ray-cast vehicle). Only used by the legacy tyre path (?tyre=legacy). */
  tyreGrip: { front: number; rear: number; rearDrift: number };
  /**
   * Class parameters for the tyre model (car/tyres.ts). Real-world-style values; the model derives
   * everything (load transfer, grip, under/oversteer) from these, there is no per-car fudge.
   */
  handling: {
    drivetrain: { layout: 'FWD' | 'RWD' | 'AWD'; frontShare: number; diff: 'open' | 'lsd'; lsdBias: number };
    /** engine torque curve, [rpm, Nm], linear in between */
    torqueCurve: [number, number][];
    chassis: {
      weightFront: number;    // static front axle share of the weight
      cgHeight: number;       // m above the ground, for load transfer
      rollDistFront: number;  // share of the roll stiffness (anti-roll bars) on the front axle
      rollCentre: number;     // m: tyre forces act at this height above the contact patch
      dragArea: number;       // Cd·A, m²
      /** elastokinematic toe-out of the front wheels under cornering force (bushings, roll steer):
       *  deg of road-wheel angle lost per 1 g of front-axle lateral force. Designed into every road car
       *  for stability; larger on comfort-tuned cars */
      complianceSteerDeg: number;
    };
    tyres: {
      front: TyreSpec; rear: TyreSpec;
      loadSensitivity: number;   // grip coefficient lost per 100 % extra load
      /** cornering stiffness ∝ load^(1−x): a tyre's peak slip angle grows with load^x. Real tyres: ~0.3–0.6.
       *  This is why a nose-heavy car understeers with the same tyres front and rear */
      stiffnessLoadExp: number;
    };
    steering: {
      ratio: number;          // steering wheel : road wheel
      lockDeg: number;        // road-wheel lock at standstill
      /** digital input aid: at speed, a full key press asks for the angle that just reaches this lateral g (see tyres.ts) */
      limitG: number;
      rampTime: number;       // s, keyboard press → full angle (at speed)
      handSpeedDeg: number;   // steering-wheel deg/s (caps the rate at low speed)
    };
    /** rear brake force with the handbrake lever pulled hard, N (enough to lock the rears) */
    handbrakeForce: number;
    /** ESC/ASR default mode for this car: 'normal' intervenes early, 'sport' allows a small slip angle */
    escMode: EscMode;
    /** neutral-steer reference for the ESC yaw model: characteristic speed (m/s) */
    escCharSpeed: number;
  };
  /** driver aids. Data only for now; the logic comes later (car/assists.ts). */
  aids: { abs: boolean; asr: boolean; esc: boolean };
  /** headlight beam. Data only for now; today the lights are emissive materials, no light source. */
  headlights: { range: number; coneDeg: number; colorTempK: number };
  camera: {
    chase: { dist: number; height: number; lookUp: number };
    farChase: { dist: number; height: number; lookUp: number };
    cockpitEye: THREE.Vector3;  // body frame
    hoodEye: THREE.Vector3;     // body frame
  };
}

/** The test-drive car: the Sedan from Comrade1280's "Generic passenger car pack" (CC-BY 4.0, no badges; built by
 *  tools/build-car.mjs), tuned like a mid-size rental. Dimensions measured from the built model. */
export const DEFAULT_CAR: CarSpec = {
  id: 'sedan',
  name: 'Sedan',
  models: { hi: 'car/car_hi.glb', lo: 'car/car_lo.glb' },
  dims: {
    // body 1.94 m wide over the mirrors, 4.36 m long, 1.34 m tall; wheelbase 2.61 m, track 1.40 m, 205/55 R16-sized tyres
    halfWidth: 0.95, halfLength: 2.18, centerZ: -0.017, height: 1.34,
    wheelRadius: 0.305, wheelX: 0.70,
    wheelZFront: 1.304, wheelZRear: -1.311, wheelCenterY: 0.305,
    rideHeight: 0.62,
  },
  tuning: {
    mass: 1380,
    comHeight: -0.17,
    gears: [3.4, 2.15, 1.55, 1.2, 0.98, 0.8],
    reverseRatio: 3.2,
    finalDrive: 3.9,
    drivetrainEff: 0.86,
    idleRpm: 850,
    redline: 6800,
    shiftUpRpm: 5600,
    shiftDownRpm: 2000,
    shiftTime: 0.25,
    peakTorque: 220,         // rental-car feel: 0→50 km/h ≈ 3.0 s, 0→100 ≈ 9 s (was 360 Nm: 1.8 s / 4.9 s)
    torquePeakRpm: 4000,
    torqueFloor: 0.55,
    torqueFalloff: 0.4,
    torqueWidth: 3200,
    frontDriveShare: 0.35,
    brakeForce: 14200,
    brakeBiasFront: 0.62,
    handbrakeForce: 5200,
    engineBrake: 900,
    rollingResistance: 180,
    steerLock: 0.56,
    steerSpeedFalloff: 0.07,
    steerRate: 2.6,
    steerReturn: 4.0,
    sideFrictionStiffness: 1.0,
    suspStiffness: 26,
    suspCompression: 2.6,
    suspRelaxation: 3.4,
    suspRest: 0.365,         // body origin stays 0.62 m up with the smaller (0.305 m) wheels
    maxTravel: 0.22,
    connectionY: 0.0,
    rollStiffness: 5.0,
    rollDamping: 1.6,
    downforce: 0.35,
    maxSpeed: 61,
  },
  tyreGrip: { front: 1.75, rear: 1.7, rearDrift: 0.85 },
  // economy rental sedan: 1.5 l turbo 110 kW / 250 Nm, FWD, 61:39, 205/55 R16 touring tyres
  handling: {
    drivetrain: { layout: 'FWD', frontShare: 1, diff: 'open', lsdBias: 1 },
    torqueCurve: [[800, 130], [1500, 250], [4000, 250], [5500, 191], [6200, 165], [6800, 140]], // 110 kW at 5500
    chassis: { weightFront: 0.61, cgHeight: 0.55, rollDistFront: 0.62, rollCentre: 0.08, dragArea: 0.64, complianceSteerDeg: 1.6 },
    tyres: {
      front: { widthMm: 205, mu: 0.9, muLong: 1.15, peakSlipDeg: 7.5 },
      rear: { widthMm: 205, mu: 0.9, muLong: 1.15, peakSlipDeg: 7.5 },
      loadSensitivity: 0.14,
      stiffnessLoadExp: 0.5,
    },
    steering: { ratio: 15.5, lockDeg: 33, limitG: 0.95, rampTime: 0.26, handSpeedDeg: 720 },
    handbrakeForce: 8000,
    escMode: 'normal',
    escCharSpeed: 19,
  },
  aids: { abs: true, asr: true, esc: true },
  headlights: { range: 60, coneDeg: 40, colorTempK: 5500 },
  camera: {
    chase: { dist: 6.8, height: 2.1, lookUp: 1.0 },
    farChase: { dist: 10.5, height: 3.6, lookUp: 1.2 },
    cockpitEye: new THREE.Vector3(0.37, 1.14 - 0.62, -0.32), // driver's seat (left, +X), eye 1.14 m above the road
    hoodEye: new THREE.Vector3(0, 0.45, 1.25),
  },
};

export type EscMode = 'normal' | 'sport' | 'off';
export interface TyreSpec {
  widthMm: number;      // documentation / sanity, grip comes from the fields below
  mu: number;           // peak lateral friction coefficient (dry road, nominal load)
  muLong: number;       // peak longitudinal coefficient (braking / traction)
  peakSlipDeg: number;  // slip angle at peak lateral force (sport tyres peak earlier)
}

/** Interpolated torque (Nm) from a [rpm, Nm] table. */
export function curveTorque(curve: [number, number][], rpm: number): number {
  if (rpm <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    const [r1, t1] = curve[i];
    if (rpm <= r1) { const [r0, t0] = curve[i - 1]; return t0 + (t1 - t0) * (rpm - r0) / (r1 - r0); }
  }
  return curve[curve.length - 1][1];
}

/** Engine torque (Nm) at `rpm`: a bell around the peak, floored at `torqueFloor`. */
export function torqueAt(t: CarSpec['tuning'], rpm: number): number {
  const x = (rpm - t.torquePeakRpm) / t.torqueWidth;
  return t.peakTorque * Math.max(t.torqueFloor, 1 - t.torqueFalloff * x * x);
}

export const CAR_PRESETS: Record<string, CarSpec> = { economy: DEFAULT_CAR, sedan: DEFAULT_CAR };
