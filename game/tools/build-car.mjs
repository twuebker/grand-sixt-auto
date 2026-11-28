// node tools/build-car.mjs <pack/scene.gltf> <optics_clean.png>
// Builds public/assets/car/car_hi.glb + car_lo.glb from the Sedan of Comrade1280's "Generic passenger car pack"
// (CC-BY 4.0, see CREDITS.md). The pack is read as data only. Output follows the conventions src/car/carModel.ts
// expects: +Z forward, +Y up, ground at y = 0, origin at the wheelbase midpoint; wheel nodes WheelFrontL/R,
// WheelRearL/R (L = +X) with the geometry centred on the node, outer face toward ±X; material names
// 'Paint 1' (body, recolourable mask map), 'Glass', 'Headlight' / 'Brakelight' (lamp atlas, split front/rear),
// 'Wheel'.
// The body texture's yellow paint is turned into a grey mask (paint colour × mask), with a generated
// roughness/metal map (paint glossy, trim matte).
import { Document, NodeIO, PropertyType } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, textureCompress, weld, simplify, dedup, prune } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import path from 'path';
import { fileURLToPath } from 'url';

const [src, opticsClean] = process.argv.slice(2);
if (!src || !opticsClean) { console.error('usage: node tools/build-car.mjs <scene.gltf> <optics_clean.png>'); process.exit(2); }
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/assets/car');
const texDir = path.join(path.dirname(src), 'textures');

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const pack = await io.read(src);
const nodes = pack.getRoot().listNodes();
const body = nodes.find((n) => n.getName() === 'Sedan Body');
// the Wagon's wheels share the names: take the four Wheel_A* next to the Sedan body
const bt = body.getWorldTranslation();
const wheelNodes = nodes.filter((n) => { const t = n.getWorldTranslation(); return /^Wheel_A\d*$/.test(n.getName()) && Math.hypot(t[0] - bt[0], t[2] - bt[2]) < 2.5; });
if (wheelNodes.length !== 4) throw new Error(`expected 4 Sedan wheels, got ${wheelNodes.length}`);

// ---- bake world transforms ----
const mul = (m, v, w) => [0, 1, 2].map((r) => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r] * w);
/** triangles of a node's mesh in world space: { pos, nrm, uv, idx, mat } per primitive */
function bake(node) {
  const res = [];
  node.traverse((n) => {
    const mesh = n.getMesh(); if (!mesh) return;
    const W = n.getWorldMatrix();
    for (const p of mesh.listPrimitives()) {
      const P = p.getAttribute('POSITION'), N = p.getAttribute('NORMAL'), T = p.getAttribute('TEXCOORD_0');
      const cnt = P.getCount(), pos = [], nrm = [], uv = [];
      for (let i = 0; i < cnt; i++) {
        pos.push(...mul(W, P.getElement(i, []), 1));
        const nn = mul(W, N.getElement(i, []), 0), l = Math.hypot(...nn) || 1;
        nrm.push(nn[0] / l, nn[1] / l, nn[2] / l);
        uv.push(...(T ? T.getElement(i, []) : [0, 0]));
      }
      const I = p.getIndices();
      const idx = I ? Array.from(I.getArray()) : [...Array(cnt).keys()];
      // a mirroring world matrix flips the winding
      const det = W[0] * (W[5] * W[10] - W[9] * W[6]) - W[4] * (W[1] * W[10] - W[9] * W[2]) + W[8] * (W[1] * W[6] - W[5] * W[2]);
      if (det < 0) for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]];
      res.push({ pos, nrm, uv, idx, mat: p.getMaterial().getName() });
    }
  });
  return res;
}
const parts = bake(body);
const wheels = wheelNodes.map(bake).map((w) => w[0]);
const bounds = (pos) => { const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9]; for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], pos[i + k]); mx[k] = Math.max(mx[k], pos[i + k]); } return { mn, mx }; };
const wb = wheels.map((w) => bounds(w.pos));
const wc = wb.map((b) => b.mn.map((v, k) => (v + b.mx[k]) / 2));
const groundY = Math.min(...wb.map((b) => b.mn[1]));
const zs = wc.map((c) => c[2]), midZ = (Math.min(...zs) + Math.max(...zs)) / 2, midX = wc.reduce((s, c) => s + c[0], 0) / 4;

// forward = the end with the headlights: the optics triangles at the front sample the white lenses
const optics = parts.find((p) => p.mat.startsWith('Optics'));
let sign = 1;
{
  const red = [0, 0];
  for (let k = 0; k < optics.idx.length; k += 3) {
    const t = [0, 1, 2].map((j) => optics.idx[k + j]);
    const z = t.reduce((s, i) => s + optics.pos[i * 3 + 2], 0) / 3, u = t.reduce((s, i) => s + optics.uv[i * 2], 0) / 3, v = t.reduce((s, i) => s + optics.uv[i * 2 + 1], 0) / 3;
    // the red lenses of the atlas: right column (u > 0.63, 0.66 < v < 0.84) and the bottom-right rectangle
    if ((u > 0.63 && v > 0.66 && v < 0.84) || (u > 0.79 && v > 0.85)) red[z > midZ ? 1 : 0]++;
  }
  sign = red[1] > red[0] ? -1 : 1; // red lenses at +z → the car faces -z → rotate 180°
  console.log('red lens triangles rear/front (source z):', red, '→ sign', sign);
}
// recentre: origin at the wheelbase midpoint on the ground, +Z forward (rotate 180° about Y if needed)
const xf = (pos, nrm) => {
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] = (pos[i] - midX) * sign; pos[i + 1] -= groundY; pos[i + 2] = (pos[i + 2] - midZ) * sign;
    nrm[i] *= sign; nrm[i + 2] *= sign;
  }
};
for (const p of [...parts, ...wheels]) xf(p.pos, p.nrm);

// ---- cabin faces ----
// The cabin (dash, pillars' inner sides, headliner, seats) samples the same paint atlas. A body triangle is inside
// when rays along its normal hit the car's own shell or glass; those get the 'Interior' material.
const occluders = parts.filter((p) => p.mat.startsWith('Body') || p.mat.startsWith('Glass'));
const tris = [];
for (const p of occluders) for (let k = 0; k < p.idx.length; k += 3) tris.push([0, 1, 2].map((j) => p.pos.slice(p.idx[k + j] * 3, p.idx[k + j] * 3 + 3)));
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function hits(o, d) {
  for (const [a, b, c] of tris) { // Möller–Trumbore
    const e1 = sub(b, a), e2 = sub(c, a), p = cross(d, e2), det = dot(e1, p);
    if (Math.abs(det) < 1e-9) continue;
    const t0 = sub(o, a), u = dot(t0, p) / det; if (u < 0 || u > 1) continue;
    const q = cross(t0, e1), v = dot(d, q) / det; if (v < 0 || u + v > 1) continue;
    if (dot(e2, q) / det > 0.004) return true;
  }
  return false;
}
const bodyPart = parts.find((p) => p.mat.startsWith('Body'));
const interiorIdx = [], exteriorIdx = [];
for (let k = 0; k < bodyPart.idx.length; k += 3) {
  const v = [0, 1, 2].map((j) => bodyPart.pos.slice(bodyPart.idx[k + j] * 3, bodyPart.idx[k + j] * 3 + 3));
  const c = [0, 1, 2].map((i) => (v[0][i] + v[1][i] + v[2][i]) / 3);
  let n = cross(sub(v[1], v[0]), sub(v[2], v[0])); const l = Math.hypot(...n) || 1; n = n.map((x) => x / l);
  // three slightly spread rays; inside when at least two are blocked
  const dirs = [n, [n[0] + 0.3, n[1] + 0.2, n[2]], [n[0] - 0.2, n[1], n[2] + 0.3]].map((d) => { const m = Math.hypot(...d); return d.map((x) => x / m); });
  const blocked = dirs.filter((d) => hits(c.map((x, i) => x + n[i] * 0.002), d)).length;
  (blocked >= 2 ? interiorIdx : exteriorIdx).push(bodyPart.idx[k], bodyPart.idx[k + 1], bodyPart.idx[k + 2]);
}
console.log('body triangles: exterior', exteriorIdx.length / 3, 'cabin', interiorIdx.length / 3);

// ---- textures ----
async function paintMask() {
  const { data, info } = await sharp(path.join(texDir, 'Body_5_baseColor.png')).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const n = info.width * info.height, col = Buffer.alloc(n * 3), mr = Buffer.alloc(n * 3);
  const ss = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
  for (let i = 0; i < n; i++) {
    const r = data[i * 3], g = data[i * 3 + 1], b = data[i * 3 + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), s = mx > 8 ? (mx - mn) / mx : 0;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const m = ss(0.25, 0.5, s); // 1 on the yellow paint
    // the source bakes darker panels (doors ≈ 1/3 as bright): even paint, only seams / edges (very dark) stay dark
    const v = Math.min(255, lum * (1 - m) + 232 * Math.min(1, mx / 45) * m);
    col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = v;
    // glTF metallicRoughness: G roughness, B metalness. Paint glossy & lightly metallic, trim matte plastic
    mr[i * 3] = 0; mr[i * 3 + 1] = Math.round(255 * (0.75 - 0.47 * m)); mr[i * 3 + 2] = Math.round(255 * (0.45 * m));
  }
  const raw = { raw: { width: info.width, height: info.height, channels: 3 } };
  return [await sharp(col, raw).png().toBuffer(), await sharp(mr, raw).png().toBuffer()];
}
const [maskPng, mrPng] = await paintMask();
const opticsPng = await sharp(opticsClean).png().toBuffer();
const wheelPng = await sharp(path.join(texDir, 'Wheel_4_baseColor.png')).png().toBuffer();

// ---- write a document ----
async function build(file, { texSize, wheelTex, simplifyRatio }) {
  const doc = new Document();
  doc.createBuffer();
  const scene = doc.createScene('car');
  const tex = (name, png) => doc.createTexture(name).setImage(new Uint8Array(png)).setMimeType('image/png').setURI(name + '.png');
  const maskT = tex('paint', maskPng), mrT = tex('paint_mr', mrPng), optT = tex('lamps', opticsPng);
  const mats = {
    'Paint 1': doc.createMaterial('Paint 1').setBaseColorTexture(maskT).setMetallicRoughnessTexture(mrT).setMetallicFactor(1).setRoughnessFactor(1),
    Glass: doc.createMaterial('Glass').setBaseColorFactor([0, 0, 0, 0.68]).setAlphaMode('BLEND').setMetallicFactor(0).setRoughnessFactor(0),
    Headlight: doc.createMaterial('Headlight').setBaseColorTexture(optT).setMetallicFactor(0).setRoughnessFactor(0.1),
    Brakelight: doc.createMaterial('Brakelight').setBaseColorTexture(optT).setMetallicFactor(0).setRoughnessFactor(0.1),
    Interior: doc.createMaterial('Interior').setBaseColorTexture(maskT).setBaseColorFactor([0.09, 0.09, 0.1, 1]).setMetallicFactor(0).setRoughnessFactor(0.8),
    Wheel: doc.createMaterial('Wheel').setMetallicFactor(0.3).setRoughnessFactor(0.6),
  };
  if (wheelTex) mats.Wheel.setBaseColorTexture(tex('wheel', wheelPng)).setMetallicFactor(0.3).setRoughnessFactor(0.6);
  const prim = (p, idx) => {
    const used = [...new Set(idx)].sort((a, b) => a - b), remap = new Map(used.map((v, i) => [v, i]));
    const pick = (arr, k) => { const o = new Float32Array(used.length * k); used.forEach((v, i) => { for (let j = 0; j < k; j++) o[i * k + j] = arr[v * k + j]; }); return o; };
    const acc = (a, type) => doc.createAccessor().setType(type).setArray(a);
    return doc.createPrimitive()
      .setAttribute('POSITION', acc(pick(p.pos, 3), 'VEC3'))
      .setAttribute('NORMAL', acc(pick(p.nrm, 3), 'VEC3'))
      .setAttribute('TEXCOORD_0', acc(pick(p.uv, 2), 'VEC2'))
      .setIndices(acc(new Uint32Array(idx.map((v) => remap.get(v))), 'SCALAR'));
  };
  const bodyMesh = doc.createMesh('Body');
  for (const p of parts) {
    if (p.mat.startsWith('Body')) {
      bodyMesh.addPrimitive(prim(p, exteriorIdx).setMaterial(mats['Paint 1']));
      bodyMesh.addPrimitive(prim(p, interiorIdx).setMaterial(mats.Interior));
    }
    else if (p.mat.startsWith('Glass')) bodyMesh.addPrimitive(prim(p, p.idx).setMaterial(mats.Glass));
    else {
      // lamps: front half → Headlight, rear half → Brakelight (both sample the same atlas)
      const front = [], rear = [];
      for (let k = 0; k < p.idx.length; k += 3) {
        const z = (p.pos[p.idx[k] * 3 + 2] + p.pos[p.idx[k + 1] * 3 + 2] + p.pos[p.idx[k + 2] * 3 + 2]) / 3;
        (z > 0 ? front : rear).push(p.idx[k], p.idx[k + 1], p.idx[k + 2]);
      }
      bodyMesh.addPrimitive(prim(p, front).setMaterial(mats.Headlight));
      bodyMesh.addPrimitive(prim(p, rear).setMaterial(mats.Brakelight));
    }
  }
  scene.addChild(doc.createNode('Body').setMesh(bodyMesh));
  // wheels: geometry centred on the node; the hub side of every wheel faces outward
  const names = ['WheelFrontL', 'WheelFrontR', 'WheelRearL', 'WheelRearR'];
  const order = wheels.map((w, i) => ({ w, c: bounds(w.pos) })).map(({ w, c }) => ({ w, center: c.mn.map((v, k) => (v + c.mx[k]) / 2) }));
  for (const { w, center } of order) {
    const front = center[2] > 0, left = center[0] > 0;
    const name = names[(front ? 0 : 2) + (left ? 0 : 1)];
    const pos = w.pos.slice(), nrm = w.nrm.slice(), idx = w.idx.slice();
    for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) pos[i + k] -= center[k];
    // outward = the side with more of the spoke detail (vertex mass); mirror in X if it points inward
    let mx = 0; for (let i = 0; i < pos.length; i += 3) mx += pos[i];
    if (Math.sign(mx) !== (left ? 1 : -1)) {
      for (let i = 0; i < pos.length; i += 3) { pos[i] = -pos[i]; nrm[i] = -nrm[i]; }
      for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]];
    }
    const m = doc.createMesh(name).addPrimitive(prim({ pos, nrm, uv: w.uv }, idx).setMaterial(mats.Wheel));
    scene.addChild(doc.createNode(name).setMesh(m).setTranslation(center));
  }
  await doc.transform(weld(), dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.MESH, PropertyType.TEXTURE] }) /* keep materials: Headlight and Brakelight are identical but must stay separate slots */);
  if (simplifyRatio < 1) await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: simplifyRatio, error: 0.0015 }));
  await doc.transform(
    prune(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [texSize, texSize], quality: 82 }),
    meshopt({ encoder: MeshoptEncoder, level: 'high' }),
  );
  await io.writeBinary(doc).then((b) => import('fs').then((fs) => fs.writeFileSync(path.join(out, file), b)));
  const summary = doc.getRoot().listNodes().map((n) => {
    const c = n.getTranslation(); const t = n.getMesh()?.listPrimitives().reduce((s, p) => s + p.getIndices().getCount() / 3, 0);
    return `${n.getName()} @ ${c.map((v) => v.toFixed(3)).join(',')} tris ${t}`;
  });
  console.log(file, '\n  ' + summary.join('\n  '));
}

const all = [...parts.map((p) => p.pos), ...wheels.map((w) => w.pos)].reduce((b, pos) => { const x = bounds(pos); return { mn: b.mn.map((v, k) => Math.min(v, x.mn[k])), mx: b.mx.map((v, k) => Math.max(v, x.mx[k])) }; }, { mn: [1e9, 1e9, 1e9], mx: [-1e9, -1e9, -1e9] });
const bb = bounds(parts.find((p) => p.mat.startsWith('Body')).pos);
console.log('overall bounds', all.mn.map((v) => v.toFixed(3)), all.mx.map((v) => v.toFixed(3)));
console.log('body bounds', bb.mn.map((v) => v.toFixed(3)), bb.mx.map((v) => v.toFixed(3)));
await build('car_hi.glb', { texSize: 1024, wheelTex: true, simplifyRatio: 1 });
await build('car_lo.glb', { texSize: 512, wheelTex: false, simplifyRatio: 0.5 });
