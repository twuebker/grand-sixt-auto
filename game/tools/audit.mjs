// usage: node tools/audit.mjs <url> <outdir>
// Headless realism audit: hero-car close-ups from fixed angles, the on-foot / chase / cockpit views,
// measured sizes (player, car, wheels, cones) and every HTTP error during load. Writes JPGs + audit.json.
// Never opens a window. Needs playwright + its cached chromium (see shots.mjs).
import { chromium } from 'playwright';
import { chromePath } from './chrome.mjs';
import fs from 'fs';
const [,, url = 'http://localhost:5173/?quality=high', out = 'test-results/audit'] = process.argv;
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: chromePath(), args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
page.on('response', (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game && window.game.hero && !document.getElementById('loading'), null, { timeout: 120000 });
await page.evaluate(() => {
  window.kd = (c) => window.dispatchEvent(new KeyboardEvent('keydown', { code: c }));
  window.ku = (c) => window.dispatchEvent(new KeyboardEvent('keyup', { code: c }));
  window.press = async (c) => { kd(c); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); ku(c); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); };
});
await sleep(3000);

const measures = await page.evaluate(() => {
  const g = window.game, T = g.THREE;
  const size = (o, skip) => {
    o.updateWorldMatrix(true, true);
    const b = new T.Box3();
    o.traverse((c) => { if (c.isMesh && c.visible && !(skip && skip(c))) b.expandByObject(c, true); });
    const s = b.getSize(new T.Vector3());
    return { x: +s.x.toFixed(2), y: +s.y.toFixed(2), z: +s.z.toFixed(2), minY: +b.min.y.toFixed(2) };
  };
  const hero = g.hero.group;
  const q = hero.quaternion.clone(); hero.quaternion.identity();
  const car = size(hero, (c) => c.name === 'contactShadow');
  const wheel = size(g.hero.wheels[0]);
  hero.quaternion.copy(q); hero.updateWorldMatrix(true, true);
  const pm = g.player.model ?? null;
  const player = pm ? size(pm.root) : null;
  const coneKind = g.props?.kinds?.[0];
  const cone = coneKind ? (coneKind.mesh.geometry.computeBoundingBox(), +(coneKind.mesh.geometry.boundingBox.max.y - coneKind.mesh.geometry.boundingBox.min.y).toFixed(2)) : null;
  return { quality: g.quality, car, wheelDiameter: Math.max(wheel.y, wheel.z), wheel, player, coneHeight: cone };
});

await page.screenshot({ path: `${out}/00-foot.jpg`, quality: 85 });
const shots = [['01-front34', 0.7, 6.5, 1.6], ['02-side', 1.57, 6.0, 1.2], ['03-rear34', 2.4, 6.5, 1.6], ['04-rear', 3.14, 6.0, 1.2],
  ['05-wheel', 1.2, 2.6, 0.5], ['06-top', 0.8, 5.0, 5.0], ['07-front', 0.0, 6.0, 0.8], ['08-scale', 1.0, 7.5, 1.4]];
const saveUpdate = await page.evaluate(() => { window.__camUpdate = window.game.cam.update; window.game.cam.update = () => {}; return true; });
// 08-scale: put the player next to the driver door for a size comparison
for (const [name, ang, r, h] of shots) {
  await page.evaluate(([name, ang, r, h]) => {
    const g = window.game, T = g.THREE, grp = g.hero.group;
    const c = grp.getWorldPosition(new T.Vector3());
    // the model's +z is the car's front, +x its left (driver) side; angles are measured from the front
    const wq = grp.getWorldQuaternion(new T.Quaternion());
    const fwd = new T.Vector3(0, 0, 1).applyQuaternion(wq).setY(0).normalize();
    const side = new T.Vector3(1, 0, 0).applyQuaternion(wq).setY(0).normalize();
    if (name === '08-scale') {
      const p = c.clone().addScaledVector(side, 1.8);
      g.player.body.setNextKinematicTranslation({ x: p.x, y: 0.95, z: p.z });
      g.player.body.setTranslation({ x: p.x, y: 0.95, z: p.z }, true);
    }
    const a = Math.atan2(fwd.x, fwd.z) + ang;
    g.cam.camera.position.set(c.x + Math.sin(a) * r, c.y + h - 0.3, c.z + Math.cos(a) * r);
    g.cam.camera.lookAt(c.x, c.y + 0.1, c.z);
  }, [name, ang, r, h]);
  await sleep(700);
  await page.screenshot({ path: `${out}/${name}.jpg`, quality: 88 });
}
await page.evaluate(() => { window.game.cam.update = window.__camUpdate; });
// driving views
await page.evaluate(async () => { await press('KeyE'); for (let i = 0; i < 80 && !window.game.driving; i++) await new Promise((r) => setTimeout(r, 50)); /* walks to the door first */ });
await sleep(800);
await page.evaluate(() => kd('KeyA')); await sleep(700);
await page.evaluate(() => {
  const g = window.game, T = g.THREE, grp = g.hero.group; window.__camUpdate = g.cam.update; g.cam.update = () => {};
  const wq = grp.getWorldQuaternion(new T.Quaternion()), c = grp.getWorldPosition(new T.Vector3());
  const fwd = new T.Vector3(0, 0, 1).applyQuaternion(wq), side = new T.Vector3(1, 0, 0).applyQuaternion(wq);
  const at = c.clone().addScaledVector(fwd, 1.5).addScaledVector(side, 0.8);
  g.cam.camera.position.copy(c).addScaledVector(fwd, 4.2).addScaledVector(side, 2.6).setY(c.y + 0.4);
  g.cam.camera.lookAt(at.x, c.y - 0.2, at.z);
});
await sleep(400);
await page.screenshot({ path: `${out}/09-steer.jpg`, quality: 88 });
await page.evaluate(() => { window.game.cam.update = window.__camUpdate; ku('KeyA'); });
await page.evaluate(() => kd('KeyW')); await sleep(1500); await page.evaluate(() => ku('KeyW')); await sleep(300);
await page.screenshot({ path: `${out}/10-chase.jpg`, quality: 85 });
await page.evaluate(async () => { await press('KeyC'); await press('KeyC'); });
await sleep(700);
await page.screenshot({ path: `${out}/11-cockpit.jpg`, quality: 85 });
const perf = await page.evaluate(() => ({ calls: window.game.stats.calls, tris: window.game.stats.triangles }));
fs.writeFileSync(`${out}/audit.json`, JSON.stringify({ url, measures, perf, errors }, null, 2));
console.log(JSON.stringify({ measures, perf, errors }, null, 1));
await browser.close();
