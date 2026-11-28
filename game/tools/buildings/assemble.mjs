// Lays out the MegaKit pieces of one building type. Returns placements { name, x, y, z, yaw, kind, ... }:
// kind 'wall' | 'cornice' (a facade piece, `w` m wide), 'mansard' (a slate roof module; `hip` -1 / 1 on the facade's
// left / right end, `hiSkip` where the 3D version has the next facade's corner piece instead), 'column', 'roof'
// (a 2 m roof tile), 'prop'.
// Building space: footprint centred on the origin, X = w · 2 m, Z = d · 2 m, ground at y = 0, front facing +Z.
import { STYLES } from './recipes.mjs';

const FLOOR = 3;
/** pieces that are two modules (4 m) wide; all others are one module (2 m) */
const WIDE = new Set(['Brick_Inset', 'Brick_Inset_Window', 'Brick_Inset_Window_Curved', 'Brick_Inset_Window_Curved_Small',
  'Brick_RedWhite_DoubleWindow', 'Brick_Window_CurvedDouble', 'Metal_Window']);
const widthOf = (name) => (WIDE.has(name) ? 2 : 1);
/** door frames → how far the door sits behind the outer face (m) */
export const DOORS = { DoorFrame_Trim: -0.12, DoorFrame_Metal_Single: -0.1, DoorFrame_Wooden: -0.12 };
const COLUMNS = {
  brick: { bottom: 'Brick_CornerColumn_Bottom', center: 'Brick_CornerColumn_Center', top: 'Brick_CornerColumn_Top', cap: 'Brick_CornerColumn_CapShort', outward: true },
  trim: { bottom: 'Trim_Column_Bottom', center: 'Trim_Column_Center', top: 'Trim_Column_Top' },
  metal: { bottom: 'Metal_Column_Bottom', center: 'Metal_Column_Center', top: 'Metal_Column_Top' },
};

/** small deterministic RNG per building, so a rebuild gives the same buildings */
function rng(seed) {
  let s = 0;
  for (const ch of seed) s = (s * 31 + ch.charCodeAt(0)) | 0;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Fill `n` modules with `pattern` (cycled), falling back to `filler` (one module) where a wide piece doesn't fit. */
function fill(n, pattern, filler, offset = 0) {
  const out = [];
  let k = offset, left = n;
  while (left > 0) {
    let p = pattern[k++ % pattern.length];
    if (widthOf(p) > left) p = filler;
    out.push(p);
    left -= widthOf(p);
  }
  return out;
}

export function assemble(b) {
  const st = STYLES[b.style];
  const rnd = rng(b.id);
  const W = b.w, D = b.d, X = W * 2, Z = D * 2;
  const out = [];
  const put = (name, x, y, z, yaw, kind, extra = {}) => out.push({ name, x, y, z, yaw, kind, ...extra });

  // facades: s = 0 front (+Z), 1 right (+X), 2 back (−Z), 3 left (−X); yaw turns a piece's +Z outward
  for (let s = 0; s < 4; s++) {
    const yaw = [0, Math.PI / 2, Math.PI, -Math.PI / 2][s];
    const L = s % 2 === 0 ? W : D;           // modules along this facade
    const out0 = (s % 2 === 0 ? Z : X) / 2;  // distance of the outer face from the centre
    const c = Math.cos(yaw), sn = Math.sin(yaw);
    // local (u along the facade, left → right seen from outside; v outward) → building space
    const at = (u, v) => [u * c + v * sn, -u * sn + v * c];
    const street = b.streetSides.includes(s);
    const row = (pieces, y, kind = 'wall') => {
      let u = -L; // metres from the left end
      for (const p of pieces) {
        const w = widthOf(p) * 2;
        const [x, z] = at(u + w / 2, out0);
        put(p, x, y, z, yaw, kind, { w });
        // door frames come without the door
        if (DOORS[p]) { const [dx, dz] = at(u + w / 2 + 0.5, out0 + DOORS[p]); put('Door_2', dx, y, dz, yaw, 'door'); }
        u += w;
      }
    };
    const pierW = widthOf(st.pier);
    for (let f = 0; f < b.floors; f++) {
      const y = f * FLOOR;
      if (f === 0) {
        if (street) row([st.groundPier, ...fill(L - 2, st.ground, st.ground[0], Math.floor(rnd() * 3)), st.groundPier], y);
        else row(fill(L, [st.backPier], st.filler ?? st.backPier), y);
      } else if (street) {
        row([st.pier, ...fill(L - 2 * pierW, st.bays, st.filler ?? (widthOf(st.bays[0]) === 1 ? st.bays[0] : 'Brick_Plain_3')), st.pier], y);
      } else {
        row(fill(L, [st.backPier, st.back], st.filler ?? st.backPier), y);
      }
    }
    const top = b.floors * FLOOR;
    if (b.roof === 'flat') {
      row(fill(L, [st.cornice], st.cornice), top, 'cornice');
    } else {
      // mansard: a corner piece at the left end of each facade (its right end is the next facade's corner)
      for (let m = 0; m < L; m++) {
        const p = m === 0 ? 'Roof_SlateCornice_Corner' : street && m % 2 === 0 && m < L - 1 ? 'Roof_SlateCornice_Window_1' : 'Roof_SlateCornice_Center';
        const [x, z] = at(-L + m * 2 + 1, out0);
        put(p, x, top, z, yaw, 'mansard', { w: 2, hip: m === 0 ? -1 : m === L - 1 ? 1 : 0, hiSkip: m === L - 1 });
      }
    }
  }

  // corner columns, at the four vertical edges
  const col = COLUMNS[st.column];
  if (col) {
    const corners = [[X / 2, Z / 2, 0], [X / 2, -Z / 2, Math.PI / 2], [-X / 2, -Z / 2, Math.PI], [-X / 2, Z / 2, -Math.PI / 2]];
    for (const [x, z, yaw] of corners) {
      for (let f = 0; f < b.floors; f++) put(f === 0 ? col.bottom : f === b.floors - 1 ? col.top : col.center, x, f * FLOOR, z, col.outward ? yaw : 0, 'column');
      if (col.cap && b.roof === 'flat') put(col.cap, x, b.floors * FLOOR - 2.8, z, yaw, 'column');
    }
  }

  // roof surface (2 m tiles); a mansard's flat top is 2 m in from every side and one floor up
  const inset = b.roof === 'slate' ? 2 : 0, roofY = b.floors * FLOOR + (b.roof === 'slate' ? 3.2 : 0.6) + 0.2;
  for (let x = -X / 2 + inset + 1; x < X / 2 - inset; x += 2) for (let z = -Z / 2 + inset + 1; z < Z / 2 - inset; z += 2) put('Roof_2x2', x, roofY, z, 0, 'roof');
  if (b.roof === 'flat') {
    const n = Math.floor((W * D) / 30) + 1;
    for (let k = 0; k < n; k++) put('Prop_ACUnit', (rnd() - 0.5) * (X - 6), roofY - 0.2, (rnd() - 0.5) * (Z - 6), Math.floor(rnd() * 4) * Math.PI / 2, 'prop');
  }
  return { placements: out, roof: { y: roofY, x: X / 2 - inset, z: Z / 2 - inset } };
}
