import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import { gltfLoader } from '../core/assets';
import { quality } from '../core/config';
import { DEFAULT_CAR, type CarSpec } from '../car/carSpec';
import { fetchCarFile, type CarFile } from '../car/carFile';
import { toFloat32 } from '../car/merge';

/**
 * Traffic car variants. Two kinds, both one instanced draw set per shape (never one draw per car):
 *  - the car files without their own 3D model, drawn as the instanced sedan model stretched to their spec-sheet size;
 *  - a few everyday shapes with their own low-poly model (`shape`): SUV, delivery van, pickup, in their own colours
 *    (no Sixt livery: that is applied at runtime by product/, never here).
 * Shared by every traffic system (traffic.ts, and the tile map's graphTraffic.ts): load once with
 * `trafficVariants()`, deal one per car with `pickVariant()`, size its kinematic body with `trafficCollider()`, and
 * draw it with `bodyMatrix()` / `wheelMatrix()` (on `v.shape`'s meshes, or the sedan's when it has none).
 *
 * Frames: "ground frame" = car origin on the road (y = 0), +Z forward, +X left (as CarSpec). The kinematic body
 * sits `dims.rideHeight` above it.
 */
export interface TrafficVariant {
  id: string;
  /** spec-sheet geometry, same meaning as CarSpec.dims */
  dims: CarSpec['dims'];
  /** ground frame → the instanced body geometry (the sedan's body frame, or the shape's ground frame) */
  body: THREE.Matrix4;
  /** ground frame → the contact-shadow blob's frame (the sedan's body frame), scaled to this car's footprint */
  shadow: THREE.Matrix4;
  /** scale of the wheel geometry: x = tread width, y/z = radius */
  wheelScale: THREE.Vector3;
  /** collider box: half height and centre height relative to the kinematic body */
  box: { halfY: number; y: number };
  /** own low-poly model, or null for the stretched sedan */
  shape: TrafficShape | null;
}

/** A model of its own: body in the ground frame, one wheel centred on its axle (axle along X, outside = +X). */
export interface TrafficShape {
  id: string;
  body: THREE.BufferGeometry;
  wheel: THREE.BufferGeometry;
  material: THREE.Material;
}

/** The car files without their own model that traffic draws on the stretched sedan (public/cars/<id>.json). */
export const TRAFFIC_CARS = ['sedan', 'compact', 'economy', 'electric', 'estate', 'convertible', 'minibus'];
/** Car files whose own low-poly model (`model.lo`) traffic draws, in order; quality.trafficShapes takes the first N. */
export const TRAFFIC_SHAPE_CARS = ['suv', 'transporter', 'pickup-electric'];

const S = DEFAULT_CAR.dims;
/** The sedan's body width without mirrors (sedan.json widthMm); dims.halfWidth is measured over the mirrors. */
const SEDAN_WIDTH = 1.8;
const SEDAN_TYRE_MM = 205;
type Specs = CarFile['specs'] & { wheelbaseMm?: number; trackMm?: number; tyreSize?: string };

/** Wheel geometry from the spec sheet; missing fields fall back to rules of thumb (wheelbase 0.6 × length, track
 *  0.86 × width, the sedan's tyre). Radius from "205/55 R16" (or "215/65 R16C"). */
function wheels(s: Specs) {
  const m = s.tyreSize && /^(\d{3})\/(\d{2}) R(\d{2})C?$/.exec(s.tyreSize);
  const tyre = m ? { r: ((+m[3] * 25.4) / 2 + (+m[1] * +m[2]) / 100) / 1000, widthMm: +m[1] } : { r: S.wheelRadius, widthMm: s.tyreWidthMm };
  return { ...tyre, wheelbase: (s.wheelbaseMm ?? 0.6 * s.lengthMm) / 1000, track: (s.trackMm ?? 0.86 * s.widthMm) / 1000 };
}

function stretched(id: string, dims: CarSpec['dims'], sx: number, sy: number, sz: number, tyreMm: number): TrafficVariant {
  // heights scale about the ground, so the stretched body stands on the road
  const body = new THREE.Matrix4().makeScale(sx, sy, sz).multiply(new THREE.Matrix4().makeTranslation(0, S.rideHeight, 0));
  const ws = dims.wheelRadius / S.wheelRadius;
  return { id, dims, body, shadow: body, wheelScale: new THREE.Vector3(tyreMm / SEDAN_TYRE_MM, ws, ws), box: { halfY: 0.5 * sy, y: 0 }, shape: null };
}

/** The default sedan, exactly as before (also the fallback when a car file can't be read). */
export const SEDAN_VARIANT: TrafficVariant = stretched('sedan', S, 1, 1, 1, SEDAN_TYRE_MM);

/**
 * A car file on the stretched sedan: length / width / height scale the body (and the collider), the wheels sit at
 * the spec-sheet wheelbase and track with the tyre's own radius.
 */
export function variantFromFile(f: CarFile): TrafficVariant {
  if (f.id === DEFAULT_CAR.id) return SEDAN_VARIANT;
  const s = f.specs as Specs, w = wheels(s);
  const sx = s.widthMm / 1000 / SEDAN_WIDTH, sy = s.heightMm / 1000 / S.height, sz = s.lengthMm / 1000 / (S.halfLength * 2);
  const midZ = ((S.wheelZFront + S.wheelZRear) / 2) * sz; // the axles' midpoint keeps its offset from the body centre
  const dims: CarSpec['dims'] = {
    halfWidth: S.halfWidth * sx, halfLength: S.halfLength * sz, centerZ: S.centerZ * sz, height: s.heightMm / 1000,
    wheelRadius: w.r, wheelX: w.track / 2, wheelZFront: midZ + w.wheelbase / 2, wheelZRear: midZ - w.wheelbase / 2,
    wheelCenterY: w.r, rideHeight: S.rideHeight * sy,
  };
  return stretched(f.id, dims, sx, sy, sz, w.widthMm);
}

/** World-space geometry of a mesh, as float32 (the models are meshopt-quantized). */
function baked(m: THREE.Mesh): THREE.BufferGeometry {
  m.updateWorldMatrix(true, false);
  return toFloat32(m.geometry).applyMatrix4(m.matrixWorld);
}

/**
 * A car file with its own low-poly model (fleet/*_lo.glb: +Z forward, ground y = 0, metres, wheel nodes FL FR RL RR,
 * one material). The model is fitted to the spec sheet (it is built to it, so the fit is ~1), the wheels sit at the
 * spec-sheet wheelbase and track around the model's axle midpoint.
 */
export function variantFromModel(f: CarFile, model: THREE.Object3D): TrafficVariant {
  const s = f.specs as Specs, w = wheels(s);
  let bodyMesh: THREE.Mesh | undefined;
  const wheel: Record<string, THREE.Mesh> = {};
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const n = /^(FL|FR|RL|RR)/.exec(m.name) ?? /^(FL|FR|RL|RR)/.exec(m.parent?.name ?? '');
    if (n) wheel[n[1]] = m; else bodyMesh ??= m;
  });
  if (!bodyMesh || !wheel.FL || !wheel.RL) throw new Error(`${f.id}: model needs a body and FL / RL wheels`);
  const body = baked(bodyMesh);
  body.computeBoundingBox();
  const bb = body.boundingBox!;
  const sx = s.widthMm / 1000 / (bb.max.x - bb.min.x), sy = s.heightMm / 1000 / bb.max.y, sz = s.lengthMm / 1000 / (bb.max.z - bb.min.z);
  // one wheel, centred on its axle
  const wg = baked(wheel.FL);
  wg.computeBoundingBox();
  const wc = wg.boundingBox!.getCenter(new THREE.Vector3()), rModel = (wg.boundingBox!.max.y - wg.boundingBox!.min.y) / 2;
  wg.translate(-wc.x, -wc.y, -wc.z);
  const zF = wc.z, zR = new THREE.Box3().setFromObject(wheel.RL).getCenter(new THREE.Vector3()).z;
  const midZ = ((zF + zR) / 2) * sz;
  const H = s.heightMm / 1000;
  const rideHeight = w.r + DEFAULT_CAR.tuning.suspRest - 0.05; // as car/carFile.ts carSpecFromFile
  const dims: CarSpec['dims'] = {
    halfWidth: s.widthMm / 2000, halfLength: s.lengthMm / 2000, centerZ: ((bb.max.z + bb.min.z) / 2) * sz, height: H,
    wheelRadius: w.r, wheelX: w.track / 2, wheelZFront: midZ + w.wheelbase / 2, wheelZRear: midZ - w.wheelbase / 2,
    wheelCenterY: w.r, rideHeight,
  };
  const ws = w.r / rModel;
  const material = bodyMesh.material as THREE.Material;
  return {
    id: f.id, dims, body: new THREE.Matrix4().makeScale(sx, sy, sz),
    shadow: new THREE.Matrix4().makeScale(dims.halfWidth / S.halfWidth, 1, dims.halfLength / S.halfLength)
      .multiply(new THREE.Matrix4().makeTranslation(0, S.rideHeight, dims.centerZ * S.halfLength / dims.halfLength)),
    wheelScale: new THREE.Vector3(ws, ws, ws),
    // the same share of the height as the sedan's box (9 % … 84 % of the roof height)
    box: { halfY: 0.375 * H, y: 0.465 * H - rideHeight },
    shape: { id: f.id, body, wheel: wg, material },
  };
}

let loading: Promise<TrafficVariant[]> | null = null;
/**
 * Load the traffic variants once: the stretched-sedan car files, plus the first `shapes` cars with their own model
 * (quality.trafficShapes). A file or model that can't be read is left out.
 */
export function trafficVariants(shapes: number = quality.trafficShapes): Promise<TrafficVariant[]> {
  const skip = (e: unknown) => { console.warn('[traffic]', e); return null; };
  const gltf = gltfLoader();
  const withModel = (id: string) => fetchCarFile(id).then(async (f) => {
    if (!f.model) throw new Error(`${id}: no model`);
    return variantFromModel(f, (await gltf.loadAsync(import.meta.env.BASE_URL + 'assets/' + f.model.lo)).scene);
  });
  loading ??= Promise.all([
    ...TRAFFIC_CARS.map((id) => fetchCarFile(id).then(variantFromFile).catch(skip)),
    ...TRAFFIC_SHAPE_CARS.slice(0, shapes).map((id) => withModel(id).catch(skip)),
  ]).then((vs) => { const ok = vs.filter((v): v is TrafficVariant => v !== null); return ok.length ? ok : [SEDAN_VARIANT]; });
  return loading;
}

/**
 * Random variants, dealt from shuffled decks: every car type shows up before any repeats, so even a dozen cars
 * get the full mix (a plain uniform pick easily leaves the minibus out). `rnd` is the caller's random stream.
 */
export function pickVariant(variants: TrafficVariant[], rnd: () => number): () => TrafficVariant {
  let deck: TrafficVariant[] = [];
  return () => {
    if (!deck.length) {
      deck = variants.slice();
      for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
    }
    return deck.pop() ?? SEDAN_VARIANT;
  };
}

/** Collider of the car's kinematic body (the body sits at dims.rideHeight), sized to this car. */
export function trafficCollider(v: TrafficVariant): RAPIER.ColliderDesc {
  return RAPIER.ColliderDesc.cuboid(v.dims.halfWidth, v.box.halfY, v.dims.halfLength).setTranslation(0, v.box.y, v.dims.centerZ).setFriction(0.5);
}

/** World matrix of the instanced body for a car whose ground-frame pose is `ground`. */
export function bodyMatrix(v: TrafficVariant, ground: THREE.Matrix4, out: THREE.Matrix4): THREE.Matrix4 {
  return out.multiplyMatrices(ground, v.body);
}

const _wp = new THREE.Vector3(), _wq = new THREE.Quaternion(), _wq2 = new THREE.Quaternion(), _ws = new THREE.Vector3();
const _x = new THREE.Vector3(1, 0, 0), _y = new THREE.Vector3(0, 1, 0);
/** World matrix of wheel k (0 FL, 1 FR, 2 RL, 3 RR) spun by `spin` rad, for a car whose ground-frame pose is `ground`. */
export function wheelMatrix(v: TrafficVariant, k: number, spin: number, ground: THREE.Matrix4, out: THREE.Matrix4): THREE.Matrix4 {
  const d = v.dims, left = k % 2 === 0;
  _wp.set(left ? d.wheelX : -d.wheelX, d.wheelCenterY, k < 2 ? d.wheelZFront : d.wheelZRear);
  _ws.copy(v.wheelScale);
  _wq.setFromAxisAngle(_x, spin);
  if (!left) {
    // right-hand wheels: the sedan mirrors its left wheel (as before); a model's own wheel is turned round, so its
    // faces keep their winding
    if (v.shape) _wq.multiply(_wq2.setFromAxisAngle(_y, Math.PI)); // spin about the car's axle after turning else _ws.x = -_ws.x;
  }
  return out.compose(_wp, _wq, _ws).premultiply(ground);
}
