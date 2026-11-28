// usage: node tools/crashtest.mjs <base-url> [outdir=test-results/crash] [--shots]
// Headless pass/fail test of the crash effects (src/crash/, on with ?crash=1, fed by the damage system's
// onHit in src/damage/, which ?crash=1 also turns on). On the open ground east
// of the city it puts up a wall and drives the player's car into it at 15, 30 and 50 km/h (one event each,
// with the right speed), then checks that ordinary driving, kerbs, a gentle nudge and a scrape along the
// wall give no event. The car is held at the test speed by a wrapper around Vehicle.prePhysics until 1 m
// before the wall, so the numbers don't depend on the headless frame rate. With --shots it also saves a
// frame sequence of the 50 km/h frontal crash. Writes crashtest.json; never opens a window.
import { chromium } from 'playwright';
import { chromePath } from './chrome.mjs';
import fs from 'fs';
const args = process.argv.slice(2);
const shots = args.includes('--shots');
const [base = 'http://localhost:5187/', out = 'test-results/crash'] = args.filter((a) => !a.startsWith('--'));
fs.mkdirSync(out, { recursive: true });
const url = `${base}${base.includes('?') ? '&' : '?'}scene=city&crash=1&quality=low`;
const browser = await chromium.launch({ headless: true, executablePath: chromePath(), args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl', '--autoplay-policy=no-user-gesture-required'] });
const errors = [];
const open = async (u, viewport = { width: 960, height: 540 }, phone = false) => {
  const p = await browser.newPage({ viewport, ...(phone ? { hasTouch: true, isMobile: true, deviceScaleFactor: 3 } : {}) });
  // count vibration calls (headless Chromium has the API but nothing buzzes)
  await p.addInitScript(() => { window.__vib = []; navigator.vibrate = (pat) => { window.__vib.push(pat); return true; }; });
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto(u, { waitUntil: 'load' });
  await p.waitForFunction(() => window.game && window.game.hero && !document.getElementById('loading'), null, { timeout: 120000 });
  await p.evaluate(SETUP);
  return p;
};

// in the page: get into the car, put up the test wall, install the drive harness window.H
const SETUP = async () => {
  const g = window.game, T = g.THREE, R = g.RAPIER;
  const raf = () => new Promise((r) => requestAnimationFrame(r));
  const kd = (c) => window.dispatchEvent(new KeyboardEvent('keydown', { code: c })), ku = (c) => window.dispatchEvent(new KeyboardEvent('keyup', { code: c }));
  const t = g.vehicles[0].body.translation();
  g.player.body.setTranslation({ x: t.x + 2.2, y: 1.2, z: t.z }, true);
  g.player.body.setNextKinematicTranslation({ x: t.x + 2.2, y: 1.2, z: t.z });
  await raf(); await raf();
  kd('KeyE'); await raf(); await raf(); ku('KeyE'); await raf(); await raf();
  const d = g.driving;
  if (!d) throw new Error('could not get into the car');
  // the test wall: 12 m wide, 3 m high, on open ground; a visible box for the screenshots
  const WALL = { x: 300, z: -560, hx: 6, hy: 1.5, hz: 0.5 };
  const fixed = g.world.createRigidBody(R.RigidBodyDesc.fixed());
  g.world.createCollider(R.ColliderDesc.cuboid(WALL.hx, WALL.hy, WALL.hz).setTranslation(WALL.x, WALL.hy, WALL.z).setFriction(0.8), fixed);
  const wallMesh = new T.Mesh(new T.BoxGeometry(WALL.hx * 2, WALL.hy * 2, WALL.hz * 2), new T.MeshStandardMaterial({ color: 0x9a9a96, roughness: 0.9 }));
  wallMesh.position.set(WALL.x, WALL.hy, WALL.z); wallMesh.castShadow = wallMesh.receiveShadow = true;
  g.scene.add(wallMesh);
  // no protection offer during the test (the damage close-up still runs; it doesn't touch the driving)
  if (g.damage) g.damage.hooks.offer = undefined;
  const H = window.H = { ctrl: null, t: 0, WALL };
  const orig = d.prePhysics.bind(d);
  d.prePhysics = (dt, inp) => {
    if (!H.ctrl) return orig(dt, inp);
    H.t += dt;
    const out = H.ctrl(dt, H.t);
    if (out === 'done') { const c = H.ctrl; H.ctrl = null; c.resolve(); return orig(dt, { throttle: 0, brake: 1, steer: 0, handbrake: false }); }
    return orig(dt, { throttle: 0, brake: 0, steer: 0, handbrake: false, ...out });
  };
  H.place = (x, z, yaw, v) => {
    const b = d.body;
    b.setTranslation({ x, y: 0.9, z }, true);
    b.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
    b.setLinvel({ x: Math.sin(yaw) * v, y: 0, z: Math.cos(yaw) * v }, true);
    b.setAngvel({ x: 0, y: 0, z: 0 }, true);
  };
  H.pos = () => d.body.translation();
  // hold the car at speed v (m/s) along yaw while hold() is true, then let it roll; stop after `after` s past release
  H.drive = async (x, z, yaw, v, hold, total, input = {}) => {
    for (let i = 0; i < 30; i++) { H.place(x, z, yaw, v); await raf(); }
    const n0 = g.crash.log.length;
    H.t = 0;
    let held = true; // once released, the car rolls freely (a bounce back must not re-launch it)
    await new Promise((resolve) => {
      const ctrl = (dt, t) => {
        if (t > total) return 'done';
        if (held && !hold(t)) held = false;
        if (held) { const lv = d.body.linvel(); d.body.setLinvel({ x: Math.sin(yaw) * v, y: lv.y, z: Math.cos(yaw) * v }, true); }
        return typeof input === 'function' ? input(t) : input;
      };
      ctrl.resolve = resolve;
      H.ctrl = ctrl;
    });
    for (let i = 0; i < 20; i++) await raf();
    return g.crash.log.slice(n0).map((e) => ({ ...e, kmh: +(e.speed * 3.6).toFixed(1) }));
  };
  // straight at the wall's face (z = WALL.z - hz), front bumper ≈ halfLength + centerZ ahead of the body origin
  H.front = d.spec.dims.halfLength + d.spec.dims.centerZ;
  H.intoWall = (kmh, xOff = 0, yaw = 0) => {
    const v = kmh / 3.6, face = WALL.z - WALL.hz, start = face - H.front - Math.max(12, v * 2.5);
    return H.drive(WALL.x + xOff, start, yaw, v, () => H.pos().z < face - H.front - 1.0, (face - H.front - start) / v + 2.5);
  };
  // record the game's time scale and the camera around each frame (slow motion, camera restored after render)
  H.watch = () => {
    const rec = { minScale: 1, slowFrames: 0, slowRealS: 0, camLeak: 0 };
    let last = performance.now(), stop = false;
    const tick = () => {
      if (stop) return;
      const now = performance.now(), sc = g.crash.screen.timeScale;
      rec.minScale = Math.min(rec.minScale, sc);
      if (sc < 0.95) { rec.slowFrames++; rec.slowRealS += (now - last) / 1000; }
      last = now;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return { stop: () => { stop = true; return rec; } };
  };
};
const page = await open(url);

const results = [];
const check = (name, pass, detail) => { results.push({ name, pass, ...detail }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  ${JSON.stringify(detail)}`); };

for (const kmh of [15, 30, 50]) {
  const ev = await page.evaluate((k) => window.H.intoWall(k), kmh);
  const ok = ev.length === 1 && Math.abs(ev[0].kmh - kmh) <= kmh * 0.12 && ev[0].frontal;
  check(`wall ${kmh} km/h: one frontal event at ~${kmh} km/h`, ok, { events: ev });
}

// gentle nudge into the wall at 8 km/h (below the 3 m/s threshold)
check('wall nudge 8 km/h: no event', ...(await page.evaluate(async () => { const ev = await window.H.intoWall(8); return [ev.length === 0, { events: ev }]; })));

// scrape: 50 km/h along the wall face at 4° toward it (normal speed ≈ 1 m/s)
check('scrape along the wall at 50 km/h, 4°: no event', ...(await page.evaluate(async () => {
  const H = window.H, W = H.WALL, a = (4 * Math.PI) / 180, v = 50 / 3.6;
  // start to the side, heading +x and slightly +z, so the car's side meets the long face of a 12 m wall … use a long wall instead
  const g = window.game, R = g.RAPIER;
  if (!H.long) { const b = g.world.createRigidBody(R.RigidBodyDesc.fixed()); g.world.createCollider(R.ColliderDesc.cuboid(60, 1.5, 0.5).setTranslation(300, 1.5, -700), b); H.long = true; }
  const face = -700 - 0.5, z0 = face - 1.6 - 1.5;
  const ev = await H.drive(240, z0, Math.PI / 2 - a, v, (t) => t < 4, 6);
  return [ev.length === 0, { events: ev }];
})));

// ordinary driving on open ground: full throttle, weaving, hard braking
check('driving on open ground (throttle, weave, brake): no event', ...(await page.evaluate(async () => {
  const H = window.H;
  const ev = await H.drive(420, -650, 0, 0, () => false, 9, (t) => (t < 6 ? { throttle: 1, steer: Math.sin(t * 2) * 0.6 } : { brake: 1 }));
  return [ev.length === 0, { events: ev }];
})));

// kerbs: the park block (2,2) spans x,z ∈ [-28, 28]; its kerb on the z = -28 side, 15 cm high
for (const [label, kmh, deg] of [['kerb straight up at 30 km/h', 30, 0], ['kerb at 20° at 40 km/h', 40, 20], ['kerb straight up at 50 km/h', 50, 0]]) {
  check(`${label}: no event`, ...(await page.evaluate(async ([kmh, deg]) => {
    const H = window.H, v = kmh / 3.6, yaw = (deg * Math.PI) / 180;
    // start in the road (z = -34 is the road centre), cross the kerb at z = -28, roll 4 m onto the park sidewalk
    const ev = await H.drive(14 - Math.tan(yaw) * 6, -34, yaw, v, () => H.pos().z < -24, 6 / v + 4 / v + 0.6);
    return [ev.length === 0, { events: ev }];
  }, [kmh, deg])));
}

// a real city building: block (0,0) spans x,z ∈ [-164, -108]; from the road at z = -98 heading -z over the
// kerb (z = -108) into whatever stands behind it (furniture, then the façade)
check('city block at 40 km/h over the kerb: one frontal event past the kerb', ...(await page.evaluate(async () => {
  const H = window.H, v = 40 / 3.6;
  const ev = await H.drive(-136, -96, Math.PI, v, () => H.pos().z > -106, 3);
  return [ev.length === 1 && ev[0].frontal && ev[0].kmh > 25, { events: ev }];
})));

// sanity: the §4 event fires with { carId, speed }
check('§4 crash event payload', ...(await page.evaluate(async () => {
  const got = [];
  const off = window.game.crash.events.on('crash', (e) => got.push(e));
  await window.H.intoWall(40);
  off();
  const e = got[0];
  return [got.length === 1 && typeof e.carId === 'string' && e.carId.length > 0 && Math.abs(e.speed - 40 / 3.6) < 1.5 && Object.keys(e).length === 2, { got }];
})));

// sound: render the crash layers offline at 15/30/50 km/h (the thump and crunch are the damage system's,
// CarAudio.impact): glass only from 30 km/h, louder with speed, no clipping
check('crash sound: offline render, glass from 30 km/h, louder with speed', ...(await page.evaluate(async () => {
  const CA = window.game.crash.audio.constructor, T = window.game.THREE;
  const out = {};
  for (const kmh of [15, 30, 50]) {
    const sr = 44100, off = new OfflineAudioContext(1, sr * 1.5, sr);
    const a = new CA(() => ({ ctx: off, bus: off.destination }));
    const speed = kmh / 3.6;
    a.impact({ carId: 'test', speed, intensity: Math.min(Math.max((speed - 3) / 10.9, 0), 1), point: new T.Vector3(), normal: new T.Vector3(0, 0, 1), frontal: true, zone: 'front' });
    const d = (await off.startRendering()).getChannelData(0);
    let peak = 0, sum = 0, hf = 0;
    for (let i = 0; i < d.length; i++) { peak = Math.max(peak, Math.abs(d[i])); sum += d[i] * d[i]; if (i) hf += (d[i] - d[i - 1]) ** 2; }
    // energy after 0.25 s in the first-difference signal: the late, bright part (glass pings) vs. the thump
    let late = 0; for (let i = Math.floor(sr * 0.25); i < d.length; i++) late += (d[i] - d[i - 1]) ** 2;
    out[kmh] = { peak: +peak.toFixed(3), rms: +Math.sqrt(sum / d.length).toFixed(4), lateHF: +late.toFixed(3), finite: d.every(Number.isFinite) };
  }
  const ok = [15, 30, 50].every((k) => out[k].finite && out[k].peak <= 1) && out[15].peak === 0 && out[30].peak > 0.01 && out[30].rms < out[50].rms;
  return [ok, out];
})));

// screech: braking hard toward the wall starts the tyre screech before the impact (needs the live AudioContext)
check('screech starts before the hit when braking', ...(await page.evaluate(async () => {
  const g = window.game, H = window.H, a = g.crash.audio;
  let started = null, hitAt = null;
  const orig = a.screech.bind(a);
  a.screech = (on, sp) => { if (on && started === null && !a.screeching) started = performance.now(); return orig(on, sp); };
  const off = g.crash.events.on('impact', () => { hitAt ??= performance.now(); });
  const live = !!g.crash.audio['out']?.();
  await H.intoWall(45);
  started = null; hitAt = null;
  // same run, but braking over the last metres: the wrapper holds speed until 1 m before the wall, then brakes
  const v = 45 / 3.6, W = H.WALL, face = W.z - W.hz, start = face - H.front - 20;
  const ev = await H.drive(W.x, start, 0, v, () => H.pos().z < face - H.front - 4.5, 20 / v + 2.5, { brake: 1 });
  off(); a.screech = orig;
  const lead = started !== null && hitAt !== null ? +((hitAt - started) / 1000).toFixed(2) : null;
  return [live && lead !== null && lead > 0.05 && ev.length === 1, { audioRunning: live, screechLeadS: lead, events: ev.map((e) => e.kmh) }];
})));

// slow motion: a hard frontal crash (≥ 40 km/h) slows the game to 30 % for ≈ 0.4 s (+ easing); a 30 km/h hit doesn't
for (const [kmh, want] of [[30, false], [50, true]]) {
  check(`slow motion ${want ? 'on' : 'off'} for a ${kmh} km/h frontal crash`, ...(await page.evaluate(async ([kmh, want]) => {
    const w = window.H.watch();
    const ev = await window.H.intoWall(kmh);
    const rec = w.stop();
    const ok = ev.length === 1 && (want ? rec.minScale < 0.32 && rec.slowRealS > 0.4 && rec.slowRealS < 1.0 : rec.minScale === 1) && window.game.crash.screen.timeScale === 1;
    return [ok, { ...rec, minScale: +rec.minScale.toFixed(2), slowRealS: +rec.slowRealS.toFixed(2) }];
  }, [kmh, want])));
}

// screen effects only for a hard hit (≥ 40 km/h): the FOV punch is applied around the render only (what the
// follow cam sees after restore is what it had before), the vignette and flash show, then fade out
const screenRun = (kmh) => page.evaluate(async (kmh) => {
  const g = window.game, c = g.crash;
  const ap = c.applyCamera.bind(c), rs = c.restoreCamera.bind(c);
  let before = null, maxFov = 0, leak = 0, maxOv = 0;
  const ovs = () => [...document.body.children].filter((e) => e.tagName === 'DIV' && e.style.zIndex === '9');
  c.applyCamera = (camera) => { before = { p: camera.position.clone(), f: camera.fov }; ap(camera); maxFov = Math.max(maxFov, camera.fov - before.f); maxOv = Math.max(maxOv, ...ovs().map((e) => +e.style.opacity || 0)); };
  c.restoreCamera = (camera) => { rs(camera); leak = Math.max(leak, camera.position.distanceTo(before.p), Math.abs(camera.fov - before.f)); };
  const ev = await window.H.intoWall(kmh);
  c.applyCamera = ap; c.restoreCamera = rs;
  await new Promise((r) => setTimeout(r, 900));
  const ov = ovs().map((e) => e.style.opacity);
  return { events: ev.length, maxFovPunchDeg: +maxFov.toFixed(2), maxOverlay: +maxOv.toFixed(2), leak, overlaysAfter: ov };
}, kmh);
{
  const r = await screenRun(50);
  check('50 km/h: FOV punch during the render only, vignette + flash, then gone', r.events === 1 && r.leak < 1e-6 && r.maxFovPunchDeg > 3 && r.maxOverlay > 0.3 && r.overlaysAfter.length === 2 && r.overlaysAfter.every((o) => o === '0'), r);
  const q = await screenRun(30);
  check('30 km/h: no screen effects (below 40 km/h)', q.events === 1 && q.maxFovPunchDeg === 0 && q.maxOverlay === 0, q);
}

// prefers-reduced-motion: no slow motion, no FOV punch, no vignette or flash
await page.emulateMedia({ reducedMotion: 'reduce' });
{
  const w = await page.evaluate(() => { window.__w = window.H.watch(); });
  const r = await screenRun(50);
  const rec = await page.evaluate(() => window.__w.stop());
  check('prefers-reduced-motion: no slow motion, no screen effects', r.events === 1 && rec.minScale === 1 && r.maxFovPunchDeg === 0 && r.maxOverlay === 0, { ...r, minScale: rec.minScale });
}
await page.emulateMedia({ reducedMotion: 'no-preference' });

// nothing of crash/ draws: the sparks and shards are the damage system's
check('crash/ adds no meshes to the scene', ...(await page.evaluate(() => {
  let n = 0; window.game.scene.traverse((o) => { if (o.name === 'CrashParticles') n++; });
  return [n === 0, { crashMeshes: n }];
})));
check('vibration: none on desktop', ...(await page.evaluate(() => [window.__vib.length === 0, { calls: window.__vib }])));

// phone: 375×812 touch viewport with 4× CPU throttling, Low and Medium: vibration fires, and the budget holds
// during a 50 km/h crash (draw calls, triangles, fps from frame times)
for (const tier of ['low', 'medium']) {
  const mp = await open(`${base}${base.includes('?') ? '&' : '?'}scene=city&crash=1&quality=${tier}`, { width: 375, height: 812 }, true);
  const cdp = await mp.context().newCDPSession(mp);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const perf = await mp.evaluate(async () => {
    const g = window.game, H = window.H;
    const rec = { calls: 0, tris: 0, frames: [] };
    let crashT = null, last = performance.now(), stop = false;
    const off = g.crash.events.on('impact', () => { crashT = performance.now(); });
    const f = () => {
      if (stop) return;
      const now = performance.now();
      if (crashT !== null && now - crashT < 1500) { rec.calls = Math.max(rec.calls, g.stats.calls); rec.tris = Math.max(rec.tris, g.stats.triangles); rec.frames.push(now - last); }
      last = now; requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
    const ev = await H.intoWall(50);
    stop = true; off();
    const fr = rec.frames.slice(2), avg = fr.reduce((a, b) => a + b, 0) / Math.max(fr.length, 1);
    return { events: ev.length, maxCalls: rec.calls, maxTris: rec.tris, fps: +(1000 / avg).toFixed(1), worstFrameMs: +Math.max(...fr).toFixed(1), vib: window.__vib, pixelRatio: g.renderer.getPixelRatio() };
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  check(`phone 375×812, 4× CPU, ${tier}: budget during a 50 km/h crash, vibration`, perf.events === 1 && perf.maxCalls <= 100 && perf.maxTris <= 300000 && perf.fps >= 30 && perf.vib.length === 1, perf);
  await mp.close();
}

// a frame sequence of the 50 km/h frontal crash (Medium quality, chase cam) for the pull request. The game runs
// on a fixed 1/60 s step here and every 2nd frame is grabbed right after it renders, with the vignette and flash
// overlays drawn on top, so the sequence doesn't depend on how fast headless screenshots are.
if (shots) {
  const sp = await open(`${base}${base.includes('?') ? '&' : '?'}scene=city&crash=1&quality=medium`);
  const frames = await sp.evaluate(async () => {
    const g = window.game, c = g.crash, H = window.H, cv = g.renderer.domElement;
    const fr = c.frame.bind(c), rs = c.restoreCamera.bind(c);
    const out = [], o2 = document.createElement('canvas');
    o2.width = 960; o2.height = 540;
    const x = o2.getContext('2d');
    let n = 0, hit = null;
    c.frame = () => fr(1 / 60);
    c.restoreCamera = (camera) => {
      rs(camera);
      if (hit === null && c.log.length) hit = n;
      const lead = H.t > 0 && H.ctrl && H.pos().z > H.WALL.z - H.WALL.hz - H.front - 4.5;
      if ((lead || (hit !== null && n - hit < 100)) && n++ % 2 === 0) {
        x.drawImage(cv, 0, 0, o2.width, o2.height);
        const [vig, fl] = [...document.body.children].filter((e) => e.tagName === 'DIV' && e.style.zIndex === '9').map((e) => +e.style.opacity || 0);
        if (vig) { const gr = x.createRadialGradient(480, 270, 140, 480, 270, 560); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, `rgba(10,8,6,${0.85 * vig})`); x.fillStyle = gr; x.fillRect(0, 0, 960, 540); }
        if (fl) { x.fillStyle = `rgba(255,255,255,${fl})`; x.fillRect(0, 0, 960, 540); }
        out.push({ img: o2.toDataURL('image/jpeg', 0.85), t: +H.t.toFixed(3), scale: +c.screen.timeScale.toFixed(2), hit: hit !== null });
      }
    };
    await H.intoWall(50);
    c.frame = fr; c.restoreCamera = rs;
    return out;
  });
  frames.forEach((f, k) => fs.writeFileSync(`${out}/crash50_${String(k).padStart(3, '0')}.jpg`, Buffer.from(f.img.split(',')[1], 'base64')));
  fs.writeFileSync(`${out}/crash50_frames.json`, JSON.stringify(frames.map(({ img, ...r }) => r), null, 1));
  console.log(`saved ${frames.length} frames to ${out}/crash50_*.jpg (sim time, time scale per frame in crash50_frames.json)`);
  await sp.close();
}

const failed = results.filter((r) => !r.pass);
check('no page errors', errors.length === 0, { errors });
fs.writeFileSync(`${out}/crashtest.json`, JSON.stringify({ url, results, errors }, null, 2));
await browser.close();
process.exit(failed.length || errors.length ? 1 : 0);
