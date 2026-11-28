// node tools/buildings/recover/render-recovery.mjs [Building_Small_1 ...]
// Renders each example building next to its reconstruction from data/buildings/examples/<name>.json (4 angles, plus a
// pixel diff) in headless Chrome and saves docs/buildings/recovery/<name>.jpg and summary.json.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import fs from 'fs';
import sharp from 'sharp';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromePath } from '../../chrome.mjs';

const game = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const root = path.resolve(game, '..');
const KIT = path.join(root, 'assets-src/buildings/megakit');
const OUT = path.join(root, 'docs/buildings/recovery');
const EXAMPLES = process.argv.slice(2).length ? process.argv.slice(2) : ['Building_Large_2', 'Building_Medium_2_001', 'Building_Small_1'];
fs.mkdirSync(OUT, { recursive: true });

const server = await createServer({ root: game, logLevel: 'error', server: { port: 5197, strictPort: false, host: '127.0.0.1', fs: { allow: [root] } } });
await server.listen();
const browser = await chromium.launch({ headless: true, executablePath: chromePath(), args: ['--ignore-gpu-blocklist', '--enable-gpu', process.platform === 'darwin' ? '--use-angle=metal' : '--use-angle=gl'] });
const summary = {};
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('page:', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.error('page:', m.text()); });
  page.on('response', (r) => { if (r.status() >= 400) console.error('missing:', decodeURIComponent(r.url())); });
  await page.goto(`${server.resolvedUrls.local[0]}tools/buildings/recover/compare.html`);
  await page.waitForFunction(() => window.ready, null, { timeout: 60_000 });
  for (const name of EXAMPLES) {
    const res = await page.evaluate(([kit, json]) => window.compare(kit, json, 640), [`/@fs${KIT}`, `/@fs${root}/data/buildings/examples/${name}.json`]);
    await sharp(Buffer.from(res.image.split(',')[1], 'base64')).jpeg({ quality: 82 }).toFile(path.join(OUT, `${name}.jpg`));
    summary[name] = res.diff;
    console.log(name, res.diff.map((d) => `${d.angle} ${d.percent}%`).join(', '));
  }
  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 1));
} finally {
  await browser.close();
  await server.close();
}
