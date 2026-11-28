// print the connected parts of a piece (optionally only those inside a box): node parts.mjs Name [x0 y0 z0 x1 y1 z1]
import { NodeIO } from '@gltf-transform/core';
import path from 'path';
const dir = '../assets-src/buildings/megakit/Exports/glTF (Godot)';
const [name, ...b] = process.argv.slice(2); const box = b.map(Number);
const doc = await new NodeIO().read(path.join(dir, name + '.gltf'));
for (const p of doc.getRoot().listMeshes()[0].listPrimitives()) {
  const pos = p.getAttribute('POSITION').getArray(), idx = p.getIndices().getArray();
  const par = new Int32Array(pos.length/3).map((_, i) => i);
  const find = a => { while (par[a] !== a) a = par[a] = par[par[a]]; return a; };
  for (let t = 0; t < idx.length; t += 3) { par[find(idx[t+1])] = find(idx[t]); par[find(idx[t+2])] = find(idx[t]); }
  const g = new Map();
  for (let t = 0; t < idx.length; t += 3) { const r = find(idx[t]); (g.get(r) ?? g.set(r, []).get(r)).push(t); }
  for (const ts of g.values()) {
    const mn = [1e9,1e9,1e9], mx = [-1e9,-1e9,-1e9]; const vs = new Set();
    for (const t of ts) for (let k = 0; k < 3; k++) { vs.add(idx[t+k]); for (let a = 0; a < 3; a++) { const v = pos[idx[t+k]*3+a]; mn[a] = Math.min(mn[a], v); mx[a] = Math.max(mx[a], v); } }
    if (box.length && ![0,1,2].every(a => mn[a] >= box[a] - 0.01 && mx[a] <= box[a+3] + 0.01)) continue;
    console.log(p.getMaterial().getName().padEnd(22), 'tris', String(ts.length).padStart(3), 'v', String(vs.size).padStart(3), 'min', mn.map(v=>v.toFixed(3)).join(' '), ' max', mx.map(v=>v.toFixed(3)).join(' '));
  }
}
