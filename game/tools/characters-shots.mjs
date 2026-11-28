// node tools/characters-shots.mjs <outdir> [base=http://localhost:5173] [query...]
// Screenshots of the /characters.html dev page, one per query string (default: the player idle, walk, run
// from behind and close up). Prints fps, draw calls and triangles from the page title.
import { chromium } from 'playwright';
import { chromePath } from './chrome.mjs';
import fs from 'fs';

const [,, outdir = 'test-results/characters', base = 'http://localhost:5173', ...queries] = process.argv;
fs.mkdirSync(outdir, { recursive: true });
const shots = queries.length ? queries : [
  'clip=idle&cam=side', 'clip=walk&cam=side', 'clip=run&cam=side', 'clip=idle&cam=close', 'clip=walk&cam=close',
];
const angle = process.platform === 'darwin' ? 'metal' : 'gl'; // gl renders in software headless on a Mac
const browser = await chromium.launch({ headless: !process.env.HEADED, executablePath: chromePath(), args: ['--ignore-gpu-blocklist', '--enable-gpu', `--use-angle=${angle}`] });
const mobile = process.env.MOBILE === '1';
const page = await browser.newPage(mobile ? { viewport: { width: 375, height: 812 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
for (const q of shots) {
  await page.goto(`${base}/characters.html?${q}`, { waitUntil: 'load' });
  await page.waitForFunction(() => !document.getElementById('loading'), null, { timeout: 60000 });
  await page.waitForTimeout(2500);
  const name = q.replace(/[^a-z0-9]+/gi, '-');
  await page.screenshot({ path: `${outdir}/${mobile ? 'mobile-' : ''}${name}.jpg`, quality: 85 });
  console.log(name, '|', await page.title());
}
if (errors.length) console.log('console:', [...new Set(errors)].slice(0, 10).join('\n'));
await browser.close();
