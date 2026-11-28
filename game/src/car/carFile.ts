import * as THREE from 'three';
import { DEFAULT_CAR, type CarSpec, type LiverySpec } from './carSpec';
import { carFromJson, type CarJson } from './carCatalog';
import { wheelNode } from './carModel';
import type { LampSpec } from './lamps';
import { bikeSpec } from './bike';

/**
 * Car files (public/cars/<id>.json, schema: car.schema.json): one rentable car as real-world data. The full file (with
 * the product data for the car card), and the CarSpec of a car that brings its own 3D model.
 */
export interface CarFile {
  id: string;
  name: string;
  category: 'car' | 'van' | 'truck' | 'motorbike';
  class: string;
  acriss?: string;
  model?: { hi: string; lo: string; lamps?: LampSpec };
  paints?: string[];
  specs: {
    massKg: number; powerKw: number; torqueNm: number; drivetrain: 'fwd' | 'rwd' | 'awd'; gearbox: 'manual' | 'automatic';
    gears: number; topSpeedKmh: number; zeroTo100s: number; tyreWidthMm: number; lengthMm: number; widthMm: number;
    heightMm: number; aids: { abs: boolean; traction: boolean; stability: boolean };
  };
  product: {
    seats: number; doors: number; luggageL: number; fuel: 'petrol' | 'diesel' | 'hybrid' | 'electric'; rangeKm?: number;
    cargoM3?: number; payloadKg?: number; licence: 'A' | 'B' | 'BE' | 'C1'; minAge?: number; pricePerDayEur: number; blurb: string;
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
  // a motorbike: one wheel per axle on the centre line ('WheelF', 'WheelR', tools/build-motorbike.mjs)
  const fl = wheel('FL') ?? wheel('WheelF'), rl = wheel('RL') ?? wheel('WheelR');
  if (fl && rl) {
    const c = fl.getCenter(new THREE.Vector3());
    return { ...body, wheels: true, wheelRadius: (fl.max.y - fl.min.y) / 2, wheelX: Math.abs(c.x), wheelZFront: c.z, wheelZRear: rl.getCenter(new THREE.Vector3()).z, wheelCenterY: c.y };
  }
  const r = 0.34;
  return { ...body, wheels: false, wheelRadius: r, wheelX: body.halfWidth * 0.82, wheelZFront: body.centerZ + body.halfLength * 0.62, wheelZRear: body.centerZ - body.halfLength * 0.6, wheelCenterY: r };
}

/**
 * Where the windscreen starts, seen along the driver's side: the top profile of the model (rays straight down every
 * 5 cm) around the front axle, from 0.45 m ahead of it (vans and trucks sit their windscreen right above it) to 1.6 m
 * behind it (cars), which leaves out the nose. The windscreen is the first stretch that climbs at least 60 % as
 * steeply as the steepest one; the bonnet is much flatter. Model frame, ground y = 0.
 */
export function windscreenBase(scene: THREE.Object3D, x: number, axleZ: number, height: number): { y: number; z: number } {
  scene.updateWorldMatrix(true, true);
  const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0), o = new THREE.Vector3();
  const step = 0.05, prof: { z: number; y: number }[] = [];
  for (let z = axleZ + 0.45; z > axleZ - 1.6; z -= step) {
    ray.set(o.set(x, height + 1, z), down);
    const hit = ray.intersectObject(scene, true)[0];
    prof.push({ z, y: hit ? hit.point.y : 0 });
  }
  const win = 5; // slope over 25 cm
  const slope = (i: number) => (prof[i + win].y - prof[i].y) / (win * step);
  let max = 0;
  for (let i = 0; i + win < prof.length; i++) max = Math.max(max, slope(i));
  for (let i = 0; i + win < prof.length; i++) if (slope(i) >= max * 0.6) return prof[i];
  return prof[Math.round(prof.length / 2)];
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
 * CarSpec of a car file whose own 3D model is drawn (the Sixt fleet). The physics come from the car file through
 * car/carCatalog.ts (carFromJson), on the geometry of this model: its wheel positions and radius, size and collider
 * box, measured from the model. This file adds what belongs to the model: cameras, the driver's view and the logo.
 */
export function carSpecFromFile(file: CarFile, model: THREE.Object3D, extras: CarExtras = {}): CarSpec {
  const m = measureModel(model);
  const L = m.halfLength * 2, H = m.height;
  const suspRest = DEFAULT_CAR.tuning.suspRest, rideHeight = m.wheelRadius + suspRest - 0.05; // the sedan: 0.305 m wheels → 0.62
  const dims: CarSpec['dims'] = {
    halfWidth: m.halfWidth, halfLength: m.halfLength, centerZ: m.centerZ, height: H,
    wheelRadius: m.wheelRadius, wheelX: m.wheelX, wheelZFront: m.wheelZFront, wheelZRear: m.wheelZRear, wheelCenterY: m.wheelCenterY,
    rideHeight,
  };
  const models = file.model ?? DEFAULT_CAR.models;
  const phys = carFromJson(file as unknown as CarJson, { ...DEFAULT_CAR, dims, models });
  // a model with see-through glass ('Glass' material) gets a seat in the cabin; the low-poly fleet has painted,
  // opaque windows and no interior, so its "cockpit" view sits just in front of the windscreen on the driver's side
  let glass = false;
  model.traverse((o) => { const mesh = o as THREE.Mesh; if (mesh.isMesh && (mesh.material as THREE.Material).name === 'Glass') glass = true; });
  const driverX = m.halfWidth * 0.4;
  let eye = extras.eye ?? [driverX, H * 0.8, m.centerZ - L * 0.07];
  if (!glass) {
    const base = windscreenBase(model, driverX, m.wheelZFront, H);
    // vans and trucks: bumper, grille and windscreen form one steep face; sit at least at 60 % of the height there
    eye = [driverX, Math.max(base.y + 0.15, H * 0.6), base.z + 0.12];
  }
  // chase camera: always ~0.9 m above the roof, so the road ahead shows over tall vans and trucks; further back for
  // long and tall vehicles
  const chase = { dist: clamp(L * 1.5 + (H - 1.3) * 1.2, 6.8, 13), height: clamp(H + 0.9, 2.0, 5.0), lookUp: clamp(H * 0.8, 1.0, 2.4) };
  const spec: CarSpec = {
    ...phys,
    camera: {
      chase,
      farChase: { dist: chase.dist * 1.5, height: chase.height * 1.6, lookUp: chase.lookUp * 1.2 },
      cockpitEye: new THREE.Vector3(eye[0], eye[1] - rideHeight, eye[2]),
      hoodEye: new THREE.Vector3(0, H * 0.82 - rideHeight, m.wheelZFront * 0.85),
    },
    paints: file.paints?.map((p) => parseInt(p.slice(1), 16)),
    livery: extras.livery?.(m.halfWidth / 0.95),
    lamps: file.model?.lamps,
    hollowCabin: extras.hollowCabin,
    driverView: glass ? 'cabin' : 'windscreen',
  };
  return file.category === 'motorbike' ? bikeSpec(spec, file.specs.powerKw, file.specs.topSpeedKmh) : spec;
}
