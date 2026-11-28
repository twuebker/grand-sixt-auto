// usage: node tools/shots.mjs <url> <outdir> <prefix> [mode=shots|perf]
// Runs headless by default (set HEADED=1 to watch). Needs playwright + its cached chromium.
import { chromium } from 'playwright';
import { chromePath } from './chrome.mjs';
import fs from 'fs';
const [,, url, outdir, prefix, mode = 'shots', extra = ''] = process.argv;
fs.mkdirSync(outdir, { recursive: true });
const browser = await chromium.launch({ headless: !process.env.HEADED, executablePath: chromePath(), args: ['--ignore-gpu-blocklist', '--enable-gpu', '--autoplay-policy=no-user-gesture-required', '--use-angle=gl', '--enable-unsafe-swiftshader'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const helpers = `
  window.kd = (c) => window.dispatchEvent(new KeyboardEvent('keydown', {code: c}));
  window.ku = (c) => window.dispatchEvent(new KeyboardEvent('keyup', {code: c}));
  window.press = async (c) => { kd(c); await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))); ku(c); await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))); };
  window.placeCar = (x, z, yaw, v) => { const d = window.game.driving; d.body.setTranslation({x, y: 1.0, z}, true);
    d.body.setRotation({x:0,y:Math.sin(yaw/2),z:0,w:Math.cos(yaw/2)}, true);
    d.body.setLinvel({x: Math.sin(yaw)*v, y:0, z: Math.cos(yaw)*v}, true); d.body.setAngvel({x:0,y:0,z:0}, true); };
  window.measure = async (ms) => { const g = window.game; let frames = 0, calls = 0, tris = 0; const t0 = performance.now();
    await new Promise(res => { const f = () => { frames++; calls = Math.max(calls, g.stats ? g.stats.calls : g.renderer.info.render.calls); tris = Math.max(tris, g.stats ? g.stats.triangles : g.renderer.info.render.triangles); if (performance.now() - t0 < ms) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
    return { fps: +(frames / ((performance.now() - t0) / 1000)).toFixed(1), drawCalls: calls, triangles: tris, quality: g.quality || 'v1' }; };
`;
async function setup(page) {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.game && window.game.hero && !document.getElementById('loading'), null, { timeout: 120000 });
  await page.evaluate(helpers);
  await sleep(2500);
}
const results = {};
async function gpuInfo(page) { return page.evaluate(() => { const gl = document.createElement('canvas').getContext('webgl2'); const e = gl && gl.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown'; }); }
if (mode === 'shots') {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await setup(page);
  await page.screenshot({ path: `${outdir}/${prefix}-foot.jpg`, quality: 85 });
  await page.evaluate(async () => { await press('KeyE'); for (let i = 0; i < 80 && !window.game.driving; i++) await new Promise((r) => setTimeout(r, 50)); /* walks to the door first */ });
  await sleep(300);
  await page.evaluate(async () => { placeCar(-125, -31, Math.PI / 2, 12); kd('KeyW'); });
  await sleep(1300);
  await page.evaluate(() => ku('KeyW'));
  await sleep(250);
  await page.screenshot({ path: `${outdir}/${prefix}-chase.jpg`, quality: 85 });
  await page.evaluate(async () => { placeCar(-125, -31, Math.PI / 2, 12); await press('KeyC'); await press('KeyC'); kd('KeyW'); });
  await sleep(1300);
  await page.evaluate(() => ku('KeyW'));
  await sleep(250);
  await page.screenshot({ path: `${outdir}/${prefix}-cockpit.jpg`, quality: 85 });
  results.desktopDriving = await page.evaluate(() => measure(3000));
} else {
  // perf: desktop + mobile(4x CPU throttle)
  for (const cfg of [
    { name: 'desktop', ctx: { viewport: { width: 1280, height: 720 } }, throttle: 1 },
    { name: 'mobile-4xCPU', ctx: { viewport: { width: 375, height: 812 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }, throttle: 4 },
  ]) {
    const ctx = await browser.newContext(cfg.ctx);
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await setup(page);
    results.gpu = await gpuInfo(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cfg.throttle });
    results[cfg.name + '-foot'] = await page.evaluate(() => measure(3000));
    await page.evaluate(async () => { await press('KeyE'); for (let i = 0; i < 80 && !window.game.driving; i++) await new Promise((r) => setTimeout(r, 50)); /* walks to the door first */ });
    await sleep(300);
    await page.evaluate(() => { placeCar(-125, -31, Math.PI / 2, 12); kd('KeyW'); });
    results[cfg.name] = await page.evaluate(() => measure(5000));
    await page.screenshot({ path: `${outdir}/${prefix}-${cfg.name}.jpg`, quality: 80 });
    await ctx.close();
  }
}
console.log(JSON.stringify(results));
await browser.close();
