// Checks every car model against what the driving physics needs.
// Usage: npm run check:models
// For each car file in public/cars/ with a `model`, both model files (hi, lo) must have:
//   1. four wheel nodes named FL, FR, RL, RR (L = left = +X)
//   2. each wheel node at the wheel's centre of rotation (the node origin is the centre of its geometry)
//   3. a realistic wheel radius (0.25–0.55 m) with the wheel standing on the ground (y = 0)
//   4. the size of the car file: length within 3 %, height within 8 %, width within 8 % (measured below half the height,
//      where the body is widest without the mirrors; widthMm is without mirrors)
//   5. +Z forward, +Y up, metres: the front wheels at +Z, the left wheels at +X
//   6. the wheels where the car file says: wheelbaseMm and trackMm within 1 %, and the radius of tyreSize within 10 mm
//      (the physics reads these numbers; see public/cars/README.md)
// Prints one line per model and the wheel numbers the physics reads; exit code 1 when a model fails.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });

const mul = (m, v) => [0, 1, 2].map((r) => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r]);
/** world-space bounds of a node's subtree (only vertices below `maxY` when given) */
function bounds(node, maxY = Infinity) {
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  node.traverse((n) => {
    const mesh = n.getMesh(); if (!mesh) return;
    const W = n.getWorldMatrix();
    for (const p of mesh.listPrimitives()) {
      const P = p.getAttribute('POSITION');
      for (let i = 0; i < P.getCount(); i++) { const v = mul(W, P.getElement(i, [])); if (v[1] > maxY) continue; for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], v[k]); mx[k] = Math.max(mx[k], v[k]); } }
    }
  });
  return { mn, mx, c: mn.map((v, k) => (v + mx[k]) / 2), size: mn.map((v, k) => mx[k] - v) };
}
const f2 = (v) => v.toFixed(2), pct = (a, b) => `${a >= b ? '+' : ''}${(((a - b) / b) * 100).toFixed(0)}%`;

const files = readdirSync(join(root, 'cars')).filter((f) => f.endsWith('.json') && f !== 'car.schema.json');
let failed = 0;
for (const file of files) {
  const car = JSON.parse(readFileSync(join(root, 'cars', file), 'utf8'));
  if (!car.model) continue;
  for (const which of [...new Set([car.model.hi, car.model.lo])]) {
    const path = join(root, 'assets', which);
    const problems = [], notes = [];
    if (!existsSync(path)) { console.log(`FAIL ${car.id} ${which}: file missing`); failed++; continue; }
    const doc = await io.read(path);
    const scene = doc.getRoot().listScenes()[0];
    const nodes = doc.getRoot().listNodes();
    const all = bounds(scene);
    const old = { FL: 'WheelFrontL', FR: 'WheelFrontR', RL: 'WheelRearL', RR: 'WheelRearR' };
    const wheels = {};
    for (const name of ['FL', 'FR', 'RL', 'RR']) {
      let n = nodes.find((x) => x.getName() === name);
      if (!n && (n = nodes.find((x) => x.getName() === old[name]))) notes.push(`old wheel name ${old[name]}`);
      if (!n) { problems.push(`no wheel node ${name}`); continue; }
      const b = bounds(n), origin = n.getWorldTranslation();
      wheels[name] = { b, r: b.size[1] / 2 };
      const off = Math.hypot(...origin.map((v, k) => v - b.c[k]));
      if (off > 0.02) problems.push(`${name}: node origin ${f2(off)} m away from the wheel centre`);
      if (b.size[1] / 2 < 0.25 || b.size[1] / 2 > 0.55) problems.push(`${name}: radius ${f2(b.size[1] / 2)} m`);
      if (Math.abs(b.mn[1]) > 0.03) problems.push(`${name}: bottom at y = ${f2(b.mn[1])} (should touch the ground at 0)`);
    }
    if (Object.keys(wheels).length === 4) {
      const { FL, FR, RL, RR } = wheels;
      if (!(FL.b.c[2] > RL.b.c[2] && FR.b.c[2] > RR.b.c[2])) problems.push('front wheels not at +Z');
      if (!(FL.b.c[0] > FR.b.c[0] && RL.b.c[0] > RR.b.c[0])) problems.push('left wheels not at +X');
      const sp = car.specs, wb = (FL.b.c[2] - RL.b.c[2]) * 1000, tr = (FL.b.c[0] - FR.b.c[0]) * 1000;
      if (sp.wheelbaseMm && Math.abs(wb - sp.wheelbaseMm) / sp.wheelbaseMm > 0.01) problems.push(`wheelbase ${wb.toFixed(0)} mm vs wheelbaseMm ${sp.wheelbaseMm}`);
      if (sp.trackMm && Math.abs(tr - sp.trackMm) / sp.trackMm > 0.01) problems.push(`track ${tr.toFixed(0)} mm vs trackMm ${sp.trackMm}`);
      const t = /^(\d{3})\/(\d{2}) R(\d{2})C?$/.exec(sp.tyreSize ?? '');
      if (t) {
        const r = (+t[3] * 25.4) / 2 + (+t[1] * +t[2]) / 100;
        if (Math.abs(FL.r * 1000 - r) > 10) problems.push(`wheel radius ${(FL.r * 1000).toFixed(0)} mm vs ${r.toFixed(0)} mm from tyreSize ${sp.tyreSize}`);
      }
    }
    const s = car.specs, L = all.size[2], H = all.mx[1], W = bounds(scene, H / 2).size[0];
    if (Math.abs(L * 1000 - s.lengthMm) / s.lengthMm > 0.03) problems.push(`length ${f2(L)} m vs ${s.lengthMm} mm`);
    if (Math.abs(W * 1000 - s.widthMm) / s.widthMm > 0.08) problems.push(`width ${f2(W)} m vs ${s.widthMm} mm`);
    if (Math.abs(H * 1000 - s.heightMm) / s.heightMm > 0.08) problems.push(`height ${f2(H)} m vs ${s.heightMm} mm`);
    const w = wheels.FL && wheels.RL && wheels.FR
      ? `wheel r ${f2(wheels.FL.r)} m, wheelbase ${f2(wheels.FL.b.c[2] - wheels.RL.b.c[2])} m, track ${f2(wheels.FL.b.c[0] - wheels.FR.b.c[0])} m`
      : 'no wheels';
    const size = `L ${f2(L)} (${pct(L * 1000, s.lengthMm)}) W ${f2(W)} (${pct(W * 1000, s.widthMm)}) H ${f2(H)} (${pct(H * 1000, s.heightMm)})`;
    if (problems.length) failed++;
    console.log(`${problems.length ? 'FAIL' : 'ok  '} ${car.id.padEnd(16)}${which.padEnd(28)}${w.padEnd(52)}${size}${notes.length ? '  (' + [...new Set(notes)].join(', ') + ')' : ''}`);
    for (const p of problems) console.log(`       - ${p}`);
  }
}
console.log(failed ? `\n${failed} model(s) need fixing` : '\nall models ready for the physics');
process.exit(failed ? 1 : 0);
