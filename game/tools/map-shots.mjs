// node tools/map-shots.mjs [--quality high] [--phone] name:x,y,z:tx,ty,tz [...]
// Screenshots of /map.html from fixed camera poses (fly mode): camera at (x, y, z) looking at (tx, ty, tz).
// Saved to test-results/map-shots/<quality>[-phone]-<name>.jpg.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { chromePath } from './chrome.mjs';

const args = process.argv.slice(2);
const flag = (k) => args.includes(k);
const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const q = arg('--quality', 'high');
const phone = flag('--phone');
const poses = args.filter((a) => /^[\w-]+:/.test(a)).map((a) => { const [name, p, t] = a.split(':'); return { name, p: p.split(',').map(Number), t: t.split(',').map(Number) }; });
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'test-results/map-shots');
fs.mkdirSync(out, { recursive: true });
const server = await createServer({ root, logLevel: 'error', server: { port: 5196, strictPort: false, host: '127.0.0.1' } });
await server.listen();
const browser = await chromium.launch({ headless: true, executablePath: chromePath(), args: ['--ignore-gpu-blocklist', '--enable-gpu', process.platform === 'darwin' ? '--use-angle=metal' : '--use-angle=gl'] });
try {
  const ctx = await browser.newContext(phone ? { viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.error('page:', e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.text().startsWith('tile map')) console.log('page:', m.text().slice(0, 300)); });
  await page.goto(`${server.resolvedUrls.local[0]}map.html?quality=${q}`);
  await page.waitForFunction(() => window.mapDev && !document.getElementById('loading'), null, { timeout: 120_000 });
  await page.waitForTimeout(1200);
  for (const { name, p, t } of poses) {
    await page.evaluate(([p, t]) => { const { camera, controls } = window.mapDev; camera.position.set(...p); controls.target.set(...t); controls.update(); }, [p, t]);
    await page.waitForTimeout(900);
    const file = path.join(out, `${q}${phone ? '-phone' : ''}-${name}.jpg`);
    await page.screenshot({ path: file, type: 'jpeg', quality: 82 });
    const s = await page.evaluate(() => window.mapDev.stats);
    console.log(`${file}  ${s.calls} draws, ${(s.triangles / 1000).toFixed(0)}k tris`);
  }
} finally {
  await browser.close();
  await server.close();
}
