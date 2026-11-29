import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import { quality } from '../core/config';
import { DEFAULT_CAR, type CarSpec } from '../car/carSpec';
import { fetchCarFile, type CarFile } from '../car/carFile';
import { buildShape, FRONT_OVERHANG, type ShapeKind } from './shapes';

/**
 * Traffic car variants. Two kinds, both one instanced draw set per shape (never one draw per car):
 *  - the car files without their own 3D model, drawn as the instanced sedan model stretched to their spec-sheet size;
 *  - a few everyday shapes built in code in the same plain style (`shape`, see shapes.ts): SUV, delivery van, pickup.
 *    Only their spec-sheet sizes come from the car files; the rental fleet's 3D models are never used here.
 * Shared by every traffic system (traffic.ts, and the tile map's graphTraffic.ts): load once with
 * `trafficVariants()`, deal one per car with `pickVariant()`, size its kinematic body with `trafficCollider()`, and
 * draw it with `bodyMatrix()` (on `v.shape`'s meshes, or the sedan's when it has none) and `wheelMatrix()` (always the
 * sedan's wheels).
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

/** A body built in code (shapes.ts), in the ground frame: painted panels and dark parts (glass, trim, lamps). */
export interface TrafficShape {
  id: string;
  paint: THREE.BufferGeometry;
  dark: THREE.BufferGeometry;
}

/** The car files traffic draws on the stretched sedan (public/cars/<id>.json). */
export const TRAFFIC_CARS = ['sedan', 'compact', 'economy', 'electric', 'estate', 'convertible', 'minibus'];
/** Shapes of their own, in order; quality.trafficShapes takes the first N. Sized from a car file, or from the spec
 *  given here (the pickup: an everyday mid-size double cab; the car files' pickups are special cars). */
export const TRAFFIC_SHAPE_CARS: [string, ShapeKind, Specs?][] = [
  ['suv', 'suv'], ['transporter', 'van'],
  ['pickup', 'pickup', { lengthMm: 5300, widthMm: 1860, heightMm: 1800, wheelbaseMm: 3220, trackMm: 1580, tyreSize: '255/70 R16', tyreWidthMm: 255 } as Specs],
];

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

/**
 * The far-away stand-in for the stretched sedan (LOD, traffic.ts): the sedan built in code (shapes.ts, a few hundred
 * triangles instead of a few thousand) in the sedan's ground frame, and a plain 8-sided wheel in the frame of its
 * wheel geometry. `farMatrix()` stretches it like a variant's sedan body.
 */
export function sedanStandIn(): { body: { paint: THREE.BufferGeometry; dark: THREE.BufferGeometry }; wheel: THREE.BufferGeometry } {
  const zc = S.centerZ, L = S.halfLength * 2;
  const g = buildShape('sedan', { L, W: SEDAN_WIDTH, H: S.height, r: S.wheelRadius, zF: S.wheelZFront - zc, zR: S.wheelZRear - zc });
  g.paint.translate(0, 0, zc); g.dark.translate(0, 0, zc);
  const wheel = new THREE.CylinderGeometry(S.wheelRadius, S.wheelRadius, SEDAN_TYRE_MM / 1000 * 1.1, 8, 1).rotateZ(Math.PI / 2);
  return { body: g, wheel };
}

/** Ground frame → the sedan stand-in, stretched to this variant's size (as the sedan body is). */
export function farMatrix(v: TrafficVariant): THREE.Matrix4 {
  return new THREE.Matrix4().makeScale(v.dims.halfWidth / S.halfWidth, v.dims.height / S.height, v.dims.halfLength / S.halfLength);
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

/**
 * A car file drawn as a shape of its own (shapes.ts), built to its spec-sheet length, width and height, with the
 * wheels at its wheelbase and track. The wheels are the sedan's, scaled to the tyre.
 */
export function variantFromShape(f: Pick<CarFile, 'id' | 'specs'>, kind: ShapeKind): TrafficVariant {
  const s = f.specs as Specs, w = wheels(s);
  const L = s.lengthMm / 1000, W = s.widthMm / 1000, H = s.heightMm / 1000;
  const zF = L / 2 - (L - w.wheelbase) * FRONT_OVERHANG[kind];
  const rideHeight = w.r + DEFAULT_CAR.tuning.suspRest - 0.05; // as car/carFile.ts carSpecFromFile
  const dims: CarSpec['dims'] = {
    halfWidth: W / 2, halfLength: L / 2, centerZ: 0, height: H, wheelRadius: w.r, wheelX: w.track / 2,
    wheelZFront: zF, wheelZRear: zF - w.wheelbase, wheelCenterY: w.r, rideHeight,
  };
  const ws = w.r / S.wheelRadius;
  return {
    id: f.id, dims, body: new THREE.Matrix4(),
    shadow: new THREE.Matrix4().makeScale(dims.halfWidth / S.halfWidth, 1, dims.halfLength / S.halfLength)
      .multiply(new THREE.Matrix4().makeTranslation(0, S.rideHeight, -S.centerZ)),
    wheelScale: new THREE.Vector3(w.widthMm / SEDAN_TYRE_MM, ws, ws),
    // the same share of the height as the sedan's box (9 % … 84 % of the roof height)
    box: { halfY: 0.375 * H, y: 0.465 * H - rideHeight },
    shape: { id: f.id, ...buildShape(kind, { L, W, H, r: w.r, zF, zR: zF - w.wheelbase }) },
  };
}

let loading: Promise<TrafficVariant[]> | null = null;
/**
 * Load the traffic variants once: the stretched-sedan car files, plus the first `shapes` cars drawn as a shape of
 * their own (quality.trafficShapes). A car file that can't be read is left out.
 */
export function trafficVariants(shapes: number = quality.trafficShapes): Promise<TrafficVariant[]> {
  const skip = (e: unknown) => { console.warn('[traffic]', e); return null; };
  loading ??= Promise.all([
    ...TRAFFIC_CARS.map((id) => fetchCarFile(id).then(variantFromFile).catch(skip)),
    ...TRAFFIC_SHAPE_CARS.slice(0, shapes).map(([id, kind, specs]) =>
      (specs ? Promise.resolve({ id, specs }) : fetchCarFile(id)).then((f) => variantFromShape(f, kind)).catch(skip)),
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

const _wp = new THREE.Vector3(), _wq = new THREE.Quaternion(), _ws = new THREE.Vector3();
const _x = new THREE.Vector3(1, 0, 0);
/** World matrix of wheel k (0 FL, 1 FR, 2 RL, 3 RR) spun by `spin` rad, for a car whose ground-frame pose is `ground`. */
export function wheelMatrix(v: TrafficVariant, k: number, spin: number, ground: THREE.Matrix4, out: THREE.Matrix4): THREE.Matrix4 {
  const d = v.dims, left = k % 2 === 0;
  _wp.set(left ? d.wheelX : -d.wheelX, d.wheelCenterY, k < 2 ? d.wheelZFront : d.wheelZRear);
  _ws.copy(v.wheelScale);
  _wq.setFromAxisAngle(_x, spin);
  if (!left) _ws.x = -_ws.x; // right-hand wheels: the sedan's left wheel, mirrored
  return out.compose(_wp, _wq, _ws).premultiply(ground);
}
