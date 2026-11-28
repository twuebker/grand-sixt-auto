// usage: node tools/build-prop.mjs <in.glb> <out.glb> <ratio> [error]
// Optimises a street prop: simplifies the mesh to <ratio> of its triangles, then meshopt compression.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRMaterialsVariants } from '@gltf-transform/extensions';
import { dedup, prune, weld, simplify, textureCompress, meshopt, flatten, join, getBounds } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';
await MeshoptSimplifier.ready; await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const [,, src, out, ratio] = process.argv;
const doc = await io.read(src);
doc.createExtension(KHRMaterialsVariants).dispose();
await doc.transform(prune(), dedup(), flatten(), join({ keepNamed: false }), weld({}),
  simplify({ simplifier: MeshoptSimplifier, ratio: +ratio, error: +(process.argv[5] ?? 0.004) }), prune(),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [256, 256], quality: 80 }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write(out, doc);
let tris = 0, prims = 0; for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) { prims++; tris += p.getIndices().getCount() / 3; }
console.log(out, 'tris', tris, 'prims', prims, 'mats', doc.getRoot().listMaterials().map(m=>m.getName()).join(','), JSON.stringify(getBounds(doc.getRoot().listScenes()[0])));
