// node tools/build-motorbike.mjs <folder with Motor+for+seal.gltf>
//
// The motorbike on the Sixt lot: public/assets/fleet/motorbike.glb, from the "Motor for seal" model. Like the other fleet
// models (tools/build-fleet.mjs): metres, +Z forward, ground at y = 0, centred on its footprint, the source's flat
// colours baked into vertex colours under the shared material 'Flat'. Scaled to lengthMm of public/cars/motorbike.json.
// Three nodes, for the riding physics to come: 'Body', and the wheels 'WheelF' and 'WheelR', each with its origin at
// the wheel's centre (the front wheel with its rim; the fork stays in the body). Prints the wheel centres and radius.
// The source is read as data only.
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const [srcDir] = process.argv.slice(2);
if (!srcDir) { console.error('usage: node tools/build-motorbike.mjs <folder with Motor+for+seal.gltf>'); process.exit(2); }
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const car = JSON.parse(fs.readFileSync(path.join(root, 'public/cars/motorbike.json'), 'utf8'));
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const src = await io.read(path.join(srcDir, fs.readdirSync(srcDir).find((f) => f.endsWith('.gltf'))));

const mul = (m, v, w) => [0, 1, 2].map((r) => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r] * w);
const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
// which part each node is: the wheels by name (the rims are children of the tyres)
const WHEEL = { pneu: 'WheelF', enjoliveur: 'WheelF', pneu_arr: 'WheelR', enjoliveur_ar: 'WheelR' };
// the front fairing ('guidon') comes out pink in the game's light: the tank's deep red instead (linear colour)
const RECOLOUR = { guidon: [0.3, 0.012, 0.012] };

/** every triangle of the source in world space, with its colour, sorted into body / wheels */
const parts = { Body: [], WheelF: [], WheelR: [] };
for (const node of src.getRoot().listNodes()) {
  const mesh = node.getMesh();
  if (!mesh) continue;
  const W = node.getWorldMatrix(), part = WHEEL[node.getName()] ?? 'Body';
  const det = W[0] * (W[5] * W[10] - W[9] * W[6]) - W[4] * (W[1] * W[10] - W[9] * W[2]) + W[8] * (W[1] * W[6] - W[5] * W[2]);
  for (const p of mesh.listPrimitives()) {
    const P = p.getAttribute('POSITION'), N = p.getAttribute('NORMAL'), I = p.getIndices(), mat = p.getMaterial();
    const c = RECOLOUR[mat?.getName()] ?? (mat ? mat.getBaseColorFactor() : [0.5, 0.5, 0.5, 1]);
    const n = I ? I.getCount() : P.getCount();
    for (let k = 0; k < n; k += 3) {
      const ids = [0, 1, 2].map((j) => (I ? I.getScalar(k + j) : k + j));
      if (det < 0) ids.reverse(); // a mirroring transform turns the faces inside out
      for (const i of ids) parts[part].push({ p: mul(W, P.getElement(i, []), 1), n: N ? norm(mul(W, N.getElement(i, []), 0)) : [0, 1, 0], c: [c[0], c[1], c[2]] });
    }
  }
}
const bbox = (vs) => { const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity]; for (const v of vs) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], v.p[k]); mx[k] = Math.max(mx[k], v.p[k]); } return { mn, mx, c: mn.map((a, k) => (a + mx[k]) / 2) }; };

// forward: from the rear wheel to the front wheel, turned onto +Z (about Y)
const f = bbox(parts.WheelF).c, r = bbox(parts.WheelR).c;
const yaw = Math.atan2(f[0] - r[0], f[2] - r[2]), cs = Math.cos(-yaw), sn = Math.sin(-yaw);
const turn = (v) => [v[0] * cs + v[2] * sn, v[1], -v[0] * sn + v[2] * cs];
for (const list of Object.values(parts)) for (const v of list) { v.p = turn(v.p); v.n = turn(v.n); }
// metres, ground at 0, footprint centred; scaled to the car file's length
const all = bbox([...parts.Body, ...parts.WheelF, ...parts.WheelR]);
const s = car.specs.lengthMm / 1000 / (all.mx[2] - all.mn[2]);
const shift = [-(all.mn[0] + all.mx[0]) / 2, -all.mn[1], -(all.mn[2] + all.mx[2]) / 2];
for (const list of Object.values(parts)) for (const v of list) v.p = v.p.map((x, k) => (x + shift[k]) * s);

const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene('motorbike');
const flat = doc.createMaterial('Flat').setDoubleSided(true).setMetallicFactor(0.1).setRoughnessFactor(0.5);
const info = {};
for (const [name, list] of Object.entries(parts)) {
  const b = bbox(list), centre = name === 'Body' ? [0, 0, 0] : b.c;
  const acc = (arr, type) => doc.createAccessor().setType(type).setArray(new Float32Array(arr)).setBuffer(buffer);
  const prim = doc.createPrimitive().setMaterial(flat)
    .setAttribute('POSITION', acc(list.flatMap((v) => v.p.map((x, k) => x - centre[k])), 'VEC3'))
    .setAttribute('NORMAL', acc(list.flatMap((v) => v.n), 'VEC3'))
    .setAttribute('COLOR_0', acc(list.flatMap((v) => v.c), 'VEC3'));
  const node = doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim));
  if (name !== 'Body') { node.setTranslation(centre); info[name] = { center: centre.map((x) => +x.toFixed(3)), radius: +((b.mx[1] - b.mn[1]) / 2).toFixed(3) }; }
  scene.addChild(node);
}
await MeshoptEncoder.ready;
await doc.transform(weld(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
const out = path.join(root, 'public/assets/fleet/motorbike.glb');
await io.write(out, doc);
const size = all.mx.map((x, k) => ((x - all.mn[k]) * s).toFixed(2));
console.log(`motorbike.glb: ${Object.values(parts).reduce((a, l) => a + l.length / 3, 0)} triangles, L ${size[2]} W ${size[0]} H ${size[1]} m, ${(fs.statSync(out).size / 1024).toFixed(0)} kB`);
console.log('wheels', JSON.stringify(info));
