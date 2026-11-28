import * as THREE from 'three';
import { DEFAULT_CAR, type CarSpec, type LiverySpec } from './carSpec';
import { wheelNode } from './carModel';

/**
 * Car files (public/cars/<id>.json, schema: car.schema.json): one rentable car as real-world data. This turns one
 * into a CarSpec for the physics, with the dimensions and wheel positions measured from its 3D model.
 */
export interface CarFile {
  id: string;
  name: string;
  category: 'car' | 'van' | 'truck';
  class: string;
  acriss?: string;
  model?: { hi: string; lo: string };
  paints?: string[];
  specs: {
    massKg: number; powerKw: number; torqueNm: number; drivetrain: 'fwd' | 'rwd' | 'awd'; gearbox: 'manual' | 'automatic';
    gears: number; topSpeedKmh: number; zeroTo100s: number; tyreWidthMm: number; lengthMm: number; widthMm: number;
    heightMm: number; aids: { abs: boolean; traction: boolean; stability: boolean };
  };
  product: {
    seats: number; doors: number; luggageL: number; fuel: 'petrol' | 'diesel' | 'hybrid' | 'electric'; rangeKm?: number;
    cargoM3?: number; payloadKg?: number; licence: 'B' | 'BE' | 'C1'; minAge?: number; pricePerDayEur: number; blurb: string;
  };
  tuning?: Partial<CarSpec['tuning']>;
}

const BASE = import.meta.env.BASE_URL;

export async function fetchCarFile(id: string): Promise<CarFile> {
  const r = await fetch(BASE + `cars/${encodeURIComponent(id)}.json`);
  if (!r.ok) throw new Error(`no car file "${id}" (${r.status})`);
  return (await r.json()) as CarFile;
}

/** Body size and wheel positions of a model that follows the drivable-car conventions (+Z forward, ground y = 0,
 *  metres, wheel nodes FL, FR, RL, RR with L = +X). Without wheel nodes, typical positions are assumed. */
export function measureModel(scene: THREE.Object3D) {
  scene.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(scene), size = box.getSize(new THREE.Vector3());
  const body = { halfWidth: size.x / 2 * 0.95, halfLength: size.z / 2, centerZ: (box.min.z + box.max.z) / 2, height: box.max.y };
  const wheel = (name: string) => { const n = wheelNode(scene, name); return n ? new THREE.Box3().setFromObject(n) : null; };
  const fl = wheel('FL'), rl = wheel('RL');
  if (fl && rl) {
    const c = fl.getCenter(new THREE.Vector3());
    return { ...body, wheels: true, wheelRadius: (fl.max.y - fl.min.y) / 2, wheelX: Math.abs(c.x), wheelZFront: c.z, wheelZRear: rl.getCenter(new THREE.Vector3()).z, wheelCenterY: c.y };
  }
  const r = 0.34;
  return { ...body, wheels: false, wheelRadius: r, wheelX: body.halfWidth * 0.82, wheelZFront: body.centerZ + body.halfLength * 0.62, wheelZRear: body.centerZ - body.halfLength * 0.6, wheelCenterY: r };
}

/**
 * Where the windscreen starts, seen along the driver's side: the top profile of the model (rays straight down every
 * 5 cm over the front 60 %), and the first point behind the nose where it climbs at least 60 % as steeply as its
 * steepest stretch (the windscreen; the bonnet is much flatter). Model frame, ground y = 0.
 */
export function windscreenBase(scene: THREE.Object3D, x: number, zFront: number, length: number, height: number): { y: number; z: number } {
  scene.updateWorldMatrix(true, true);
  const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0), o = new THREE.Vector3();
  const step = 0.05, prof: { z: number; y: number }[] = [];
  for (let z = zFront; z > zFront - length * 0.6; z -= step) {
    ray.set(o.set(x, height + 1, z), down);
    const hit = ray.intersectObject(scene, true)[0];
    prof.push({ z, y: hit ? hit.point.y : 0 });
  }
  const win = 5, skip = 5; // slope over 25 cm, ignoring the first 25 cm (bumper and nose)
  const slope = (i: number) => (prof[i + win].y - prof[i].y) / (win * step);
  let max = 0;
  for (let i = skip; i + win < prof.length; i++) max = Math.max(max, slope(i));
  for (let i = skip; i + win < prof.length; i++) if (slope(i) >= max * 0.6) return prof[i];
  return prof[Math.min(prof.length - 1, Math.round(prof.length / 3))];
}

/** Extras the car file doesn't hold (the Sixt look and model quirks, from src/product/fleet.ts). */
export interface CarExtras {
  livery?: (halfWidth: number) => LiverySpec;
  hollowCabin?: boolean;
  /** driver's eye, model frame (ground y = 0) */
  eye?: [number, number, number];
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/**
 * CarSpec from a car file and its model. The physics start from the tuned default sedan and scale with the real
 * numbers: mass, torque, gears, top speed (sets the final drive), driven wheels, tyre width (grip), wheelbase
 * (steering lock). `tuning` in the file overrides any result.
 */
export function carSpecFromFile(file: CarFile, model: THREE.Object3D, extras: CarExtras = {}): CarSpec {
  const s = file.specs, m = measureModel(model), t0 = DEFAULT_CAR.tuning;
  const electric = file.product.fuel === 'electric', diesel = file.product.fuel === 'diesel';
  const suspRest = 0.35, rideHeight = m.wheelRadius + suspRest - 0.05;
  const n = Math.max(1, s.gears);
  const gears = electric || n === 1 ? [1] : Array.from({ length: n }, (_, i) => +(3.6 * Math.pow(0.72 / 3.6, i / (n - 1))).toFixed(3));
  const redline = electric ? 12000 : diesel ? 4800 : 6800;
  const vmax = s.topSpeedKmh / 3.6;
  // top gear reaches the top speed just below the redline
  const finalDrive = (redline * 0.97 * 2 * Math.PI * m.wheelRadius) / (60 * gears[gears.length - 1] * vmax);
  const k = s.massKg / 1380, wheelbase = m.wheelZFront - m.wheelZRear, grip = Math.pow(s.tyreWidthMm / 205, 0.25);
  const L = m.halfLength * 2, H = m.height;
  // a model with see-through glass ('Glass' material) gets a seat in the cabin; the low-poly fleet has painted,
  // opaque windows and no interior, so its "cockpit" view sits just in front of the windscreen on the driver's side
  let glass = false;
  model.traverse((o) => { const mesh = o as THREE.Mesh; if (mesh.isMesh && (mesh.material as THREE.Material).name === 'Glass') glass = true; });
  const driverX = m.halfWidth * 0.4;
  let eye = extras.eye ?? [driverX, H * 0.8, m.centerZ - L * 0.07];
  if (!glass) {
    const base = windscreenBase(model, driverX, m.centerZ + m.halfLength, L, H);
    eye = [driverX, base.y + 0.15, base.z + 0.12];
  }
  const tuning: CarSpec['tuning'] = {
    ...t0,
    mass: s.massKg,
    gears, finalDrive, reverseRatio: electric ? 1 : 3.2,
    idleRpm: electric ? 300 : 850, redline,
    shiftUpRpm: redline * 0.82, shiftDownRpm: electric ? 0 : redline * 0.3,
    peakTorque: s.torqueNm,
    torquePeakRpm: electric ? 1500 : diesel ? 2000 : 4000,
    torqueFloor: electric ? 0.8 : 0.55,
    torqueWidth: electric ? 9000 : diesel ? 2500 : 3200,
    frontDriveShare: s.drivetrain === 'fwd' ? 0.75 : s.drivetrain === 'rwd' ? 0.1 : 0.45,
    brakeForce: t0.brakeForce * k, handbrakeForce: t0.handbrakeForce * k, engineBrake: t0.engineBrake * k, rollingResistance: t0.rollingResistance * k,
    steerLock: clamp(0.56 * 2.61 / wheelbase, 0.38, 0.62),
    suspRest,
    downforce: file.class === 'sports' ? 0.6 : 0.35,
    maxSpeed: vmax,
    ...file.tuning,
  };
  // chase camera: always ~0.9 m above the roof, so the road ahead shows over tall vans and trucks; further back for
  // long and tall vehicles
  const chase = { dist: clamp(L * 1.5 + (H - 1.3) * 1.2, 6.8, 13), height: clamp(H + 0.9, 2.0, 5.0), lookUp: clamp(H * 0.8, 1.0, 2.4) };
  return {
    id: file.id,
    name: file.name,
    models: file.model ?? DEFAULT_CAR.models,
    dims: {
      halfWidth: m.halfWidth, halfLength: m.halfLength, centerZ: m.centerZ, height: H,
      wheelRadius: m.wheelRadius, wheelX: m.wheelX, wheelZFront: m.wheelZFront, wheelZRear: m.wheelZRear, wheelCenterY: m.wheelCenterY,
      rideHeight,
    },
    tuning,
    tyreGrip: { front: 1.75 * grip, rear: 1.7 * grip, rearDrift: 0.85 },
    aids: { abs: s.aids.abs, asr: s.aids.traction, esc: s.aids.stability },
    headlights: DEFAULT_CAR.headlights,
    camera: {
      chase,
      farChase: { dist: chase.dist * 1.5, height: chase.height * 1.6, lookUp: chase.lookUp * 1.2 },
      cockpitEye: new THREE.Vector3(eye[0], eye[1] - rideHeight, eye[2]),
      hoodEye: new THREE.Vector3(0, H * 0.82 - rideHeight, m.wheelZFront * 0.85),
    },
    paints: file.paints?.map((p) => parseInt(p.slice(1), 16)),
    livery: extras.livery?.(m.halfWidth / 0.95),
    hollowCabin: extras.hollowCabin,
    driverView: glass ? 'cabin' : 'windscreen',
  };
}
