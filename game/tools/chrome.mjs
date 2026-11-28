// Finds a Chromium for the headless checks: $PERF_CHROME, Playwright's own build,
// the newest Chromium in ~/.cache/ms-playwright, or (macOS) the installed Google Chrome.
import { chromium } from 'playwright';
import fs from 'fs';
import os from 'os';
import path from 'path';

export function chromePath() {
  if (process.env.PERF_CHROME) return process.env.PERF_CHROME;
  const own = chromium.executablePath();
  if (fs.existsSync(own)) return own;
  const cache = path.join(os.homedir(), '.cache/ms-playwright');
  const dirs = fs.existsSync(cache)
    ? fs.readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => +b.split('-')[1] - +a.split('-')[1])
    : [];
  for (const d of dirs) {
    const p = path.join(cache, d, 'chrome-linux64/chrome');
    if (fs.existsSync(p)) return p;
  }
  const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (process.platform === 'darwin' && fs.existsSync(mac)) return mac;
  throw new Error('no Chromium found: run `npx playwright install chromium` or set PERF_CHROME');
}
