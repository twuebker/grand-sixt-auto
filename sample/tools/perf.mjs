// npm run perf  [-- --url http://host:port/[?car=luxury]]  [-- --tiers low,medium]
// Phone-budget gate. Headless Chromium (never a window) runs a fixed route per tier on a desktop
// viewport (1280×720) and a phone viewport (375×812, 4× CPU throttle): 3 s standing on foot, then
// 6 s driving down the main street with a lane change. Records avg / max draw calls, triangles, fps and the
// pixel ratio. Exit code 1 when Low or Medium break the budget (> 100 draws, > 300k tris, pixel ratio > 1.5);
// High is reported only. fps is reported, not gated: headless GPUs differ too much from phones.
// Without --url it starts its own Vite dev server. Chromium: $PERF_CHROME, playwright's own build,
// or the newest one in ~/.cache/ms-playwright.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const BUDGET = { draws: 100, tris: 300_000, pixelRatio: 1.5 };
const GATED = new Set(['low', 'medium']);
const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const tiers = arg('--tiers', 'low,medium,high').split(',');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function chromePath() {
  if (process.env.PERF_CHROME) return process.env.PERF_CHROME;
  const own = chromium.executablePath();
  if (fs.existsSync(own)) return own;
  const cache = path.join(os.homedir(), '.cache/ms-playwright');
  const dirs = fs.existsSync(cache) ? fs.readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => +b.split('-')[1] - +a.split('-')[1]) : [];
  for (const d of dirs) { const p = path.join(cache, d, 'chrome-linux64/chrome'); if (fs.existsSync(p)) return p; }
  throw new Error('no Chromium found: run `npx playwright install chromium` or set PERF_CHROME');
}

let server = null;
let base = arg('--url', null);
if (!base) {
  server = await createServer({ root, logLevel: 'error', server: { port: 5199, strictPort: false, host: '127.0.0.1' } });
  await server.listen();
  base = server.resolvedUrls.local[0];
}

const browser = await chromium.launch({ headless: true, executablePath: chromePath(), args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl', '--autoplay-policy=no-user-gesture-required'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HELPERS = () => {
  window.kd = (c) => window.dispatchEvent(new KeyboardEvent('keydown', { code: c }));
  window.ku = (c) => window.dispatchEvent(new KeyboardEvent('keyup', { code: c }));
  window.press = async (c) => { kd(c); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); ku(c); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); };
  window.sample = (ms) => new Promise((res) => {
    const g = window.game, t0 = performance.now(); let n = 0, sd = 0, st = 0, md = 0, mt = 0;
    const f = () => {
      const d = g.stats.calls, t = g.stats.triangles; n++; sd += d; st += t; md = Math.max(md, d); mt = Math.max(mt, t);
      if (performance.now() - t0 < ms) requestAnimationFrame(f);
      else res({ frames: n, ms: performance.now() - t0, sd, st, md, mt });
    };
    requestAnimationFrame(f);
  });
};
const VIEWS = [
  { name: 'desktop', ctx: { viewport: { width: 1280, height: 720 } }, throttle: 1 },
  { name: 'phone 375×812 4×CPU', ctx: { viewport: { width: 375, height: 812 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }, throttle: 4 },
];

const rows = [];
let failed = false;
for (const tier of tiers) {
  for (const v of VIEWS) {
    const ctx = await browser.newContext(v.ctx);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${base}${base.includes('?') ? '&' : '?'}quality=${tier}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.game && window.game.hero && !document.getElementById('loading'), null, { timeout: 120000 });
    // the Sixt lot streams its display cars after the first frame: measure with them
    await page.waitForFunction(() => !location.search.includes('scene=lot') || window.game.scene.getObjectByName('Showroom'), null, { timeout: 60000 });
    await page.evaluate(HELPERS);
    await sleep(2500);
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: v.throttle });
    const foot = await page.evaluate(() => sample(3000));
    // fixed route: enter the hero car, start on the main street (on the lot: the aisle in front of the display),
    // accelerate, change lanes
    const drive = await page.evaluate(async () => {
      const g = window.game;
      await press('KeyE');
      await new Promise((r) => setTimeout(r, 300));
      const b = g.driving.body, yaw = Math.PI / 2;
      const start = location.search.includes('scene=lot') ? { x: -40, z: 6 } : { x: -125, z: -31 };
      b.setTranslation({ x: start.x, y: 1, z: start.z }, true);
      b.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
      b.setLinvel({ x: 12, y: 0, z: 0 }, true); b.setAngvel({ x: 0, y: 0, z: 0 }, true);
      kd('KeyW');
      setTimeout(() => kd('KeyA'), 2500); setTimeout(() => ku('KeyA'), 2900);
      setTimeout(() => kd('KeyD'), 3300); setTimeout(() => ku('KeyD'), 3700);
      const s = await sample(6000);
      ku('KeyW');
      return s;
    });
    const pixelRatio = await page.evaluate(() => window.game.renderer.getPixelRatio());
    const all = { frames: foot.frames + drive.frames, sd: foot.sd + drive.sd, st: foot.st + drive.st };
    const r = {
      tier, view: v.name,
      fps: +((foot.frames + drive.frames) / ((foot.ms + drive.ms) / 1000)).toFixed(1),
      avgDraws: Math.round(all.sd / all.frames), maxDraws: Math.max(foot.md, drive.md),
      avgTris: Math.round(all.st / all.frames), maxTris: Math.max(foot.mt, drive.mt),
      pixelRatio: +pixelRatio.toFixed(2), errors: errors.length,
    };
    const over = [];
    if (r.maxDraws > BUDGET.draws) over.push(`draws ${r.maxDraws} > ${BUDGET.draws}`);
    if (r.maxTris > BUDGET.tris) over.push(`tris ${r.maxTris} > ${BUDGET.tris}`);
    if (r.pixelRatio > BUDGET.pixelRatio) over.push(`pixel ratio ${r.pixelRatio} > ${BUDGET.pixelRatio}`);
    if (errors.length) over.push(`${errors.length} page errors`);
    r.status = !GATED.has(tier) ? 'report' : over.length ? 'FAIL' : 'ok';
    r.why = over.join(', ');
    if (r.status === 'FAIL') failed = true;
    rows.push(r);
    await ctx.close();
  }
}
await browser.close();
if (server) await server.close();

const pad = (s, n) => String(s).padEnd(n);
console.log(`\nperf gate (budget on Low/Medium: ≤ ${BUDGET.draws} draws, ≤ ${BUDGET.tris / 1000}k tris, pixel ratio ≤ ${BUDGET.pixelRatio})`);
console.log(pad('tier', 8) + pad('view', 22) + pad('fps', 7) + pad('draws avg/max', 15) + pad('tris avg/max', 17) + pad('px', 6) + 'status');
for (const r of rows) {
  console.log(pad(r.tier, 8) + pad(r.view, 22) + pad(r.fps, 7) + pad(`${r.avgDraws}/${r.maxDraws}`, 15)
    + pad(`${Math.round(r.avgTris / 1000)}k/${Math.round(r.maxTris / 1000)}k`, 17) + pad(r.pixelRatio, 6) + r.status + (r.why ? `  (${r.why})` : ''));
}
fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
fs.writeFileSync(path.join(root, 'docs/perf-latest.json'), JSON.stringify({ date: new Date().toISOString(), base, budget: BUDGET, rows }, null, 2));
console.log(failed ? '\nFAIL: Low/Medium over the phone budget' : '\nPASS: Low/Medium within the phone budget');
process.exit(failed ? 1 : 0);
