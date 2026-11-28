// node tools/build-city-kit.mjs <downtown_city_kit folder> <basic_trees folder>
//
// Converts the Downtown City Kit (Greanapple Games, see CREDITS.md) into what the city draws (world/kitCity.ts):
//  - public/assets/citykit/kit.glb: one mesh per model (buildings with their LOD1, street props, the tree, the
//    traffic light), every model's parts merged into one geometry: the kit's ~12 materials become per-vertex data,
//    so the whole city can be one material. Attributes: POSITION, NORMAL, TEXCOORD_0, COLOR_0 (the material's colour,
//    linear), _LAYER (which texture layer, 0 = plain), _RM (roughness, metalness); the traffic light also _LAMP
//    (0 body, 1 red, 2 amber, 3 green lens, by height), turned to face +Z like traffic/signals.ts expects.
//  - public/assets/citykit/layers_512.webp and layers_1024.webp: the kit's colour textures in one picture, two per
//    row (layer k at x = (k % 2) * size, y = floor(k / 2) * size), loaded as a texture array. Layer 0 is white.
//  - the ten trees of YooGameArt's "basic trees" pack (tree_basic_1 … 10), their bark and leaves as two more layers.
// The source files are read as data only.
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const [,, src, trees] = process.argv;
if (!src || !trees) { console.error('usage: node tools/build-city-kit.mjs <downtown_city_kit folder> <basic_trees folder>'); process.exit(1); }
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'public/assets/citykit');
fs.mkdirSync(out, { recursive: true });

/** texture layers, by the kit's texture file name; 0 is plain white */
// the last four: the walls with a grid of windows painted on (2 bays × 2 floors per tile), for the far-away boxes that
// stand in for whole buildings (world/kitCity.ts)
const LAYERS = ['white', 'red_brick_03', 'yellow_brick', 'white_sandstone_blocks_02', 'concrete_wall_008', 'concrete_floor_02', 'metal_plate', 'fine_grained_wood', 'bark_brown_02', 'leaves_cluster',
  'red_brick_03+w', 'yellow_brick+w', 'white_sandstone_blocks_02+w', 'concrete_wall_008+w', 'basic_bark', 'basic_leaves',
  // tower facades drawn here (towerFacade below): glass curtain wall, dark frames, stone with narrow windows, white ribbons
  'tower:glass', 'tower:dark', 'tower:stone', 'tower:white'];
/** the tree pack's texture files → their layers */
const TREE_TEX = { 'bark_texture_diffuse.png': 'basic_bark', 'leaves1_png.png': 'basic_leaves' };
/** the tree pack's units → metres (its big trees ~8 m, the small ones ~3.5 m) */
const TREE_SCALE = 0.068;
const BUILDINGS = ['bldg_shop_brick_2st', 'bldg_shop_brick_3st', 'bldg_shop_stone_4st', 'bldg_shop_brick_6st', 'bldg_apartments_5st', 'bldg_corner_4st', 'bldg_corner_4st_L', 'bldg_bank_3st', 'bldg_office_tower_10st'];
const PROPS = ['prop_streetlight', 'prop_traffic_light', 'prop_bench', 'prop_trash_can', 'prop_fire_hydrant', 'prop_bus_stop', 'prop_tree', 'prop_parking_meter', 'prop_sign_parking', 'prop_sign_street_name'];

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene('kit');

const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const mul4 = (m, v) => [m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12], m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13], m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14]];
const mul3 = (m, v) => { const r = [m[0] * v[0] + m[4] * v[1] + m[8] * v[2], m[1] * v[0] + m[5] * v[1] + m[9] * v[2], m[2] * v[0] + m[6] * v[1] + m[10] * v[2]]; const l = Math.hypot(...r) || 1; return r.map((x) => x / l); };

async function convert(name, file, opts = {}) {
  const d = await io.read(file);
  const pos = [], nor = [], uv = [], col = [], layer = [], rm = [], lens = [], dbl = [];
  for (const node of d.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix();
    for (const p of mesh.listPrimitives()) {
      const mat = p.getMaterial(), P = p.getAttribute('POSITION'), N = p.getAttribute('NORMAL'), T = p.getAttribute('TEXCOORD_0'), I = p.getIndices();
      if (!mat) continue; // the kit's collision boxes ('*-colonly', for Godot): the game has its own colliders
      const tex = mat?.getBaseColorTexture()?.getURI() ?? '';
      const base = TREE_TEX[path.basename(tex)] ?? path.basename(tex).replace(/_diff\.(jpg|png)$/, '');
      // the bark's texture is scaled and shifted (KHR_texture_transform): baked into the UVs
      const tt = mat?.getBaseColorTextureInfo()?.getExtension('KHR_texture_transform');
      const [su, sv] = tt?.getScale() ?? [1, 1], [ou, ov] = tt?.getOffset() ?? [0, 0];
      const twoSided = mat.getDoubleSided() || base === 'leaves_cluster';
      const li = tex ? LAYERS.indexOf(base) : 0;
      if (tex && li < 0) console.warn(`${name}: texture ${base} has no layer`);
      // see-through glass (blended in the kit) is drawn opaque here: dark, smooth and reflective, like a window
      const clear = mat.getAlphaMode() === 'BLEND';
      const f = clear ? [0.06, 0.075, 0.09, 1] : mat.getName() === 'mat_signal_green' && opts.lamps ? [0.05, 0.04, 0.02, 1] : mat.getBaseColorFactor();
      const rough = clear ? 0.08 : mat.getRoughnessFactor(), metal = clear ? 0.7 : base === 'basic_leaves' ? 0 : mat.getMetallicFactor();
      // the traffic light's green lamp is modelled lit (its own material, not a lens): a lens like the others, dark until
      // the game lights it (traffic/signals.ts lights every lens itself)
      const litGreen = opts.lamps && mat.getName() === 'mat_signal_green';
      const isLens = /lens/.test(mat?.getName() ?? '') || litGreen;
      const n = I ? I.getCount() : P.getCount(), a = [], b = [], c = [];
      for (let k = 0; k < n; k++) {
        const i = I ? I.getScalar(k) : k;
        pos.push(...mul4(m, P.getElement(i, a)));
        nor.push(...(N ? mul3(m, N.getElement(i, b)) : [0, 1, 0]));
        if (T) { T.getElement(i, c); uv.push(c[0] * su + ou, c[1] * sv + ov); } else uv.push(0, 0);
        // colour factors are linear in glTF
        col.push(f[0], f[1], f[2]);
        layer.push(Math.max(0, li));
        rm.push(rough, metal);
        lens.push(isLens ? 1 : 0);
        dbl.push(twoSided ? 1 : 0);
      }
    }
  }
  let lamp = null;
  if (opts.lamps) {
    // two heads (one on the pole, one out on the arm over the road, told apart by z); in each the lenses' heights
    // in three bands: top red, middle amber, bottom green
    const headOf = (i) => (pos[i * 3 + 2] < -1.8 ? 1 : 0);
    const range = [[Infinity, -Infinity], [Infinity, -Infinity]];
    for (let i = 0; i < lens.length; i++) if (lens[i]) { const r = range[headOf(i)], y = pos[i * 3 + 1]; r[0] = Math.min(r[0], y); r[1] = Math.max(r[1], y); }
    lamp = lens.map((on, i) => {
      if (!on) return 0;
      const [lo, hi] = range[headOf(i)], band = (hi - lo) / 3 || 1;
      return 3 - Math.min(2, Math.floor((pos[i * 3 + 1] - lo) / band));
    });
    console.log(`${name}: heads ${range.map(([lo, hi]) => `${lo.toFixed(2)}–${hi.toFixed(2)} m`).join(', ')}`);
  }
  if (opts.turn) {
    // traffic/signals.ts wants the lenses facing +Z (the drivers) and the arm reaching over the road toward -X: find
    // the kit's lens direction and arm direction, then turn (and if need be mirror) the model to match
    let nx = 0, nz = 0, ax = 0, az = 0, n = 0;
    for (let i = 0; i < lens.length; i++) if (lens[i] && lamp[i]) { nx += nor[i * 3]; nz += nor[i * 3 + 2]; if (pos[i * 3 + 1] > 4.5) { ax += pos[i * 3]; az += pos[i * 3 + 2]; n++; } }
    const L = (x, z) => { const l = Math.hypot(x, z) || 1; return [x / l, z / l]; };
    [nx, nz] = L(nx, nz); [ax, az] = L(ax / n, az / n);
    console.log(`${name}: lenses face (${nx.toFixed(2)}, ${nz.toFixed(2)}), arm toward (${ax.toFixed(2)}, ${az.toFixed(2)})`);
    let best = null;
    for (const mirror of [1, -1]) for (let q = 0; q < 4; q++) {
      const t = (q * Math.PI) / 2, c = Math.cos(t), s = Math.sin(t);
      const map = (x, z) => [(x * mirror) * c + z * s, -(x * mirror) * s + z * c];
      const [lnx, lnz] = map(nx, nz), [lax, laz] = map(ax, az);
      const score = lnz - lax; // lenses → +z, arm → −x
      if (!best || score > best.score + 1e-6) best = { score, mirror, c, s };
    }
    const { mirror, c, s } = best;
    console.log(`${name}: turned ${(Math.atan2(s, c) * 180 / Math.PI).toFixed(0)}°${mirror < 0 ? ', mirrored' : ''}`);
    for (let i = 0; i < pos.length; i += 3) for (const arr of [pos, nor]) {
      const x = arr[i] * mirror, z = arr[i + 2];
      arr[i] = x * c + z * s; arr[i + 2] = -x * s + z * c;
    }
    if (mirror < 0) for (const [arr, k] of [[pos, 3], [nor, 3], [uv, 2], [col, 3], [layer, 1], [rm, 2], [lens, 1], [lamp, 1]]) {
      // a mirror turns the faces inside out: swap two corners of every triangle
      for (let t = 0; t < arr.length / k; t += 3) for (let j = 0; j < k; j++) { const a = (t + 1) * k + j, b = (t + 2) * k + j; [arr[a], arr[b]] = [arr[b], arr[a]]; }
    }
    // The kit's lamp boxes face along their arm (toward their own pole), and the lens normals (deep rings, their walls
    // pointing sideways) don't show it. So each box is turned on its own, about its vertical axis, until it faces +Z:
    // its front is where its lenses sit off the box's middle. A box: the triangles around its lenses, not the pole
    // (near the axis x = z = 0) nor the arm above it.
    for (const head of [0, 1]) {
      const isHead = (i) => (pos[i * 3] < -1.8 ? 1 : 0) === head;
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity], lc = [0, 0, 0];
      let nl = 0;
      for (let i = 0; i < lens.length; i++) if (lens[i] && isHead(i)) { for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], pos[i * 3 + k]); mx[k] = Math.max(mx[k], pos[i * 3 + k]); lc[k] += pos[i * 3 + k]; } nl++; }
      if (!nl) continue;
      lc.forEach((_, k) => { lc[k] /= nl; });
      const tris = [], hc = [0, 0, 0];
      let nh = 0;
      for (let t = 0; t < pos.length / 9; t++) {
        const c = [0, 1, 2].map((k) => (pos[t * 9 + k] + pos[t * 9 + 3 + k] + pos[t * 9 + 6 + k]) / 3);
        if (c[0] < mn[0] - 0.22 || c[0] > mx[0] + 0.22 || c[2] < mn[2] - 0.22 || c[2] > mx[2] + 0.22 || c[1] < mn[1] - 0.15 || c[1] > mx[1] + 0.1) continue;
        if (Math.hypot(c[0], c[2]) < 0.13) continue; // the pole
        tris.push(t);
        if (!lens[t * 3]) { hc[0] += c[0]; hc[2] += c[2]; nh++; }
      }
      if (!nh) continue;
      hc[0] /= nh; hc[2] /= nh;
      const yaw = Math.atan2(lc[0] - hc[0], lc[2] - hc[2]), turnBy = -Math.round(yaw / (Math.PI / 2)) * (Math.PI / 2);
      const c = Math.cos(turnBy), s = Math.sin(turnBy);
      for (const t of tris) for (let v = 0; v < 3; v++) {
        const i = (t * 3 + v) * 3;
        const x = pos[i] - lc[0], z = pos[i + 2] - lc[2];
        pos[i] = lc[0] + x * c + z * s; pos[i + 2] = lc[2] - x * s + z * c;
        const nx2 = nor[i], nz2 = nor[i + 2];
        nor[i] = nx2 * c + nz2 * s; nor[i + 2] = -nx2 * s + nz2 * c;
      }
      console.log(`${name}: ${head ? 'arm' : 'pole'} head faced ${(yaw * 180 / Math.PI).toFixed(0)}°, turned ${(turnBy * 180 / Math.PI).toFixed(0)}° (${tris.length} triangles)`);
    }
  }
  if (opts.tree) {
    // a tree: in metres, its trunk's foot at the origin
    let lo = Infinity, x = 0, z = 0, n = 0;
    for (let i = 1; i < pos.length; i += 3) lo = Math.min(lo, pos[i]);
    for (let i = 0; i < pos.length; i += 3) if (pos[i + 1] < lo + 3) { x += pos[i]; z += pos[i + 2]; n++; }
    x /= n; z /= n;
    for (let i = 0; i < pos.length; i += 3) { pos[i] = (pos[i] - x) * TREE_SCALE; pos[i + 1] = (pos[i + 1] - lo) * TREE_SCALE; pos[i + 2] = (pos[i + 2] - z) * TREE_SCALE; }
  }
  // leaves are single cards: add their back faces (the city's one material is front-sided)
  for (let t = 0, tris = layer.length / 3; t < tris; t++) {
    if (!dbl[t * 3]) continue;
    for (const j of [0, 2, 1]) {
      const i = t * 3 + j;
      pos.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); nor.push(-nor[i * 3], -nor[i * 3 + 1], -nor[i * 3 + 2]);
      uv.push(uv[i * 2], uv[i * 2 + 1]); col.push(col[i * 3], col[i * 3 + 1], col[i * 3 + 2]); layer.push(layer[i]); rm.push(rm[i * 2], rm[i * 2 + 1]);
      if (lamp) lamp.push(0);
    }
  }
  const acc = (arr, type, Ctor = Float32Array) => doc.createAccessor().setType(type).setArray(new Ctor(arr)).setBuffer(buffer);
  const prim = doc.createPrimitive()
    .setAttribute('POSITION', acc(pos, 'VEC3')).setAttribute('NORMAL', acc(nor, 'VEC3')).setAttribute('TEXCOORD_0', acc(uv, 'VEC2'))
    .setAttribute('COLOR_0', acc(col, 'VEC3')).setAttribute('_LAYER', acc(layer, 'SCALAR')).setAttribute('_RM', acc(rm, 'VEC2'));
  if (lamp) prim.setAttribute('_LAMP', acc(lamp, 'SCALAR'));
  const meshOut = doc.createMesh(name).addPrimitive(prim);
  scene.addChild(doc.createNode(name).setMesh(meshOut));
  return pos.length / 9;
}

let tris = 0;
for (const b of BUILDINGS) {
  tris += await convert(b, path.join(src, 'models/buildings', `${b}.gltf`));
  tris += await convert(`${b}_LOD1`, path.join(src, 'models/buildings', `${b}_LOD1.gltf`));
}
for (const p of PROPS) tris += await convert(p, path.join(src, 'models/props', `${p}.gltf`), p === 'prop_traffic_light' ? { lamps: true, turn: true } : {});
for (let k = 1; k <= 10; k++) tris += await convert(`tree_basic_${k}`, path.join(trees, `Tree${k}.gltf`), { tree: true });
// indexed and meshopt-compressed (the game's loader decodes it, core/assets.ts); 'medium' is lossless: no
// quantising, so the custom attributes stay exact
await MeshoptEncoder.ready;
await doc.transform(weld(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder }).write(path.join(out, 'kit.glb'), doc);
console.log(`kit.glb: ${BUILDINGS.length * 2 + PROPS.length + 10} meshes, ${tris} triangles, ${(fs.statSync(path.join(out, 'kit.glb')).size / 1024).toFixed(0)} kB`);

// the texture strips
for (const [size, dir] of [[512, 'textures_512'], [1024, 'textures']]) {
  const tiles = await Promise.all(LAYERS.map(async (l, k) => {
    const top = Math.floor(k / 2) * size, left = (k % 2) * size; // two columns (WebP stops at 16383 px)
    if (l === 'white') return { input: { create: { width: size, height: size, channels: 4, background: '#ffffff' } }, top, left };
    if (l.startsWith('tower:')) return { input: await sharp(Buffer.from(towerFacade(size, l.slice(6)))).png().toBuffer(), top, left };
    const windows = l.endsWith('+w'), name = windows ? l.slice(0, -2) : l;
    const tree = Object.keys(TREE_TEX).find((k) => TREE_TEX[k] === name);
    const f = tree ? path.join(trees, tree) : ['jpg', 'png'].map((e) => path.join(src, dir, `${name}_diff.${e}`)).find((x) => fs.existsSync(x));
    if (!f) throw new Error(`no texture for ${name} in ${dir}`);
    let img = sharp(f).resize(size, size).ensureAlpha();
    if (windows) img = sharp(await img.png().toBuffer()).composite([{ input: Buffer.from(windowGrid(size, name.startsWith('concrete'))) }]);
    return { input: await img.png().toBuffer(), top, left };
  }));
  const file = path.join(out, `layers_${size}.webp`);
  // on a transparent strip, so the leaves keep their cut-out
  await sharp({ create: { width: size * 2, height: size * Math.ceil(LAYERS.length / 2), channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0 } } })
    .composite(tiles).webp({ quality: 82, alphaQuality: 90 }).toFile(file);
  console.log(`${path.basename(file)}: ${LAYERS.length} layers of ${size} px, ${(fs.statSync(file).size / 1024).toFixed(0)} kB`);
}

/** SVG: 2 bays × 2 floors of windows over a tile; offices (concrete) get big glass panes, the others framed windows */
function windowGrid(size, office) {
  const cell = size / 2, rects = [];
  for (let bx = 0; bx < 2; bx++) for (let fy = 0; fy < 2; fy++) {
    const x0 = bx * cell, y0 = fy * cell;
    const [wx, wy, ww, wh] = office ? [0.06, 0.1, 0.88, 0.78] : [0.22, 0.2, 0.56, 0.58];
    const x = x0 + wx * cell, y = y0 + wy * cell, w = ww * cell, h = wh * cell, t = size * 0.012;
    rects.push(`<rect x="${x - t}" y="${y - t}" width="${w + 2 * t}" height="${h + 2 * t}" fill="${office ? '#2a3036' : '#d9d3c6'}"/>`);
    rects.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${office ? '#25384a' : '#1f262e'}"/>`);
    rects.push(`<rect x="${x + w / 2 - t / 2}" y="${y}" width="${t}" height="${h}" fill="${office ? '#2a3036' : '#d9d3c6'}"/>`);
    if (!office) rects.push(`<rect x="${x - 2 * t}" y="${y + h + t}" width="${w + 4 * t}" height="${2 * t}" fill="#cfc8ba"/>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">${rects.join('')}</svg>`;
}

/** SVG: a tower facade tile, 2 bays × 2 floors (6 m × 6.8 m in the game) */
function towerFacade(size, style) {
  const cell = size / 2, r = [];
  let seed = { glass: 3, dark: 5, stone: 7, white: 11 }[style];
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const rect = (x, y, w, h, fill) => r.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`);
  const bg = { glass: '#9aa6ad', dark: '#2b2e33', stone: '#cbbd9e', white: '#e4e2dc' }[style];
  rect(0, 0, size, size, bg);
  const t = size * 0.008;
  for (let f = 0; f < 2; f++) for (let b = 0; b < 2; b++) {
    const x0 = b * cell, y0 = f * cell;
    if (style === 'glass') {
      // floor-high panes, three per bay, a dark spandrel band at each floor
      for (let k = 0; k < 3; k++) rect(x0 + (k * cell) / 3 + t, y0 + t, cell / 3 - 2 * t, cell * 0.8 - t, pick(['#46677a', '#3e5d70', '#527487', '#3a5668', '#5b7c8c']));
      rect(x0, y0 + cell * 0.8, cell, cell * 0.2, '#25333d');
    } else if (style === 'dark') {
      // big light windows in a dark frame
      for (let k = 0; k < 2; k++) rect(x0 + (k * cell) / 2 + cell * 0.06, y0 + cell * 0.12, cell / 2 - cell * 0.12, cell * 0.7, pick(['#7f9cb0', '#91aec0', '#6f8ca0', '#a3bccb']));
    } else if (style === 'stone') {
      // narrow tall windows, two per bay, with sills
      for (let k = 0; k < 2; k++) {
        const x = x0 + cell * (0.18 + k * 0.42), w = cell * 0.22;
        rect(x - t, y0 + cell * 0.14 - t, w + 2 * t, cell * 0.62 + 2 * t, '#a89a7c');
        rect(x, y0 + cell * 0.14, w, cell * 0.62, pick(['#2b3640', '#33414c', '#26303a']));
        rect(x - 2 * t, y0 + cell * 0.77, w + 4 * t, 2.5 * t, '#b8aa8a');
      }
    } else {
      // a ribbon of windows along each floor, thin mullions
      rect(x0, y0 + cell * 0.22, cell, cell * 0.5, pick(['#34444f', '#3b4c58', '#2f3d47']));
      for (let k = 0; k <= 3; k++) rect(x0 + (k * cell) / 3 - t / 2, y0 + cell * 0.22, t, cell * 0.5, bg);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">${r.join('')}</svg>`;
}
