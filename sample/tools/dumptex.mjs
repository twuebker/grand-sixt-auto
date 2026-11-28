import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import fs from 'fs';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(process.argv[2]);
fs.mkdirSync('textures', { recursive: true });
const root = doc.getRoot();
root.listTextures().forEach((t, i) => {
  const users = [];
  for (const m of root.listMaterials()) {
    for (const [slot, tex] of [['base', m.getBaseColorTexture()], ['normal', m.getNormalTexture()], ['mr', m.getMetallicRoughnessTexture()], ['emis', m.getEmissiveTexture()], ['occ', m.getOcclusionTexture()]]) if (tex === t) users.push(m.getName() + ':' + slot);
    for (const e of m.listExtensions()) for (const k of ['getClearcoatTexture','getClearcoatNormalTexture','getClearcoatRoughnessTexture','getTransmissionTexture','getIridescenceTexture']) if (e[k] && e[k]() === t) users.push(m.getName()+':'+k);
  }
  fs.writeFileSync(`textures/${i}.png`, t.getImage());
  console.log(i, t.getSize().join('x'), users.join(', '));
});
