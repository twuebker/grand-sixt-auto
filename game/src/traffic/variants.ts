import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import { DEFAULT_CAR, type CarSpec } from '../car/carSpec';
import { fetchCarFile, type CarFile } from '../car/carFile';

/**
 * Traffic car variants: the car files without their own 3D model, each drawn as the ONE instanced sedan model
 * stretched to its spec-sheet size (no extra draw calls). Shared by every traffic system (traffic.ts, and the tile
 * map's graphTraffic.ts): load once with `trafficVariants()`, deal one per car with `pickVariant()`, size its
 * kinematic body with `trafficCollider()`, and draw it with `bodyMatrix()` / `wheelMatrix()`.
 *
 * Frames: "ground frame" = car origin on the road (y = 0), +Z forward, +X left (as CarSpec). The kinematic body
 * sits `dims.rideHeight` above it.
 */
export interface TrafficVariant {
  id: string;
  /** spec-sheet geometry, same meaning as CarSpec.dims */
  dims: CarSpec['dims'];
  /** ground frame → the instanced sedan body geometry (which sits in the sedan's body frame) */
  body: THREE.Matrix4;
  /** scale of the sedan wheel geometry: x = tread width, y/z = radius */
  wheelScale: THREE.Vector3;
}

/** The car files without their own model that traffic draws (public/cars/<id>.json). */
export const TRAFFIC_CARS = ['sedan', 'compact', 'economy', 'electric', 'estate', 'convertible', 'minibus'];

const S = DEFAULT_CAR.dims;
/** The sedan's body width without mirrors (sedan.json widthMm); dims.halfWidth is measured over the mirrors. */
const SEDAN_WIDTH = 1.8;
const SEDAN_TYRE_MM = 205;

/** "205/55 R16" or "215/65 R16C" → radius in m; null if malformed. */
function tyreRadius(t: string | undefined): { r: number; widthMm: number } | null {
  const m = t && /^(\d{3})\/(\d{2}) R(\d{2})C?$/.exec(t);
  return m ? { r: ((+m[3] * 25.4) / 2 + (+m[1] * +m[2]) / 100) / 1000, widthMm: +m[1] } : null;
}

function variant(id: string, dims: CarSpec['dims'], sx: number, sy: number, sz: number, tyreMm: number): TrafficVariant {
  // heights scale about the ground, so the stretched body stands on the road
  const body = new THREE.Matrix4().makeScale(sx, sy, sz).multiply(new THREE.Matrix4().makeTranslation(0, S.rideHeight, 0));
  const ws = dims.wheelRadius / S.wheelRadius;
  return { id, dims, body, wheelScale: new THREE.Vector3((tyreMm / SEDAN_TYRE_MM), ws, ws) };
}

/** The default sedan, exactly as before (also the fallback when a car file can't be read). */
export const SEDAN_VARIANT: TrafficVariant = variant('sedan', S, 1, 1, 1, SEDAN_TYRE_MM);

/**
 * Geometry of a car file on the stretched sedan: length / width / height scale the body (and the collider), the
 * wheels sit at the spec-sheet wheelbase and track with the tyre's own radius. Missing optional fields fall back to
 * rules of thumb (wheelbase 0.6 × length, track 0.86 × width, the sedan's tyre).
 */
export function variantFromFile(f: CarFile): TrafficVariant {
  if (f.id === DEFAULT_CAR.id) return SEDAN_VARIANT;
  const s = f.specs as CarFile['specs'] & { wheelbaseMm?: number; trackMm?: number; tyreSize?: string };
  const sx = s.widthMm / 1000 / SEDAN_WIDTH, sy = s.heightMm / 1000 / S.height, sz = s.lengthMm / 1000 / (S.halfLength * 2);
  const tyre = tyreRadius(s.tyreSize) ?? { r: S.wheelRadius, widthMm: s.tyreWidthMm };
  const wheelbase = (s.wheelbaseMm ?? 0.6 * s.lengthMm) / 1000, track = (s.trackMm ?? 0.86 * s.widthMm) / 1000;
  const midZ = ((S.wheelZFront + S.wheelZRear) / 2) * sz; // the axles' midpoint keeps its offset from the body centre
  const dims: CarSpec['dims'] = {
    halfWidth: S.halfWidth * sx, halfLength: S.halfLength * sz, centerZ: S.centerZ * sz, height: s.heightMm / 1000,
    wheelRadius: tyre.r, wheelX: track / 2, wheelZFront: midZ + wheelbase / 2, wheelZRear: midZ - wheelbase / 2,
    wheelCenterY: tyre.r, rideHeight: S.rideHeight * sy,
  };
  return variant(f.id, dims, sx, sy, sz, tyre.widthMm);
}

let loading: Promise<TrafficVariant[]> | null = null;
/** Load the traffic variants once (a few small JSON files). A file that can't be read is left out. */
export function trafficVariants(ids: string[] = TRAFFIC_CARS): Promise<TrafficVariant[]> {
  loading ??= Promise.all(ids.map((id) => fetchCarFile(id).then(variantFromFile).catch((e) => { console.warn('[traffic]', e); return null; })))
    .then((vs) => { const ok = vs.filter((v): v is TrafficVariant => v !== null); return ok.length ? ok : [SEDAN_VARIANT]; });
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

/** Collider of the car's kinematic body (the body sits at dims.rideHeight): the sedan's box, scaled to this car. */
export function trafficCollider(v: TrafficVariant): RAPIER.ColliderDesc {
  const sy = v.dims.rideHeight / S.rideHeight;
  return RAPIER.ColliderDesc.cuboid(v.dims.halfWidth, 0.5 * sy, v.dims.halfLength).setTranslation(0, 0, v.dims.centerZ).setFriction(0.5);
}

/** World matrix of the instanced body for a car whose ground-frame pose is `ground`. */
export function bodyMatrix(v: TrafficVariant, ground: THREE.Matrix4, out: THREE.Matrix4): THREE.Matrix4 {
  return out.multiplyMatrices(ground, v.body);
}

const _wp = new THREE.Vector3(), _wq = new THREE.Quaternion(), _ws = new THREE.Vector3(), _x = new THREE.Vector3(1, 0, 0);
/** World matrix of wheel k (0 FL, 1 FR, 2 RL, 3 RR) spun by `spin` rad, for a car whose ground-frame pose is `ground`. */
export function wheelMatrix(v: TrafficVariant, k: number, spin: number, ground: THREE.Matrix4, out: THREE.Matrix4): THREE.Matrix4 {
  const d = v.dims, left = k % 2 === 0;
  _wp.set(left ? d.wheelX : -d.wheelX, d.wheelCenterY, k < 2 ? d.wheelZFront : d.wheelZRear);
  _ws.copy(v.wheelScale);
  if (!left) _ws.x = -_ws.x; // the right-hand wheels are the left one mirrored
  return out.compose(_wp, _wq.setFromAxisAngle(_x, spin), _ws).premultiply(ground);
}
