import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(process.argv[2]);
const root = doc.getRoot();
let total = 0;
const walk = (n, d) => {
  const m = n.getMesh(); let tris = 0;
  if (m) for (const p of m.listPrimitives()) { const idx = p.getIndices(); tris += (idx ? idx.getCount() : p.getAttribute('POSITION').getCount()) / 3; }
  total += tris;
  const mats = m ? m.listPrimitives().map(p => p.getMaterial()?.getName()).join('|') : '';
  console.log(' '.repeat(d*2) + n.getName(), 't=' + n.getTranslation().map(v=>v.toFixed(2)).join(','), tris ? 'tris=' + tris : '', mats);
  n.listChildren().forEach(c => walk(c, d + 1));
};
root.listScenes()[0].listChildren().forEach(n => walk(n, 0));
console.log('TOTAL tris', total);
for (const m of root.listMaterials()) console.log('MAT', m.getName(), m.getBaseColorTexture()?.getName() ?? '', JSON.stringify(m.getBaseColorFactor().map(v=>+v.toFixed(2))), 'ext:', m.listExtensions().map(e=>e.extensionName).join(','));
for (const t of root.listTextures()) console.log('TEX', t.getName(), t.getMimeType(), t.getSize()?.join('x'), (t.getImage()?.byteLength/1024|0)+'KB');
