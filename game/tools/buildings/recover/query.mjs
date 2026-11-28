// which kit pieces contain parts with a given triangle count and size? node query.mjs tris sx sy sz
import { NodeIO } from '@gltf-transform/core';
import fs from 'fs'; import path from 'path';
const dir = '../assets-src/buildings/megakit/Exports/glTF (Godot)';
const [tris, ...sz] = process.argv.slice(2).map(Number);
const io = new NodeIO();
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.gltf') && !/^(Building_|Street_|Decal_|Sidewalk_)/.test(f))) {
  const doc = await io.read(path.join(dir, f));
  for (const p of doc.getRoot().listMeshes().flatMap(m => m.listPrimitives())) {
    const pos = p.getAttribute('POSITION').getArray(), idx = p.getIndices().getArray();
    const par = new Int32Array(pos.length/3).map((_, i) => i);
    const find = a => { while (par[a] !== a) a = par[a] = par[par[a]]; return a; };
    for (let t = 0; t < idx.length; t += 3) { par[find(idx[t+1])] = find(idx[t]); par[find(idx[t+2])] = find(idx[t]); }
    const g = new Map();
    for (let t = 0; t < idx.length; t += 3) { const r = find(idx[t]); (g.get(r) ?? g.set(r, []).get(r)).push(t); }
    for (const ts of g.values()) {
      if (ts.length !== tris) continue;
      const mn = [1e9,1e9,1e9], mx = [-1e9,-1e9,-1e9];
      for (const t of ts) for (let k = 0; k < 3; k++) for (let a = 0; a < 3; a++) { const v = pos[idx[t+k]*3+a]; mn[a] = Math.min(mn[a], v); mx[a] = Math.max(mx[a], v); }
      const s = mx.map((v, a) => v - mn[a]);
      const ok = (a, b) => Math.abs(a - b) < 0.015;
      if (ok(s[1], sz[1]) && ((ok(s[0], sz[0]) && ok(s[2], sz[2])) || (ok(s[0], sz[2]) && ok(s[2], sz[0])))) console.log(f, p.getMaterial()?.getName(), mn.map(v=>v.toFixed(2)).join(' '), s.map(v=>v.toFixed(2)).join(' '));
    }
  }
}
