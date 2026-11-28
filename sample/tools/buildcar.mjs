import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRMaterialsVariants, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, prune, weld, simplify, textureCompress, meshopt, flatten, join, resample } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';

const [,, src, out, mode] = process.argv; // mode: hi | lo
await MeshoptSimplifier.ready; await MeshoptEncoder.ready; await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(src);
const root = doc.getRoot();

// 1. drop material variants (keep default Carmine set; paint colour is set at runtime)
doc.createExtension(KHRMaterialsVariants).dispose();

// 2. strip Khronos / 3D Commerce logos
const tex = root.listTextures();
const logoTex = new Set([tex[3], tex[10], tex[11]]);
for (const m of root.listMaterials()) {
  if (logoTex.has(m.getEmissiveTexture())) { m.setEmissiveTexture(null); m.setEmissiveFactor([0, 0, 0]); }
  if (logoTex.has(m.getBaseColorTexture())) { m.setBaseColorTexture(null); m.setBaseColorFactor(m.getName() === 'License' ? [0.95, 0.95, 0.95, 1] : [0.06, 0.06, 0.065, 1]); }
  if (logoTex.has(m.getNormalTexture())) m.setNormalTexture(null);
  if (m.getName() === '') m.setName('Trim');
}

// 3. remove hidden / tiny-value parts
const removeNames = mode === 'hi'
  ? [/^Engine$/, /^InteriorPedal/, /^BodyHoodInterior/, /^BodyHoodUnder$/, /BrakePad$/, /Wipers/]
  : [/^Engine$/, /^Interior/, /^BodyHood(Interior|Under)/, /Brake(Pad|Disc)$/, /Wipers/, /Gasket/, /Handle/, /^Axles$/, /^BodyUnderside$/, /^License/, /Rim$/];
for (const n of root.listNodes()) if (removeNames.some((r) => r.test(n.getName()))) {
  if (n.listChildren().length) n.setMesh(null); else n.dispose();
}

await doc.transform(dedup(), prune(), weld({}));
// 4. decimate
const ratio = mode === 'hi' ? 0.12 : 0.03;
const error = mode === 'hi' ? 0.0025 : 0.01;
await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio, error, lockBorder: false }), prune());
// 5. textures: 1k WebP (512 for lo)
const size = mode === 'hi' ? 1024 : 256;
await doc.transform(textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [size, size], quality: 82 }));
// 6. geometry compression
await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write(out, doc);
// report
let tris = 0;
for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) tris += (p.getIndices()?.getCount() ?? 0) / 3;
const per = [];
for (const n of root.listNodes()) { const m = n.getMesh(); if (!m) continue; let t = 0; for (const p of m.listPrimitives()) t += (p.getIndices()?.getCount() ?? 0) / 3; per.push([t, n.getName()]); }
per.sort((a, b) => b[0] - a[0]); console.log(per.slice(0, 12).map(([t, n]) => n + ':' + t).join('  '));
console.log(mode, 'tris', tris, 'materials', root.listMaterials().length, 'meshes', root.listMeshes().length);
