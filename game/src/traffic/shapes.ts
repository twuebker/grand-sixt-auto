import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Simple procedural traffic bodies (SUV, van, pickup) in the plain low-poly style of the basic traffic sedan, and a
 * sedan in the same style: the far-away stand-in (LOD) for the detailed sedan model (traffic.ts).
 * Each body is a few side profiles extruded across the car (bevelled edges, wheel arches cut out), in two parts:
 *  - `paint`: the panels, drawn with the traffic paint material (one colour per car);
 *  - `dark`: glass, grille, bumpers, lamps and the bed cover, with their colour in the vertex colours.
 * The wheels are not part of it: traffic draws them with the sedan's instanced tyres and rims.
 * Ground frame: y = 0 on the road, +Z forward, +X left, centred on the body's length; metres.
 */
export type ShapeKind = 'suv' | 'van' | 'pickup' | 'sedan';

/** Outer size and wheel positions (wheel centres at y = r). */
export interface ShapeSize { L: number; W: number; H: number; r: number; zF: number; zR: number }

type P = [number, number]; // (z, y) in the side profile

const GLASS = 0x0a0e13, TRIM = 0x141518, HEAD = 0xe4e2da, TAIL = 0x9c1010;

/** Share of the overhang (length − wheelbase) in front of the front axle. */
export const FRONT_OVERHANG: Record<ShapeKind, number> = { suv: 0.48, van: 0.46, pickup: 0.49, sedan: 0.45 };

/** A side profile extruded across the car, `w` wide; the bevel stays inside the outline. */
function extrude(pts: P[], w: number, bevel: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(-z, y)));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.01, w - 2 * bevel), bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel,
    bevelSegments: 1, curveSegments: 1,
  });
  // profile (u = −z, v = y), extrusion d → car (x = d − w/2, y, z): a rotation, so the winding stays
  g.applyMatrix4(new THREE.Matrix4().set(0, 0, 1, -(w / 2 - bevel), 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 0, 1));
  g.deleteAttribute('uv');
  return g;
}

/** Clip a convex profile to z0 ≤ z ≤ z1, y0 ≤ y ≤ y1. */
function clip(pts: P[], z0: number, z1: number, y0: number, y1: number): P[] {
  let out = pts;
  for (const [k, c, s] of [[0, z0, 1], [0, z1, -1], [1, y0, 1], [1, y1, -1]] as const) {
    const inp = out;
    out = [];
    for (let i = 0; i < inp.length; i++) {
      const a = inp[i], b = inp[(i + 1) % inp.length];
      const da = (a[k] - c) * s, db = (b[k] - c) * s;
      if (da >= 0) out.push(a);
      if ((da >= 0) !== (db >= 0)) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
    }
  }
  return out;
}

/** The glass band of a cabin profile: a hair larger than the cabin, so it sits on its surface. */
function glassOf(cabin: P[], z0: number, z1: number, y0: number, y1: number): P[] {
  const zs = cabin.map((p) => p[0]), zc = (Math.min(...zs) + Math.max(...zs)) / 2;
  return clip(cabin.map(([z, y]) => [zc + (z - zc) * 1.012, y]), z0, z1, y0, y1);
}

/** Bottom edge from front to rear: the sill at y0 with an arch over each wheel. */
function sill(s: ShapeSize, y0: number): P[] {
  const pts: P[] = [], ra = s.r + 0.07;
  for (const zc of [s.zF, s.zR]) {
    const dy = y0 - s.r, a0 = Math.atan2(dy, Math.sqrt(Math.max(0, ra * ra - dy * dy)));
    for (let i = 0; i <= 8; i++) { const a = a0 + ((Math.PI - 2 * a0) * i) / 8; pts.push([zc + ra * Math.cos(a), s.r + ra * Math.sin(a)]); }
  }
  return pts;
}

function colored(g: THREE.BufferGeometry, color: number): THREE.BufferGeometry {
  const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}

function box(x: number, y: number, z: number, sx: number, sy: number, sz: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(sx, sy, sz).toNonIndexed().translate(x, y, z);
  g.deleteAttribute('uv');
  return g;
}

/** A pair of lamps (or any part) on both sides, x = ±x. */
function pair(x: number, y: number, z: number, sx: number, sy: number, sz: number, color: number): THREE.BufferGeometry[] {
  return [colored(box(x, y, z, sx, sy, sz), color), colored(box(-x, y, z, sx, sy, sz), color)];
}

export interface ShapeGeometry { paint: THREE.BufferGeometry; dark: THREE.BufferGeometry }

export function buildShape(kind: ShapeKind, s: ShapeSize): ShapeGeometry {
  const h = s.L / 2, W = s.W, H = s.H;
  const paint: THREE.BufferGeometry[] = [], dark: THREE.BufferGeometry[] = [];
  const glass = (pts: P[], w: number) => dark.push(colored(extrude(pts, w, 0.02), GLASS));
  const pillar = (z: number, w: number, y0: number, y1: number) => paint.push(box(0, (y0 + y1) / 2, z, w + 0.05, y1 - y0, 0.12));

  if (kind === 'suv') {
    const yb = 1.02, cw = 0.9 * W;
    paint.push(extrude([...sill(s, 0.3), [-h + 0.05, 0.4], [-h, 0.55], [-h, yb - 0.05], [-h + 0.06, yb], [h - 1.0, yb],
      [h - 0.12, 0.97], [h, 0.88], [h, 0.5], [h - 0.1, 0.36]], W, 0.05));
    const cabin: P[] = [[-h + 0.08, yb - 0.05], [-h + 0.12, H - 0.04], [-h + 0.25, H], [h - 1.75, H], [h - 1.05, yb - 0.05]];
    paint.push(extrude(cabin, cw, 0.05));
    glass(glassOf(cabin, -h, h, yb + 0.04, H - 0.12), cw + 0.03);
    pillar((-h + 0.25 + h - 1.75) / 2, cw, yb, H - 0.08);
    dark.push(colored(box(0, 0.73, h, W * 0.5, 0.2, 0.03), TRIM), colored(box(0, 0.56, h, W - 0.1, 0.1, 0.04), TRIM),
      colored(box(0, 0.56, -h, W - 0.1, 0.1, 0.04), TRIM),
      ...pair(W / 2 - 0.22, 0.8, h, 0.34, 0.09, 0.03, HEAD), ...pair(W / 2 - 0.12, 0.88, -h, 0.22, 0.14, 0.03, TAIL));
  } else if (kind === 'van') {
    const body: P[] = [...sill(s, 0.32), [-h + 0.03, 0.4], [-h, 0.5], [-h, H - 0.05], [-h + 0.05, H], [h - 1.45, H],
      [h - 0.65, 1.2], [h - 0.05, 1.02], [h, 0.95], [h, 0.5], [h - 0.1, 0.36]];
    paint.push(extrude(body, W, 0.06));
    // windscreen and the cab's side windows; the load area has none
    const cab: P[] = [[h - 2.0, 1.0], [h - 2.0, H], [h - 1.45, H], [h - 0.65, 1.2], [h - 0.6, 1.0]];
    glass(glassOf(cab, h - 1.95, h + 0.1, 1.22, H - 0.35), W + 0.03);
    dark.push(colored(box(0, 0.75, h, W * 0.45, 0.22, 0.03), TRIM), colored(box(0, 0.56, h, W - 0.06, 0.12, 0.04), TRIM),
      colored(box(0, 0.56, -h, W - 0.06, 0.12, 0.04), TRIM),
      ...pair(W / 2, 0.95, -0.05, 0.03, 0.1, s.L - 1.2, TRIM), // rub strips along the sides
      ...pair(W / 2 - 0.25, 0.88, h, 0.36, 0.12, 0.03, HEAD), ...pair(W / 2 - 0.06, 1.0, -h, 0.12, 0.5, 0.03, TAIL));
  } else if (kind === 'sedan') {
    // a three-box saloon: bonnet, cabin with a sloped windscreen and rear window, boot
    const yb = 0.86, cw = 0.88 * W;
    paint.push(extrude([...sill(s, 0.28), [-h + 0.05, 0.38], [-h, 0.5], [-h, yb - 0.05], [-h + 0.06, yb], [h - 0.95, yb - 0.02],
      [h - 0.12, 0.76], [h, 0.68], [h, 0.46], [h - 0.1, 0.34]], W, 0.05));
    const cabin: P[] = [[-h + 0.8, yb - 0.04], [-h + 1.3, H - 0.02], [-h + 1.5, H], [h - 2.0, H], [h - 1.3, yb - 0.04]];
    paint.push(extrude(cabin, cw, 0.06));
    glass(glassOf(cabin, -h, h, yb + 0.03, H - 0.09), cw + 0.03);
    pillar((-h + 1.5 + h - 2.0) / 2, cw, yb, H - 0.06);
    dark.push(colored(box(0, 0.6, h, W * 0.45, 0.14, 0.03), TRIM), colored(box(0, 0.45, h, W - 0.1, 0.1, 0.04), TRIM),
      colored(box(0, 0.45, -h, W - 0.1, 0.1, 0.04), TRIM),
      ...pair(W / 2 - 0.22, 0.68, h, 0.34, 0.08, 0.03, HEAD), ...pair(W / 2 - 0.14, 0.76, -h, 0.26, 0.1, 0.03, TAIL));
  } else {
    // an everyday double-cab pickup: bonnet, a cab with rounded edges, an open load bed with walls and a tailgate
    const yb = 1.1, yFloor = 0.86, cw = 0.94 * W, back = h - 3.0, wall = 0.06;
    paint.push(extrude([...sill(s, 0.36), [-h + 0.04, 0.46], [-h, 0.58], [-h, yFloor], [back, yFloor], [back, yb], [h - 1.2, yb],
      [h - 0.14, 1.03], [h, 0.95], [h, 0.56], [h - 0.12, 0.42]], W, 0.05));
    const cabin: P[] = [[back, yb - 0.05], [back + 0.04, H - 0.06], [back + 0.2, H], [h - 1.95, H], [h - 1.25, yb - 0.05]];
    paint.push(extrude(cabin, cw, 0.09));
    glass(glassOf(cabin, back - 0.2, h, yb + 0.05, H - 0.13), cw + 0.03);
    pillar(h - 2.45, cw, yb, H - 0.09);
    // bed: side walls and tailgate in paint, a dark floor liner
    const bz0 = -h, bz1 = back, bl = bz1 - bz0, wy = (yFloor + yb) / 2, wh = yb - yFloor;
    paint.push(box(W / 2 - wall / 2, wy, (bz0 + bz1) / 2, wall, wh, bl), box(-(W / 2 - wall / 2), wy, (bz0 + bz1) / 2, wall, wh, bl),
      box(0, wy, bz0 + wall / 2, W, wh, wall));
    dark.push(colored(box(0, yFloor + 0.005, (bz0 + bz1) / 2, W - 2 * wall, 0.02, bl - 2 * wall), TRIM),
      colored(box(0, 0.78, h, W * 0.55, 0.26, 0.03), TRIM), colored(box(0, 0.6, h, W - 0.1, 0.12, 0.04), TRIM),
      colored(box(0, 0.6, -h, W - 0.1, 0.12, 0.04), TRIM),
      ...pair(W / 2 - 0.2, 0.88, h, 0.34, 0.1, 0.03, HEAD), ...pair(W / 2 - 0.05, 0.95, -h, 0.1, 0.22, 0.03, TAIL));
  }
  return { paint: mergeGeometries(paint)!, dark: mergeGeometries(dark)! };
}
