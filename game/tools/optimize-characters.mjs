// node tools/optimize-characters.mjs
// Second half of the character pipeline (run automatically by tools/convert_characters.py).
// Reads the Blender output in ../assets-src/build/ and writes game/public/assets/characters/:
//   <id>.glb       full mesh, 1024 px WebP textures   (desktop)
//   <id>_512.glb   full mesh,  512 px WebP textures   (phones, player close-up)
//   <id>_lod.glb   decimated,  512 px WebP textures   (distant pedestrians, phone crowd)
//   anims/<m|f>_<clip>.glb   skeleton + one clip, bone translation tracks removed (rotation only,
//                            plus the root node), so one clip fits every avatar of that sex
//   characters.json          avatar list (height, sex, player) and clip speeds in m/s
// Source: Microsoft Rocketbox (MIT), see CREDITS.md.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, textureCompress, dedup, prune, resample } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, '../../assets-src/build');
const out = path.resolve(here, '../public/assets/characters');
fs.mkdirSync(path.join(out, 'anims'), { recursive: true });

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
await MeshoptEncoder.ready;

/** Hair cards: cut-out alpha (no sorting problems, cheap on phones). Single-sided: the cards' back faces
 *  light wrongly and show as bright streaks across the hair. */
function fixMaterials(doc) {
  for (const m of doc.getRoot().listMaterials()) {
    m.setMetallicFactor(0).setRoughnessFactor(0.8);
    if (/_opacity$/i.test(m.getName())) m.setAlphaMode('MASK').setAlphaCutoff(0.3).setDoubleSided(false);
    else m.setAlphaMode('OPAQUE');
  }
}

async function avatar(file, outFile, size) {
  const doc = await io.read(path.join(src, file));
  fixMaterials(doc);
  await doc.transform(
    dedup(), prune(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [size, size], quality: size > 512 ? 82 : 78 }),
    meshopt({ encoder: MeshoptEncoder, level: 'high' }),
  );
  await io.write(path.join(out, outFile), doc);
}

async function clip(file) {
  const doc = await io.read(path.join(src, 'anims', file));
  const root = doc.getRoot();
  // keep translation only on the root (the biped's centre of mass): bone offsets differ per avatar
  for (const anim of root.listAnimations()) {
    for (const ch of anim.listChannels()) {
      const node = ch.getTargetNode();
      if (ch.getTargetPath() === 'translation' && node && node.getName() !== 'Bip01') {
        const s = ch.getSampler(); ch.dispose(); s.dispose();
      } else if (ch.getTargetPath() === 'scale') {
        const s = ch.getSampler(); ch.dispose(); s.dispose();
      }
    }
  }
  await doc.transform(resample(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
  await io.write(path.join(out, 'anims', file), doc);
}

const meta = JSON.parse(fs.readFileSync(path.join(src, 'characters.json'), 'utf8'));
for (const a of meta.avatars) {
  await avatar(`${a.id}.glb`, `${a.id}.glb`, 1024);
  await avatar(`${a.id}.glb`, `${a.id}_512.glb`, 512);
  await avatar(`${a.id}_lod.glb`, `${a.id}_lod.glb`, 512);
  console.log('avatar', a.id);
}
for (const f of fs.readdirSync(path.join(src, 'anims')).filter((f) => f.endsWith('.glb'))) await clip(f);
fs.writeFileSync(path.join(out, 'characters.json'), JSON.stringify(meta, null, 2) + '\n');

let total = 0;
for (const f of fs.readdirSync(out, { recursive: true })) {
  const p = path.join(out, f);
  if (fs.statSync(p).isFile()) total += fs.statSync(p).size;
}
console.log(`characters: ${(total / 1e6).toFixed(1)} MB total in ${path.relative(process.cwd(), out)}`);
