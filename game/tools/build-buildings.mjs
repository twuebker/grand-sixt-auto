// node tools/build-buildings.mjs
// Builds the city's buildings from the Quaternius Downtown City MegaKit (CC0). The raw kit lives in
// ../assets-src/buildings/megakit/ (not committed). Writes to public/assets/world/buildings/:
//   buildings.glb       full 3D version: one mesh per building type, every kit piece merged into one primitive.
//                       Each vertex carries `_SLOT` (the kit material it had); the game samples all kit textures
//                       from one texture array, so a building type is one draw call. Desktop High, near only.
//   kit_c_1k.webp, kit_n_1k.webp   the kit textures (3D version), stacked into one vertical strip per kind.
//   buildings_flat.glb  flat version ("GTA 3 style"): one quad per kit piece on the facade, `_LAYER` = which baked
//                       piece picture. ~1–2k triangles per building. Phones, and distance on desktop.
//   flat_c.webp, flat_n.webp   the baked piece pictures (colour with glass/empty mask in alpha; normals), one strip.
//   buildings.json      slots, layers, flat layers and the building types (footprint, height, triangles).
// The bake renders every kit piece head-on in headless Chrome with the game's own building material
// (tools/buildings/bake.html), so the flat buildings match the 3D ones.
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { weld, meshopt, prune } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import sharp from 'sharp';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromePath } from './chrome.mjs';
import { BUILDINGS, SLOTS, SLOT_NAMES, LAYERS } from './buildings/recipes.mjs';
import { assemble, DOORS } from './buildings/assemble.mjs';

await MeshoptEncoder.ready;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KIT = path.resolve(root, '../assets-src/buildings/megakit');
const PIECES = path.join(KIT, 'Exports/glTF (Godot)');
const OUT = path.join(root, 'public/assets/world/buildings');
if (!fs.existsSync(PIECES)) { console.error(`MegaKit not found at ${PIECES}`); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

// ---------- kit pieces: read once; keep only the materials that have a slot (no glass, no interior faces) ----------
const pieceCache = new Map();
async function piece(name) {
  if (pieceCache.has(name)) return pieceCache.get(name);
  const doc = await io.read(path.join(PIECES, `${name}.gltf`));
  const prims = [];
  let maxY = 0;
  const all = doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives());
  // glass in front of a fake interior is dropped (the interior gets a glassy finish); door glass stays, dark
  const hasInterior = all.some((p) => p.getMaterial()?.getName().startsWith('MI_FakeInterior'));
  for (const p of all) {
    const mat = p.getMaterial()?.getName();
    const slot = SLOTS[mat];
    if (slot === undefined || (mat === 'MI_Glass' && hasInterior)) continue;
    const pos = p.getAttribute('POSITION').getArray();
    for (let k = 1; k < pos.length; k += 3) maxY = Math.max(maxY, pos[k]);
    prims.push({ slot, pos, nrm: p.getAttribute('NORMAL').getArray(), uv: p.getAttribute('TEXCOORD_0').getArray(), idx: p.getIndices().getArray() });
  }
  const res = { name, prims, maxY };
  pieceCache.set(name, res);
  return res;
}

/** Merge placed pieces into flat arrays (each piece turned by its yaw and moved to its place). */
function mergeParts(parts) {
  let nv = 0, ni = 0;
  for (const p of parts) for (const q of p.piece.prims) { nv += q.pos.length / 3; ni += q.idx.length; }
  const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), slot = new Float32Array(nv);
  const idx = new Uint32Array(ni);
  let v = 0, i = 0;
  for (const p of parts) {
    const c = Math.cos(p.yaw), s = Math.sin(p.yaw);
    for (const q of p.piece.prims) {
      const n = q.pos.length / 3;
      for (let k = 0; k < n; k++) {
        const x = q.pos[k * 3], z = q.pos[k * 3 + 2], nx = q.nrm[k * 3], nz = q.nrm[k * 3 + 2];
        pos.set([x * c + z * s + p.x, q.pos[k * 3 + 1] + p.y, -x * s + z * c + p.z], (v + k) * 3);
        nrm.set([nx * c + nz * s, q.nrm[k * 3 + 1], -nx * s + nz * c], (v + k) * 3);
        uv.set([q.uv[k * 2], q.uv[k * 2 + 1]], (v + k) * 2);
        slot[v + k] = q.slot;
      }
      for (let k = 0; k < q.idx.length; k++) idx[i + k] = q.idx[k] + v;
      v += n; i += q.idx.length;
    }
  }
  return { pos, nrm, uv, slot, idx };
}

// ---------- flat version: one quad per facade piece ----------
const FLAT_KINDS = new Set(['wall', 'cornice', 'mansard']);
/** which baked picture a placement uses; mansard corners use the plain slope */
const flatLayerOf = (pl) => (pl.name === 'Roof_SlateCornice_Corner' ? 'Roof_SlateCornice_Center' : pl.name);
const ROOF_LAYER = 'Roof_2x2';

function flatGeometry(a, layers) {
  const pos = [], nrm = [], uv = [], lay = [], idx = [];
  const quad = (pts, uvs, n, layer) => {
    const b = pos.length / 3;
    for (let k = 0; k < 4; k++) { pos.push(...pts[k]); nrm.push(...n); uv.push(...uvs[k]); lay.push(layer); }
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  };
  for (const pl of a.placements) {
    if (!FLAT_KINDS.has(pl.kind)) continue;
    const c = Math.cos(pl.yaw), s = Math.sin(pl.yaw);
    // piece space (u along the facade, y up, v out of the wall) → building space
    const tr = (u, y, v) => [u * c + v * s + pl.x, y + pl.y, -u * s + v * c + pl.z];
    const dir = (u, y, v) => [u * c + v * s, y, -u * s + v * c];
    const L = layers.indexOf(flatLayerOf(pl)), w = pl.w;
    if (pl.kind === 'mansard') {
      // the slope from the wall top (outer face) up and 2 m inward; hips cut the facade's end modules at 45°
      const h = pieceCache.get('Roof_SlateCornice_Center').maxY, k = Math.hypot(2, h);
      const l = -w / 2 + (pl.hip === -1 ? 2 : 0), r = w / 2 - (pl.hip === 1 ? 2 : 0);
      quad([tr(-w / 2, 0, 0.02), tr(w / 2, 0, 0.02), tr(r, h, -2), tr(l, h, -2)],
        [[0, 1], [1, 1], [(r + w / 2) / w, 0], [(l + w / 2) / w, 0]], dir(0, 2 / k, h / k), L);
      continue;
    }
    const h = pieceCache.get(pl.name).maxY, d = 0.03;
    quad([tr(-w / 2, 0, d), tr(w / 2, 0, d), tr(w / 2, h, d), tr(-w / 2, h, d)], [[0, 1], [1, 1], [1, 0], [0, 0]], dir(0, 0, 1), L);
  }
  // the roof: one quad, the 2 m roof tile repeated
  const { y, x, z } = a.roof, L = layers.indexOf(ROOF_LAYER);
  quad([[-x, y, z], [x, y, z], [x, y, -z], [-x, y, -z]], [[0, z], [x, z], [x, 0], [0, 0]], [0, 1, 0], L);
  return { pos: new Float32Array(pos), nrm: new Float32Array(nrm), uv: new Float32Array(uv), layer: new Float32Array(lay), idx: new Uint32Array(idx) };
}

// ---------- assemble every type ----------
const assembled = [];
for (const recipe of BUILDINGS) {
  const a = assemble(recipe);
  const parts = [];
  for (const pl of a.placements) {
    const pc = await piece(pl.name);
    if (!pl.hiSkip) parts.push({ ...pl, piece: pc });
  }
  assembled.push({ recipe, ...a, hi: mergeParts(parts) });
}
await piece('Roof_SlateCornice_Center');
await piece(ROOF_LAYER);
const flatLayers = [...new Set(assembled.flatMap((a) => a.placements.filter((p) => FLAT_KINDS.has(p.kind)).map(flatLayerOf))), ROOF_LAYER];

async function writeGlb(file, meshes) {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene('buildings');
  for (const { id, attrs, idx } of meshes) {
    const prim = doc.createPrimitive();
    for (const [name, [type, arr]] of Object.entries(attrs)) prim.setAttribute(name, doc.createAccessor().setType(type).setArray(arr).setBuffer(buffer));
    prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(idx).setBuffer(buffer));
    scene.addChild(doc.createNode(id).setMesh(doc.createMesh(id).addPrimitive(prim)));
  }
  await doc.transform(weld({}));
  const tris = Object.fromEntries(scene.listChildren().map((n) => [n.getName(), n.getMesh().listPrimitives()[0].getIndices().getCount() / 3]));
  await doc.transform(prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  if (file) await io.write(path.join(OUT, file), doc);
  return { tris, doc };
}

const hi = await writeGlb('buildings.glb', assembled.map(({ recipe, hi: g }) => ({
  id: recipe.id,
  attrs: { POSITION: ['VEC3', g.pos], NORMAL: ['VEC3', g.nrm], TEXCOORD_0: ['VEC2', g.uv], _SLOT: ['SCALAR', g.slot] },
  idx: g.idx,
})));
const flat = await writeGlb('buildings_flat.glb', assembled.map((a) => {
  const f = flatGeometry(a, flatLayers);
  return { id: a.recipe.id, attrs: { POSITION: ['VEC3', f.pos], NORMAL: ['VEC3', f.nrm], TEXCOORD_0: ['VEC2', f.uv], _LAYER: ['SCALAR', f.layer] }, idx: f.idx };
}));

// ---------- kit texture strips ----------
async function strip(files, size, out, quality) {
  const tiles = await Promise.all(files.map((f) => (f
    ? sharp(path.join(KIT, 'Textures', f)).resize(size, size).ensureAlpha().raw().toBuffer()
    : sharp({ create: { width: size, height: size, channels: 4, background: { r: 128, g: 128, b: 255, alpha: 1 } } }).raw().toBuffer())));
  await sharp(Buffer.concat(tiles), { raw: { width: size, height: size * files.length, channels: 4 } }).webp({ quality }).toFile(path.join(OUT, out));
}
for (const [size, tag] of [[1024, '1k']]) {
  await strip(LAYERS.map((l) => l.c), size, `kit_c_${tag}.webp`, 82);
  await strip(LAYERS.map((l) => l.n), size, `kit_n_${tag}.webp`, 88);
}

// ---------- bake the flat pictures in headless Chrome ----------
const BAKE = 256;
const pieceMeshes = [];
for (const name of flatLayers) {
  // a door frame's picture includes its door
  const parts = [{ x: 0, y: 0, z: 0, yaw: 0, piece: await piece(name) }];
  if (DOORS[name] !== undefined) parts.push({ x: 0.5, y: 0, z: DOORS[name], yaw: 0, piece: await piece('Door_2') });
  const g = mergeParts(parts);
  pieceMeshes.push({ id: name, attrs: { POSITION: ['VEC3', g.pos], NORMAL: ['VEC3', g.nrm], TEXCOORD_0: ['VEC2', g.uv], _SLOT: ['SCALAR', g.slot] }, idx: g.idx });
}
const pieceGlb = Buffer.from(await io.writeBinary((await writeGlb(null, pieceMeshes)).doc)).toString('base64');
const views = flatLayers.map((name) => {
  if (name === ROOF_LAYER) return { name, top: true, w: 2, h: 2 };
  const pl = assembled.flatMap((a) => a.placements).find((q) => flatLayerOf(q) === name);
  return { name, top: false, w: pl.w, h: pieceCache.get(name).maxY };
});
const server = await createServer({ root, logLevel: 'error', server: { port: 5199, strictPort: false, host: '127.0.0.1' } });
await server.listen();
const browser = await chromium.launch({ headless: true, executablePath: chromePath(), args: ['--ignore-gpu-blocklist', '--enable-gpu', process.platform === 'darwin' ? '--use-angle=metal' : '--use-angle=gl'] });
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('bake page:', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.error('bake page:', m.text()); });
  await page.goto(`${server.resolvedUrls.local[0]}tools/buildings/bake.html`);
  await page.waitForFunction(() => window.bake, null, { timeout: 60_000 });
  const res = await page.evaluate((job) => window.bake(job), { glb: pieceGlb, views, size: BAKE, slots: SLOT_NAMES, layers: LAYERS.map((l) => l.id) });
  for (const kind of ['c', 'n']) {
    const png = Buffer.from(res[kind].split(',')[1], 'base64');
    await sharp(png).webp({ quality: kind === 'c' ? 85 : 90, alphaQuality: 100 }).toFile(path.join(OUT, `flat_${kind}.webp`));
  }
} finally {
  await browser.close();
  await server.close();
}

// ---------- metadata + report ----------
const types = BUILDINGS.map((b) => ({ id: b.id, footprint: b.footprint, height: b.height, tris: hi.tris[b.id], trisFlat: flat.tris[b.id] }));
fs.writeFileSync(path.join(OUT, 'buildings.json'), JSON.stringify({ slots: SLOT_NAMES, layers: LAYERS.map((l) => l.id), flatLayers, types }, null, 1));
let total = 0;
for (const f of fs.readdirSync(OUT)) total += fs.statSync(path.join(OUT, f)).size;
console.table(types.map((t) => ({ id: t.id, size: `${t.footprint[0]}×${t.footprint[1]}×${t.height} m`, tris: t.tris, flat: t.trisFlat })));
for (const f of fs.readdirSync(OUT)) console.log(`  ${f.padEnd(22)} ${(fs.statSync(path.join(OUT, f)).size / 1e6).toFixed(2)} MB`);
console.log(`${flatLayers.length} baked pieces; all building assets ${(total / 1e6).toFixed(2)} MB`);
