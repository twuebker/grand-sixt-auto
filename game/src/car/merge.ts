import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Dequantize (meshopt / KHR_mesh_quantization) attributes to plain Float32 so geometries can be merged/transformed. */
export function toFloat32(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv', 'color', 'skinIndex', 'skinWeight']) {
    const a = src.getAttribute(name) as THREE.BufferAttribute | undefined;
    if (!a) continue;
    if (name === 'skinIndex') { g.setAttribute(name, a.clone()); continue; }
    const arr = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) arr[i * a.itemSize + k] = a.getComponent(i, k);
    g.setAttribute(name, new THREE.BufferAttribute(arr, a.itemSize));
  }
  if (src.index) g.setIndex(Array.from(src.index.array as ArrayLike<number>));
  return g;
}

/**
 * Bake every mesh below `root` (except subtrees for which `keep` returns true) into one geometry per
 * material, in `root`'s coordinate frame. Returns material → merged geometry.
 */
export function mergeByMaterial(
  root: THREE.Object3D,
  keep: (o: THREE.Object3D) => boolean,
  remap: (m: THREE.Material) => THREE.Material | null,
): Map<THREE.Material, THREE.BufferGeometry> {
  root.updateWorldMatrix(true, true);
  const inv = root.matrixWorld.clone().invert();
  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const visit = (o: THREE.Object3D) => {
    if (o !== root && keep(o)) return;
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const m = remap(mats[0]);
      if (m) {
        const g = toFloat32(mesh.geometry);
        g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld));
        if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
        if (!(m as THREE.MeshStandardMaterial).vertexColors) g.deleteAttribute('color'); // keep colours the material uses
        (buckets.get(m) ?? buckets.set(m, []).get(m)!).push(g.index ? g : g);
      }
    }
    o.children.forEach(visit);
  };
  visit(root);
  const out = new Map<THREE.Material, THREE.BufferGeometry>();
  for (const [m, list] of buckets) {
    const nonIdx = list.map((g) => (g.index ? g.toNonIndexed() : g));
    const merged = mergeGeometries(nonIdx);
    if (merged) out.set(m, merged);
  }
  return out;
}
