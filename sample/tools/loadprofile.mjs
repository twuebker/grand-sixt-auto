// npm run loadprofile   (after npm run build)
// Fast-load check: serves dist/ with gzip (as any static host would), loads each tier headless (never a window)
// unthrottled and on simulated Fast 4G (9 Mbit/s down, 60 ms RTT), and records what the first playable frame
// costs: bytes transferred and the time until the loading screen is gone and a frame was drawn.
// Prints a per-tier summary plus the request waterfall of the Low/4G run; writes docs/load-latest.json.
// Targets: < 3 MB transferred and < 3 s to the first frame (on Fast 4G).
import { chromium } from 'playwright';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
if (!fs.existsSync(path.join(dist, 'index.html'))) { console.error('no dist/: run `npm run build` first'); process.exit(2); }
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json',
  '.glb': 'model/gltf-binary', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };
const COMPRESS = new Set(['.html', '.js', '.css', '.wasm', '.json', '.glb', '.svg']);
const cache = new Map();
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(dist, p);
  if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  const ext = path.extname(file);
  let body = cache.get(file);
  if (!body) { const raw = fs.readFileSync(file); body = COMPRESS.has(ext) ? zlib.gzipSync(raw, { level: 9 }) : raw; cache.set(file, body); }
  res.writeHead(200, { 'content-type': TYPES[ext] ?? 'application/octet-stream', 'content-length': body.length, ...(COMPRESS.has(ext) ? { 'content-encoding': 'gzip' } : {}), 'cache-control': 'no-store' });
  res.end(body);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;

function chromePath() {
  if (process.env.PERF_CHROME) return process.env.PERF_CHROME;
  const own = chromium.executablePath();
  if (fs.existsSync(own)) return own;
  const c = path.join(os.homedir(), '.cache/ms-playwright');
  const dirs = fs.existsSync(c) ? fs.readdirSync(c).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => +b.split('-')[1] - +a.split('-')[1]) : [];
  for (const d of dirs) { const p = path.join(c, d, 'chrome-linux64/chrome'); if (fs.existsSync(p)) return p; }
  throw new Error('no Chromium found');
}
const browser = await chromium.launch({ headless: true, executablePath: chromePath(), args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl'] });
const NETS = [
  { name: 'unthrottled', cond: null },
  { name: 'Fast 4G', cond: { offline: false, latency: 60, downloadThroughput: 9e6 / 8, uploadThroughput: 1.5e6 / 8 } },
];
const runs = [];
for (const tier of ['low', 'medium', 'high']) {
  for (const net of NETS) {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    if (net.cond) await cdp.send('Network.emulateNetworkConditions', net.cond);
    // the page's own Resource Timing: CDP/playwright request events misreport streamed fetches under throttling
    await page.goto(`${base}?quality=${tier}`, { waitUntil: 'commit' });
    await page.waitForFunction(() => window.game && !document.getElementById('loading'), null, { timeout: 180000, polling: 16 });
    const firstFrameMs = await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(performance.now())))));
    await page.waitForFunction(() => window.game.hero, null, { timeout: 180000, polling: 16 });
    const heroMs = await page.evaluate(() => performance.now());
    await page.waitForTimeout(3000); // the rest of the lazy assets (pedestrians, furniture)
    const criticalMs = await page.evaluate(() => performance.getEntriesByName('critical-assets-loaded')[0]?.startTime ?? Infinity);
    const entries = await page.evaluate(() => [{ name: location.href, startTime: 0, responseEnd: performance.getEntriesByType('navigation')[0].responseEnd, transferSize: performance.getEntriesByType('navigation')[0].transferSize },
      ...performance.getEntriesByType('resource').map((e) => ({ name: e.name, startTime: e.startTime, responseEnd: e.responseEnd, transferSize: e.transferSize }))]);
    const list = entries.filter((e) => /^https?:/.test(e.name));
    // critical = requested before the critical assets were in; everything after streams in behind the first frame
    const upTo = list.filter((e) => e.startTime <= criticalMs), later = list.filter((e) => e.startTime > criticalMs);
    runs.push({ tier, net: net.name, firstFrame: +(firstFrameMs / 1000).toFixed(2), heroReady: +(heroMs / 1000).toFixed(2), bytesToFirstFrame: upTo.reduce((s, e) => s + e.transferSize, 0), lazyBytes: later.reduce((s, e) => s + e.transferSize, 0),
      waterfall: list.sort((a, b) => a.startTime - b.startTime).map((e) => ({ url: e.name.replace(base, '/'), startMs: Math.round(e.startTime), endMs: Math.round(e.responseEnd), kB: Math.round(e.transferSize / 1024), lazy: e.startTime > criticalMs })) });
    await ctx.close();
  }
}
await browser.close();
server.close();

const MB = (b) => (b / 1048576).toFixed(2) + ' MB';
console.log('\nfirst playable frame (375×812, gzip transfer)');
console.log('tier    network       first frame   critical bytes   hero car in   streamed after');
for (const r of runs) console.log(`${r.tier.padEnd(8)}${r.net.padEnd(14)}${(r.firstFrame + ' s').padEnd(14)}${MB(r.bytesToFirstFrame).padEnd(17)}${(r.heroReady + ' s').padEnd(14)}${MB(r.lazyBytes)}`);
const w = runs.find((r) => r.tier === 'low' && r.net === 'Fast 4G');
console.log(`\nwaterfall, Low on Fast 4G (ms from the first request; first frame at ${w.firstFrame} s)`);
for (const x of w.waterfall) console.log(`${String(x.startMs).padStart(6)} → ${String(x.endMs).padStart(6)}  ${String(x.kB).padStart(6)} kB  ${x.url}${x.lazy ? '  (streamed)' : ''}`);
fs.writeFileSync(path.join(root, 'docs/load-latest.json'), JSON.stringify({ date: new Date().toISOString(), runs }, null, 2));
