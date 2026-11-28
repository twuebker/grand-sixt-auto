// node tools/buildings-shots.mjs [--quality high] [--out test-results/buildings]
// Screenshots of /buildings.html (every building type, flat and 3D): an overview and street-level views.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { chromePath } from './chrome.mjs';

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(root, arg('--out', 'test-results/buildings'));
const q = arg('--quality', 'high');
const views = (arg('--views', '') || '').split(',').filter(Boolean);
fs.mkdirSync(out, { recursive: true });
const server = await createServer({ root, logLevel: 'error', server: { port: 5197, strictPort: false, host: '127.0.0.1' } });
await server.listen();
const browser = await chromium.launch({ headless: true, executablePath: chromePath(), args: ['--ignore-gpu-blocklist', '--enable-gpu', process.platform === 'darwin' ? '--use-angle=metal' : '--use-angle=gl'] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (e) => console.error('page:', e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.error('page:', m.text()); });
  await page.goto(`${server.resolvedUrls.local[0]}buildings.html?quality=${q}`);
  await page.waitForFunction(() => window.buildingsDev?.ready, null, { timeout: 120_000 });
  await page.waitForTimeout(1500);
  const shot = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(out, `${q}-${name}.jpg`), type: 'jpeg', quality: 85 }); console.log(path.join(out, `${q}-${name}.jpg`)); };
  await shot('overview');
  // views: "i:r:dist:height", e.g. 0:1:30:1.7 = type 0, 3D row, 30 m away, eye height 1.7 m
  for (const v of views) {
    const [i, r, d, h] = v.split(':').map(Number);
    await page.evaluate(([i, r, d, h]) => window.buildingsDev.look(i, r, d, h), [i, r, d, h]);
    await shot(`type${i}-${r ? '3d' : 'flat'}-${d}m`);
  }
} finally {
  await browser.close();
  await server.close();
}
