// node tools/build-livery.mjs <logo.png> [out-name]
// Turns a Sixt logo picture on a flat background into a transparent decal texture:
// public/assets/livery/<out-name>.webp (default sixt_white). Works for white letters on a dark background
// (sixt_white) and black letters on a white background (sixt_black); the arc is orange in both.
// The background colour is read from the corner. Coverage (alpha) is the largest per-channel distance from the
// background, relative to the logo's own (the 99th percentile), and the colour is un-blended from the background.
// Cropped to the logo with a margin, upscaled 2.5× with sharpened edges.
import sharp from 'sharp';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const [src, name = 'sixt_white'] = process.argv.slice(2);
if (!src) { console.error('usage: node tools/build-livery.mjs <logo.png> [out-name]'); process.exit(2); }
const outDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/assets/livery');

const { data, info } = await sharp(src).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const { width: W, height: H } = info;
const bg = [data[0], data[1], data[2]];
const dark = bg[0] + bg[1] + bg[2] < 384, edge = dark ? [255, 255, 255] : [20, 20, 20]; // letter colour
const n = W * H, rgba = Buffer.alloc(n * 4);
const dist = (i) => Math.max(...[0, 1, 2].map((k) => Math.abs(data[i * 3 + k] - bg[k])));
const ds = []; for (let i = 0; i < n; i++) { const d = dist(i); if (d > 40) ds.push(d); }
ds.sort((a, b) => a - b);
const full = ds[Math.floor(ds.length * 0.99)] ?? 255; // distance of a fully covered logo pixel
let x0 = W, y0 = H, x1 = -1, y1 = -1;
for (let i = 0; i < n; i++) {
  const a = Math.min(1, dist(i) / full);
  for (let k = 0; k < 3; k++) {
    // un-blend: p = a·fg + (1 − a)·bg; nearly transparent pixels take the letter colour so mip levels don't fringe
    rgba[i * 4 + k] = a > 0.15 ? Math.round(Math.min(255, Math.max(0, (data[i * 3 + k] - (1 - a) * bg[k]) / a))) : edge[k];
  }
  rgba[i * 4 + 3] = Math.round(a * 255);
  if (a > 0.2) { const x = i % W, y = (i / W) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
}
const pad = Math.round((y1 - y0) * 0.08);
// the logo may touch the picture's edge: add a transparent border first, then crop with an even margin
const padded = await sharp(rgba, { raw: { width: W, height: H, channels: 4 } })
  .extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: edge[0], g: edge[1], b: edge[2], alpha: 0 } }).raw().toBuffer();
const crop = { left: x0, top: y0, width: x1 - x0 + 1 + 2 * pad, height: y1 - y0 + 1 + 2 * pad };
// upscale for crisp edges, at most 1024 px wide (texture budget)
const scale = Math.min(2.5, 1024 / crop.width), ow = Math.round(crop.width * scale), oh = Math.round(crop.height * scale);
const up = await sharp(padded, { raw: { width: W + 2 * pad, height: H + 2 * pad, channels: 4 } }).extract(crop).resize(ow, oh, { kernel: 'lanczos3' }).raw().toBuffer();
// sharpen the upscaled edges: steepen alpha around 50 %
for (let i = 3; i < up.length; i += 4) {
  const a = up[i] / 255, t = Math.min(1, Math.max(0, (a - 0.25) / 0.5));
  up[i] = Math.round(255 * t * t * (3 - 2 * t));
}
fs.mkdirSync(outDir, { recursive: true });
const file = path.join(outDir, name + '.webp');
await sharp(up, { raw: { width: ow, height: oh, channels: 4 } }).webp({ quality: 92, alphaQuality: 100 }).toFile(file);
console.log(`${file}: ${ow}×${oh} (aspect ${(ow / oh).toFixed(3)}), background ${bg}, logo box ${x0},${y0}–${x1},${y1}`);
