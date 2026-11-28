import * as THREE from 'three';
import { DEFAULT_CAR, PREMIUM_CAR, type CarSpec } from './carSpec';

/**
 * Car catalog loader: turns a car file from public/cars/<id>.json (schema: public/cars/car.schema.json)
 * into a CarSpec, so `?car=<id>` drives that car.
 *
 * Everything physical comes from the spec-sheet numbers in `specs`. Nothing is tuned per car:
 *  - mass, inertia (real length / width / height), centre of gravity (height), frontal area (width × height)
 *  - torque curve from powerKw + torqueNm (turbo plateau, then power peak; diesel revs lower);
 *    electric cars get one gear, flat torque and then constant power
 *  - gear ratios from the number of gears and the top speed; drag from power vs top speed
 *  - driven wheels → torque split, static weight split; limited-slip diff on strong RWD/AWD cars
 *  - tyre grip from tyreWidthMm and the load per mm of tread
 *  - ABS / traction control / stability control from `aids` (ESC always starts in 'normal')
 * A few chassis settings (bushing compliance, steering ratio, anti-roll bars, damping) are class
 * choices a manufacturer makes, not spec-sheet numbers. They are interpolated between the two hand-tuned
 * references (DEFAULT_CAR = mid-size FWD rental, PREMIUM_CAR = RWD sport sedan) by power-to-weight.
 *
 * Geometry comes from the spec sheet too (see `geometry()`): wheelbase, track and tyre size set the wheel
 * positions and radius; length / width / height set the collider box, ride height and suspension length.
 * Until a car has its own 3D model the sedan model is stretched to that size (car/placeholderFit.ts), so
 * what you see is what collides. `tuning` in the JSON overrides any CarSpec.tuning field by name; a nested
 * `handling` object there is deep-merged into CarSpec.handling (expert use only).
 */

/** The JSON file, as described by car.schema.json (only the parts the game reads are typed). */
export interface CarJson {
  id: string;
  name: string;
  category: 'car' | 'van' | 'truck';
  class: string;
  model?: { hi: string; lo: string };
  paints?: string[];
  specs: {
    massKg: number; powerKw: number; torqueNm: number;
    drivetrain: 'fwd' | 'rwd' | 'awd'; gearbox: 'manual' | 'automatic'; gears: number;
    topSpeedKmh: number; zeroTo100s: number; tyreWidthMm: number;
    lengthMm: number; widthMm: number; heightMm: number;
    /** optional; missing ones fall back to a rule of thumb (see geometry()) */
    wheelbaseMm?: number; trackMm?: number; tyreSize?: string;
    aids: { abs: boolean; traction: boolean; stability: boolean };
  };
  product: { fuel: 'petrol' | 'diesel' | 'hybrid' | 'electric'; [k: string]: unknown };
  tuning?: Record<string, unknown>;
}

const G = 9.81;
const RPM = (2 * Math.PI) / 60; // rpm → rad/s
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const round = (x: number, d = 3) => Math.round(x * 10 ** d) / 10 ** d;

/** Height of the centre of gravity above the ground (m) from the roof height. Mid-size sedan 1.34 m → 0.55 m. */
export const cgFromHeight = (heightM: number) => clamp(0.15 + 0.3 * heightM, 0.45, 0.95);

/** Road-wheel lock of a long-wheelbase van (≥ 3.7 m wheelbase), see steering.lockDeg below. */
const LONG_WB_LOCK_DEG = 42;

/** "205/55 R16" or "215/65 R16C" → width mm, profile %, rim inches; null if malformed. */
export function parseTyreSize(t: string): { widthMm: number; profile: number; rimIn: number } | null {
  const m = /^(\d{3})\/(\d{2}) R(\d{2})C?$/.exec(t);
  return m ? { widthMm: +m[1], profile: +m[2], rimIn: +m[3] } : null;
}

/** Typical rim for a tyre width, used when a car file has no tyreSize. */
const typicalRim = (widthMm: number) => (widthMm < 195 ? 15 : widthMm < 225 ? 16 : widthMm < 245 ? 17 : 18);

/**
 * Wheel and body geometry (m) from the spec sheet. Missing optional fields fall back to rules of thumb:
 * wheelbase ≈ 0.6 × length, track ≈ 0.86 × width, tyre = tyreWidthMm with a 55 profile on a typical rim.
 * Wheel radius = rim × 25.4 / 2 + width × profile / 100 (mm).
 */
export function geometry(s: CarJson['specs']) {
  const t = (s.tyreSize && parseTyreSize(s.tyreSize)) || { widthMm: s.tyreWidthMm, profile: 55, rimIn: typicalRim(s.tyreWidthMm) };
  const radiusMm = (t.rimIn * 25.4) / 2 + (t.widthMm * t.profile) / 100;
  return {
    wheelbase: (s.wheelbaseMm ?? 0.6 * s.lengthMm) / 1000,
    track: (s.trackMm ?? 0.86 * s.widthMm) / 1000,
    wheelRadius: round(radiusMm / 1000, 4),
    fromRule: { wheelbase: s.wheelbaseMm === undefined, track: s.trackMm === undefined, tyre: !s.tyreSize },
  };
}

/** Sedan collider and cockpit numbers in the ground frame, the reference the other cars are scaled from. */
/** The sedan's body width without mirrors (sedan.json widthMm); dims.halfWidth is measured over the mirrors. */
const SEDAN_WIDTH = 1.8;
const SEDAN_BODY = { lowY: 0.5, lowHalfH: 0.27, cabY: 0.97, cabHalfH: 0.2, cabHalfL: 1.15, cabZ: -0.05 };

/**
 * Body dims for a car of this size. The sedan model is the reference shape: every height scales with the
 * roof height about the ground, lengths with the length, widths with the width. The wheels sit at the
 * spec-sheet wheelbase / track, their centre one radius above the ground; the suspension rest length keeps the
 * sedan's spring margin, so the body sits at the scaled ride height relative to its wheels like the sedan does
 * (Rapier's spring force is per unit mass, so the static compression does not depend on the weight).
 * A base with its own measured 3D model (car/carFile.ts) already has this car's size: its body width, length,
 * centre and ride height are kept, and only the collider shape comes from the sedan's.
 */
function bodyDims(s: CarJson['specs'], base: CarSpec) {
  const b = base.dims, g = geometry(s);
  const own = b !== DEFAULT_CAR.dims;
  const sx = s.widthMm / 1000 / SEDAN_WIDTH, sy = s.heightMm / 1000 / b.height, sz = s.lengthMm / 1000 / (b.halfLength * 2);
  // the sedan's collider shape scales from the sedan's own size (for the sedan base the same as sy / sz)
  const by = s.heightMm / 1000 / DEFAULT_CAR.dims.height, bz = s.lengthMm / 1000 / (DEFAULT_CAR.dims.halfLength * 2);
  const rideHeight = own ? b.rideHeight : round(b.rideHeight * sy);
  // the sedan's margin between the spawn height and the unloaded spring (0.05 m); the body then settles the
  // same ~9 cm on its springs as the sedan does
  const sag = base.tuning.suspRest + b.wheelCenterY + base.tuning.connectionY - b.rideHeight;
  const midZ = ((b.wheelZFront + b.wheelZRear) / 2) * sz; // the axles' midpoint keeps its offset from the body centre
  const dims: CarSpec['dims'] = {
    halfWidth: own ? b.halfWidth : round(b.halfWidth * sx),
    halfLength: own ? b.halfLength : round(b.halfLength * sz), centerZ: own ? b.centerZ : round(b.centerZ * sz),
    height: s.heightMm / 1000,
    wheelRadius: g.wheelRadius, wheelX: round(g.track / 2, 4),
    wheelZFront: round(midZ + g.wheelbase / 2, 4), wheelZRear: round(midZ - g.wheelbase / 2, 4),
    wheelCenterY: g.wheelRadius,
    rideHeight,
    body: {
      lowY: round(SEDAN_BODY.lowY * by - rideHeight), lowHalfH: round(SEDAN_BODY.lowHalfH * by),
      cabY: round(SEDAN_BODY.cabY * by - rideHeight), cabHalfH: round(SEDAN_BODY.cabHalfH * by),
      cabHalfL: round(SEDAN_BODY.cabHalfL * bz), cabZ: round(SEDAN_BODY.cabZ * bz),
    },
  };
  const suspRest = round(rideHeight - g.wheelRadius - base.tuning.connectionY + sag);
  // cockpit / hood eye: the stretched cabin moves the driver's head with it
  const eye = (e: THREE.Vector3) => new THREE.Vector3(round(e.x * sx), round((e.y + b.rideHeight) * sy - rideHeight), round(e.z * sz));
  const camera = { ...base.camera, cockpitEye: eye(base.camera.cockpitEye), hoodEye: eye(base.camera.hoodEye) };
  return { dims, suspRest, camera };
}

export function carFromJson(j: CarJson, base: CarSpec = DEFAULT_CAR): CarSpec {
  const s = j.specs;
  const ev = s.gears === 1 || j.product.fuel === 'electric';
  const diesel = j.product.fuel === 'diesel';
  const m = s.massKg;
  const P = s.powerKw * 1000, T = s.torqueNm;
  const L = s.lengthMm / 1000, W = s.widthMm / 1000, H = s.heightMm / 1000;
  const body = bodyDims(s, base);
  const r = body.dims.wheelRadius;
  const vMax = s.topSpeedKmh / 3.6;
  const ref = base.handling, prem = PREMIUM_CAR.handling;
  // power-to-weight decides the class choices between the two references: 80 kW/t (mid-size) → 0, 150 kW/t → 1
  const sport = clamp((s.powerKw / (m / 1000) - 80) / 70, 0, 1);

  // ---- engine: torque curve [rpm, Nm] ----
  let curve: [number, number][];
  let idleRpm: number, redline: number, rP: number;
  if (ev) {
    // motor: full torque from standstill up to the base speed, then constant power
    // (traction motors reach about 3× their base speed; that sets the reduction ratio below)
    const rBase = (P / T) / RPM;
    idleRpm = 0; redline = Math.round((rBase * 3.2) / 100) * 100;
    curve = [[0, T], [rBase, T]];
    for (let k = 1; k <= 4; k++) { const rr = lerp(rBase, redline, k / 4); curve.push([Math.round(rr), round(P / (rr * RPM), 1)]); }
    rP = redline;
  } else {
    idleRpm = diesel ? 800 : 850;
    // power peak no lower than a typical engine's, and late enough that the plateau torque alone can't exceed it
    rP = Math.max(diesel ? 3600 : 5500, Math.ceil((P / (0.9 * T)) / RPM / 100) * 100);
    redline = Math.min(rP + (diesel ? 800 : 1200), diesel ? 5000 : 7500);
    const knee = clamp(0.9 * (P / T) / RPM, 1800, rP - 300);
    const tP = P / (rP * RPM);
    curve = [[800, round(0.52 * T, 1)], [diesel ? 1600 : 1500, T], [Math.round(knee), T], [rP, round(tP, 1)], [redline, round(0.8 * tP, 1)]];
  }

  // ---- gearbox ----
  const n = s.gears;
  let gears: number[], finalDrive: number;
  if (ev) {
    gears = [1];
    finalDrive = (redline * 0.97 * RPM * r) / vMax; // top speed just below the motor's max speed
  } else {
    // engine speed at top speed in top gear: at the power peak on ≤ 6 gears, overdrive on longer boxes
    const rpmTop = rP * (n <= 6 ? 1.0 : n === 7 ? 0.9 : 0.8);
    const overallTop = (rpmTop * RPM * r) / vMax;
    const spread = 0.6 * n + 1.2; // ratio of 1st to top gear: 6 gears 4.8, 8 gears 6.0
    const topNominal = n <= 6 ? 0.8 : 0.65;
    gears = Array.from({ length: n }, (_, i) => round(topNominal * spread ** ((n - 1 - i) / (n - 1)), 3));
    finalDrive = overallTop / topNominal;
  }
  const step = n > 1 ? gears[0] / gears[1] : 1;
  const shiftUpRpm = ev ? redline : Math.min(redline - 200, rP + 300);
  const shiftDownRpm = ev ? 0 : Math.min(Math.max(idleRpm + 600, 0.36 * rP), shiftUpRpm / (step * 1.3));

  // ---- drivetrain ----
  const layout = s.drivetrain === 'fwd' ? 'FWD' : s.drivetrain === 'rwd' ? 'RWD' : 'AWD';
  const frontShare = s.drivetrain === 'fwd' ? 1 : s.drivetrain === 'rwd' ? 0 : 0.4;
  const lsd = s.drivetrain !== 'fwd' && sport > 0.25;
  const drivetrainEff = ev ? 0.92 : s.drivetrain === 'fwd' ? 0.86 : s.drivetrain === 'rwd' ? 0.88 : 0.84;
  const weightFront = ev ? 0.48 : s.drivetrain === 'fwd' ? 0.61 : s.drivetrain === 'rwd' ? 0.5 : 0.56;

  // ---- tyres: wider tread grips more, more load per mm of tread grips less (load sensitivity) ----
  const kgPerMm = m / s.tyreWidthMm, kgPerMmRef = 1380 / 205;
  const mu = round(clamp((0.9 + 0.005 * (s.tyreWidthMm - 205)) * (kgPerMmRef / kgPerMm) ** 0.25, 0.78, 1.15));
  const muLong = round(Math.min(mu + 0.25, 1.35));
  const peakSlipDeg = round(clamp(7.5 - 0.05 * (s.tyreWidthMm - 205), 4.5, 8.5), 2);
  const tyre = { widthMm: s.tyreWidthMm, mu, muLong, peakSlipDeg };

  // ---- body ----
  const cgHeight = round(cgFromHeight(H));
  // Rapier's centre of mass: the sedan's height above the ground, raised by the CG change from the roof height,
  // expressed relative to this car's body origin (the real track now gives the real static stability)
  const comGround = base.dims.rideHeight + base.tuning.comHeight + (cgHeight - cgFromHeight(base.dims.height));
  const frontal = 0.81 * W * H; // frontal area ≈ 81 % of the width × height box
  const roll = 0.013 * m * G;
  // drag from the power balance at top speed (limited cars could go a little faster; EVs are motor-limited)
  const vBal = ev ? vMax * 1.25 : s.topSpeedKmh >= 250 ? vMax * 1.08 : vMax * 1.02;
  const cd = clamp((P * drivetrainEff * 0.95 - roll * vBal) / (0.5 * 1.2 * vBal ** 3) / frontal, 0.25, 0.4);
  const dragArea = round(cd * frontal);
  // real brakes can lock the wheels at full pedal, so ABS at the tyre's limit sets the stopping distance
  const lockClass = lerp(ref.steering.lockDeg, prem.steering.lockDeg, sport);
  const brakeForce = Math.round(m * G * muLong * 1.3);

  const tuning: CarSpec['tuning'] = {
    ...base.tuning,
    mass: m,
    comHeight: round(comGround - body.dims.rideHeight),
    suspRest: body.suspRest,
    gears,
    reverseRatio: round(gears[0] * 0.95),
    finalDrive: round(finalDrive),
    drivetrainEff,
    idleRpm, redline,
    shiftUpRpm: Math.round(shiftUpRpm), shiftDownRpm: Math.round(shiftDownRpm),
    shiftTime: ev ? 0 : s.gearbox === 'manual' ? 0.4 : round(lerp(0.25, 0.15, sport), 2),
    peakTorque: T, torquePeakRpm: Math.round(ev ? 2000 : (curve[2][0] + 1500) / 2), // legacy tyre path only
    frontDriveShare: frontShare,
    brakeForce,
    brakeBiasFront: round(0.6 + (weightFront - 0.5) * 0.2),
    engineBrake: Math.round(900 * Math.sqrt(s.powerKw / 110)),
    rollingResistance: Math.round(roll),
    steerLock: round(lerp(base.tuning.steerLock, PREMIUM_CAR.tuning.steerLock, sport)),
    suspStiffness: round(lerp(base.tuning.suspStiffness, PREMIUM_CAR.tuning.suspStiffness, sport), 2),
    suspCompression: round(lerp(base.tuning.suspCompression, PREMIUM_CAR.tuning.suspCompression, sport), 2),
    suspRelaxation: round(lerp(base.tuning.suspRelaxation, PREMIUM_CAR.tuning.suspRelaxation, sport), 2),
    rollStiffness: round(lerp(base.tuning.rollStiffness, PREMIUM_CAR.tuning.rollStiffness, sport), 2),
    rollDamping: round(lerp(base.tuning.rollDamping, PREMIUM_CAR.tuning.rollDamping, sport), 2),
    maxSpeed: round(vMax, 2),
  };

  const handling: CarSpec['handling'] = {
    drivetrain: { layout, frontShare, diff: lsd ? 'lsd' : 'open', lsdBias: lsd ? 2.2 : 1 },
    torqueCurve: curve,
    chassis: {
      weightFront, cgHeight,
      rollDistFront: s.drivetrain === 'fwd' ? ref.chassis.rollDistFront : prem.chassis.rollDistFront,
      rollCentre: round(lerp(ref.chassis.rollCentre, prem.chassis.rollCentre, sport)),
      dragArea,
      complianceSteerDeg: round(lerp(ref.chassis.complianceSteerDeg, prem.chassis.complianceSteerDeg, sport), 2),
      size: { length: L, width: W, height: H },
    },
    tyres: {
      front: { ...tyre }, rear: { ...tyre },
      loadSensitivity: round(lerp(ref.tyres.loadSensitivity, prem.tyres.loadSensitivity, sport)),
      stiffnessLoadExp: round(lerp(ref.tyres.stiffnessLoadExp, prem.tyres.stiffnessLoadExp, sport)),
    },
    steering: {
      ratio: round(lerp(ref.steering.ratio, prem.steering.ratio, sport), 2),
      // long-wheelbase vans get a bigger road-wheel lock so the turning circle stays van-like
      // (Sprinter 3.67 m wheelbase: 12.4–13.5 m kerb to kerb); up to 2.9 m the class value
      lockDeg: round(lerp(lockClass, LONG_WB_LOCK_DEG, clamp((body.dims.wheelZFront - body.dims.wheelZRear - 2.9) / 0.8, 0, 1)), 1),
      limitG: round(Math.min(1.0, mu + 0.05)),
      rampTime: round(lerp(ref.steering.rampTime, prem.steering.rampTime, sport)),
      handSpeedDeg: Math.round(lerp(ref.steering.handSpeedDeg, prem.steering.handSpeedDeg, sport)),
    },
    handbrakeForce: Math.round(m * G * 0.6),
    escMode: s.aids.stability ? 'normal' : 'off', // a rental car starts with ESC on; ?esc=sport|off for the expert
    escCharSpeed: round(lerp(ref.escCharSpeed, prem.escCharSpeed, sport), 1),
  };

  const sameModel = !j.model || (j.model.hi === base.models.hi && j.model.lo === base.models.lo);
  if (!sameModel) console.warn(`[cars] ${j.id}: own 3D models are not loaded yet; showing the sedan`);
  const spec: CarSpec = {
    ...base,
    dims: body.dims,
    camera: body.camera,
    id: j.id,
    name: j.name,
    paint: j.paints?.[0] ? parseInt(j.paints[0].slice(1), 16) : undefined,
    tuning,
    handling,
    aids: { abs: s.aids.abs, asr: s.aids.traction, esc: s.aids.stability },
    catalog: { id: j.id, zeroTo100s: s.zeroTo100s, topSpeedKmh: s.topSpeedKmh, modelFromSedan: !j.model || !sameModel },
  };
  return applyOverrides(spec, j.tuning ?? {});
}

/** `tuning` overrides: CarSpec.tuning fields by name, plus an optional nested `handling` object. */
function applyOverrides(spec: CarSpec, o: Record<string, unknown>): CarSpec {
  const tuning = { ...spec.tuning } as Record<string, unknown>;
  let handling = spec.handling;
  for (const [k, v] of Object.entries(o)) {
    if (k === 'handling' && v && typeof v === 'object') handling = deepMerge(handling, v as Record<string, unknown>);
    else if (k in tuning && typeof v === typeof tuning[k]) tuning[k] = v;
    else console.warn(`[cars] ${spec.id}: unknown or mistyped tuning field "${k}" ignored`);
  }
  return { ...spec, tuning: tuning as CarSpec['tuning'], handling };
}

function deepMerge<T>(a: T, b: Record<string, unknown>): T {
  const out = { ...a } as Record<string, unknown>;
  for (const [k, v] of Object.entries(b)) {
    const cur = out[k];
    out[k] = cur && v && typeof cur === 'object' && typeof v === 'object' && !Array.isArray(cur) ? deepMerge(cur, v as Record<string, unknown>) : v;
  }
  return out as T;
}

/**
 * Spec for `?car=<id>`. No id (or `sedan`, today's test car with its own model and hand tuning) returns
 * DEFAULT_CAR unchanged, without a network request. Other ids are fetched from public/cars/; if the file
 * is missing or broken the game warns and drives the built-in fallback (the hand-tuned premium preset for
 * `premium`, else the sedan).
 */
export async function loadCarSpec(id: string | null): Promise<CarSpec> {
  if (!id || id === 'sedan' || id === DEFAULT_CAR.id) return DEFAULT_CAR;
  const fallback = id === 'premium' ? PREMIUM_CAR : DEFAULT_CAR;
  if (!/^[a-z0-9-]+$/.test(id)) { console.warn(`[cars] bad car id "${id}"`); return fallback; }
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}cars/${id}.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = (await res.json()) as CarJson;
    if (j.id !== id || !j.specs || !j.product) throw new Error('not a car file');
    const spec = carFromJson(j);
    console.info(`[cars] ${id}: ${j.name}, ${spec.tuning.mass} kg, ${j.specs.powerKw} kW, ${spec.handling.drivetrain.layout}, μ ${spec.handling.tyres.front.mu}`);
    return spec;
  } catch (e) {
    console.warn(`[cars] could not load car "${id}", driving ${fallback.id} instead`, e);
    return fallback;
  }
}
