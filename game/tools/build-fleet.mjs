// node tools/build-fleet.mjs <dir with the extracted Sketchfab downloads>
// Builds the static display cars of the Sixt lot (?scene=lot): public/assets/fleet/<id>.glb, one per vehicle, plus
// public/assets/fleet/fleet.json with each vehicle's size. The sources are read as data only (licences and credits:
// CREDITS.md). Every output: metres, +Z forward, ground at y = 0, centred on its footprint, one node 'Body' with one
// primitive per material:
//   - untextured (flat colour) source materials are baked into vertex colours and share one material 'Flat', so a
//     whole low-poly car is one draw call and all such cars merge into one at runtime;
//   - textured materials keep their texture (≤ 1024 px, WebP) as 'Tex <name>'.
// All materials are double-sided: these low-poly models have single-sided panels.
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, textureCompress, prune, dedup } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const [srcDir] = process.argv.slice(2);
if (!srcDir) { console.error('usage: node tools/build-fleet.mjs <dir with extracted downloads>'); process.exit(2); }
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/assets/fleet');

/** `pick`: which top-level objects of the source make this vehicle (default: all). `length`: real length in metres.
 *  `decimate`: source material → triangle ratio. `turn`: rotate 180° (source faces -Z). */
const PACK_CARS = ['gt_white', 'pickup_steel', 'suv_blue', 'sports_orange']; // the car pack, from -X to +X
const FLEET = [
  { id: 'box_truck', src: 'low_poly_vehicle_mini_pack_7', pick: ['van.015'], length: 7.0 },
  { id: 'panel_van', src: 'low_poly_vehicle_mini_pack_7', pick: ['van.009'], length: 5.9 },
  { id: 'supercar_red', src: 'low_poly_car_-_de_tomaso_p72_2020', length: 4.7 },
  { id: 'concept_black', src: 'luxury_concept_car', length: 4.89, decimate: { MA_tire_003: 0.08 } },
  ...PACK_CARS.map((id, i) => ({ id, src: 'lowpoly_car_pack_free', cluster: i, length: [4.96, 5.68, 4.85, 4.71][i] })),
  { id: 'pickup_green', src: 'vehicle_-_gmc_syclone', length: 4.6 },
];

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const mul = (m, v, w) => [0, 1, 2].map((r) => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r] * w);
const docs = new Map();
const load = async (src) => docs.get(src) ?? docs.set(src, await io.read(path.join(srcDir, src, 'scene.gltf'))).get(src);

/** the objects that hold the vehicles: the first level below the importer's wrapper nodes with more than one child */
function topObjects(doc) {
  let level = doc.getRoot().listScenes()[0].listChildren();
  while (level.length === 1 && level[0].listChildren().length) level = level[0].listChildren();
  return level;
}
function bake(node) {
  const res = [];
  node.traverse((n) => {
    const mesh = n.getMesh(); if (!mesh) return;
    const W = n.getWorldMatrix();
    const det = W[0] * (W[5] * W[10] - W[9] * W[6]) - W[4] * (W[1] * W[10] - W[9] * W[2]) + W[8] * (W[1] * W[6] - W[5] * W[2]);
    for (const p of mesh.listPrimitives()) {
      const P = p.getAttribute('POSITION'), N = p.getAttribute('NORMAL'), T = p.getAttribute('TEXCOORD_0');
      const pos = [], nrm = [], uv = [];
      for (let i = 0; i < P.getCount(); i++) {
        pos.push(...mul(W, P.getElement(i, []), 1));
        const nn = N ? mul(W, N.getElement(i, []), 0) : [0, 1, 0], l = Math.hypot(...nn) || 1;
        nrm.push(nn[0] / l, nn[1] / l, nn[2] / l);
        uv.push(...(T ? T.getElement(i, []) : [0, 0]));
      }
      const I = p.getIndices();
      const idx = I ? Array.from(I.getArray()) : [...Array(P.getCount()).keys()];
      if (det < 0) for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]];
      res.push({ pos, nrm, uv, idx, mat: p.getMaterial() });
    }
  });
  return res;
}
const bounds = (parts) => {
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  for (const p of parts) for (let i = 0; i < p.pos.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], p.pos[i + k]); mx[k] = Math.max(mx[k], p.pos[i + k]); }
  return { mn, mx };
};

/** the car pack is one flat list of parts: split it into cars by gaps along X */
function clusters(nodes) {
  const items = nodes.map((n) => ({ n, b: bounds(bake(n)) })).filter((x) => x.b.mn[0] < 1e8).sort((a, b) => a.b.mn[0] - b.b.mn[0]);
  const groups = [];
  for (const it of items) {
    const g = groups[groups.length - 1];
    if (g && it.b.mn[0] < g.maxX + 0.8) { g.nodes.push(it.n); g.maxX = Math.max(g.maxX, it.b.mx[0]); }
    else groups.push({ nodes: [it.n], maxX: it.b.mx[0] });
  }
  return groups.map((g) => g.nodes);
}

fs.mkdirSync(out, { recursive: true });
const sizes = {};
await MeshoptSimplifier.ready;
for (const v of FLEET) {
  const src = await load(v.src);
  let nodes = topObjects(src);
  if (v.pick) nodes = nodes.filter((n) => v.pick.includes(n.getName()));
  if (v.cluster !== undefined) nodes = clusters(nodes)[v.cluster];
  if (!nodes?.length) throw new Error(`${v.id}: nothing picked`);
  let parts = nodes.flatMap(bake);
  // normalise: scale to the real length, centre the footprint, ground at 0, +Z forward
  const b = bounds(parts), len = b.mx[2] - b.mn[2], s = v.length / len, sign = v.turn ? -1 : 1;
  const c = [(b.mn[0] + b.mx[0]) / 2, b.mn[1], (b.mn[2] + b.mx[2]) / 2];
  for (const p of parts) for (let i = 0; i < p.pos.length; i += 3) {
    p.pos[i] = (p.pos[i] - c[0]) * s * sign; p.pos[i + 1] = (p.pos[i + 1] - c[1]) * s; p.pos[i + 2] = (p.pos[i + 2] - c[2]) * s * sign;
    p.nrm[i] *= sign; p.nrm[i + 2] *= sign;
  }
  // decimate dense parts (crossing normal seams is fine for tyres)
  for (const p of parts) {
    const r = v.decimate?.[p.mat.getName()]; if (!r) continue;
    const target = Math.floor((p.idx.length / 3) * r) * 3;
    p.idx = Array.from(MeshoptSimplifier.simplify(new Uint32Array(p.idx), new Float32Array(p.pos), 3, target, 0.05, ['Permissive'])[0]);
  }

  // ---- wheels: separate parts that look like a wheel (on the ground, round in side view, thin) ----
  const wheelCorners = new Map(); // 'FL' … → parts
  const nb = bounds(parts);
  const body = [];
  for (const p of parts) {
    const pb = bounds([p]), h = pb.mx[1] - pb.mn[1], dz = pb.mx[2] - pb.mn[2], dx = pb.mx[0] - pb.mn[0];
    const cx = (pb.mn[0] + pb.mx[0]) / 2, cz = (pb.mn[2] + pb.mx[2]) / 2;
    const wheel = pb.mn[1] < 0.12 && h > 0.4 && h < 1.05 && dz > 0.75 * h && dz < 1.3 * h && dx < 0.5 && Math.abs(cx) > 0.3;
    if (!wheel) { body.push(p); continue; }
    const key = (cz > 0 ? 'Front' : 'Rear') + (cx > 0 ? 'L' : 'R');
    (wheelCorners.get(key) ?? wheelCorners.set(key, []).get(key)).push(p);
  }
  let wheels = null;
  if (wheelCorners.size === 4) {
    wheels = {};
    for (const [key, list] of wheelCorners) {
      const wb = bounds(list);
      wheels[key] = { center: wb.mn.map((v, k) => +((v + wb.mx[k]) / 2).toFixed(4)), radius: +((wb.mx[1] - wb.mn[1]) / 2).toFixed(4), parts: list };
    }
  } else body.push(...[...wheelCorners.values()].flat()); // not four clean corners: keep the wheels in the body

  // ---- group by output material ----
  const doc = new Document(); doc.createBuffer();
  const acc = (a, type) => doc.createAccessor().setType(type).setArray(a);
  const mats = new Map();
  const matFor = (p) => {
    const tex = p.mat.getBaseColorTexture(), key = tex ? 'Tex ' + p.mat.getName() : 'Flat';
    if (!mats.has(key)) {
      const mat = doc.createMaterial(key).setDoubleSided(true).setMetallicFactor(0.1).setRoughnessFactor(0.5);
      if (tex) mat.setBaseColorTexture(doc.createTexture(key).setImage(tex.getImage()).setMimeType(tex.getMimeType()))
        .setBaseColorFactor(p.mat.getBaseColorFactor()).setRoughnessFactor(0.55).setMetallicFactor(0);
      mats.set(key, { mat, tex: !!tex });
    }
    return [key, mats.get(key)];
  };
  /** one mesh, one primitive per output material; positions relative to `origin` */
  const meshOf = (name, list, origin = [0, 0, 0]) => {
    const groups = new Map();
    for (const p of list) { const [key, m] = matFor(p); (groups.get(key) ?? groups.set(key, { m, list: [] }).get(key)).list.push(p); }
    const mesh = doc.createMesh(name);
    for (const { m, list: ps } of groups.values()) {
      const pos = [], nrm = [], uv = [], col = [], idx = [];
      for (const p of ps) {
        const base = pos.length / 3;
        for (let i = 0; i < p.pos.length; i++) pos.push(p.pos[i] - origin[i % 3]);
        nrm.push(...p.nrm);
        if (m.tex) uv.push(...p.uv);
        else { const fc = p.mat.getBaseColorFactor(); for (let i = 0; i < p.pos.length / 3; i++) col.push(fc[0], fc[1], fc[2]); }
        for (const i of p.idx) idx.push(base + i);
      }
      const prim = doc.createPrimitive().setMaterial(m.mat)
        .setAttribute('POSITION', acc(new Float32Array(pos), 'VEC3')).setAttribute('NORMAL', acc(new Float32Array(nrm), 'VEC3'))
        .setIndices(acc(new Uint32Array(idx), 'SCALAR'));
      if (m.tex) prim.setAttribute('TEXCOORD_0', acc(new Float32Array(uv), 'VEC2'));
      else prim.setAttribute('COLOR_0', acc(new Float32Array(col), 'VEC3'));
      mesh.addPrimitive(prim);
    }
    return mesh;
  };
  const scene = doc.createScene('fleet');
  scene.addChild(doc.createNode('Body').setMesh(meshOf('Body', body)));
  // wheel nodes follow the drivable-car convention (src/car/carModel.ts): WheelFrontL/R, WheelRearL/R, L = +X,
  // geometry centred on the node
  if (wheels) for (const [key, w] of Object.entries(wheels)) scene.addChild(doc.createNode('Wheel' + key).setMesh(meshOf('Wheel' + key, w.parts, w.center)).setTranslation(w.center));
  await doc.transform(dedup(), prune(), textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024], quality: 82 }), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
  fs.writeFileSync(path.join(out, v.id + '.glb'), await io.writeBinary(doc));
  const tris = parts.reduce((a, p) => a + p.idx.length / 3, 0);
  const info = { length: +(nb.mx[2] - nb.mn[2]).toFixed(3), width: +(nb.mx[0] - nb.mn[0]).toFixed(3), height: +nb.mx[1].toFixed(3), tris };
  if (wheels) {
    const fl = wheels.FrontL.center, rl = wheels.RearL.center;
    Object.assign(info, { wheelRadius: wheels.FrontL.radius, wheelX: +Math.abs(fl[0]).toFixed(3), wheelZFront: fl[2], wheelZRear: rl[2], wheelCenterY: fl[1] });
  }
  sizes[v.id] = info;
  console.log(v.id.padEnd(14), `scale ${s.toFixed(4)}`, JSON.stringify(info), [...mats.keys()].join(', '), wheels ? '4 wheels' : `STATIC (wheel corners: ${wheelCorners.size})`, `${(fs.statSync(path.join(out, v.id + '.glb')).size / 1024).toFixed(0)} KB`);
}
fs.writeFileSync(path.join(out, 'fleet.json'), JSON.stringify(sizes, null, 1));
