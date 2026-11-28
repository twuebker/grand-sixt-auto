// usage: node tools/build-ped.mjs <in.glb> <out.glb>
// Optimises a pedestrian/character model for the web: dedupe, weld, resample animations, meshopt compression.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, dedup, resample, meshopt, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
await MeshoptEncoder.ready; await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const [,, src, out] = process.argv;
const doc = await io.read(src);
for (const a of doc.getRoot().listAnimations()) { const n = a.getName(); if (!/_(Walk|Idle)$/.test(n)) a.dispose(); else a.setName(n.endsWith('Walk') ? 'Walk' : 'Idle'); }
await doc.transform(prune(), dedup(), resample(), weld({}), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write(out, doc);
const r = doc.getRoot();
console.log(out, r.listAnimations().map(a => a.getName()), r.listMaterials().map(m => m.getName() + JSON.stringify(m.getBaseColorFactor().map(v => +v.toFixed(2)))).join(' '), r.listMeshes().length, 'meshes');
