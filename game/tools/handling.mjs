// usage: node tools/handling.mjs <url> [tests=accel,brake,skidpad,junction,exit] [shotsDir]
// Handling measurements on the open ground east of the city (x > 230). Every test runs in simulated
// time inside Vehicle.prePhysics (a wrapper replaces the driver input), so the numbers do not depend
// on the headless frame rate. Prints one JSON object per test.
//  accel     0-50, 0-100 km/h, top speed (endless straight: the car is moved back, velocity kept)
//  brake     100-0 km/h stopping distance, full pedal (ABS)
//  skidpad   R = 40 m circle, speed ramped 0.25 m/s per s with a path follower; max steady lateral g and
//            the understeer gradient K = d(δ − L/R)/d(a_y) in deg/g (> 0 understeer, < 0 oversteer)
//  junction  digital key input: 35 km/h, lift off, hold full left/right until 85° turned, then release and
//            accelerate out at 35 % or 100 % (a keyboard W) throttle.
//            spin = a rear tyre slides (slip angle > 12°) or overshoot > 130°, plough = path radius > 18 m.
//            maxBetaDeg is reported but not judged: at R ≈ 5 m the body slip at the centre of mass is
//            ~atan(b / R) ≈ 15–20° from geometry alone, with the tyres gripping
//  exit      R = 30 m at 50 km/h, then full throttle with the steering held for 1.2 s, then a
//            driver catches the slide with counter-steer (steer toward the slide). max body slip
import { chromium } from 'playwright';
import fs from 'fs';
const [,, url, testsArg = 'accel,brake,skidpad,junction,exit', shots] = process.argv;
const tests = testsArg.split(',');
const browser = await chromium.launch({ headless: true, executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1228/chrome-linux64/chrome', args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
await page.goto(url);
await page.waitForFunction(() => window.game && !document.getElementById('loading'), null, { timeout: 120000 });
await page.evaluate(async () => {
  const kd = (c) => window.dispatchEvent(new KeyboardEvent('keydown', { code: c })), ku = (c) => window.dispatchEvent(new KeyboardEvent('keyup', { code: c }));
  const raf = () => new Promise((r) => requestAnimationFrame(r));
  const g = window.game;
  const t = g.vehicles[0].body.translation(); g.player.body.setTranslation({ x: t.x + 2.2, y: 1.2, z: t.z }, true);
  await raf(); await raf();
  kd('KeyE'); await raf(); await raf(); ku('KeyE'); await raf();
  const d = g.driving; const T = g.THREE;
  const orig = d.prePhysics.bind(d);
  const H = window.H = { ctrl: null, t: 0, done: null, log: [] };
  const L = d.spec.dims.wheelZFront - d.spec.dims.wheelZRear;
  H.L = L;
  // the vehicle's speed-dependent lock (vehicle.ts steerNew), so a controller can ask for a road-wheel angle
  H.lock = (v) => {
    if (!d.tyres) return d.spec.tuning.steerLock / (1 + v * d.spec.tuning.steerSpeedFalloff);
    const st = d.spec.handling.steering;
    return Math.min(st.lockDeg * Math.PI / 180, (L * st.limitG * 9.81) / Math.max(v * v, 1) + d.spec.handling.tyres.front.peakSlipDeg * Math.PI / 180);
  };
  H.state = () => {
    const p = d.body.translation(), r = d.body.rotation(), q = new T.Quaternion(r.x, r.y, r.z, r.w);
    const lv = d.body.linvel(), vb = new T.Vector3(lv.x, lv.y, lv.z).applyQuaternion(q.clone().invert());
    const f = new T.Vector3(0, 0, 1).applyQuaternion(q);
    const av = d.body.angvel();
    return { x: p.x, y: p.y, z: p.z, yaw: Math.atan2(f.x, f.z), v: vb.z, vy: vb.x, beta: Math.atan2(vb.x, Math.max(Math.abs(vb.z), 1)), r: av.y, delta: d.steerAngle, gear: d.telemetry.gear, tel: d.telemetry };
  };
  d.prePhysics = (dt, inp) => {
    if (!H.ctrl) return orig(dt, inp);
    H.t += dt;
    const out = H.ctrl(dt, H.state(), H.t);
    if (out === 'done') { const c = H.ctrl; H.ctrl = null; H.done?.(c.result); return orig(dt, { throttle: 0, brake: 1, steer: 0, handbrake: false }); }
    return orig(dt, { throttle: 0, brake: 0, steer: 0, handbrake: false, ...out });
  };
  H.place = (x, z, yaw, v) => {
    const b = d.body;
    b.setTranslation({ x, y: 0.9, z }, true);
    b.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
    b.setLinvel({ x: Math.sin(yaw) * v, y: 0, z: Math.cos(yaw) * v }, true);
    b.setAngvel({ x: 0, y: 0, z: 0 }, true);
  };
  // hold position/velocity for n frames so the suspension settles, then run ctrl until it returns 'done'
  H.run = async (x, z, yaw, v, ctrl, settle = 40) => {
    for (let i = 0; i < settle; i++) { H.place(x, z, yaw, v); d.body.setTranslation({ x, y: d.body.translation().y, z }, true); await raf(); }
    H.t = 0;
    return new Promise((res) => { H.done = res; H.ctrl = ctrl; });
  };
  H.wrapAng = (a) => Math.atan2(Math.sin(a), Math.cos(a));
});

const R2D = 180 / Math.PI;
const results = {};
// ---------- accel + top speed ----------
if (tests.includes('accel')) results.accel = await page.evaluate(() => {
  const H = window.H; let t50 = null, t100 = null, vmax = 0, tAtMax = 0, lastGain = 0;
  const ctrl = (dt, s, t) => {
    if (s.z > 600) { const b = window.game.driving.body; const p = b.translation(); b.setTranslation({ x: 300, y: p.y, z: -600 }, true); }
    const kmh = s.v * 3.6;
    if (t50 === null && kmh >= 50) t50 = t;
    if (t100 === null && kmh >= 100) t100 = t;
    if (kmh > vmax + 0.3) { vmax = kmh; lastGain = t; }
    if (t - lastGain > 8 || t > 90) { ctrl.result = { t50: t50 && +t50.toFixed(2), t100: t100 && +t100.toFixed(2), topKmh: +vmax.toFixed(1) }; return 'done'; }
    return { throttle: 1 };
  };
  return H.run(300, -600, 0, 0, ctrl, 60);
});
// ---------- braking 100-0 ----------
if (tests.includes('brake')) results.brake = await page.evaluate(() => {
  const H = window.H; let z0 = null, maxDev = 0, absT = 0;
  const ctrl = (dt, s, t) => {
    if (z0 === null) z0 = s.z;
    maxDev = Math.max(maxDev, Math.abs(s.x - 300));
    if (s.tel.abs) absT += dt;
    if (Math.abs(s.v) < 0.3) { ctrl.result = { dist100: +(s.z - z0).toFixed(1), time: +t.toFixed(2), lateralDrift: +maxDev.toFixed(2), absActiveS: +absT.toFixed(2) }; return 'done'; }
    return { brake: 1 };
  };
  return H.run(300, -600, 0, 100 / 3.6, ctrl);
});
// ---------- skidpad ----------
if (tests.includes('skidpad')) results.skidpad = await page.evaluate(() => {
  const H = window.H, R = 40, cx = 440, cz = 0; // circle centre; counter-clockwise seen from above = left turn
  let vT = 6, integ = 0, best = 0, bestV = 0, win = [], lost = 0; const pts = [];
  const ctrl = (dt, s, t) => {
    const dx = s.x - cx, dz = s.z - cz, rad = Math.hypot(dx, dz), e = rad - R;
    // tangent direction for a left turn (centre on the car's +x side)
    const ang = Math.atan2(dx, dz), tx = Math.cos(ang), tz = -Math.sin(ang);
    const hdgErr = H.wrapAng(Math.atan2(tx, tz) - s.yaw);
    integ += e * dt;
    const delta = Math.atan(H.L / R) + 0.04 * e + 0.004 * integ + 0.9 * hdgErr;
    const lock = H.lock(Math.abs(s.v));
    const steer = -Math.max(-1, Math.min(1, delta / lock));
    vT += 0.25 * dt;
    const throttle = Math.max(0, Math.min(1, 0.15 + (vT - s.v) * 0.6));
    const ay = s.v * s.r; // steady state: v · yaw rate
    if (t > 4) {
      win.push({ ay, e }); if (win.length > 120) win.shift();
      if (win.length === 120 && win.every((w) => Math.abs(w.e) < 1.5)) {
        const m = win.reduce((a, w) => a + w.ay, 0) / win.length;
        if (m > best) { best = m; bestV = s.v; }
      }
      if (Math.floor(t * 2) !== Math.floor((t - dt) * 2)) pts.push([ay / 9.81, (s.delta - H.L / rad) * 180 / Math.PI, Math.abs(s.beta) * 180 / Math.PI]);
    }
    if (Math.abs(e) > 4) lost += dt;
    if (lost > 1.5 || t > 140 || Math.abs(s.beta) > 0.5) {
      // understeer gradient: slope of (δ − L/R) vs a_y over 0.1..0.5 g (least squares)
      const lin = pts.filter((p) => p[0] > 0.1 && p[0] < 0.5);
      let K = null;
      if (lin.length > 4) {
        const n = lin.length, sx = lin.reduce((a, p) => a + p[0], 0), sy = lin.reduce((a, p) => a + p[1], 0);
        const sxx = lin.reduce((a, p) => a + p[0] * p[0], 0), sxy = lin.reduce((a, p) => a + p[0] * p[1], 0);
        K = (n * sxy - sx * sy) / (n * sxx - sx * sx);
      }
      ctrl.result = { maxLatG: +(best / 9.81).toFixed(3), atKmh: +(bestV * 3.6).toFixed(1), understeerDegPerG: K && +K.toFixed(2), endReason: lost > 1.5 ? 'left the circle' : Math.abs(s.beta) > 0.5 ? 'spun' : 'time', curve: pts.filter((_, i) => i % 6 === 0).map((p) => p.map((x) => +x.toFixed(2))) };
      return 'done';
    }
    return { throttle, steer };
  };
  return H.run(cx - R, cz, 0, 6, ctrl);
});
// ---------- junction (digital) ----------
for (const [dir, exitT] of [['left', 0.35], ['right', 0.35], ['left', 1], ['right', 1]]) if (tests.includes('junction')) results[`junction_${dir}_exit${exitT * 100}`] = await page.evaluate(([dir, exitT]) => {
  const H = window.H, sgn = dir === 'left' ? -1 : 1;
  let yaw0 = null, maxBeta = 0, maxRear = 0, phase = 0, tRel = 0, minR = Infinity, rSum = 0, rN = 0; const path = [];
  const ctrl = (dt, s, t) => {
    if (yaw0 === null) yaw0 = s.yaw;
    const turned = -sgn * H.wrapAng(s.yaw - yaw0); // + in the asked direction
    maxBeta = Math.max(maxBeta, Math.abs(s.beta));
    const w = window.game.driving.tyres?.wheels;
    if (w) maxRear = Math.max(maxRear, Math.abs(w[2].slipAngle), Math.abs(w[3].slipAngle));
    path.push([s.x, s.z]);
    if (phase === 0 && t > 0.3) phase = 1;
    if (phase === 1 && Math.abs(s.r) > 0.05) { const R = Math.abs(s.v / s.r); rSum += R; rN++; minR = Math.min(minR, R); }
    if (phase === 1 && turned >= 85 * Math.PI / 180) { phase = 2; tRel = t; }
    const fin = (why) => {
      // legacy (no tyre model): no slip angles, judge by body slip as before
      const spin = (w ? maxRear > 12 * Math.PI / 180 : maxBeta > 20 * Math.PI / 180) || turned > 130 * Math.PI / 180;
      const avgR = rN ? rSum / rN : Infinity, plough = avgR > 18 || why === 'timeout';
      ctrl.result = { pass: !spin && !plough && turned > 70 * Math.PI / 180, turnedDeg: Math.round(turned * 180 / Math.PI), maxBetaDeg: +(maxBeta * 180 / Math.PI).toFixed(1), maxRearSlipDeg: +(maxRear * 180 / Math.PI).toFixed(1), avgRadius: +avgR.toFixed(1), minRadius: +minR.toFixed(1), exitKmh: Math.round(s.v * 3.6), spin, plough, why };
      return 'done';
    };
    if (phase === 2 && t - tRel > 2) return fin('ok');
    if (t > 8) return fin('timeout');
    if (phase === 0) return { throttle: 0.25 };
    if (phase === 1) return { steer: sgn };
    return { throttle: exitT };
  };
  return H.run(300, -400, 0, 35 / 3.6, ctrl);
}, [dir, exitT]);
// ---------- power-on exit ----------
if (tests.includes('exit')) {
  const p = page.evaluate(() => {
    const H = window.H, R = 30, cx = 440 - 0, cz = 0;
    let phase = 0, tP = 0, delta0 = 0, caughtAt = null, maxR = 0; const trace = [];
    const ctrl = (dt, s, t) => {
      const dx = s.x - cx, dz = s.z - cz, rad = Math.hypot(dx, dz), e = rad - R;
      const ang = Math.atan2(dx, dz), tx = Math.cos(ang), tz = -Math.sin(ang);
      const hdgErr = H.wrapAng(Math.atan2(tx, tz) - s.yaw);
      const lock = H.lock(Math.abs(s.v));
      if (Math.floor(t * 20) !== Math.floor((t - dt) * 20)) trace.push([+t.toFixed(2), +(s.beta * 180 / Math.PI).toFixed(1), +(s.delta * 180 / Math.PI).toFixed(1), Math.round(s.v * 3.6), s.tel.esc ? 1 : 0]);
      if (phase === 0) { // settle on the circle at 50 km/h
        const delta = Math.atan(H.L / R) + 0.05 * e + 0.9 * hdgErr;
        if (t > 5) { phase = 1; tP = t; delta0 = s.delta; window.H.phase = 1; }
        return { steer: -Math.max(-1, Math.min(1, delta / lock)), throttle: Math.max(0, Math.min(1, 0.2 + (50 / 3.6 - s.v) * 0.8)) };
      }
      maxR = Math.max(maxR, Math.abs(s.beta));
      if (phase === 1) { // full throttle, steering held
        if (t - tP > 1.2 || Math.abs(s.beta) > 0.14) { phase = 2; tP = t; window.H.phase = 2; }
        return { steer: -Math.max(-1, Math.min(1, delta0 / lock)), throttle: 1 };
      }
      // phase 2: catch it: road wheels toward the slide (δ = β·k) and ease off the throttle
      const delta = delta0 * 0.3 + 1.3 * s.beta; // β < 0 = tail out in a left turn: wheels point along the velocity
      if (caughtAt === null && Math.abs(s.beta) < 3 / 57.3 && t - tP > 0.3) caughtAt = t - tP;
      if (t - tP > 3 || Math.abs(s.beta) > 0.8) {
        ctrl.result = { maxBodySlipDeg: +(maxR * 180 / Math.PI).toFixed(1), caughtAfterS: caughtAt && +caughtAt.toFixed(2), spun: Math.abs(s.beta) > 0.8, trace: trace.filter((x) => x[0] >= tP - 1.6) };
        return 'done';
      }
      return { steer: -Math.max(-1, Math.min(1, delta / lock)), throttle: Math.max(0, 0.6 - Math.abs(s.beta) * 4) };
    };
    return H.run(cx - R, cz, 0, 50 / 3.6, ctrl);
  });
  if (shots) {
    fs.mkdirSync(shots, { recursive: true });
    let k = 0; const t0 = Date.now();
    let done = false; p.then(() => { done = true; });
    while (!done && Date.now() - t0 < 60000) {
      const ph = await page.evaluate(() => window.H.phase ?? 0).catch(() => 0);
      if (ph >= 1 && k < 24) { await page.screenshot({ path: `${shots}/exit-${String(k).padStart(2, '0')}.jpg`, quality: 70 }); k++; }
      await new Promise((r) => setTimeout(r, 120));
    }
  }
  results.exit = await p;
}
// the car under test, and its spec-sheet targets when it came from public/cars/<id>.json
const car = await page.evaluate(() => { const sp = window.game.driving.spec; return { id: sp.id, name: sp.name, mass: sp.tuning.mass, layout: sp.handling.drivetrain.layout, target: sp.catalog ?? null }; });
console.log(JSON.stringify({ url, car, ...results, errors: errs }, null, 1));
await browser.close();
