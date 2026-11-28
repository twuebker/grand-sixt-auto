// overall bbox + tris + materials of every kit piece
import { NodeIO } from '@gltf-transform/core';
import fs from 'fs'; import path from 'path';
const dir = '../assets-src/buildings/megakit/Exports/glTF (Godot)';
const io = new NodeIO();
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.gltf') && !/^(Building_|Street_|Decal_|Sidewalk_)/.test(f))) {
  const doc = await io.read(path.join(dir, f));
  const mn = [1e9,1e9,1e9], mx = [-1e9,-1e9,-1e9]; let t = 0; const m = [];
  for (const p of doc.getRoot().listMeshes().flatMap(m => m.listPrimitives())) {
    const a = p.getAttribute('POSITION'); const lo = a.getMin([]), hi = a.getMax([]);
    for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], lo[k]); mx[k] = Math.max(mx[k], hi[k]); }
    t += p.getIndices().getCount() / 3; m.push(p.getMaterial()?.getName().replace('MI_', ''));
  }
  console.log(f.replace('.gltf','').padEnd(34), String(t).padStart(5), 'min', mn.map(v=>v.toFixed(2)).join(' ').padEnd(18), 'size', mx.map((v,k)=>(v-mn[k]).toFixed(2)).join(' × ').padEnd(20), m.join(','));
}
