// node tools/build-logo-shape.mjs <sixt_logo_black_on_white.png>
// Traces the Sixt logo picture into vector outlines for the 3D sign (src/product/sixtSign.ts):
// public/assets/livery/sixt_shape.json = { aspect, letters: Shape[], arc: Shape[] } with Shape = { outer, holes },
// points as [x, y] with the logo 1 wide, x centred on 0, y up from the bottom (0) to 1 / aspect.
// Two scalar fields are contoured at 0.5 with marching squares (sub-pixel, linear interpolation): "darkness" for
// the black letters and "orangeness" for the arc. The loops are simplified (Ramer–Douglas–Peucker) and sorted into
// outlines and holes by nesting.
import sharp from 'sharp';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const [src] = process.argv.slice(2);
if (!src) { console.error('usage: node tools/build-logo-shape.mjs <logo.png>'); process.exit(2); }
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/assets/livery/sixt_shape.json');

const { data, info } = await sharp(src).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const PAD = 2, W = info.width + 2 * PAD, H = info.height + 2 * PAD;
function field(fn) {
  const f = new Float32Array(W * H);
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    const i = (y * info.width + x) * 3;
    f[(y + PAD) * W + x + PAD] = fn(data[i], data[i + 1], data[i + 2]);
  }
  return f;
}
const clamp = (v) => Math.min(1, Math.max(0, v));
const dark = field((r, g, b) => clamp((255 - Math.max(r, g, b)) / 255 * 1.15));
const orange = field((r, g, b) => clamp((r - b) / 180) * clamp((r - 60) / 120));

/** marching squares → closed loops of [x, y] (pixel units) */
function contours(f, iso = 0.5) {
  const v = (x, y) => f[y * W + x];
  // crossing point on a grid edge; edges are keyed so neighbouring cells share them
  const pts = new Map();
  const edgePt = (key, ax, ay, bx, by) => {
    if (!pts.has(key)) { const va = v(ax, ay), vb = v(bx, by), t = (iso - va) / (vb - va); pts.set(key, [ax + (bx - ax) * t, ay + (by - ay) * t]); }
    return key;
  };
  const adj = new Map();
  const link = (a, b) => { (adj.get(a) ?? adj.set(a, []).get(a)).push(b); (adj.get(b) ?? adj.set(b, []).get(b)).push(a); };
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
    const c = [v(x, y) > iso, v(x + 1, y) > iso, v(x + 1, y + 1) > iso, v(x, y + 1) > iso];
    const idx = c[0] * 1 + c[1] * 2 + c[2] * 4 + c[3] * 8;
    if (idx === 0 || idx === 15) continue;
    const top = () => edgePt(`h${x},${y}`, x, y, x + 1, y), bottom = () => edgePt(`h${x},${y + 1}`, x, y + 1, x + 1, y + 1);
    const left = () => edgePt(`v${x},${y}`, x, y, x, y + 1), right = () => edgePt(`v${x + 1},${y}`, x + 1, y, x + 1, y + 1);
    const centre = (v(x, y) + v(x + 1, y) + v(x + 1, y + 1) + v(x, y + 1)) / 4 > iso;
    switch (idx) {
      case 1: case 14: link(left(), top()); break;
      case 2: case 13: link(top(), right()); break;
      case 4: case 11: link(right(), bottom()); break;
      case 8: case 7: link(bottom(), left()); break;
      case 3: case 12: link(left(), right()); break;
      case 6: case 9: link(top(), bottom()); break;
      case 5: if (centre) { link(left(), bottom()); link(top(), right()); } else { link(left(), top()); link(right(), bottom()); } break;
      case 10: if (centre) { link(left(), top()); link(right(), bottom()); } else { link(left(), bottom()); link(top(), right()); } break;
    }
  }
  const seen = new Set(), loops = [];
  for (const start of adj.keys()) {
    if (seen.has(start)) continue;
    const loop = []; let prev = null, cur = start;
    while (cur && !seen.has(cur)) {
      seen.add(cur); loop.push(pts.get(cur));
      const next = adj.get(cur).find((n) => n !== prev && !seen.has(n));
      prev = cur; cur = next;
    }
    if (loop.length > 8) loops.push(loop);
  }
  return loops;
}

function rdp(pts, eps) {
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  let best = -1, bi = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    const d = Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / l;
    if (d > best) { best = d; bi = i; }
  }
  if (best <= eps) return [a, b];
  return [...rdp(pts.slice(0, bi + 1), eps).slice(0, -1), ...rdp(pts.slice(bi), eps)];
}
/** simplify a closed loop: split at the point farthest from the first so both halves have distinct ends */
function simplifyLoop(loop, eps) {
  let far = 0, fd = -1;
  loop.forEach((p, i) => { const d = Math.hypot(p[0] - loop[0][0], p[1] - loop[0][1]); if (d > fd) { fd = d; far = i; } });
  const a = rdp(loop.slice(0, far + 1), eps), b = rdp([...loop.slice(far), loop[0]], eps);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}
const area = (l) => l.reduce((s, p, i) => { const q = l[(i + 1) % l.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
const inside = (pt, l) => {
  let c = false;
  for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
    const [xi, yi] = l[i], [xj, yj] = l[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};

// pixel → logo units: 1 wide, x centred, y up from the bottom of the logo
const all = [dark, orange].map((f) => contours(f).map((l) => simplifyLoop(l, 0.35)).filter((l) => Math.abs(area(l)) > 12));
const xs = all.flat(2).map((p) => p[0]), ys = all.flat(2).map((p) => p[1]);
const minX = Math.min(...xs), maxX = Math.max(...xs), maxY = Math.max(...ys), minY = Math.min(...ys);
const s = 1 / (maxX - minX);
const toUnit = (l) => l.map(([x, y]) => [+((x - (minX + maxX) / 2) * s).toFixed(5), +((maxY - y) * s).toFixed(5)]);
function shapes(loops) {
  // depth by nesting: even depth = outline, odd = hole of the smallest outline containing it
  const ls = loops.map(toUnit);
  const depth = ls.map((l, i) => ls.filter((o, j) => j !== i && inside(l[0], o)).length);
  const outs = ls.map((l, i) => ({ l, i })).filter(({ i }) => depth[i] % 2 === 0);
  const res = outs.map(({ l }) => ({ outer: area(l) < 0 ? l.slice().reverse() : l, holes: [] })); // outlines CCW (y up)
  ls.forEach((l, i) => {
    if (depth[i] % 2 === 0) return;
    const host = outs.map((o, k) => ({ k, a: Math.abs(area(o.l)) })).filter(({ k }) => inside(l[0], outs[k].l)).sort((p, q) => p.a - q.a)[0];
    if (host) res[host.k].holes.push(area(l) > 0 ? l.slice().reverse() : l);
  });
  return res;
}
const result = { aspect: +((maxX - minX) / (maxY - minY)).toFixed(4), letters: shapes(all[0]), arc: shapes(all[1]) };
fs.writeFileSync(out, JSON.stringify(result));
const count = (sh) => sh.map((x) => x.outer.length + x.holes.reduce((a, h) => a + h.length, 0)).reduce((a, b) => a + b, 0);
console.log(`${out}: aspect ${result.aspect}, letters ${result.letters.length} shapes (${count(result.letters)} pts), arc ${result.arc.length} (${count(result.arc)} pts)`);
