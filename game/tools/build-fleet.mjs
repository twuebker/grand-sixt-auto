// node tools/build-fleet.mjs <dir with the extracted Sketchfab downloads> [--only <id>]
// Builds the rental fleet: public/assets/fleet/<id>.glb + <id>_lo.glb (parked cars), one pair per vehicle (drivable with ?car=<car file id> and shown on
// the Sixt lot, ?scene=lot). Sizes are checked by tools/check-models.mjs. The sources are read as data only (licences and credits:
// CREDITS.md). Every output: metres, +Z forward, ground at y = 0, centred on its footprint, one node 'Body' with one
// primitive per material:
//   - untextured (flat colour) source materials are baked into vertex colours and share one material 'Flat', so a
//     whole low-poly car is one draw call and all such cars merge into one at runtime;
//   - textured materials keep their texture (≤ 1024 px, WebP) as 'Tex <name>'.
// All materials are double-sided: these low-poly models have single-sided panels.
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, textureCompress, prune, dedup } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const [srcDir] = process.argv.slice(2);
// --only <id>: build that vehicle alone (the others' sources needn't be there)
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;
if (!srcDir) { console.error('usage: node tools/build-fleet.mjs <dir with extracted downloads>'); process.exit(2); }
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/assets/fleet');

/** `car`: the car file (public/cars/<car>.json) whose lengthMm the model is scaled to. `hiRatio`: triangles kept in
 *  the detailed model (the _lo model keeps 40 % of that). `pick`: which top-level
 *  objects of the source make this vehicle (default: all). `decimate`: source material → triangle ratio.
 *  `turn`: rotate 180° (source faces -Z). `wheelsFrom`: put another model's wheels (a glb in public/assets/, its wheel
 *  nodes per corner) in place of the source's own, each scaled to the size of the wheel it replaces. */
const PACK_CARS = [['gt_white', 'premium'], ['pickup_steel', 'pickup-electric'], ['suv_blue', 'suv'], ['sports_orange', 'sports']]; // the car pack, from -X to +X
const FLEET = [
  { id: 'box_truck', car: 'box-truck', src: 'low_poly_vehicle_mini_pack_7', pick: ['van.015'] },
  { id: 'panel_van', car: 'transporter', src: 'low_poly_vehicle_mini_pack_7', pick: ['van.009'] },
  { id: 'supercar_red', car: 'supercar', src: 'low_poly_car_-_de_tomaso_p72_2020', hiRatio: 0.6 }, // 21k triangles in many loose pieces
  { id: 'concept_black', car: 'luxury', src: 'luxury_concept_car', decimate: { MA_tire_003: 0.08 }, displayOnly: true }, // display copy of car_luxury
  ...PACK_CARS.map(([id, car], i) => ({ id, car, src: 'lowpoly_car_pack_free', cluster: i })),
  { id: 'pickup_green', car: 'pickup', src: 'vehicle_-_gmc_syclone' },
  // the fastest car on the lot; the maker's emblems in its interior texture painted out (rectangles: fractions of the
  // image, and the colour around them)
  // (its scene also holds a showroom: a turntable, a ground plane and the maker's name as text: only the car is picked)
  { id: 'hyper_gt', car: 'hyper-gt', src: 'lykan_hypersport_free_low_poly', hiRatio: 0.45, turn: true, straighten: true, // its nose looks -Z, its front wheels are modelled steered
    pick: ['wheel_lf_0', 'wheel_rf_1', 'wheel_lb_2', 'wheel_rb_3', 'hub_rf_4', 'hub_lf_5', 'hub_lb_6', 'hub_rb_7', 'chassis_8', 'chassis_bt_9', 'light_f_10',
      'glass_light_11', 'bump_rear_ok_12', 'door_rf_ok_13', 'door_lf_ok_14', 'bonnet_ok_15', 'windscreen_ok_16', 'steering_ok_17', 'dvorright_18',
      'movspoiler_5_500_19', 'movspoiler2_15_500_20', 'movspoiler_7_500_21', 'light_f.001_23'],
    drop: ['hub_rf.003'], // the maker's badges and lettering (bonnet, rear, wing, sides, steering wheel, calipers)
    // its own wheels came out grey and lumpy once simplified: the game's own car's wheels instead (scaled to its size)
    wheelsFrom: { file: 'car/car_hi.glb', nodes: { FL: 'WheelFrontL', FR: 'WheelFrontR', RL: 'WheelRearL', RR: 'WheelRearR' } },
    paintOut: { 'interior.004': [[0.74, 0.03, 0.93, 0.225, '#000000'], [0.765, 0.31, 0.838, 0.392, '#05080c'], [0.005, 0.855, 0.118, 0.912, '#000000']] } },
];
const carsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/cars');
for (const v of FLEET) v.length = JSON.parse(fs.readFileSync(path.join(carsDir, v.car + '.json'), 'utf8')).specs.lengthMm / 1000;

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const mul = (m, v, w) => [0, 1, 2].map((r) => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r] * w);
const docs = new Map();
const load = async (src) => docs.get(src) ?? docs.set(src, await io.read(path.join(srcDir, src, 'scene.gltf'))).get(src);

/** Paints rectangles over a material's texture (e.g. a maker's badge): `rects` per material name, each
 *  [x0, y0, x1, y1] as fractions of the image and the colour to paint. */
async function paintOut(doc, rects) {
  for (const mat of doc.getRoot().listMaterials()) {
    const list = rects[mat.getName()], tex = mat.getBaseColorTexture();
    if (!list || !tex) continue;
    const img = sharp(tex.getImage()), { width: w, height: h } = await img.metadata();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${list.map(([x0, y0, x1, y1, c]) => `<rect x="${x0 * w}" y="${y0 * h}" width="${(x1 - x0) * w}" height="${(y1 - y0) * h}" fill="${c}"/>`).join('')}</svg>`;
    tex.setImage(await img.composite([{ input: Buffer.from(svg) }]).png().toBuffer()).setMimeType('image/png');
  }
}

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

/** a part split into its connected pieces (vertices welded by position), each compacted to its own vertices */
function islands(p) {
  const n = p.pos.length / 3, key = new Map(), weld = new Int32Array(n);
  for (let i = 0; i < n; i++) { const k = `${p.pos[i * 3].toFixed(5)},${p.pos[i * 3 + 1].toFixed(5)},${p.pos[i * 3 + 2].toFixed(5)}`; if (!key.has(k)) key.set(k, i); weld[i] = key.get(k); }
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (x) => { while (parent[x] !== x) x = parent[x] = parent[parent[x]]; return x; };
  for (let k = 0; k < p.idx.length; k += 3) { const a = find(weld[p.idx[k]]), b = find(weld[p.idx[k + 1]]), c = find(weld[p.idx[k + 2]]); parent[a] = b; parent[find(c)] = b; }
  const groups = new Map();
  for (let k = 0; k < p.idx.length; k += 3) { const r = find(weld[p.idx[k]]); (groups.get(r) ?? groups.set(r, []).get(r)).push(p.idx[k], p.idx[k + 1], p.idx[k + 2]); }
  if (groups.size < 2) return [p];
  return [...groups.values()].map((idx) => {
    const used = [...new Set(idx)], remap = new Map(used.map((v, i) => [v, i]));
    const pick = (arr, k) => used.flatMap((v) => arr.slice(v * k, v * k + k));
    return { pos: pick(p.pos, 3), nrm: pick(p.nrm, 3), uv: pick(p.uv, 2), idx: idx.map((v) => remap.get(v)), mat: p.mat };
  });
}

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
  if (only && v.id !== only) continue;
  const src = await load(v.src);
  if (v.paintOut) await paintOut(src, v.paintOut);
  let nodes = topObjects(src);
  if (v.pick) nodes = nodes.filter((n) => v.pick.includes(n.getName()));
  if (v.cluster !== undefined) nodes = clusters(nodes)[v.cluster];
  if (!nodes?.length) throw new Error(`${v.id}: nothing picked`);
  let parts = nodes.flatMap(bake);
  if (v.drop) parts = parts.filter((p) => !v.drop.includes(p.mat.getName()));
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

  // ---- wheels: parts that look like a wheel (on the ground, round in side view, thin) ----
  const nb = bounds(parts);
  const findWheels = (list) => {
    const corners = new Map(), rest = []; // 'FL' … → parts
    for (const p of list) {
      const pb = bounds([p]), h = pb.mx[1] - pb.mn[1], dz = pb.mx[2] - pb.mn[2], dx = pb.mx[0] - pb.mn[0];
      const cx = (pb.mn[0] + pb.mx[0]) / 2, cz = (pb.mn[2] + pb.mx[2]) / 2;
      const wheel = pb.mn[1] < 0.12 && h > 0.4 && h < 1.05 && dz > 0.75 * h && dz < 1.3 * h && dx < 0.5 && Math.abs(cx) > 0.3;
      if (!wheel) { rest.push(p); continue; }
      const key = (cz > 0 ? 'F' : 'R') + (cx > 0 ? 'L' : 'R'); // FL FR RL RR, L = +X (the driver's left)
      (corners.get(key) ?? corners.set(key, []).get(key)).push(p);
    }
    return { corners, rest };
  };
  let { corners: wheelCorners, rest: body } = findWheels(parts);
  if (wheelCorners.size !== 4) {
    // wheels modelled into the body mesh: split every part into its unconnected pieces and look again
    const again = findWheels(parts.flatMap(islands));
    if (again.corners.size === 4) ({ corners: wheelCorners, rest: body } = again);
  }
  let wheels = null;
  if (wheelCorners.size === 4) {
    wheels = {};
    for (const [key, list] of wheelCorners) {
      const wb = bounds(list);
      wheels[key] = { center: wb.mn.map((v, k) => +((v + wb.mx[k]) / 2).toFixed(4)), radius: +((wb.mx[1] - wb.mn[1]) / 2).toFixed(4), parts: list };
      // `straighten`: front wheels modelled turned (steered): turn each back about its vertical axis to where it is
      // narrowest across the car (straight ahead)
      if (v.straighten && key[0] === 'F') {
        const c = wheels[key].center, width = (a) => {
          const cs = Math.cos(a), sn = Math.sin(a);
          let lo = Infinity, hi = -Infinity;
          for (const p of list) for (let i = 0; i < p.pos.length; i += 3) { const x = (p.pos[i] - c[0]) * cs + (p.pos[i + 2] - c[2]) * sn; lo = Math.min(lo, x); hi = Math.max(hi, x); }
          return hi - lo;
        };
        let best = 0, bw = width(0);
        for (let d = -45; d <= 45; d += 0.25) { const w = width((d * Math.PI) / 180); if (w < bw - 1e-4) { bw = w; best = (d * Math.PI) / 180; } }
        if (Math.abs(best) > 0.005) {
          const cs = Math.cos(best), sn = Math.sin(best);
          for (const p of list) for (const arr of [p.pos, p.nrm]) for (let i = 0; i < arr.length; i += 3) {
            const o = arr === p.pos ? c : [0, 0, 0], x = arr[i] - o[0], z = arr[i + 2] - o[2];
            arr[i] = o[0] + x * cs + z * sn; arr[i + 2] = o[2] - x * sn + z * cs;
          }
          console.log(`${v.id}: ${key} wheel straightened by ${((best * 180) / Math.PI).toFixed(1)}° (${width(0).toFixed(2)} → ${bw.toFixed(2)} m wide)`);
        }
      }
    }
  } else body.push(...[...wheelCorners.values()].flat()); // not four clean corners: keep the wheels in the body
  // `wheelsFrom`: the source's wheels out, another model's in, at the same centres and of the same radius
  if (wheels && v.wheelsFrom) {
    // whatever of the old wheels the test above missed goes too: any body part that fits in a wheel's space (a tyre
    // modelled steered is too wide across the car to count as a wheel, and would show as a second tyre)
    const inWheel = (p) => {
      const pb = bounds([p]), c = pb.mn.map((x, k) => (x + pb.mx[k]) / 2), size = Math.max(...pb.mx.map((x, k) => x - pb.mn[k]));
      return Object.values(wheels).some((w) => size < w.radius * 2.6 && Math.hypot(c[0] - w.center[0], c[1] - w.center[1], c[2] - w.center[2]) < w.radius * 0.75);
    };
    const leftover = body.filter(inWheel);
    if (leftover.length) {
      body = body.filter((p) => !inWheel(p));
      console.log(`${v.id}: ${leftover.length} more parts of the old wheels removed (${[...new Set(leftover.map((p) => p.mat.getName()))].join(', ')})`);
    }
    const donor = await io.read(path.resolve(out, '..', v.wheelsFrom.file));
    for (const [key, w] of Object.entries(wheels)) {
      const node = donor.getRoot().listNodes().find((n) => n.getName() === v.wheelsFrom.nodes[key]);
      if (!node) throw new Error(`${v.id}: no wheel ${v.wheelsFrom.nodes[key]} in ${v.wheelsFrom.file}`);
      const list = bake(node), db = bounds(list), dc = db.mn.map((x, k) => (x + db.mx[k]) / 2), k = w.radius / ((db.mx[1] - db.mn[1]) / 2);
      for (const p of list) for (let i = 0; i < p.pos.length; i += 3) for (let a = 0; a < 3; a++) p.pos[i + a] = w.center[a] + (p.pos[i + a] - dc[a]) * k;
      w.parts = list;
      w.borrowed = true;
    }
    console.log(`${v.id}: wheels from ${v.wheelsFrom.file}`);
  }

  // ---- write: <id>.glb (detailed: the car you drive, the display) and <id>_lo.glb (parked cars) ----
  const mats = new Map(); // output material names, for the log
  // the sources split vertices along every normal / UV seam: collapses may cross seams ('Permissive'). `sloppy`
  // ignores the topology altogether (for far LODs of meshes made of many loose pieces)
  /** parts joined per source material (many small pieces simplify badly one by one) */
  const joined = (list) => {
    const by = new Map();
    for (const p of list) (by.get(p.mat) ?? by.set(p.mat, []).get(p.mat)).push(p);
    return [...by.entries()].map(([mat, ps]) => {
      const out = { pos: [], nrm: [], uv: [], idx: [], mat };
      for (const p of ps) { const base = out.pos.length / 3; out.pos.push(...p.pos); out.nrm.push(...p.nrm); out.uv.push(...p.uv); for (const i of p.idx) out.idx.push(base + i); }
      return out;
    });
  };
  const simplified = (list, ratio, error, sloppy = false) => ratio >= 1 ? list : joined(list).map((p) => {
    const target = Math.floor((p.idx.length / 3) * ratio) * 3;
    if (target < 60) return p;
    const idx = new Uint32Array(p.idx), pos = new Float32Array(p.pos);
    const res = sloppy ? MeshoptSimplifier.simplifySloppy(idx, pos, 3, null, target, error) : MeshoptSimplifier.simplify(idx, pos, 3, target, error, ['Permissive']);
    return { ...p, idx: Array.from(res[0]) };
  });
  const writeModel = async (file, ratio, error, texSize, sloppy = false) => {
  const doc = new Document(); doc.createBuffer();
  const acc = (a, type) => doc.createAccessor().setType(type).setArray(a);
  const docMats = new Map();
  const matFor = (p) => {
    const tex = p.mat.getBaseColorTexture(), key = tex ? 'Tex ' + p.mat.getName() : 'Flat';
    mats.set(key, true);
    if (!docMats.has(key)) {
      const mat = doc.createMaterial(key).setDoubleSided(true).setMetallicFactor(0.1).setRoughnessFactor(0.5);
      if (tex) mat.setBaseColorTexture(doc.createTexture(key).setImage(tex.getImage()).setMimeType(tex.getMimeType()))
        .setBaseColorFactor(p.mat.getBaseColorFactor()).setRoughnessFactor(0.55).setMetallicFactor(0);
      docMats.set(key, { mat, tex: !!tex });
    }
    return [key, docMats.get(key)];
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
  scene.addChild(doc.createNode('Body').setMesh(meshOf('Body', simplified(body, ratio, error, sloppy))));
  // wheel nodes FL, FR, RL, RR (L = +X): node at the wheel's centre of rotation, geometry centred on it
  // borrowed wheels are already light: kept whole in the detailed model, reduced like the rest only in the _lo one
  if (wheels) for (const [key, w] of Object.entries(wheels)) scene.addChild(doc.createNode(key).setMesh(meshOf(key, simplified(w.parts, w.borrowed ? ratio / (v.hiRatio ?? 1) : ratio, error), w.center)).setTranslation(w.center));
  await doc.transform(dedup(), prune(), textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [texSize, texSize], quality: 82 }), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
  fs.writeFileSync(path.join(out, file), await io.writeBinary(doc));
  return doc.getRoot().listMeshes().reduce((n, m) => n + m.listPrimitives().reduce((k, p) => k + p.getIndices().getCount() / 3, 0), 0) * 1;
  };
  const hiTris = await writeModel(v.id + '.glb', v.hiRatio ?? 1, 0.01, 1024);
  // the display-only copy needs no LOD (its car drives with car_luxury/)
  const loTris = v.displayOnly ? 0 : await writeModel(v.id + '_lo.glb', (v.hiRatio ?? 1) * 0.4, v.loError ?? 0.05, 512, !!v.loSloppy);
  const info = { length: +(nb.mx[2] - nb.mn[2]).toFixed(3), width: +(nb.mx[0] - nb.mn[0]).toFixed(3), height: +nb.mx[1].toFixed(3), tris: hiTris, loTris };
  if (wheels) {
    const fl = wheels.FL.center, rl = wheels.RL.center;
    Object.assign(info, { wheelRadius: wheels.FL.radius, wheelX: +Math.abs(fl[0]).toFixed(3), wheelZFront: fl[2], wheelZRear: rl[2], wheelCenterY: fl[1] });
  }
  sizes[v.id] = info;
  console.log(v.id.padEnd(14), `scale ${s.toFixed(4)}`, JSON.stringify(info), [...mats.keys()].join(', '), wheels ? '4 wheels' : `STATIC (wheel corners: ${wheelCorners.size})`, `${(fs.statSync(path.join(out, v.id + '.glb')).size / 1024).toFixed(0)} KB + ${v.displayOnly ? 0 : (fs.statSync(path.join(out, v.id + '_lo.glb')).size / 1024).toFixed(0)} KB lo`);
}
