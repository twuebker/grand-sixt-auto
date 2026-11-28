// node tools/map-check.mjs [--tiers low,medium,high] [--out test-results/map]
// Headless check of the map dev page (/map.html): for each tier, on a desktop viewport (1280×720) and a
// phone viewport (375×812, 4× CPU throttle), it drives the test car through the boulevard, the bends and
// the old town, records avg / max draw calls, triangles and fps, and saves screenshots (top view with the
// road graph, fly view of the Sixt lot, chase cam, cockpit cam). Exits 1 if Low or Medium break the phone
// budget (> 100 draws or > 300k triangles). Starts its own Vite dev server. Chromium: see chrome.mjs.
import { chromium } from 'playwright';
import { chromePath } from './chrome.mjs';
import { createServer } from 'vite';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const BUDGET = { draws: 100, tris: 300_000 };
const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const tiers = arg('--tiers', 'low,medium,high').split(',');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(root, arg('--out', 'test-results/map'));
fs.mkdirSync(out, { recursive: true });

const server = await createServer({ root, logLevel: 'error', server: { port: 5198, strictPort: false, host: '127.0.0.1' } });
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ headless: true, executablePath: chromePath(), args: ['--ignore-gpu-blocklist', '--enable-gpu', process.platform === 'darwin' ? '--use-angle=metal' : '--use-angle=gl'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const VIEWS = [
  { name: 'desktop', ctx: { viewport: { width: 1280, height: 720 } }, throttle: 1 },
  { name: 'phone', ctx: { viewport: { width: 375, height: 812 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }, throttle: 4 },
];
// drive segments: [label, x, z, yaw] — start poses on the road graph (snapped to the nearest lane)
const ROUTES = [
  ['boulevard', -150, 3, Math.PI / 2],
  ['bends', -180, -100, Math.PI],
  ['small-town', 108, -110, 0],
  ['bridge', 20, -72, Math.PI / 2],
];

const rows = [];
let failed = false;
for (const tier of tiers) for (const v of VIEWS) {
  const ctx = await browser.newContext(v.ctx);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); if (m.text().startsWith('tile map')) console.log(`  [${tier}/${v.name}] ${m.text()}`); });
  if (v.throttle > 1) { const cdp = await ctx.newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: v.throttle }); }
  await page.goto(`${base}map.html?quality=${tier}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.mapDev && !document.getElementById('loading'), null, { timeout: 120_000 });
  await sleep(1500);
  const shot = (name) => page.screenshot({ path: path.join(out, `${tier}-${v.name}-${name}.jpg`), quality: 80, type: 'jpeg' });
  const sample = (ms) => page.evaluate((ms) => new Promise((res) => {
    const s = window.mapDev.stats, t0 = performance.now(); let n = 0, sd = 0, st = 0, md = 0, mt = 0;
    const f = () => {
      n++; sd += s.calls; st += s.triangles; md = Math.max(md, s.calls); mt = Math.max(mt, s.triangles);
      if (performance.now() - t0 < ms) requestAnimationFrame(f); else res({ fps: n / ((performance.now() - t0) / 1000), avgD: sd / n, maxD: md, avgT: st / n, maxT: mt });
    };
    requestAnimationFrame(f);
  }), ms);

  if (v.name === 'desktop') {
    await page.evaluate(() => { window.mapDev.setGraph(true); window.mapDev.topView(); });
    await sleep(1200); await shot('top-graph');
    await page.evaluate(() => { window.mapDev.setGraph(false); window.mapDev.setFog(true); const { controls, camera, map } = window.mapDev; const p = map.spawnPoints.showroom.position; controls.target.set(p.x + 30, 0, p.z + 4); camera.position.set(p.x + 10, 22, p.z - 45); controls.update(); });
    await sleep(1200); await shot('fly-lot');
  }
  const res = [];
  for (const [label, x, z, yaw] of ROUTES) {
    await page.evaluate(([x, z, yaw]) => {
      const d = window.mapDev; d.setDriving(true);
      const n = d.nearestLanePoint(new d.THREE.Vector3(x, 0, z));
      d.placeCar(n.pos, n.yaw);
    }, [x, z, yaw]);
    await page.keyboard.down('KeyW');
    await sleep(label === 'boulevard' ? 3500 : 1800);
    if (label !== 'boulevard') await page.keyboard.up('KeyW');
    const r = await sample(2500);
    await page.keyboard.up('KeyW');
    res.push(r);
    if (v.name === 'desktop' || label === 'small-town') await shot(`chase-${label}`);
  }
  // cockpit cam (C cycles Chase → Far chase → Cockpit)
  await page.keyboard.press('KeyC'); await page.keyboard.press('KeyC'); await sleep(800);
  await shot('cockpit');
  const agg = {
    fps: Math.min(...res.map((r) => r.fps)),
    avgD: res.reduce((s, r) => s + r.avgD, 0) / res.length, maxD: Math.max(...res.map((r) => r.maxD)),
    avgT: res.reduce((s, r) => s + r.avgT, 0) / res.length, maxT: Math.max(...res.map((r) => r.maxT)),
  };
  const gated = tier !== 'high';
  const over = gated && (agg.maxD > BUDGET.draws || agg.maxT > BUDGET.tris);
  if (over) failed = true;
  rows.push({ tier, view: v.name, ...agg, errors: errors.length, verdict: !gated ? 'report' : over ? 'FAIL' : 'ok' });
  if (errors.length) console.log(`  [${tier}/${v.name}] errors:\n    ${errors.slice(0, 5).join('\n    ')}`);
  await ctx.close();
}
await browser.close();
await server.close();

console.log('\n| tier | view | min fps | draws avg / max | tris avg / max | errors | budget |');
console.log('|---|---|---|---|---|---|---|');
for (const r of rows) console.log(`| ${r.tier} | ${r.view} | ${r.fps.toFixed(0)} | ${r.avgD.toFixed(0)} / ${r.maxD} | ${(r.avgT / 1000).toFixed(0)}k / ${(r.maxT / 1000).toFixed(0)}k | ${r.errors} | ${r.verdict} |`);
fs.writeFileSync(path.join(out, 'map-check.json'), JSON.stringify(rows, null, 2));
console.log(`\nscreenshots: ${out}`);
process.exit(failed ? 1 : 0);
