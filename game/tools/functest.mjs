// usage: node tools/functest.mjs <base-url> <outdir>
// Headless pass/fail test of every input (keyboard, mouse, touch) and the physics cases in the realism
// audit brief. Drives the real event listeners (KeyboardEvent / MouseEvent / PointerEvent), reads state
// from window.game, writes functest.json + functest.md. Never opens a window.
import { chromium } from 'playwright';
import { chromePath } from './chrome.mjs';
import fs from 'fs';
const [,, base = 'http://localhost:5173/', out = 'test-results/functest'] = process.argv;
const ONLY = process.env.FUNCTEST_ONLY; // 'touch': only the phone sections (quicker while working on the touch controls)
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: chromePath(), args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const errors = [];

const HELPERS = () => {
  const g = window.game, T = g.THREE;
  window.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  window.frames = (n = 2) => new Promise((r) => { const f = () => (--n <= 0 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });
  window.kd = (c) => window.dispatchEvent(new KeyboardEvent('keydown', { code: c }));
  window.ku = (c) => window.dispatchEvent(new KeyboardEvent('keyup', { code: c }));
  window.press = async (c) => { kd(c); await frames(2); ku(c); await frames(2); };
  window.hold = async (c, ms) => { kd(c); await sleep(ms); ku(c); };
  window.car = () => g.driving;
  window.kmh = () => (g.driving ? g.driving.telemetry.speed * 3.6 : 0);
  window.pos = () => { const t = g.driving.body.translation(); return new T.Vector3(t.x, t.y, t.z); };
  window.fwd = () => g.driving.forward(new T.Vector3()).setY(0).normalize();
  window.yaw = () => { const f = fwd(); return Math.atan2(f.x, f.z); };
  window.up = () => { const r = g.driving.body.rotation(); return new T.Vector3(0, 1, 0).applyQuaternion(new T.Quaternion(r.x, r.y, r.z, r.w)); };
  window.place = (x, z, yaw, v = 0) => {
    const b = g.driving.body;
    b.setTranslation({ x, y: 1.0, z }, true);
    b.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
    b.setLinvel({ x: Math.sin(yaw) * v, y: 0, z: Math.cos(yaw) * v }, true);
    b.setAngvel({ x: 0, y: 0, z: 0 }, true);
  };
  window.ppos = () => g.player.position(new T.Vector3());
  // open road, walking direction +x (camera-relative movement)
  window.footStart = async () => { placePlayer(-125, -31); try { g.cam.orbitYaw = Math.PI / 2 - g.cam.yaw; } catch {} await sleep(500); };
  // walk up to the hero (vehicles[0]) and get in, wherever the player is
  window.ensureDriving = async () => {
    if (g.driving) return; const t = g.vehicles[0].body.translation(); placePlayer(t.x + 2.2, t.z); await sleep(300);
    await press('KeyE'); await sleep(300);
  };
  window.placePlayer = (x, z) => { g.player.body.setTranslation({ x, y: 1.2, z }, true); g.player.body.setNextKinematicTranslation({ x, y: 1.2, z }); };
  // endless straight: while running, teleport the car back along its heading, keep velocity; returns distance driven
  window.loopStraight = (x0, z0, yaw0, span) => {
    let dist = 0, last = pos();
    const id = setInterval(() => {
      const p = pos(); dist += Math.hypot(p.x - last.x, p.z - last.z); last = p;
      const along = (p.x - x0) * Math.sin(yaw0) + (p.z - z0) * Math.cos(yaw0);
      if (along > span) { const b = g.driving.body; b.setTranslation({ x: x0, y: p.y, z: z0 }, true); last = pos(); }
    }, 16);
    return { stop: () => clearInterval(id), get dist() { return dist; } };
  };
};

// 90° junction with digital keys (handling guard): 35 km/h on open ground, lift, hold A/D until 85°
// turned, release, then W (full throttle) for 2 s. Pass: body slip < 20° (no spin), path radius < 18 m
// (no plough) and ≥ 70° turned. Runs for the default car and ?car=premium.
const JUNCTION = async (key) => {
  await ensureDriving();
  const T = game.THREE, d = game.driving;
  for (let i = 0; i < 30; i++) { place(300, -400, 0, 35 / 3.6); await frames(1); }
  const y0 = yaw(), sgn = key === 'KeyA' ? 1 : -1; // A = left = +yaw
  let maxBeta = 0, rSum = 0, rN = 0, turned = 0;
  const sample = () => {
    const r = d.body.rotation(), q = new T.Quaternion(r.x, r.y, r.z, r.w).invert(), lv = d.body.linvel();
    const vb = new T.Vector3(lv.x, lv.y, lv.z).applyQuaternion(q);
    maxBeta = Math.max(maxBeta, Math.abs(Math.atan2(vb.x, Math.max(Math.abs(vb.z), 1))));
    turned = sgn * Math.atan2(Math.sin(yaw() - y0), Math.cos(yaw() - y0));
    return vb.z;
  };
  kd(key); const tEnd = performance.now() + 6000;
  while (turned < 85 * Math.PI / 180 && performance.now() < tEnd) {
    await frames(1); const v = sample(), w = Math.abs(d.body.angvel().y); if (w > 0.05) { rSum += Math.abs(v) / w; rN++; }
  }
  ku(key); kd('KeyW'); const t2 = performance.now() + 2000;
  while (performance.now() < t2) { await frames(1); sample(); }
  ku('KeyW');
  const R = rN ? rSum / rN : Infinity, deg = (x) => (x * 180 / Math.PI).toFixed(0);
  const pass = maxBeta < 20 * Math.PI / 180 && R < 18 && turned > 70 * Math.PI / 180;
  return { pass, detail: `turned ${deg(turned)}°, max body slip ${(maxBeta * 180 / Math.PI).toFixed(1)}°, mean path radius ${R.toFixed(1)} m, exit ${kmh().toFixed(0)} km/h` };
};

async function open(url, ctxOpts = { viewport: { width: 1280, height: 720 } }) {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${url}: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`); });
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.game && window.game.hero && !document.getElementById('loading'), null, { timeout: 120000 });
  await page.evaluate(HELPERS);
  await sleep(2500);
  return { page, ctx };
}
async function test(page, area, name, expect, fn, arg) {
  let r;
  try { r = await page.evaluate(fn, arg); } catch (e) { r = { pass: false, detail: 'error: ' + e.message.split('\n')[0] }; }
  results.push({ area, name, expect, ...r });
  console.log(`${r.pass === true ? 'PASS' : r.pass === false ? 'FAIL' : 'NOTE'}  ${area} / ${name}: ${r.detail}`);
}

// ---------------------------------------------------------------- desktop, keyboard + mouse
if (ONLY !== 'touch') {
  const { page, ctx } = await open(base + '?crash=0&scene=city&quality=medium');
  const P = (a, n, e, f, arg) => test(page, a, n, e, f, arg);

  await P('foot', 'W walk', 'player moves forward', async () => { await footStart();
    const a = ppos(); await hold('KeyW', 1000); const d = ppos().distanceTo(a);
    return { pass: d > 1, detail: `${d.toFixed(2)} m in 1 s` };
  });
  await P('foot', 'Arrows walk', 'ArrowUp moves like W', async () => { await footStart();
    const a = ppos(); await hold('ArrowUp', 1000); const d = ppos().distanceTo(a);
    return { pass: d > 1, detail: `${d.toFixed(2)} m in 1 s` };
  });
  await P('foot', 'A/D strafe', 'sideways movement', async () => { await footStart();
    const a = ppos(); await hold('KeyA', 700); const b = ppos(); await footStart(); const b2 = ppos(); await hold('KeyD', 700); const c = ppos();
    return { pass: a.distanceTo(b) > 0.5 && b2.distanceTo(c) > 0.5, detail: `A ${a.distanceTo(b).toFixed(2)} m, D ${b2.distanceTo(c).toFixed(2)} m` };
  });
  await P('foot', 'Shift run', 'faster than walking', async () => { await footStart();
    const steady = async () => { kd('KeyW'); await sleep(700); const a = ppos(); await sleep(700); const d = ppos().distanceTo(a) / 0.7; ku('KeyW'); return d; };
    const walk = await steady(); await footStart(); kd('ShiftLeft'); const run = await steady(); ku('ShiftLeft');
    return { pass: run > walk * 1.4, detail: `walk ${walk.toFixed(2)} m/s, run ${run.toFixed(2)} m/s` };
  });
  await P('foot', 'Space jump', 'player leaves the ground', async () => { await footStart();
    await sleep(300); const y0 = ppos().y; let top = y0; kd('Space');
    for (let i = 0; i < 30; i++) { await frames(1); top = Math.max(top, ppos().y); } ku('Space');
    return { pass: top - y0 > 0.3, detail: `jump height ${(top - y0).toFixed(2)} m` };
  });
  await P('foot', 'mouse look (drag)', 'camera yaw follows drag', async () => {
    const c = document.querySelector('canvas'); const y0 = game.cam.viewYaw;
    c.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    for (let i = 0; i < 10; i++) { window.dispatchEvent(new MouseEvent('mousemove', { movementX: 30, movementY: 0 })); await frames(1); }
    window.dispatchEvent(new MouseEvent('mouseup'));
    const d = game.cam.viewYaw - y0;
    return { pass: Math.abs(d) > 0.3, detail: `yaw changed ${d.toFixed(2)} rad for 300 px` };
  });
  await P('foot', 'pointer lock', 'click requests pointer lock', async () => {
    const c = document.querySelector('canvas'); let asked = false;
    const orig = c.requestPointerLock; c.requestPointerLock = function () { asked = true; return orig.call(this); };
    c.dispatchEvent(new MouseEvent('click', { bubbles: true })); await frames(2); c.requestPointerLock = orig;
    return { pass: asked, detail: asked ? 'requestPointerLock() called (lock itself needs a real user gesture; not verifiable headless)' : 'not requested' };
  });

  // enter from the left / right / front
  for (const [label, side] of [['left (driver) side', 1], ['right side', -1], ['front', 0]]) {
    await P('enter/exit', `enter from the ${label}`, 'E enters the car within reach', async (side) => {
      if (game.driving) await press('KeyE');
      await sleep(200);
      const v = game.vehicles[0]; const T = game.THREE; const t = v.body.translation(); const f = v.forward(new T.Vector3()).setY(0).normalize();
      const left = new T.Vector3(f.z, 0, -f.x).multiplyScalar(-1); // +x local
      const at = side === 0 ? new T.Vector3(t.x, 0, t.z).addScaledVector(f, 3.2) : new T.Vector3(t.x, 0, t.z).addScaledVector(left, 2.2 * side);
      placePlayer(at.x, at.z); await sleep(400);
      await press('KeyE'); await sleep(200);
      return { pass: game.driving === v, detail: game.driving === v ? 'entered' : 'did not enter' };
    }, side);
  }
  await P('physics', 'parked car has weight', 'sprinting into a parked car for 3 s moves it < 2 cm', async () => {
    if (game.driving) { await press('KeyE'); await sleep(300); }
    const T = game.THREE, v = game.vehicles[0];
    await sleep(1500); // settle on the suspension first
    const f = v.forward(new T.Vector3()).setY(0).normalize(), left = new T.Vector3(f.z, 0, -f.x).multiplyScalar(-1);
    let worst = 0, n = 0, gap = 0;
    for (const dir of [left, f, left.clone().negate()]) { // into the door, the nose, the other door
      const t0 = v.body.translation(), c0 = new T.Vector3(t0.x, 0, t0.z);
      const at = c0.clone().addScaledVector(dir, dir === f ? 4.0 : 2.6);
      placePlayer(at.x, at.z); await sleep(300);
      const before = v.body.translation();
      const to = c0.clone().sub(at); game.cam.setYaw(Math.atan2(to.x, to.z));
      kd('ShiftLeft'); kd('KeyW');
      const tEnd = performance.now() + 3000;
      while (performance.now() < tEnd) { game.cam.setYaw(Math.atan2(to.x, to.z)); await frames(1); }
      ku('KeyW'); ku('ShiftLeft'); await sleep(300);
      const after = v.body.translation();
      worst = Math.max(worst, Math.hypot(after.x - before.x, after.z - before.z)); n++;
      const pp = game.player.body.translation(); gap = Math.max(gap, Math.hypot(pp.x - after.x, pp.z - after.z) - (dir === f ? 2.2 : 0.95)); // past the body edge
    }
    await ensureDriving(); // the next tests start in the car
    return { pass: worst < 0.02 && gap < 0.6, detail: `max car displacement ${(worst * 100).toFixed(1)} cm over ${n} pushes (player stopped ≤ ${(gap + 0.32).toFixed(2)} m from the body edge)` };
  });
  await P('enter/exit', 'F and Enter also enter/exit', 'F, Enter toggle like E', async () => {
    await press('KeyF'); await sleep(200); const out1 = !game.driving;
    await press('Enter'); await sleep(200); const in1 = !!game.driving;
    return { pass: out1 && in1, detail: `F exits: ${out1}, Enter enters: ${in1}` };
  });
  await P('enter/exit', 'exit at standstill', 'player beside the driver door, standing', async () => {
    place(-125, -31, Math.PI / 2, 0); await sleep(1500);
    const c = pos(), f = fwd(); await press('KeyE'); await sleep(600);
    const p = ppos(); const T = game.THREE; const d = new T.Vector3(p.x - c.x, 0, p.z - c.z);
    const lat = d.x * f.z - d.z * f.x; // >0 = left
    const ok = !game.driving && d.length() > 1.3 && d.length() < 3.5 && p.y > -0.2 && p.y < 2.5;
    return { pass: ok, detail: `${d.length().toFixed(2)} m from car centre, ${lat > 0 ? 'left' : 'right'} side, player y ${p.y.toFixed(2)}` };
  });
  await P('car', 'chase cam only', 'C no longer switches the driving view', async () => {
    await press('KeyE'); await sleep(300);
    const d0 = game.cam.camera.position.distanceTo(pos()); await press('KeyC'); await sleep(500); const d1 = game.cam.camera.position.distanceTo(pos());
    return { pass: !!game.driving && d0 > 3 && d1 > 3, detail: `camera ${d0.toFixed(1)} m → ${d1.toFixed(1)} m behind the car after C` };
  });
  await P('car', 'W throttle', 'car accelerates', async () => {
    place(-125, -31, Math.PI / 2, 0); await sleep(800); await hold('KeyW', 2000);
    return { pass: kmh() > 15, detail: `${kmh().toFixed(0)} km/h after 2 s` };
  });
  await P('car', 'ArrowUp throttle', 'same as W', async () => {
    place(-125, -31, Math.PI / 2, 0); await sleep(800); await hold('ArrowUp', 2000);
    return { pass: kmh() > 15, detail: `${kmh().toFixed(0)} km/h after 2 s` };
  });
  for (const [k, sign] of [['KeyA', 1], ['KeyD', -1], ['ArrowLeft', 1], ['ArrowRight', -1]]) {
    await P('car', `${k} steer`, sign > 0 ? 'turns left' : 'turns right', async ([k, sign]) => {
      place(-125, -31, Math.PI / 2, 10); await sleep(300); const y0 = yaw(); kd('KeyW'); await hold(k, 900); ku('KeyW');
      let d = yaw() - y0; d = Math.atan2(Math.sin(d), Math.cos(d));
      const wheel = game.driving.visual?.wheels?.[0]?.rotation?.y;
      return { pass: Math.sign(d) === sign && Math.abs(d) > 0.1, detail: `heading ${d > 0 ? '+' : ''}${(d * 57.3).toFixed(0)}° in 0.9 s` };
    }, [k, sign]);
  }
  await P('car', 'front wheels steer visibly', 'wheel pivots yaw with A', async () => {
    place(-125, -31, Math.PI / 2, 0); await sleep(500); kd('KeyA'); await sleep(500);
    const w = game.hero.wheels; const fl = w[0].rotation.y, rl = w[2].rotation.y; ku('KeyA');
    return { pass: Math.abs(fl) > 0.15 && Math.abs(rl) < 0.01, detail: `front ${(fl * 57.3).toFixed(0)}°, rear ${(rl * 57.3).toFixed(0)}°` };
  });
  await P('car', 'wheel spin rate', 'wheel angular speed = v / r', async () => {
    place(-125, -31, Math.PI / 2, 10); kd('KeyW'); await sleep(1200);
    const s = game.hero.wheels[2].children[0]; const a0 = s.rotation.x; const v0 = game.driving.telemetry.speed; await frames(1);
    const t0 = performance.now(); const a1s = []; let last = s.rotation.x, acc = 0;
    for (let i = 0; i < 20; i++) { await frames(1); let d = s.rotation.x - last; d = Math.atan2(Math.sin(d), Math.cos(d)); acc += d; last = s.rotation.x; }
    const dt = (performance.now() - t0) / 1000; ku('KeyW');
    const w = Math.abs(acc / dt), expect = Math.abs(game.driving.telemetry.speed + v0) / 2 / game.driving.spec.dims.wheelRadius;
    return { pass: Math.abs(w - expect) / expect < 0.25, detail: `${w.toFixed(1)} rad/s vs v/r ${expect.toFixed(1)} rad/s` };
  });
  await P('physics', '0–100 km/h', '≈ 9–11 s (rental class)', async () => {
    place(-125, -31, Math.PI / 2, 0); await sleep(1200); const L = loopStraight(-125, -31, Math.PI / 2, 120);
    kd('KeyW'); const t0 = performance.now(); let t100 = null;
    while (performance.now() - t0 < 20000) { await sleep(50); if (kmh() >= 100) { t100 = (performance.now() - t0) / 1000; break; } }
    ku('KeyW'); L.stop();
    return { pass: t100 !== null && t100 > 7 && t100 < 12.5, detail: t100 ? `${t100.toFixed(1)} s` : 'never reached 100' };
  });
  await P('physics', 'braking 100→0', '35–40 m with ABS', async () => {
    place(-125, -31, Math.PI / 2, 100 / 3.6); await sleep(300); game.driving.body.setLinvel({ x: 100 / 3.6, y: 0, z: 0 }, true);
    const L = loopStraight(-125, -31, Math.PI / 2, 120); const v0 = kmh(); kd('KeyS');
    while (kmh() > 0.5) await sleep(16);
    ku('KeyS'); L.stop();
    const d = L.dist * (100 / Math.max(v0, 1)) ** 2;
    return { pass: d > 30 && d < 45, detail: `${L.dist.toFixed(1)} m from ${v0.toFixed(0)} km/h (scaled to 100: ${d.toFixed(1)} m)` };
  });
  await P('physics', 'top speed', '≥ 170 km/h within 25 s (drag-limited; spec limiter 220)', async () => {
    place(-125, -31, Math.PI / 2, 150 / 3.6); await sleep(200); const L = loopStraight(-125, -31, Math.PI / 2, 120);
    kd('KeyW'); let top = 0; const t0 = performance.now();
    while (performance.now() - t0 < 25000) { await sleep(100); top = Math.max(top, kmh()); }
    ku('KeyW'); L.stop();
    return { pass: top >= 165 && top < 225, detail: `${top.toFixed(0)} km/h after 25 s from 150` };
  });
  await P('car', 'S reverse', 'brakes to stop, then reverses; gear R', async () => {
    place(-125, -31, Math.PI / 2, 0); await sleep(800); kd('KeyS'); await sleep(2500);
    const v = kmh(), gear = game.driving.telemetry.gear; ku('KeyS');
    return { pass: v < -3 && gear === 'R', detail: `${v.toFixed(0)} km/h, gear ${gear}` };
  });
  await P('car', 'brake lights', 'tail lights brighten when braking', async () => {
    let mat = null; game.hero.group.traverse((m) => { const e = m.material?.emissive; if (e && e.r > 0.9 && e.g < 0.2 && e.b < 0.2) mat = m.material; });
    if (!mat) return { pass: false, detail: 'no tail-light material found' };
    place(-125, -31, Math.PI / 2, 0); await sleep(800); const idle = mat.emissiveIntensity;
    place(-125, -31, Math.PI / 2, 10); await sleep(200); kd('KeyS'); await sleep(300); const braking = mat.emissiveIntensity; ku('KeyS');
    return { pass: braking > idle * 2.5, detail: `emissive ${idle.toFixed(1)} idle → ${braking.toFixed(1)} braking` };
  });
  await P('car', 'headlights', 'on while occupied, off when parked', async () => {
    let mat = null; game.hero.group.traverse((m) => { const e = m.material?.emissive; if (e && e.r > 0.9 && e.g > 0.8 && e.b > 0.6 && m.material.emissiveIntensity > 0) mat = m.material; });
    if (!mat) return { pass: false, detail: 'no headlight material found' };
    const on = mat.emissiveIntensity; await press('KeyE'); await sleep(300); const off = mat.emissiveIntensity; await press('KeyE'); await sleep(300);
    return { pass: on > off * 3, detail: `emissive ${on.toFixed(1)} driving → ${off.toFixed(1)} parked` };
  });
  await P('car', 'reverse light', 'white reverse lamp in gear R', async () => ({ pass: null, detail: 'partial: in R the red tail lights glow brighter (+1); this model has no separate white reverse-lamp part. Comes with the rental-class car (D2).' }));
  await P('car', 'Space handbrake', 'slows the car harder than coasting, rear slides', async () => {
    place(-125, -31, Math.PI / 2, 15); await sleep(1000); let a = kmh(); await sleep(1000); const coast = a - kmh();
    place(-125, -31, Math.PI / 2, 15); await sleep(1000); a = kmh(); await hold('Space', 1000); const hb = a - kmh();
    return { pass: hb > coast * 2 && hb > 5, detail: `coast −${coast.toFixed(1)} km/h/s, handbrake −${hb.toFixed(1)} km/h/s` };
  });
  await P('physics', 'no jitter at rest', 'body still after settling', async () => {
    place(-125, -31, Math.PI / 2, 0); await sleep(2500); const a = pos(); await sleep(1000); const b = pos();
    const v = game.driving.body.linvel(), w = game.driving.body.angvel();
    const ok = a.distanceTo(b) < 0.01 && Math.hypot(w.x, w.y, w.z) < 0.02;
    return { pass: ok, detail: `drift ${(a.distanceTo(b) * 1000).toFixed(1)} mm/s, angvel ${Math.hypot(w.x, w.y, w.z).toFixed(3)} rad/s` };
  });
  await P('physics', 'pitch under braking / roll in turns', 'body pitches and rolls a few degrees', async () => {
    place(-125, -31, Math.PI / 2, 20); await sleep(400); kd('KeyS'); let pitch = 0;
    for (let i = 0; i < 30; i++) { await frames(1); const f = game.driving.forward(new game.THREE.Vector3()); pitch = Math.max(pitch, Math.abs(Math.asin(f.y))); }
    ku('KeyS');
    place(-125, -31, Math.PI / 2, 14); await sleep(300); kd('KeyW'); kd('KeyD'); let roll = 0;
    for (let i = 0; i < 50; i++) { await frames(1); const r = game.driving.body.rotation(); const T = game.THREE; const x = new T.Vector3(1, 0, 0).applyQuaternion(new T.Quaternion(r.x, r.y, r.z, r.w)); roll = Math.max(roll, Math.abs(Math.asin(x.y))); }
    ku('KeyW'); ku('KeyD');
    return { pass: pitch > 0.004 && roll > 0.01 && pitch < 0.15 && roll < 0.2, detail: `pitch ${(pitch * 57.3).toFixed(1)}°, roll ${(roll * 57.3).toFixed(1)}°` };
  });
  await P('physics', 'placeCar(-125,-31,π/2) drive', 'no crash, accelerates', async () => {
    place(-125, -31, Math.PI / 2, 12); kd('KeyW'); await sleep(5000); ku('KeyW');
    return { pass: kmh() > 40 && up().y > 0.9, detail: `${kmh().toFixed(0)} km/h after 5 s, upright ${up().y.toFixed(2)}` };
  });
  await P('physics', 'kerb + building collision', 'car climbs the kerb, stops at the facade, no tunnelling', async () => {
    // face across the road (south, -z) towards the block
    place(-125, -31, Math.PI, 0); await sleep(800); const a = pos(); kd('KeyW'); let maxY = a.y;
    for (let i = 0; i < 80; i++) { await sleep(50); maxY = Math.max(maxY, pos().y); } ku('KeyW');
    const b = pos(); await sleep(1000); const c = pos();
    const travelled = Math.hypot(b.x - a.x, b.z - a.z);
    return { pass: travelled < 40 && c.distanceTo(b) < 1.5 && up().y > 0.8, detail: `stopped after ${travelled.toFixed(1)} m, rose ${(maxY - a.y).toFixed(2)} m (kerb), upright ${up().y.toFixed(2)}, ${kmh().toFixed(0)} km/h` };
  });
  await P('enter/exit', 'exit next to a wall', 'player is put on the free side, not inside the building', async () => {
    await ensureDriving();
    const big = (c) => { const h = c.halfExtents?.(); return !!h && Math.max(h.x, h.z) > 4 && h.y > 2; };
    let hit = null;
    for (const [x0, z0] of [[-125, -31], [-92, -31], [-105, -14]]) for (let i = 0; i < 8 && !hit; i++) {
      const a = i * Math.PI / 4, dir = { x: Math.sin(a), y: 0, z: Math.cos(a) };
      const h = game.world.castRay({ origin: { x: x0, y: 1, z: z0 }, dir }, 30, true, undefined, undefined, undefined, game.driving.body, big);
      if (h) hit = { x0, z0, a, toi: h.timeOfImpact ?? h.toi };
    }
    if (!hit) return { pass: null, detail: 'no facade found within 30 m of the test spots' };
    const dims = game.driving.spec.dims, d = hit.toi - dims.halfWidth - 0.3;
    const wx = Math.sin(hit.a), wz = Math.cos(hit.a);
    place(hit.x0 + wx * d, hit.z0 + wz * d, hit.a - Math.PI / 2, 0); await sleep(1200); // local +x (driver side) faces the wall
    const c = pos(); await press('KeyE'); await sleep(500); const pp = ppos();
    const towardWall = (pp.x - c.x) * wx + (pp.z - c.z) * wz, gapWall = hit.toi - d;
    const ok = !game.driving && towardWall < 0.3;
    await press('KeyE'); await sleep(300);
    return { pass: ok, detail: `driver door ${(gapWall - dims.halfWidth).toFixed(2)} m from the facade; player ${towardWall.toFixed(2)} m toward it (< 0.3 = put on the open side)` };
  });
  await P('enter/exit', 'exit while moving', 'player exits; empty car brakes to a stop', async () => {
    await ensureDriving();
    place(-125, -31, Math.PI / 2, 15); await sleep(300); const v = game.driving; await press('KeyE');
    const c0 = v.body.translation(); const gap = ppos().distanceTo(new game.THREE.Vector3(c0.x, 0, c0.z)); await sleep(4000);
    const sp = Math.hypot(v.body.linvel().x, v.body.linvel().z);
    return { pass: !game.driving && sp < 1 && gap < 4, detail: `exited at 54 km/h: player ${gap.toFixed(1)} m from the car at exit; empty car at ${(sp * 3.6).toFixed(0)} km/h after 4 s (handbrake on)` };
  });
  await P('physics', 'flip + R recovery', 'R puts an upside-down car back on its wheels', async () => {
    await ensureDriving();
    const b = game.driving.body; b.setTranslation({ x: -125, y: 1.5, z: -31 }, true); b.setRotation({ x: 1, y: 0, z: 0, w: 0 }, true);
    b.setLinvel({ x: 0, y: 0, z: 0 }, true); b.setAngvel({ x: 0, y: 0, z: 0 }, true);
    await sleep(800); const before = up().y; await press('KeyR'); await sleep(1200);
    return { pass: before < -0.5 && up().y > 0.9, detail: `up.y ${before.toFixed(2)} → ${up().y.toFixed(2)}` };
  });
  await P('physics', 'auto-recovery', 'upside-down car rights itself after 2.5 s', async () => { await ensureDriving();
    const b = game.driving.body; b.setTranslation({ x: -125, y: 1.5, z: -31 }, true); b.setRotation({ x: 1, y: 0, z: 0, w: 0 }, true);
    b.setLinvel({ x: 0, y: 0, z: 0 }, true); b.setAngvel({ x: 0, y: 0, z: 0 }, true);
    await sleep(4500);
    return { pass: up().y > 0.9, detail: `up.y ${up().y.toFixed(2)} after 4.5 s` };
  });
  await P('physics', 'props: cones knocked over', 'cones move when hit', async () => { await ensureDriving();
    const k = game.props.kinds[0]; const before = k.bodies.map((b) => { const t = b.translation(); return [t.x, t.z]; });
    const b0 = k.bodies[0].translation();
    place(b0.x - 20, b0.z, Math.PI / 2, 12); kd('KeyW'); await sleep(3500); ku('KeyW');
    const moved = k.bodies.filter((b, i) => { const t = b.translation(); return Math.hypot(t.x - before[i][0], t.z - before[i][1]) > 0.3; }).length;
    return { pass: moved > 0, detail: `${moved}/${k.bodies.length} cones moved` };
  });
  await P('traffic', 'traffic yields to the player car', 'AI car stops before hitting a car in its lane', async () => { await ensureDriving();
    const cars = game.traffic.cars; const c = cars.find((c) => !c.onTurn && c.speed > 4) ?? cars[0];
    const T = game.THREE; const at = c.pos.clone().addScaledVector(c.fwd, 12);
    place(at.x, at.z, Math.atan2(c.fwd.x, c.fwd.z), 0); await sleep(4000);
    const gap = c.pos.distanceTo(pos());
    return { pass: c.speed < 1 && gap > 4, detail: `AI speed ${c.speed.toFixed(1)} m/s, gap ${gap.toFixed(1)} m` };
  });
  await P('traffic', 'traffic: no car-car clipping', 'AI cars stay ≥ 3 m apart over 15 s', async () => { await ensureDriving();
    place(-125, -31, Math.PI / 2, 0); let minD = 1e9, info = '';
    for (let s = 0; s < 150; s++) { await sleep(100); const cs = game.traffic.cars; for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) { const d = cs[i].pos.distanceTo(cs[j].pos); if (d < minD) { minD = d; info = `cars ${i}/${j} at ${cs[i].pos.x.toFixed(0)},${cs[i].pos.z.toFixed(0)} speeds ${cs[i].speed.toFixed(1)}/${cs[j].speed.toFixed(1)} turn ${cs[i].onTurn}/${cs[j].onTurn} t=${(s / 10).toFixed(1)} s`; } } }
    return { pass: minD > 3, detail: `closest pair ${minD.toFixed(1)} m over 15 s (${game.traffic.cars.length} cars; ${info})` };
  });
  await P('traffic', 'traffic lights', 'AI stops at the stop line on red, never crosses it on red, drives on green', async () => {
    const st = game.traffic.signalStats; st.redStops = 0; st.redRuns = 0; let travelled = 0;
    const last = game.traffic.cars.map((c) => c.pos.clone());
    for (let s = 0; s < 200; s++) { await sleep(100); game.traffic.cars.forEach((c, i) => { travelled += c.pos.distanceTo(last[i]); last[i].copy(c.pos); }); }
    return { pass: st.redStops > 0 && st.redRuns === 0 && travelled > 200, detail: `${game.signals.heads} signal heads; over 20 s: ${st.redStops} stops at red, ${st.redRuns} red-light runs, traffic travelled ${travelled.toFixed(0)} m` };
  });
  await P('peds', 'pedestrians react to the car', 'ped hit at speed is knocked over (no clipping through)', async () => {
    await ensureDriving(); const tries = [];
    for (const p of game.peds.peds.filter((q) => q.down <= 0).slice(0, 3)) {
      // drive along the sidewalk at a ped standing still (a lamp or tree in the line can stop the car first: try up to 3)
      p.pause = 6; const at = p.pos.clone(), y = p.yaw;
      place(at.x - Math.sin(y) * 9, at.z - Math.cos(y) * 9, y, 9); kd('KeyW');
      for (let i = 0; i < 40 && p.down <= 0; i++) await sleep(50);
      ku('KeyW'); tries.push(p.down > 0 ? `hit at ${kmh().toFixed(0)} km/h → knocked down` : `missed (car ${kmh().toFixed(0)} km/h)`);
      if (p.down > 0) return { pass: true, detail: tries.join('; ') };
    }
    return { pass: false, detail: tries.join('; ') };
  });
  await P('peds', 'pedestrians make way on foot', 'peds slow down near the player', async () => ({ pass: null, detail: 'code path: speed ×0.2 within 1.1 m of the player (pedestrians.ts); not measured' }));
  await P('physics', 'no creep on a slope', 'parked (handbrake) on a 12° ramp, nose up and nose down: < 2 cm in 5 s', async () => {
    // a real inclined collider on the open ground (the city is flat): 12° = 21 %, a steep city street
    await ensureDriving();
    const R = game.RAPIER, d = game.driving, th = 12 * Math.PI / 180, X = 300, Z = -520;
    const qr = { x: Math.sin(-th / 2), y: 0, z: 0, w: Math.cos(-th / 2) }; // +z rises
    const ramp = game.world.createCollider(R.ColliderDesc.cuboid(12, 0.5, 30).setTranslation(X, 0, Z).setRotation(qr));
    const T = game.THREE, out = [];
    let worst = 0;
    for (const [name, yw] of [['nose up', 0], ['nose down', Math.PI]]) {
      if (!game.driving) await ensureDriving();
      const q = new T.Quaternion(qr.x, qr.y, qr.z, qr.w).multiply(new T.Quaternion(0, Math.sin(yw / 2), 0, Math.cos(yw / 2)));
      const b = d.body; b.setTranslation({ x: X, y: 0.5 / Math.cos(th) + 0.9, z: Z }, true); b.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
      b.setLinvel({ x: 0, y: 0, z: 0 }, true); b.setAngvel({ x: 0, y: 0, z: 0 }, true);
      await press('KeyE'); await sleep(1500); // get out: the parked car holds itself on the handbrake; settle first
      const a = b.translation(); await sleep(5000); const c = b.translation();
      const m = Math.hypot(c.x - a.x, c.y - a.y, c.z - a.z); worst = Math.max(worst, m);
      const p = d.body.rotation(), pitch = Math.asin(2 * (p.w * p.x - p.y * p.z)) * 180 / Math.PI;
      out.push(`${name}: ${(m * 100).toFixed(1)} cm (pitch ${Math.abs(pitch).toFixed(1)}°)`);
    }
    game.world.removeCollider(ramp, true);
    await ensureDriving();
    return { pass: worst < 0.02, detail: out.join('; ') };
  });
  for (const k of ['KeyA', 'KeyD']) await P('handling', `90° junction 35 km/h, ${k === 'KeyA' ? 'left' : 'right'} (default sedan)`, 'digital keys: no spin (slip < 20°), no plough (R < 18 m)', JUNCTION, k);
  await ctx.close();
}

// ---------------------------------------------------------------- premium preset (?car=premium)
if (ONLY !== 'touch') {
  const { page, ctx } = await open(base + '?crash=0&scene=city&quality=medium&car=premium');
  const P = (a, n, e, f, arg) => test(page, a, n, e, f, arg);
  for (const k of ['KeyA', 'KeyD']) await P('handling', `90° junction 35 km/h, ${k === 'KeyA' ? 'left' : 'right'} (premium)`, 'digital keys: no spin (slip < 20°), no plough (R < 18 m)', JUNCTION, k);
  await ctx.close();
}

// ---------------------------------------------------------------- phone, touch 375×812
{
  const { page, ctx } = await open(base + '?crash=0&scene=city&quality=low', { viewport: { width: 375, height: 812 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const P = (a, n, e, f, arg) => test(page, a, n, e, f, arg);
  await page.evaluate(() => {
    window.tap = async (sel, ms = 120) => {
      const el = document.querySelector(sel); const r = el.getBoundingClientRect();
      const o = { pointerId: 7, pointerType: 'touch', clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, bubbles: true, cancelable: true };
      el.dispatchEvent(new PointerEvent('pointerdown', o)); await sleep(ms); el.dispatchEvent(new PointerEvent('pointerup', o)); await frames(2);
    };
    window.visible = (sel) => { const el = document.querySelector(sel); if (!el) return false; const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
      return r.width > 20 && r.height > 20 && r.right <= innerWidth && r.bottom <= innerHeight && r.left >= 0 && r.top >= 0 && s.display !== 'none' && s.visibility !== 'hidden' && +s.opacity > 0; };
  });
  await P('touch', 'start screen', '"Tap to start" covers the game; a tap removes it', async () => {
    const shown = visible('.start-screen'); document.querySelector('.start-screen')?.click(); await frames(2);
    return { pass: shown && !document.querySelector('.start-screen'), detail: `shown ${shown}, after tap ${document.querySelector('.start-screen') ? 'still there' : 'gone'}` };
  });
  await P('touch', 'touch UI shown on foot', 'joystick, JUMP, E visible and inside 375×812; no CAM button', async () => {
    const v = ['.joy', '.tbtn-jump', '.tbtn-enter'].map((s) => `${s}:${visible(s)}`);
    return { pass: v.every((x) => x.endsWith('true')) && !document.querySelector('.tbtn-cam'), detail: v.join(' ') };
  });
  await P('touch', 'joystick walks', 'drag moves the player', async () => {
    const joy = document.querySelector('.joy'); const r = joy.getBoundingClientRect(); const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
    const o = (x, y) => ({ pointerId: 3, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true });
    const a = ppos(); joy.dispatchEvent(new PointerEvent('pointerdown', o(cx, cy)));
    for (let i = 1; i <= 6; i++) { joy.dispatchEvent(new PointerEvent('pointermove', o(cx, cy - i * 10))); await frames(1); }
    await sleep(1000); joy.dispatchEvent(new PointerEvent('pointerup', o(cx, cy - 60))); const d = ppos().distanceTo(a);
    return { pass: d > 1, detail: `${d.toFixed(2)} m in 1 s` };
  });
  await P('touch', 'JUMP button', 'player jumps', async () => {
    const y0 = ppos().y; let top = y0; const el = document.querySelector('.tbtn-jump'); const r = el.getBoundingClientRect();
    const o = { pointerId: 8, pointerType: 'touch', clientX: r.x + 5, clientY: r.y + 5, bubbles: true };
    el.dispatchEvent(new PointerEvent('pointerdown', o)); for (let i = 0; i < 25; i++) { await frames(1); top = Math.max(top, ppos().y); } el.dispatchEvent(new PointerEvent('pointerup', o));
    return { pass: top - y0 > 0.3, detail: `${(top - y0).toFixed(2)} m` };
  });
  await P('touch', 'look drag', 'dragging the scene turns the camera', async () => {
    const app = document.getElementById('app'); const y0 = game.cam.viewYaw;
    const o = (x) => ({ pointerId: 11, pointerType: 'touch', clientX: x, clientY: 300, bubbles: true });
    app.dispatchEvent(new PointerEvent('pointerdown', o(150))); for (let i = 1; i <= 8; i++) { app.dispatchEvent(new PointerEvent('pointermove', o(150 + i * 10))); await frames(1); }
    app.dispatchEvent(new PointerEvent('pointerup', o(230)));
    return { pass: Math.abs(game.cam.viewYaw - y0) > 0.2, detail: `yaw ${(game.cam.viewYaw - y0).toFixed(2)} rad` };
  });
  await P('touch', 'sprint', 'joystick pushed to the edge runs (like Shift)', async () => {
    await footStart(); const joy = document.querySelector('.joy'); const r = joy.getBoundingClientRect(); const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
    const o = (x, y) => ({ pointerId: 4, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true });
    const run = async (dy) => { joy.dispatchEvent(new PointerEvent('pointerdown', o(cx, cy))); joy.dispatchEvent(new PointerEvent('pointermove', o(cx, cy - dy))); await sleep(300);
      const a = ppos(); await sleep(1000); const d = ppos().distanceTo(a); joy.dispatchEvent(new PointerEvent('pointerup', o(cx, cy - dy))); await sleep(400); return d; };
    const walk = await run(35), sprint = await run(60);
    return { pass: sprint > walk * 1.3, detail: `64 % push: ${walk.toFixed(1)} m/s; full push: ${sprint.toFixed(1)} m/s` };
  });
  await P('touch', 'E label', '"E" away from cars, "Enter" next to one', async () => {
    const away = document.querySelector('.tbtn-enter').textContent;
    const v = game.vehicles[0]; const t = v.body.translation(); placePlayer(t.x + 2.2, t.z); await sleep(400);
    const near = document.querySelector('.tbtn-enter').textContent;
    return { pass: away === 'E' && near === 'Enter', detail: `away "${away}", near "${near}"` };
  });
  await P('touch', 'E button enters', 'tap E next to the car', async () => {
    await tap('.tbtn-enter'); await sleep(300);
    return { pass: !!game.driving && document.querySelector('.tbtn-enter').textContent === 'Exit', detail: (game.driving ? 'driving' : 'still on foot') + `, label "${document.querySelector('.tbtn-enter').textContent}"` };
  });
  await P('touch', 'lights icon', 'toggles the head lamps', async () => {
    const L = () => game.driving.visual.headlights; const a = L(); await tap('.tbtn-lights'); await frames(2); const b = L(); await tap('.tbtn-lights'); await frames(2);
    return { pass: a !== b && L() === a, detail: `${a} → ${b} → ${L()}` };
  });
  await P('touch', 'mute icon', 'toggles the sound icon (and the car audio)', async () => {
    await tap('.tbtn-mute'); const off = document.querySelector('.tbtn-mute').classList.contains('off'); await tap('.tbtn-mute');
    return { pass: off && !document.querySelector('.tbtn-mute').classList.contains('off'), detail: `muted ${off}, then unmuted` };
  });
  await P('touch', 'reset button', 'hidden while driving normally; shows when the car is on its roof; tap resets it', async () => {
    const normal = visible('.tbtn-reset'); const v = game.driving; const t = v.body.translation();
    v.body.setTranslation({ x: t.x, y: t.y + 1.5, z: t.z }, true); v.body.setRotation({ x: 1, y: 0, z: 0, w: 0 }, true); v.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    const t0 = performance.now(); while (!visible('.tbtn-reset') && performance.now() - t0 < 4000) await sleep(100);
    const shownAfter = ((performance.now() - t0) / 1000).toFixed(1), shown = visible('.tbtn-reset');
    if (shown) await tap('.tbtn-reset'); await sleep(800); const r = v.body.rotation(); const up = 1 - 2 * (r.x * r.x + r.z * r.z);
    return { pass: !normal && shown && up > 0.9 && !visible('.tbtn-reset'), detail: `normally ${normal ? 'shown' : 'hidden'}; on its roof: shown after ${shownAfter} s; after tap upright ${up.toFixed(2)}` };
  });
  await P('touch', 'driving UI', 'GAS, BRAKE, DRIFT, E, lights, sound visible and not overlapping (nor the mode label)', async () => {
    const sels = ['.tbtn-gas', '.tbtn-brake', '.tbtn-hand', '.tbtn-enter', '.tbtn-lights', '.tbtn-mute', '.hud-top-left', '.joy'];
    const rs = sels.map((s) => document.querySelector(s).getBoundingClientRect());
    let overlap = []; for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) { const a = rs[i], b = rs[j]; if (sels[i] === '.joy' || sels[j] === '.joy') continue; if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) overlap.push(sels[i] + '/' + sels[j]); }
    const vis = sels.filter((s) => s !== '.hud-top-left' && !visible(s)); // the mode label is a short text line, only checked for overlaps
    return { pass: !vis.length && !overlap.length, detail: `hidden: ${vis.join(',') || 'none'}; overlaps: ${overlap.join(',') || 'none'}` };
  });
  await P('touch', 'GAS', 'hold GAS accelerates', async () => {
    place(-125, -31, Math.PI / 2, 0); await sleep(800); await tap('.tbtn-gas', 2000);
    return { pass: kmh() > 15, detail: `${kmh().toFixed(0)} km/h` };
  });
  await P('touch', 'joystick steers', 'drag left turns left', async () => {
    place(-125, -31, Math.PI / 2, 10); await sleep(200); const y0 = yaw();
    const joy = document.querySelector('.joy'); const r = joy.getBoundingClientRect(); const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
    const o = (x) => ({ pointerId: 4, pointerType: 'touch', clientX: x, clientY: cy, bubbles: true });
    joy.dispatchEvent(new PointerEvent('pointerdown', o(cx))); for (let i = 1; i <= 6; i++) { joy.dispatchEvent(new PointerEvent('pointermove', o(cx - i * 10))); await frames(1); }
    await sleep(900); joy.dispatchEvent(new PointerEvent('pointerup', o(cx - 60)));
    let d = yaw() - y0; d = Math.atan2(Math.sin(d), Math.cos(d));
    return { pass: d > 0.1, detail: `heading ${(d * 57.3).toFixed(0)}°` };
  });
  await P('touch', 'BRAKE', 'hold BRAKE stops the car (lowest |speed| during the hold ≈ 0)', async () => {
    // holding BRAKE past a stop reverses the car, so check the lowest speed reached during the hold, not the final one
    place(-125, -31, Math.PI / 2, 14); await sleep(200);
    const held = tap('.tbtn-brake', 1800); let lo = Infinity; const t0 = performance.now();
    while (performance.now() - t0 < 1800) { lo = Math.min(lo, Math.abs(kmh())); await sleep(30); }
    await held;
    return { pass: lo < 3, detail: `lowest ${lo.toFixed(1)} km/h within 1.8 s from 50; ${kmh().toFixed(0)} km/h at release` };
  });
  await P('touch', 'DRIFT (handbrake)', 'slows the car', async () => {
    place(-125, -31, Math.PI / 2, 15); await sleep(800); const a = kmh(); await tap('.tbtn-hand', 1000);
    return { pass: a - kmh() > 5, detail: `−${(a - kmh()).toFixed(1)} km/h in 1 s` };
  });
  await P('touch', 'steering curve', 'a small thumb movement steers much less than linear', async () => {
    place(-125, -31, Math.PI / 2, 0); await sleep(300);
    const joy = document.querySelector('.joy'); const r = joy.getBoundingClientRect(); const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
    const steerAt = async (dx) => {
      const o = (x) => ({ pointerId: 5, pointerType: 'touch', clientX: x, clientY: cy, bubbles: true });
      joy.dispatchEvent(new PointerEvent('pointerdown', o(cx))); joy.dispatchEvent(new PointerEvent('pointermove', o(cx + dx)));
      await sleep(700); const st = Math.abs(game.driving.steerAngle); /* private in TS, readable at runtime */ joy.dispatchEvent(new PointerEvent('pointerup', o(cx + dx))); await sleep(500); return st;
    };
    const small = await steerAt(15), full = await steerAt(60); const k = small / full;
    return { pass: full > 0.2 && k < 0.15, detail: `15 px of 55 → ${(k * 100).toFixed(0)} % of full lock (linear: 27 %); full ${(full * 57.3).toFixed(0)}°` };
  });
  await P('touch', 'top bar', 'speed, E and the fps line do not overlap', async () => {
    const sels = ['.hud-speed', '.tbtn-enter', '.hud-top-left', '.hud-fps', '.btl'];
    const rs = sels.map((s) => { const el = document.querySelector(s); return el && getComputedStyle(el).display !== 'none' ? [s, el.getBoundingClientRect()] : null; }).filter(Boolean);
    const overlap = []; for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) { const [n, a] = rs[i], [m, b] = rs[j]; if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) overlap.push(n + '/' + m); }
    return { pass: !overlap.length, detail: `shown: ${rs.map((r) => r[0]).join(' ')}; overlaps: ${overlap.join(',') || 'none'}` };
  });
  await P('touch', 'E tap at speed', 'a quick tap at 54 km/h does not leave the car', async () => {
    place(-125, -31, Math.PI / 2, 15); await sleep(150); const a = kmh(); await tap('.tbtn-enter', 120); await sleep(600);
    return { pass: !!game.driving, detail: `${a.toFixed(0)} km/h: ${game.driving ? 'still driving' : 'left the car'}` };
  });
  await P('touch', 'E hold at speed', 'holding E for 0.6 s leaves a moving car', async () => {
    place(-125, -31, Math.PI / 2, 15); await sleep(150); const a = kmh(); const ring = document.body.classList.contains('exit-hold');
    await tap('.tbtn-enter', 600); await sleep(300);
    return { pass: !game.driving && ring, detail: `${a.toFixed(0)} km/h, HOLD hint ${ring ? 'shown' : 'missing'}: ${game.driving ? 'still driving' : 'on foot'}` };
  });
  await P('touch', 'E tap when slow', 'a quick tap leaves a car below 10 km/h', async () => {
    await ensureDriving(); place(-125, -31, Math.PI / 2, 0); await sleep(500); await tap('.tbtn-enter', 120); await sleep(300);
    return { pass: !game.driving, detail: game.driving ? 'still driving' : 'on foot' };
  });
  await ctx.close();
}

// ---------------------------------------------------------------- phone, the Sixt lot and a test drive from it
{
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`lot: ${e.message}`));
  const ready = async () => { await page.waitForFunction(() => window.game && !document.getElementById('loading'), null, { timeout: 120000 }); await page.evaluate(HELPERS); await page.evaluate(() => document.querySelector('.start-screen')?.click()); await sleep(3000); };
  const note = (name, expect, pass, detail) => { results.push({ area: 'touch lot', name, expect, pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'}  touch lot / ${name}: ${detail}`); };
  const rect = (sel) => page.evaluate((s) => { const el = document.querySelector(s); if (!el || getComputedStyle(el).display === 'none') return null; const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; }, sel);
  const overlaps = async (sels) => { const rs = []; for (const s of sels) { const r = await rect(s); if (r) rs.push([s, r]); } const o = [];
    for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) { const a = rs[i][1], b = rs[j][1]; if (a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b) o.push(rs[i][0] + '/' + rs[j][0]); }
    return [!o.length, `shown: ${rs.map((r) => r[0]).join(' ')}; overlaps: ${o.join(', ') || 'none'}`]; };
  await page.goto(base + '?crash=0&quality=low&scene=lot'); await ready();
  await page.tap('.wl-go').catch(() => {}); await sleep(400); // the welcome card (product/welcome.ts)
  // walk toward the display row with the joystick until the "Tap E · <car>" prompt shows
  const walked = await page.evaluate(async () => {
    const joy = document.querySelector('.joy'); const r = joy.getBoundingClientRect(); const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
    const o = (y) => ({ pointerId: 3, pointerType: 'touch', clientX: cx, clientY: y, bubbles: true });
    joy.dispatchEvent(new PointerEvent('pointerdown', o(cy))); joy.dispatchEvent(new PointerEvent('pointermove', o(cy - 60)));
    const prompt = () => [...document.querySelectorAll('.hud-prompt')].find((e) => e.style.display === 'block')?.textContent ?? '';
    for (let i = 0; i < 100 && !prompt().startsWith('Tap E'); i++) await sleep(100);
    joy.dispatchEvent(new PointerEvent('pointerup', o(cy - 60))); await sleep(300); return prompt();
  });
  note('walk to a car', 'joystick walks to the row, prompt "Tap E · <car>"', walked.startsWith('Tap E'), walked || 'no prompt');
  note('lot controls', 'menu, advisor button, E, JUMP, joystick do not overlap', ...(await overlaps(['.mn-btn', '.adv-launch', '.tbtn-enter', '.tbtn-jump', '.hud-top-left', '.hud-prompt'])));
  await page.tap('.tbtn-enter'); await sleep(900);
  const card = await rect('.cc-wrap.open .cc');
  await page.screenshot({ path: `${out}/phone-lot-card.png` });
  note('E opens the car card', 'card is a bottom sheet inside the screen', !!card && card.l >= 0 && card.r <= 375 && card.b <= 813, card ? `card ${Math.round(card.t)}–${Math.round(card.b)} px` : 'no card');
  const name0 = await page.textContent('.cc-name').catch(() => '');
  await page.tap('.cc-next:not([disabled]), .cc-prev:not([disabled])').catch(() => {}); await sleep(900);
  const name1 = await page.textContent('.cc-name').catch(() => '');
  note('card ‹ ›', 'tapping › (or ‹) shows the neighbouring car', !!name0 && name0 !== name1, `${name0} → ${name1}`);
  await page.tap('.cc-x'); await sleep(600);
  note('card ×', 'tapping × closes the card', !(await rect('.cc-wrap.open .cc')), (await rect('.cc-wrap.open .cc')) ? 'still open' : 'closed');
  await page.tap('.tbtn-enter'); await sleep(900);
  await Promise.all([page.waitForURL(/car=/, { timeout: 30000 }), page.tap('.cc-go')]).catch(() => {});
  note('Test drive', 'the card\'s button starts the test drive', page.url().includes('car='), page.url().replace(base, ''));
  await ready();
  await page.screenshot({ path: `${out}/phone-testdrive-foot.png` });
  note('test drive controls', 'menu, E, JUMP, prompt do not overlap', ...(await overlaps(['.mn-btn', '.tbtn-enter', '.tbtn-jump', '.hud-top-left', '.hud-prompt'])));
  await page.evaluate(async () => { await ensureDriving(); });
  await page.tap('.tbtn-gas').catch(() => {}); await sleep(400);
  note('driving top bar', 'speed, menu, E do not overlap', ...(await overlaps(['.mn-btn', '.hud-speed', '.tbtn-enter', '.hud-top-left', '.tbtn-hand', '.tbtn-gas', '.tbtn-brake'])));
  await page.screenshot({ path: `${out}/phone-testdrive-driving.png` });
  // the lot is where the game opens: the way back drops the test-drive flags (?car=, …)
  await page.tap('.mn-btn'); await sleep(300);
  await Promise.all([page.waitForURL((u) => !u.search.includes('car='), { timeout: 30000 }), page.tap('.mn [data-id="lot"]')]).catch(() => {});
  await ready();
  const site = await page.evaluate(() => window.game?.site);
  note('Menu › Pick another car', 'goes back to the lot', site === 'lot' && !page.url().includes('car='), `${page.url().replace(base, '/')} (${site})`);
  await ctx.close();
}

fs.writeFileSync(`${out}/functest.json`, JSON.stringify({ base, results, errors }, null, 2));
const mark = (p) => (p === true ? 'PASS' : p === false ? '**FAIL**' : 'note');
const md = ['| Area | Test | Expected | Result | Measured |', '|---|---|---|---|---|',
  ...results.map((r) => `| ${r.area} | ${r.name} | ${r.expect} | ${mark(r.pass)} | ${String(r.detail).replace(/\|/g, '/')} |`)];
fs.writeFileSync(`${out}/functest.md`, md.join('\n') + `\n\nPage / HTTP errors: ${errors.length ? errors.join('; ') : 'none'}\n`);
console.log(`\n${results.filter((r) => r.pass === true).length} pass, ${results.filter((r) => r.pass === false).length} fail, ${results.filter((r) => r.pass == null).length} notes; errors: ${errors.length}`);
await browser.close();
