// node tools/build-luxury-car.mjs <luxury_concept_car/scene.gltf>
// Builds public/assets/car_luxury/car_hi.glb + car_lo.glb from LagzDesign's "Luxury concept car" (CC-BY 4.0, see
// CREDITS.md; no maker badges). The source is read as data only. Output follows the conventions src/car/carModel.ts
// expects: +Z forward, +Y up, ground at y = 0, origin at the wheelbase midpoint, real-world metres (as long as
// lengthMm in public/cars/luxury.json); wheel nodes FL, FR, RL, RR (L = +X) at the wheel's centre of rotation with the
// geometry centred on the node, outer face toward ±X; material names
// 'Paint 1' (body), 'Paint 2' (gloss black accent), 'Glass', 'Headlight', 'Brakelight', 'Tyre', 'Rim', others kept.
// The source has no textures. Its tyres are very dense (11k triangles each) and get decimated.
import { Document, NodeIO, PropertyType } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, weld, dedup, prune } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const [src] = process.argv.slice(2);
if (!src) { console.error('usage: node tools/build-luxury-car.mjs <scene.gltf>'); process.exit(2); }
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/assets/car_luxury');
const carFile = JSON.parse(fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/cars/luxury.json'), 'utf8'));

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const source = await io.read(src);

// source material → output material name (by role; checked against the model: lamps at the +Z end are white)
const MAT = {
  'Material.003': 'Paint 1',      // glossy body
  'Material.006': 'Paint 2',      // gloss black window surround
  'Material.004': 'Glass',
  'Material.005': 'Trim',         // matte black: sills, grilles, underside
  'Material.009': 'Trim Gloss',   // satin black: mirrors, diffuser
  'Material.007': 'Brakelight',   // red emissive strips at the rear
  'Material.010': 'Brakelight',   // red rear lens
  'Material.008': 'Headlight',
  'Material.001': 'Rim',
  'Material.002': 'Rim Dark',
  MA_tire_003: 'Tyre',
};

// ---- bake world transforms ----
const mul = (m, v, w) => [0, 1, 2].map((r) => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r] * w);
function bake(node) {
  const res = [];
  node.traverse((n) => {
    const mesh = n.getMesh(); if (!mesh) return;
    const W = n.getWorldMatrix();
    const det = W[0] * (W[5] * W[10] - W[9] * W[6]) - W[4] * (W[1] * W[10] - W[9] * W[2]) + W[8] * (W[1] * W[6] - W[5] * W[2]);
    for (const p of mesh.listPrimitives()) {
      const P = p.getAttribute('POSITION'), N = p.getAttribute('NORMAL');
      const pos = [], nrm = [];
      for (let i = 0; i < P.getCount(); i++) {
        pos.push(...mul(W, P.getElement(i, []), 1));
        const nn = mul(W, N.getElement(i, []), 0), l = Math.hypot(...nn) || 1;
        nrm.push(nn[0] / l, nn[1] / l, nn[2] / l);
      }
      const I = p.getIndices();
      const idx = I ? Array.from(I.getArray()) : [...Array(P.getCount()).keys()];
      if (det < 0) for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]];
      const name = MAT[p.getMaterial().getName()];
      if (!name) throw new Error(`unmapped material ${p.getMaterial().getName()}`);
      res.push({ pos, nrm, idx, mat: name });
    }
  });
  return res;
}
const bounds = (pos) => { const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9]; for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], pos[i + k]); mx[k] = Math.max(mx[k], pos[i + k]); } return { mn, mx }; };

const top = source.getRoot().listScenes()[0].listChildren()[0];
const parts = [], wheelParts = [];
top.traverse((n) => {
  if (n.getName().startsWith('Plane')) parts.push(...bake(n));
  else if (/^(Circle|Shape_IndexedFaceSet)/.test(n.getName()) && n.listChildren().length) wheelParts.push(...bake(n));
});
// group wheel parts (rim + tyre at the same hub) by the hub centre of their tyre
const tyres = wheelParts.filter((p) => p.mat === 'Tyre');
if (tyres.length !== 4) throw new Error(`expected 4 tyres, got ${tyres.length}`);
const hubs = tyres.map((t) => { const b = bounds(t.pos); return b.mn.map((v, k) => (v + b.mx[k]) / 2); });
const wheels = hubs.map(() => []);
for (const p of wheelParts) {
  const c = bounds(p.pos); const pc = c.mn.map((v, k) => (v + c.mx[k]) / 2);
  const i = hubs.map((h) => Math.hypot(h[0] - pc[0], h[2] - pc[2])).reduce((b, d, k, a) => (d < a[b] ? k : b), 0);
  wheels[i].push(p);
}
const groundY = Math.min(...tyres.map((t) => bounds(t.pos).mn[1]));
const zs = hubs.map((h) => h[2]), midZ = (Math.min(...zs) + Math.max(...zs)) / 2, midX = hubs.reduce((s, h) => s + h[0], 0) / 4;
// headlights must be at +Z (forward)
const hb = bounds(parts.find((p) => p.mat === 'Headlight').pos);
if ((hb.mn[2] + hb.mx[2]) / 2 < midZ) throw new Error('headlights are at -Z: add a 180° turn');
/** source units → metres: the body (all parts) is scaled to the car file's length */
const srcBody = bounds([...parts, ...wheelParts].flatMap((p) => p.pos));
const SCALE = carFile.specs.lengthMm / 1000 / (srcBody.mx[2] - srcBody.mn[2]);
const xf = (p) => { for (let i = 0; i < p.pos.length; i += 3) { p.pos[i] = (p.pos[i] - midX) * SCALE; p.pos[i + 1] = (p.pos[i + 1] - groundY) * SCALE; p.pos[i + 2] = (p.pos[i + 2] - midZ) * SCALE; } };
for (const p of [...parts, ...wheelParts]) xf(p);
const hubM = hubs.map((h) => [(h[0] - midX) * SCALE, (h[1] - groundY) * SCALE, (h[2] - midZ) * SCALE]);

// ---- write a document ----
async function build(file, { tyreRatio, bodyRatio, rims }) {
  const doc = new Document();
  doc.createBuffer();
  const scene = doc.createScene('car');
  const mats = new Map();
  const srcMat = new Map(source.getRoot().listMaterials().map((m) => [MAT[m.getName()], m]));
  const mat = (name) => {
    if (!mats.has(name)) {
      const s = srcMat.get(name);
      const m = doc.createMaterial(name).setBaseColorFactor(s.getBaseColorFactor()).setMetallicFactor(s.getMetallicFactor()).setRoughnessFactor(s.getRoughnessFactor());
      if (name === 'Glass') m.setBaseColorFactor([0, 0, 0, 0.7]).setAlphaMode('BLEND');
      mats.set(name, m);
    }
    return mats.get(name);
  };
  const acc = (a, type) => doc.createAccessor().setType(type).setArray(a);
  const prim = (p, offset = [0, 0, 0]) => doc.createPrimitive()
    .setAttribute('POSITION', acc(new Float32Array(p.pos.map((v, i) => v - offset[i % 3])), 'VEC3'))
    .setAttribute('NORMAL', acc(new Float32Array(p.nrm), 'VEC3'))
    .setIndices(acc(new Uint32Array(p.idx), 'SCALAR'))
    .setMaterial(mat(p.mat));
  const bodyMesh = doc.createMesh('Body');
  for (const p of parts) bodyMesh.addPrimitive(prim(p));
  scene.addChild(doc.createNode('Body').setMesh(bodyMesh));
  const names = ['FL', 'FR', 'RL', 'RR'];
  wheels.forEach((list, i) => {
    const c = hubM[i];
    const name = names[(c[2] > 0 ? 0 : 2) + (c[0] > 0 ? 0 : 1)];
    const m = doc.createMesh(name);
    // the LOD car only needs the tyre: carModel.ts draws a simple rim disc there (parked cars, instanced traffic)
    for (const p of list) if (rims || p.mat === 'Tyre') m.addPrimitive(prim(p, c));
    scene.addChild(doc.createNode(name).setMesh(m).setTranslation(c));
  });
  await doc.transform(weld(), dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.MESH] }));
  // decimate: tyres hard (dense tread), the already light body gently
  MeshoptSimplifier.useExperimentalFeatures = true;
  await MeshoptSimplifier.ready;
  for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) {
    const isTyre = p.getMaterial().getName() === 'Tyre';
    const ratio = isTyre ? tyreRatio : bodyRatio;
    if (ratio >= 1) continue;
    const pos = p.getAttribute('POSITION').getArray(), idx = p.getIndices().getArray();
    const target = Math.floor((idx.length / 3) * ratio) * 3;
    const [res] = MeshoptSimplifier.simplify(new Uint32Array(idx), new Float32Array(pos), 3, target, isTyre ? 0.05 : 0.004,
      // the tyre's vertices are split along every normal seam, which blocks all collapses unless they may cross seams
      isTyre ? ['Permissive'] : ['LockBorder']);
    p.setIndices(acc(new Uint32Array(res), 'SCALAR'));
  }
  await doc.transform(prune(), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, file), await io.writeBinary(doc));
  const summary = doc.getRoot().listNodes().map((n) => {
    const t = n.getMesh()?.listPrimitives().map((p) => `${p.getMaterial().getName()} ${p.getIndices().getCount() / 3}`).join(', ');
    return `${n.getName()} @ ${n.getTranslation().map((v) => v.toFixed(3)).join(',')}: ${t}`;
  });
  const total = doc.getRoot().listMeshes().reduce((s, m) => s + m.listPrimitives().reduce((a, p) => a + p.getIndices().getCount() / 3, 0), 0);
  console.log(`${file}: ${total} triangles\n  ` + summary.join('\n  '));
}

const all = bounds(parts.flatMap((p) => p.pos)), tb = bounds(tyres[0].pos);
console.log('body bounds (m)', all.mn.map((v) => v.toFixed(3)), all.mx.map((v) => v.toFixed(3)));
console.log('hubs (m)', hubM.map((h) => h.map((v) => v.toFixed(3)).join(',')));
console.log('tyre radius (m)', ((tb.mx[1] - tb.mn[1]) / 2).toFixed(3), 'width', (tb.mx[0] - tb.mn[0]).toFixed(3));
await build('car_hi.glb', { tyreRatio: 0.2, bodyRatio: 1, rims: true });
await build('car_lo.glb', { tyreRatio: 0.025, bodyRatio: 0.6, rims: false });
