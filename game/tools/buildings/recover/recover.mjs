// node tools/buildings/recover/recover.mjs [Building_Small_1 ...]
// Phase 1 of the building generator: recover which kit pieces the 3 artist-made MegaKit example buildings are made of.
//
// Each example is one merged mesh (one primitive per material). We split every primitive into connected parts (by its
// own index buffer, so neighbouring pieces stay separate) and do the same for every kit piece. Then:
//   pass 1 (rigid): match each example part against kit parts with the same triangle and vertex count under the
//     8 Y-transforms (rotation 0/90/180/270°, with or without mirroring local X); every vertex must land within 4 mm.
//     A placement (piece, rotation, mirror, position) is accepted when ≥ 50 % of the piece's triangles are found at
//     that same transform. Greedy by explained triangles; each example part is used once.
//   pass 2 (scaled): the artists also squashed some pieces (e.g. a 1 m cornice as a 0.54 m belt course). Over the
//     leftover parts, an anchor part (≥ 4 triangles) proposes a per-axis scale from its bounding box; the hypothesis is
//     accepted only if ≥ 60 % of the whole piece's triangles land vertex-exact on leftover parts (hidden faces
//     against a wall were often deleted).
// Ties between pieces with identical geometry (Brick_Plain_3 vs Brick_Plain_3_noWear differ only in the vertex-colour
// wear mask) are broken by comparing COLOR_0. Mirrored L == unmirrored R is resolved in favour of no mirror.
//
// Transform convention of the output: world = position + Ry(rotationY) · Mx · S · local, where Mx = diag(-1, 1, 1) if
// mirror, S = diag(scale) (1 if absent) and Ry is three.js' rotation about +Y (+90° turns +Z into +X).
// Writes data/buildings/examples/<name>.json and prints the coverage report.
import { NodeIO } from '@gltf-transform/core';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..'); // repo root
const PIECES = path.join(root, 'assets-src/buildings/megakit/Exports/glTF (Godot)');
const OUT = path.join(root, 'data/buildings/examples');
const EXAMPLES = process.argv.slice(2).length ? process.argv.slice(2) : ['Building_Large_2', 'Building_Medium_2_001', 'Building_Small_1'];
const SKIP = /^(Building_|Street_|Decal_|Sidewalk_)/; // street pieces and decals are never part of a building
const TOL = 0.004; // metres
const RIGID_MIN = 0.5, SCALED_MIN = 0.6;
const io = new NodeIO();

const r3 = (v) => v.map((x) => Math.round(x * 1000) / 1000 + 0); // + 0 turns -0 into 0
const near = (a, b, t = 0.01) => Math.abs(a - b) < t;
const qkey = (p) => `${Math.round(p[0] * 2000)},${Math.round(p[1] * 2000)},${Math.round(p[2] * 2000)}`;

// ---------- geometry: primitive → connected parts ----------
function parts(prim) {
  const mat = prim.getMaterial()?.getName();
  const pos = prim.getAttribute('POSITION').getArray();
  const colA = prim.getAttribute('COLOR_0');
  const col = colA?.getArray();
  const cs = colA?.getElementSize() ?? 0, cn = col instanceof Uint16Array ? 65535 : col instanceof Uint8Array ? 255 : 1;
  const idx = prim.getIndices().getArray();
  const n = pos.length / 3;
  const parent = new Int32Array(n).map((_, i) => i);
  const find = (a) => { while (parent[a] !== a) a = parent[a] = parent[parent[a]]; return a; };
  for (let t = 0; t < idx.length; t += 3) { const a = find(idx[t]); parent[find(idx[t + 1])] = a; parent[find(idx[t + 2])] = a; }
  const groups = new Map();
  for (let t = 0; t < idx.length; t += 3) {
    const r = find(idx[t]);
    let g = groups.get(r);
    if (!g) groups.set(r, (g = { tris: 0, verts: new Set(), tri: [] }));
    g.tris++;
    g.tri.push([0, 1, 2].map((k) => [pos[idx[t + k] * 3], pos[idx[t + k] * 3 + 1], pos[idx[t + k] * 3 + 2]]));
    for (let k = 0; k < 3; k++) g.verts.add(idx[t + k]);
  }
  return [...groups.values()].map((g) => {
    // unique positions (split copies collapse); colour = mean RGB of the copies
    const uniq = new Map();
    for (const v of g.verts) {
      const p = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
      const c = cs ? (col[v * cs] + col[v * cs + 1] + col[v * cs + 2]) / (3 * cn) : 0;
      const k = qkey(p), u = uniq.get(k);
      if (u) { u.c += c; u.n++; } else uniq.set(k, { p, c, n: 1 });
    }
    const us = [...uniq.values()];
    const pts = us.map((u) => u.p), cols = us.map((u) => u.c / u.n);
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], c = [0, 0, 0];
    for (const p of pts) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); c[k] += p[k] / pts.length; }
    return { mat, tris: g.tris, tri: g.tri, pts, cols, min, max, c, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
  });
}

// ---------- the 8 transforms (rotation r·90° about Y after an optional mirror of local X), optionally scaled ----------
const XF = [];
for (const mirror of [false, true]) for (let r = 0; r < 4; r++) XF.push({ r, mirror });
function apply(xf, s = [1, 1, 1]) {
  const a = (xf.r * Math.PI) / 2, c = Math.round(Math.cos(a)), sn = Math.round(Math.sin(a)), m = xf.mirror ? -1 : 1;
  return ([x, y, z]) => { const mx = m * x * s[0], yy = y * s[1], zz = z * s[2]; return [mx * c + zz * sn, yy, -mx * sn + zz * c]; };
}
/** local size → world size under rotation r (90° swaps X and Z) */
const worldSize = (r, s) => (r % 2 ? [s[2], s[1], s[0]] : s);

// ---------- spatial hash: point → [{ id, c }] within TOL ----------
function makeHash() {
  const g = new Map();
  const cell = (x) => Math.floor(x / 0.05);
  return {
    add(p, id, c) { const k = `${cell(p[0])},${cell(p[1])},${cell(p[2])}`; (g.get(k) ?? g.set(k, []).get(k)).push({ p, id, c }); },
    find(q) {
      const out = [];
      const cx = cell(q[0]), cy = cell(q[1]), cz = cell(q[2]);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
        for (const e of g.get(`${cx + i},${cy + j},${cz + k}`) ?? []) {
          if (Math.abs(e.p[0] - q[0]) < TOL && Math.abs(e.p[1] - q[1]) < TOL && Math.abs(e.p[2] - q[2]) < TOL) out.push(e);
        }
      }
      return out;
    },
  };
}

// ---------- triangles: area, closest point, spatial grid ----------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const triArea = ([a, b, c]) => Math.hypot(...cross(sub(b, a), sub(c, a))) / 2;
/** squared distance from p to triangle abc (Ericson, Real-Time Collision Detection 5.1.5) */
function distTri2(p, [a, b, c]) {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  let q;
  if (d1 <= 0 && d2 <= 0) q = a;
  else {
    const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
    if (d3 >= 0 && d4 <= d3) q = b;
    else {
      const vc = d1 * d4 - d3 * d2;
      if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); q = [a[0] + v * ab[0], a[1] + v * ab[1], a[2] + v * ab[2]]; }
      else {
        const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
        if (d6 >= 0 && d5 <= d6) q = c;
        else {
          const vb = d5 * d2 - d1 * d6;
          if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); q = [a[0] + w * ac[0], a[1] + w * ac[1], a[2] + w * ac[2]]; }
          else {
            const va = d3 * d6 - d5 * d4;
            if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + (d5 - d6)); q = [b[0] + w * (c[0] - b[0]), b[1] + w * (c[1] - b[1]), b[2] + w * (c[2] - b[2])]; }
            else { const den = 1 / (va + vb + vc), v = vb * den, w = vc * den; q = [a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w]; }
          }
        }
      }
    }
  }
  const d = sub(p, q);
  return dot(d, d);
}
/** grid of triangles; near(p, tol, want?) = is p within tol of a triangle (whose id passes `want`) */
function makeTriGrid(list) {
  const C = 0.25, g = new Map(), cell = (x) => Math.floor(x / C);
  for (const it of list) {
    const lo = [0, 1, 2].map((k) => cell(Math.min(it.t[0][k], it.t[1][k], it.t[2][k]) - 0.01));
    const hi = [0, 1, 2].map((k) => cell(Math.max(it.t[0][k], it.t[1][k], it.t[2][k]) + 0.01));
    for (let i = lo[0]; i <= hi[0]; i++) for (let j = lo[1]; j <= hi[1]; j++) for (let k = lo[2]; k <= hi[2]; k++) {
      const key = `${i},${j},${k}`;
      (g.get(key) ?? g.set(key, []).get(key)).push(it);
    }
  }
  return {
    near(p, tol, want) {
      for (const it of g.get(`${cell(p[0])},${cell(p[1])},${cell(p[2])}`) ?? []) {
        if ((!want || want(it.id)) && distTri2(p, it.t) < tol * tol) return true;
      }
      return false;
    },
  };
}

// ---------- kit library ----------
// Thresholds count only the exterior: Brick_Plain_3 is 2 brick + 4 interior-wall triangles, and its interior quad
// alone must not count as "67 % of a Brick_Plain_3".
const INTERIOR = new Set(['MI_InteriorWall', 'MI_InteriorFloor', 'MI_InteriorRoof']);
const outerFrac = (pc, ids) => ids.reduce((s, i) => s + pc.parts[i].w, 0) / pc.outer;
async function readPrims(file) {
  const doc = await io.read(file);
  return { prims: doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives()), node: doc.getRoot().listNodes()[0] };
}
console.time('library');
const library = [];
for (const f of fs.readdirSync(PIECES).filter((f) => f.endsWith('.gltf'))) {
  const name = f.replace('.gltf', '');
  if (SKIP.test(name)) continue;
  const { prims, node } = await readPrims(path.join(PIECES, f));
  const ps = prims.flatMap(parts);
  // Brick_CornerColumn_Center_Half carries a -90° node rotation: bake it in, the library is in piece space as placed
  const q = node.getRotation(), nr = ((Math.round((2 * Math.atan2(q[1], q[3])) / (Math.PI / 2)) % 4) + 4) % 4;
  if (nr) {
    const f = apply({ r: nr, mirror: false });
    for (const p of ps) { p.pts = p.pts.map(f); p.tri = p.tri.map((t) => t.map(f)); p.c = f(p.c); p.size = worldSize(nr, p.size); }
  }
  for (const p of ps) p.w = INTERIOR.has(p.mat) ? 0 : p.tris;
  if (!ps.some((p) => p.w)) for (const p of ps) p.w = p.tris; // a piece that is only interior (Brick_InteriorWall_3)
  library.push({ name, parts: ps, tris: ps.reduce((s, p) => s + p.tris, 0), outer: ps.reduce((s, p) => s + p.w, 0) });
}
const byTris = new Map();
for (const pc of library) pc.parts.forEach((p, i) => (byTris.get(p.tris) ?? byTris.set(p.tris, []).get(p.tris)).push({ pc, i, p }));
console.timeEnd('library');
console.log(`${library.length} kit pieces, ${library.reduce((s, p) => s + p.parts.length, 0)} parts`);

/** Try to find kit part p (under transform f, offset t) among the example parts in `hash`; → [{ id, err }] */
function locate(p, f, t, hash, ex, want) {
  let ids = null, err = 0;
  for (let k = 0; k < p.pts.length; k++) {
    const v = f(p.pts[k]);
    const hits = hash.find([v[0] + t[0], v[1] + t[1], v[2] + t[2]]).filter((h) => want(h.id) && ex[h.id].tris === p.tris);
    if (!hits.length) return [];
    const here = new Map(hits.map((h) => [h.id, Math.abs(h.c - p.cols[k])]));
    ids = ids ? new Map([...ids].filter(([id]) => here.has(id)).map(([id, e]) => [id, e + here.get(id)])) : here;
    if (!ids.size) return [];
  }
  return [...ids].map(([id, e]) => ({ id, err: e / p.pts.length }));
}

// ---------- match one example ----------
async function recover(name) {
  const { prims } = await readPrims(path.join(PIECES, `${name}.gltf`));
  const ex = prims.flatMap(parts);
  const hash = makeHash();
  ex.forEach((e, id) => { e.id = id; e.pts.forEach((p, k) => hash.add(p, id, e.cols[k])); });
  const total = ex.reduce((s, e) => s + e.tris, 0);
  const used = new Set();
  const placements = [], ambiguities = [];

  /** Greedy accept: best explained triangles first, ties → lower colour error, no mirror, smaller rotation. */
  function accept(cands, min) {
    cands.sort((a, b) => b.found - a.found || a.err - b.err || a.xf.mirror - b.xf.mirror || a.xf.r - b.xf.r);
    for (const c of cands) {
      const claim = [];
      for (const [i, hits] of c.hits) {
        const h = hits.filter((x) => !used.has(x.id) && !claim.some(([, id]) => id === x.id)).sort((a, b) => a.err - b.err)[0];
        if (h) claim.push([i, h.id]);
      }
      const found = claim.reduce((s, [i]) => s + c.pc.parts[i].tris, 0);
      if (found < c.found || outerFrac(c.pc, claim.map(([i]) => i)) < min) {
        // same geometry already taken by a different piece with the same colour error → ambiguous
        const w = placements.find((p) => p.claimIds.has([...c.hits.values()][0]?.[0]?.id));
        if (w && w.piece !== c.pc.name && !c.xf.mirror && w.found === c.found && Math.abs(w.err - c.err) < 1e-3) {
          ambiguities.push({ chosen: w.piece, alsoFits: c.pc.name, at: c.t });
        }
        continue;
      }
      for (const [, id] of claim) used.add(id);
      const materials = {};
      for (const [i, id] of claim) { const km = c.pc.parts[i].mat, em = ex[id].mat; if (km !== em) materials[km] = em; }
      placements.push({ piece: c.pc.name, xf: c.xf, t: c.t, scale: c.scale, found, frac: outerFrac(c.pc, claim.map(([i]) => i)), err: c.err, materials, claimIds: new Set(claim.map(([, id]) => id)) });
    }
  }

  // pass 1: rigid
  const votes = new Map();
  for (const e of ex) {
    for (const { pc, i, p } of byTris.get(e.tris) ?? []) {
      if (p.pts.length !== e.pts.length || !near(p.size[1], e.size[1])) continue;
      for (const xf of XF) {
        const ws = worldSize(xf.r, p.size);
        if (!near(ws[0], e.size[0]) || !near(ws[2], e.size[2])) continue;
        const f = apply(xf), tc = f(p.c), t = r3([e.c[0] - tc[0], e.c[1] - tc[1], e.c[2] - tc[2]]);
        const hits = locate(p, f, t, { find: (q) => hash.find(q) }, ex, (id) => id === e.id);
        if (!hits.length) continue;
        const key = `${pc.name}|${xf.r}|${xf.mirror}|${t.map((x) => x.toFixed(2))}`;
        let v = votes.get(key);
        if (!v) votes.set(key, (v = { pc, xf, t, hits: new Map() }));
        (v.hits.get(i) ?? v.hits.set(i, []).get(i)).push(...hits);
      }
    }
  }
  const score = (v) => {
    let found = 0, err = 0, n = 0;
    for (const [i, hs] of v.hits) { found += v.pc.parts[i].tris; err += Math.min(...hs.map((h) => h.err)); n++; }
    return { ...v, found, err: err / n };
  };
  accept([...votes.values()].map(score).filter((v) => outerFrac(v.pc, [...v.hits.keys()]) >= RIGID_MIN), RIGID_MIN);
  const rigidMatched = [...used].reduce((s, id) => s + ex[id].tris, 0);

  // pass 2: scaled, over the leftovers
  const tried = new Set(), cands2 = [];
  const free = (id) => !used.has(id);
  for (const e of ex) {
    if (used.has(e.id) || e.tris < 4) continue;
    for (const { pc, p } of byTris.get(e.tris) ?? []) {
      if (p.pts.length !== e.pts.length) continue;
      for (const xf of XF) {
        const ws = worldSize(xf.r, p.size);
        const sw = ws.map((L, k) => (L > 0.01 ? e.size[k] / L : e.size[k] < 0.01 ? 1 : NaN));
        if (sw.some((s) => !(s > 0.2 && s < 5)) || sw.every((s) => near(s, 1, 0.005))) continue;
        const s = r3(worldSize(xf.r, sw));
        const f = apply(xf, s), tc = f(p.c), t = r3([e.c[0] - tc[0], e.c[1] - tc[1], e.c[2] - tc[2]]);
        const key = `${pc.name}|${xf.r}|${xf.mirror}|${t}|${s}`;
        if (tried.has(key)) continue;
        tried.add(key);
        const hits = new Map();
        let found = 0, err = 0;
        pc.parts.forEach((q, j) => { const h = locate(q, f, t, hash, ex, free); if (h.length) { hits.set(j, h); found += q.tris; err += Math.min(...h.map((x) => x.err)); } });
        if (outerFrac(pc, [...hits.keys()]) >= SCALED_MIN) cands2.push({ pc, xf, t, scale: s, hits, found, err: err / hits.size });
      }
    }
  }
  accept(cands2, SCALED_MIN);

  // pass 3: height-stretched pieces. The artists also moved the top edge loop of some pieces up or down (a 3 m column
  // stretched to a 6 m ground floor, a 1 m cornice squashed to a 0.54 m belt course) and sometimes deleted the inner
  // loops. Model: local y ≤ a moves by t0, y ≥ b by t1, linear in between. Parts of the piece are matched by their
  // X/Z footprint; their bottom/top heights give t0, t1, a and b. Verified surface-to-surface (vertex correspondence
  // is lost when loops are deleted): ≥ 85 % of the stretched piece's area must lie on leftover example triangles.
  const leftTris = makeTriGrid(ex.filter((e) => !used.has(e.id)).flatMap((e) => e.tri.map((t) => ({ t, id: e.id }))));
  const groups = new Map();
  for (const e of ex) {
    if (used.has(e.id)) continue;
    for (const { pc, i, p } of byTris.get(e.tris) ?? []) {
      if (p.pts.length !== e.pts.length) continue;
      for (const xf of XF) {
        const ws = worldSize(xf.r, p.size);
        if (!near(ws[0], e.size[0]) || !near(ws[2], e.size[2])) continue;
        const tc = apply(xf)(p.c), tx = r3([e.c[0] - tc[0]])[0], tz = r3([e.c[2] - tc[2]])[0];
        const key = `${pc.name}|${xf.r}|${xf.mirror}|${tx.toFixed(2)},${tz.toFixed(2)}`;
        let g = groups.get(key);
        if (!g) groups.set(key, (g = { pc, xf, tx, tz, m: [] }));
        g.m.push({ i, lo: r3([e.min[1] - p.min[1]])[0], hi: r3([e.max[1] - p.max[1]])[0], kmin: p.min[1], kmax: p.max[1] });
      }
    }
  }
  const cands3 = [];
  for (const g of groups.values()) {
    if (!g.m.some((m) => !near(m.lo, m.hi, 0.005))) continue; // nothing stretched: not this pass
    // t0: offset of rigid parts at the bottom, t1: of rigid parts at the top
    const rigid = new Map();
    for (const m of g.m) if (near(m.lo, m.hi, 0.002)) rigid.set(m.lo, (rigid.get(m.lo) ?? 0) + 1);
    const offs = [...rigid.keys()].sort((a, b) => a - b);
    if (offs.length < 1) continue;
    const tried3 = new Set();
    for (const t0 of offs) for (const t1 of [...offs, ...g.m.map((m) => m.hi)]) {
      if (near(t0, t1, 0.005) || tried3.has(`${t0}|${t1}`)) continue;
      tried3.add(`${t0}|${t1}`);
      const a = Math.max(-Infinity, ...g.m.filter((m) => near(m.lo, t0, 0.002) && near(m.hi, t0, 0.002)).map((m) => m.kmax));
      const b = Math.min(Infinity, ...g.m.filter((m) => near(m.lo, t1, 0.002) && near(m.hi, t1, 0.002)).map((m) => m.kmin), ...g.m.filter((m) => near(m.hi, t1, 0.002)).map((m) => m.kmax));
      if (!(a <= b + 1e-6) || !isFinite(a) || !isFinite(b)) continue;
      if (b - a + (t1 - t0) < 0.005) continue; // the stretched band must keep a height (no flattening a piece)
      const remap = (y) => (y <= a ? y + t0 : y >= b ? y + t1 : y + t0 + ((y - a) / (b - a || 1)) * (t1 - t0));
      const f = apply(g.xf), t = [g.tx, 0, g.tz];
      const place = (v) => { const w = f([v[0], remap(v[1]), v[2]]); return [w[0] + t[0], w[1], w[2] + t[2]]; };
      // kit area on example surface
      let area = 0, onArea = 0;
      const placed = [];
      for (const q of g.pc.parts) for (const tri of q.tri) {
        const w = tri.map(place), A = triArea(w);
        placed.push(w);
        if (A < 1e-6) continue;
        area += A;
        const cen = [0, 1, 2].map((k) => (w[0][k] + w[1][k] + w[2][k]) / 3);
        if ([...w, cen].every((pt) => leftTris.near(pt, 0.005, free))) onArea += A;
      }
      if (!area || onArea / area < 0.85) continue;
      // example parts that lie entirely on the stretched piece
      const kitGrid = makeTriGrid(placed.map((tt) => ({ t: tt, id: 0 })));
      const claim = ex.filter((e) => free(e.id) && e.max[1] >= remap(-1e9) - 0.01 && e.pts.every((pt) => kitGrid.near(pt, 0.005)));
      const found = claim.reduce((s, e) => s + e.tris, 0);
      if (found) cands3.push({ pc: g.pc, xf: g.xf, t: r3([g.tx, t0, g.tz]), stretch: { from: r3([a, b]), by: r3([t1 - t0])[0] }, claim, found, frac: onArea / area });
    }
  }
  cands3.sort((x, y) => y.found - x.found || y.frac - x.frac || x.xf.mirror - y.xf.mirror || x.xf.r - y.xf.r);
  for (const c of cands3) {
    const claim = c.claim.filter((e) => !used.has(e.id));
    if (claim.length < c.claim.length * 0.9) continue;
    for (const e of claim) used.add(e.id);
    const materials = {};
    placements.push({ piece: c.pc.name, xf: c.xf, t: c.t, stretch: c.stretch, found: c.found, frac: c.frac, err: 0, materials, claimIds: new Set(claim.map((e) => e.id)) });
  }

  const matched = [...used].reduce((s, id) => s + ex[id].tris, 0);
  return { total, rigidMatched, matched, placements, unmatched: ex.filter((e) => !used.has(e.id)), ambiguities };
}

/** Unmatched parts grouped into clusters whose bounding boxes touch (within 2 cm): one cluster ≈ one missing piece. */
function clusters(list) {
  const par = list.map((_, i) => i);
  const find = (a) => { while (par[a] !== a) a = par[a] = par[par[a]]; return a; };
  const touch = (a, b) => [0, 1, 2].every((k) => a.min[k] <= b.max[k] + 0.02 && b.min[k] <= a.max[k] + 0.02);
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (touch(list[i], list[j])) par[find(j)] = find(i);
  const g = new Map();
  for (let i = 0; i < list.length; i++) (g.get(find(i)) ?? g.set(find(i), []).get(find(i))).push(list[i]);
  return [...g.values()].map((ps) => {
    const min = [0, 1, 2].map((k) => Math.min(...ps.map((p) => p.min[k]))), max = [0, 1, 2].map((k) => Math.max(...ps.map((p) => p.max[k])));
    const materials = {};
    for (const p of ps) materials[p.mat] = (materials[p.mat] ?? 0) + p.tris;
    return { tris: ps.reduce((s, p) => s + p.tris, 0), parts: ps.length, materials, min: r3(min), max: r3(max), size: r3(max.map((v, k) => v - min[k])) };
  }).sort((a, b) => b.tris - a.tris);
}

fs.mkdirSync(OUT, { recursive: true });
for (const name of EXAMPLES) {
  console.time(name);
  const res = await recover(name);
  console.timeEnd(name);
  const { total, rigidMatched, matched, placements, unmatched, ambiguities } = res;
  const um = clusters(unmatched);
  const byMat = {};
  for (const e of unmatched) byMat[e.mat] = (byMat[e.mat] ?? 0) + e.tris;
  const counts = {};
  for (const p of placements) counts[p.piece] = (counts[p.piece] ?? 0) + 1;
  const amb = {};
  for (const a of ambiguities) amb[`${a.chosen} | ${a.alsoFits}`] = (amb[`${a.chosen} | ${a.alsoFits}`] ?? 0) + 1;
  const pct = (x) => +((100 * x) / total).toFixed(2);
  const out = {
    name,
    source: `assets-src/buildings/megakit/Exports/glTF (Godot)/${name}.gltf`,
    transform: 'world = position + Ry(rotationY) · (mirror ? diag(-1,1,1) : I) · diag(scale ?? [1,1,1]) · stretchY(local); stretchY: y ≤ from[0] stays, y ≥ from[1] moves by `by`, linear in between',
    coverage: { triangles: total, matched, percent: pct(matched), rigidPercent: pct(rigidMatched), unmatchedByMaterial: byMat },
    pieceCounts: Object.fromEntries(Object.entries(counts).sort((a, b) => b[1] - a[1])),
    placements: placements.map(({ piece, t, xf, scale, stretch, frac, materials }) => ({
      piece, position: t, rotationY: xf.r * 90, mirror: xf.mirror,
      ...(scale ? { scale } : {}),
      ...(stretch ? { stretch } : {}),
      ...(Object.keys(materials).length ? { materials } : {}),
      ...(frac < 1 ? { partial: +frac.toFixed(3) } : {}),
    })),
    unmatched: um,
    ambiguities: amb,
  };
  fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify(out, null, 1));
  if (process.env.DUMP) fs.writeFileSync(process.env.DUMP + `/${name}.unmatched.json`, JSON.stringify(unmatched.map((e) => ({ mat: e.mat, tris: e.tris, min: r3(e.min), max: r3(e.max) }))));
  console.log(`\n### ${name}: ${matched}/${total} triangles = ${out.coverage.percent}%  (rigid ${out.coverage.rigidPercent}%; ${placements.length} placements, ${placements.filter((p) => p.scale).length} scaled, ${placements.filter((p) => p.stretch).length} stretched)`);
  console.log('unmatched by material:', JSON.stringify(byMat));
  console.log(`unmatched clusters: ${um.length}`);
  for (const c of um.slice(0, 10)) console.log(`  ${String(c.tris).padStart(5)} tris  size ${c.size.join(' × ')}  at ${c.min.join(',')}  ${JSON.stringify(c.materials)}`);
  const partial = {};
  for (const p of placements) if (p.frac < 1) partial[p.piece] = `${(p.frac * 100).toFixed(0)}%`;
  console.log('partial pieces:', JSON.stringify(partial));
  console.log('stretched:', JSON.stringify([...new Set(placements.filter((p) => p.stretch).map((p) => `${p.piece} ${p.stretch.from.join('..')} by ${p.stretch.by}`))]));
  console.log('scaled:', JSON.stringify([...new Set(placements.filter((p) => p.scale).map((p) => `${p.piece} ${p.scale.join('×')}`))]));
  console.log('ambiguities:', JSON.stringify(amb));
}
