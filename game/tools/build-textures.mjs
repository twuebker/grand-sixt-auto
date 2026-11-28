// usage: node tools/build-textures.mjs <outdir>   (reads downloaded ambientCG sets from dl/acg/)
// Builds the city's texture atlases (colour / normal / ORM) at phone-friendly sizes as JPG.
import sharp from 'sharp'; import fs from 'fs';
const A = 'dl/acg', OUT = process.argv[2]; fs.mkdirSync(OUT, { recursive: true });
const f = (id, map) => `${A}/${id}/${id}_1K-JPG_${map}.jpg`;
const has = (p) => fs.existsSync(p);
const gray = (v, s = 1024) => sharp({ create: { width: s, height: s, channels: 3, background: { r: v, g: v, b: v } } }).png().toBuffer();
const flatN = (s = 1024) => sharp({ create: { width: s, height: s, channels: 3, background: { r: 128, g: 128, b: 255 } } }).png().toBuffer();
async function chan(path, s, fallback) { return has(path) ? sharp(path).resize(s, s).extractChannel(0).raw().toBuffer() : Buffer.alloc(s * s, fallback); }
// pack R=ao, G=rough, B=metal
async function orm(ao, rough, metal, s) {
  const out = Buffer.alloc(s * s * 3);
  for (let i = 0; i < s * s; i++) { out[i * 3] = ao[i]; out[i * 3 + 1] = rough[i]; out[i * 3 + 2] = metal[i]; }
  return sharp(out, { raw: { width: s, height: s, channels: 3 } });
}
const jpg = (img, name, q = 82) => img.jpeg({ quality: q, mozjpeg: true }).toFile(`${OUT}/${name}.jpg`);

// ---------- ground materials ----------
async function ground(id, name, { joints = 0, tint = null } = {}) {
  const s = 1024;
  let color = sharp(f(id, 'Color')).resize(s, s);
  let normal = sharp(f(id, 'NormalGL')).resize(s, s);
  let rough = await chan(f(id, 'Roughness'), s, 200);
  const ao = await chan(f(id, 'AmbientOcclusion'), s, 255);
  if (joints) {
    // slab joints: dark lines in colour, raised roughness, grooves in AO
    const step = s / joints;
    let lines = ''; for (let k = 0; k < joints; k++) lines += `<rect x="${k * step}" y="0" width="5" height="${s}"/><rect x="0" y="${k * step}" width="${s}" height="5"/>`;
    const svg = (fill, op) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}"><g fill="${fill}" fill-opacity="${op}">${lines}</g></svg>`);
    color = sharp(await color.composite([{ input: svg('#3a3a3a', 0.55) }]).toBuffer());
    const aoImg = await sharp(Buffer.from(ao), { raw: { width: s, height: s, channels: 1 } }).composite([{ input: svg('#000', 0.6) }]).extractChannel(0).raw().toBuffer();
    ao.set(aoImg.subarray(0, s * s));
  }
  if (tint) color = color.modulate(tint);
  await jpg(color, `${name}_c`);
  await jpg(normal, `${name}_n`, 88);
  await jpg(await orm(ao, rough, Buffer.alloc(s * s, 0), s), `${name}_orm`);
}
await ground('Asphalt025C', 'asphalt', { tint: { brightness: 1.25 } });
await ground('Concrete034', 'sidewalk', { joints: 2, tint: { brightness: 0.82 } });

// ---------- facade atlas (2x2 tiles of 1024) ----------
const T = 1024;
function windowsSVG(kind, layer) {
  // 4 bays x 4 floors per tile; layer: color | rough | metal | normal
  const bay = T / 4; let s = '';
  const glassCols = ['#2b3640', '#334250', '#26303a', '#3d4b58', '#4a5560', '#2f3a33'];
  for (let fl = 0; fl < 4; fl++) for (let b = 0; b < 4; b++) {
    const ww = kind === 'brick' ? 0.42 * bay : 0.36 * bay, wh = kind === 'brick' ? 0.5 * bay : 0.6 * bay;
    const x = b * bay + (bay - ww) / 2, y = fl * bay + bay * (kind === 'brick' ? 0.2 : 0.14);
    const fr = 7, seed = (fl * 7 + b * 13) % glassCols.length;
    if (layer === 'color') {
      const frame = kind === 'brick' ? '#e8e4dc' : '#f4f2ec';
      s += `<rect x="${x - fr}" y="${y - fr}" width="${ww + 2 * fr}" height="${wh + 2 * fr}" fill="${frame}"/>`;
      s += `<rect x="${x}" y="${y}" width="${ww}" height="${wh}" fill="url(#g${seed})"/>`;
      s += `<rect x="${x + ww / 2 - 3}" y="${y}" width="6" height="${wh}" fill="${frame}"/>`;
      s += `<rect x="${x}" y="${y + wh * 0.33}" width="${ww}" height="5" fill="${frame}"/>`;
      if ((fl + b) % 3 === 0) s += `<rect x="${x}" y="${y}" width="${ww / 2 - 3}" height="${wh * 0.33}" fill="#d8cbb0" fill-opacity="0.7"/>`; // curtain
      s += `<rect x="${x - fr * 2}" y="${y + wh + fr}" width="${ww + 4 * fr}" height="10" fill="#bdb6aa"/>`; // sill
      if (kind === 'plaster') s += `<rect x="${b * bay}" y="${fl * bay + bay - 14}" width="${bay}" height="9" fill="#ffffff" fill-opacity="0.35"/>`; // cornice band
    } else {
      const v = layer === 'rough' ? (k) => (k === 'glass' ? '#141414' : '#7a7a7a') : layer === 'metal' ? (k) => (k === 'glass' ? '#606060' : '#000') : (k) => '#8080ff';
      s += `<rect x="${x - fr}" y="${y - fr}" width="${ww + 2 * fr}" height="${wh + 2 * fr}" fill="${v('frame')}"/>`;
      s += `<rect x="${x}" y="${y}" width="${ww}" height="${wh}" fill="${v('glass')}"/>`;
    }
  }
  const grads = glassCols.map((c, i) => `<linearGradient id="g${i}" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0" stop-color="#8fa3b5"/><stop offset="0.35" stop-color="${c}"/><stop offset="1" stop-color="${c}"/></linearGradient>`).join('');
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${T}" height="${T}"><defs>${grads}</defs>${s}</svg>`);
}
async function tiled(path, reps, mod) {
  let base = sharp(path).resize(T / reps, T / reps); if (mod) base = base.modulate(mod);
  const tile = await base.png().toBuffer();
  const comps = []; for (let i = 0; i < reps; i++) for (let j = 0; j < reps; j++) comps.push({ input: tile, left: i * T / reps, top: j * T / reps });
  return sharp({ create: { width: T, height: T, channels: 3, background: '#808080' } }).composite(comps).png().toBuffer();
}
async function residential(id, kind, reps, mod) {
  const color = await sharp(await tiled(f(id, 'Color'), reps, mod)).composite([{ input: windowsSVG(kind, 'color') }]).png().toBuffer();
  const normal = await sharp(await tiled(f(id, 'NormalGL'), reps)).composite([{ input: windowsSVG(kind, 'normal') }]).png().toBuffer();
  const rough = await sharp(await tiled(f(id, 'Roughness'), reps)).composite([{ input: windowsSVG(kind, 'rough') }]).extractChannel(0).raw().toBuffer();
  const metal = await sharp({ create: { width: T, height: T, channels: 3, background: '#000' } }).composite([{ input: windowsSVG(kind, 'metal') }]).extractChannel(0).raw().toBuffer();
  return { color, normal, rough, metal };
}
async function office(id) {
  return {
    color: await sharp(f(id, 'Color')).resize(T, T).png().toBuffer(),
    normal: await sharp(f(id, 'NormalGL')).resize(T, T).png().toBuffer(),
    rough: await chan(f(id, 'Roughness'), T, 60),
    metal: await chan(f(id, 'Metalness'), T, 0),
  };
}
const tiles = [await office('Facade006'), await office('Facade001'), await residential('Bricks101', 'brick', 8), await residential('PaintedPlaster017', 'plaster', 4, { brightness: 1.0 })];
const atlas = async (key) => sharp({ create: { width: 2 * T, height: 2 * T, channels: 3, background: '#808080' } })
  .composite(tiles.map((t, i) => ({ input: t[key], left: (i % 2) * T, top: Math.floor(i / 2) * T }))).png().toBuffer();
const c = await atlas('color'), n = await atlas('normal');
const packGM = async () => {
  const S = 2 * T, out = Buffer.alloc(S * S * 3);
  tiles.forEach((t, i) => { const ox = (i % 2) * T, oy = Math.floor(i / 2) * T;
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) { const o = ((oy + y) * S + ox + x) * 3, k = y * T + x; out[o] = 255; out[o + 1] = t.rough[k]; out[o + 2] = t.metal[k]; } });
  return sharp(out, { raw: { width: S, height: S, channels: 3 } }).png().toBuffer();
};
const gm = await packGM();
for (const [sz, suf] of [[2048, '2k'], [1024, '1k']]) {
  await jpg(sharp(c).resize(sz, sz), `facade_c_${suf}`);
  await jpg(sharp(n).resize(sz, sz), `facade_n_${suf}`, 85);
  await jpg(sharp(gm).resize(sz, sz), `facade_orm_${suf}`);
}
console.log(fs.readdirSync(OUT).map((x) => x + ':' + (fs.statSync(`${OUT}/${x}`).size >> 10) + 'KB').join('  '));
