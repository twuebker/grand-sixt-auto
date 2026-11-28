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
  /** tyre friction slip (Rapier ray-cast vehicle) */
  tyreGrip: { front: number; rear: number; rearDrift: number };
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
  /** paint colours: the test-drive car first, then the parked cars. Without it main.ts uses its own palette. */
  paints?: number[];
  /** door logo of the rental fleet (drawn by src/product/livery.ts). Without it the car has no logo. */
  livery?: LiverySpec;
  /** the model has no cabin, only a one-sided shell: the hero car draws the shell double-sided, so the cockpit view
   *  sees its dark inside instead of looking through the body at the wheels */
  hollowCabin?: boolean;
  /** 'cabin' (default): the cockpit camera sits in the driver's seat and the car gets a steering wheel and an
   *  instrument cluster if its model has none. 'windscreen': a model with opaque windows and no interior; the
   *  cockpit camera sits just in front of the windscreen and nothing is added to the cabin. */
  driverView?: 'cabin' | 'windscreen';
}

/** A logo projected onto the body paint of both front doors. */
export interface LiverySpec {
  /** transparent texture relative to the assets base */
  texture: string;
  /** texture width / height */
  aspect: number;
  /** logo centre on the LEFT door (+X side), model frame (ground y = 0, origin at the wheelbase midpoint);
   *  mirrored for the right door. x is roughly the door surface. */
  center: [number, number, number];
  /** logo width along the car, m */
  width: number;
  /** how far the projector reaches across the side, m (default 0.5) */
  depth?: number;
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
  aids: { abs: true, asr: true, esc: true },
  headlights: { range: 60, coneDeg: 40, colorTempK: 5500 },
  camera: {
    chase: { dist: 6.8, height: 2.1, lookUp: 1.0 },
    farChase: { dist: 10.5, height: 3.6, lookUp: 1.2 },
    cockpitEye: new THREE.Vector3(0.37, 1.14 - 0.62, -0.32), // driver's seat (left, +X), eye 1.14 m above the road
    hoodEye: new THREE.Vector3(0, 0.45, 1.25),
  },
};

/** Dimensions + cockpit eye of the active car. A live object (setActiveCar updates it) for code that reads it often. */
export const CAR = { ...DEFAULT_CAR.dims, eye: DEFAULT_CAR.camera.cockpitEye };

/** The car of this session: the built-in sedan, unless main.ts sets the car from `?car=<id>` (src/car/carFile.ts)
 *  before the game is built. With no flag nothing changes. */
export let ACTIVE_CAR: CarSpec = DEFAULT_CAR;
export function setActiveCar(spec: CarSpec): void {
  ACTIVE_CAR = spec;
  Object.assign(CAR, spec.dims, { eye: spec.camera.cockpitEye });
}

/** Engine torque (Nm) at `rpm`: a bell around the peak, floored at `torqueFloor`. */
export function torqueAt(t: CarSpec['tuning'], rpm: number): number {
  const x = (rpm - t.torquePeakRpm) / t.torqueWidth;
  return t.peakTorque * Math.max(t.torqueFloor, 1 - t.torqueFalloff * x * x);
}
