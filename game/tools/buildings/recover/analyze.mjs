// node tools/buildings/recover/analyze.mjs [--json]
// Reads data/buildings/examples/*.json and prints each example's facades as elevation grids (rows = height,
// columns = position along the facade), so the grammar can be read off the recovered data.
// Facade of a placement = the direction its outside faces: rotationY 0 → +Z (front), 90 → +X, 180 → -Z, 270 → -X.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const DIR = path.join(root, 'data/buildings/examples');
const NAMES = ['Building_Large_2', 'Building_Medium_2_001', 'Building_Small_1'];
const FACADE = { 0: 'front(+Z)', 90: 'right(+X)', 180: 'back(-Z)', 270: 'left(-X)' };

/** position along the facade, left to right when looking at it from outside */
const along = (rot, [x, , z]) => ({ 0: x, 90: -z, 180: -x, 270: z })[rot];

export function load(name) { return JSON.parse(fs.readFileSync(path.join(DIR, `${name}.json`), 'utf8')); }

export function facades(rec) {
  const out = {};
  for (const p of rec.placements) {
    const f = FACADE[p.rotationY];
    (out[f] ??= []).push({ ...p, u: +along(p.rotationY, p.position).toFixed(2), y: p.position[1] });
  }
  return out;
}

const short = (p) => p.piece
  .replace('Brick_', 'B.').replace('Metal_', 'M.').replace('Trim_', 'T.').replace('Cornice_', 'C.')
  .replace('Window', 'Win').replace('Column', 'Col').replace('FirstFloor', '1F').replace('Center', 'Ctr').replace('Plain', 'Pl')
  + (p.mirror ? '~' : '') + (p.stretch ? `^${p.stretch.by}` : '') + (p.scale ? '*' : '');

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const name of NAMES) {
    const rec = load(name);
    console.log(`\n================ ${name} ================`);
    for (const [f, ps] of Object.entries(facades(rec))) {
      const us = [...new Set(ps.map((p) => p.u))].sort((a, b) => a - b);
      const ys = [...new Set(ps.map((p) => p.y))].sort((a, b) => b - a);
      console.log(`\n-- ${f}: ${ps.length} pieces, u = ${us.join(' ')}`);
      for (const y of ys) {
        const row = ps.filter((p) => p.y === y).sort((a, b) => a.u - b.u);
        console.log(`y=${String(y).padStart(6)} | ` + row.map((p) => `${p.u}:${short(p)}`).join('  '));
      }
    }
  }
}
