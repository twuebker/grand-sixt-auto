// usage: node tools/build-sky.mjs <in.hdr> <outdir>
// Parse Radiance .hdr (RLE RGBE) -> sun direction, horizon/zenith colours, LDR background JPG.
import fs from 'fs'; import sharp from 'sharp';
function readHDR(path) {
  const buf = fs.readFileSync(path); let p = 0;
  const line = () => { let s = ''; while (buf[p] !== 10) s += String.fromCharCode(buf[p++]); p++; return s; };
  let l; while ((l = line()) !== '') {}
  const [, h, , w] = line().split(' ').map((x, i) => i % 2 ? +x : x); const W = +w, H = +h;
  const data = new Float32Array(W * H * 3); const scan = new Uint8Array(W * 4);
  for (let y = 0; y < H; y++) {
    p += 4; // 2,2,hi,lo
    for (let c = 0; c < 4; c++) { let x = 0; while (x < W) { let n = buf[p++]; if (n > 128) { n -= 128; const v = buf[p++]; while (n--) scan[(x++) * 4 + c] = v; } else { while (n--) scan[(x++) * 4 + c] = buf[p++]; } } }
    for (let x = 0; x < W; x++) { const e = scan[x * 4 + 3]; const f = e ? Math.pow(2, e - 136) : 0; for (let c = 0; c < 3; c++) data[(y * W + x) * 3 + c] = scan[x * 4 + c] * f; }
  }
  return { W, H, data };
}
const { W, H, data } = readHDR(process.argv[2]);
// sun = brightest pixel
let best = 0, bx = 0, by = 0;
for (let y = 0; y < H / 2; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 3; const L = data[i] + data[i + 1] + data[i + 2]; if (L > best) { best = L; bx = x; by = y; } }
// three.js equirect mapping: u = atan(dir.z, dir.x)/(2π) + 0.5, v = asin(dir.y)/π + 0.5 (v up)
const u = (bx + 0.5) / W, v = 1 - (by + 0.5) / H;
const phi = (u - 0.5) * 2 * Math.PI, theta = (v - 0.5) * Math.PI;
const sun = [Math.cos(theta) * Math.cos(phi), Math.sin(theta), Math.cos(theta) * Math.sin(phi)];
const avgRow = (y0, y1) => { const s = [0, 0, 0]; let n = 0; for (let y = y0; y < y1; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 3; for (let c = 0; c < 3; c++) s[c] += Math.min(data[i + c], 4); n++; } return s.map((v) => v / n); };
const horizon = avgRow(Math.floor(H * 0.47), Math.floor(H * 0.5));
const zenith = avgRow(0, Math.floor(H * 0.05));
// LDR background: exposure + clamp, write sRGB jpeg (top half matters; bottom filled with horizon)
const exposure = 0.9 / Math.max(...horizon);
const out = Buffer.alloc(W * H * 3);
const toS = (x) => { x = Math.min(Math.max(x, 0), 1); return Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055)); };
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 3; for (let c = 0; c < 3; c++) out[i + c] = toS((y < H / 2 ? data[i + c] : horizon[c]) * exposure); }
await sharp(out, { raw: { width: W, height: H, channels: 3 } }).resize(2048, 1024).jpeg({ quality: 82, mozjpeg: true }).toFile(process.argv[3] + '/sky_2k.jpg');
await sharp(out, { raw: { width: W, height: H, channels: 3 } }).resize(1024, 512).jpeg({ quality: 80, mozjpeg: true }).toFile(process.argv[3] + '/sky_1k.jpg');
const info = { sun, sunElevationDeg: theta * 180 / Math.PI, horizon, zenith, exposure, peak: best };
fs.writeFileSync(process.argv[3] + '/sky.json', JSON.stringify(info, null, 1));
console.log(info);
