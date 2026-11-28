import * as THREE from 'three';
import { gltfLoader } from '../../core/assets';
import { flatMaterial, kitMaterial, loadLayerStrip } from './kitMaterial';

/**
 * The MegaKit building types, as built by tools/build-buildings.mjs into public/assets/world/buildings/.
 * Every type comes flat (quads with baked pictures, cheap) and, if asked for, as full 3D (`hi`, desktop only).
 * Geometry is in building space: footprint centred on the origin, ground at y = 0, front facing +Z.
 */
export interface BuildingType {
  id: string;
  /** x, z in metres */
  footprint: [number, number];
  height: number;
  flat: THREE.BufferGeometry;
  hi: THREE.BufferGeometry | null;
}

export interface BuildingKit {
  types: BuildingType[];
  byId: Map<string, BuildingType>;
  flatMaterial: THREE.MeshStandardMaterial;
  hiMaterial: THREE.MeshStandardMaterial | null;
}

interface Meta {
  slots: string[];
  layers: string[];
  flatLayers: string[];
  types: { id: string; footprint: [number, number]; height: number }[];
}

export interface KitOptions {
  /** also load the full 3D buildings (≈10 MB) */
  hi: boolean;
  normals: boolean;
}

const BASE = import.meta.env.BASE_URL + 'assets/world/buildings/';

/** Geometries of every node in a glb, by node name, in float32 with the node's transform applied (meshopt
 *  quantization keeps part of the scale on the node). */
async function geometries(url: string, extra: string): Promise<Map<string, THREE.BufferGeometry>> {
  const gltf = await gltfLoader().loadAsync(url);
  gltf.scene.updateMatrixWorld(true);
  const out = new Map<string, THREE.BufferGeometry>();
  gltf.scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const src = m.geometry, g = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'uv', extra]) {
      const a = src.getAttribute(name);
      if (!a) continue;
      const arr = new Float32Array(a.count * a.itemSize);
      for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) arr[i * a.itemSize + k] = a.getComponent(i, k);
      g.setAttribute(name, new THREE.BufferAttribute(arr, a.itemSize));
    }
    g.setIndex(src.index);
    g.applyMatrix4(m.matrixWorld);
    g.computeBoundingSphere();
    g.computeBoundingBox();
    out.set(m.name || o.parent?.name || '', g);
  });
  return out;
}

export async function loadBuildingKit(opts: KitOptions): Promise<BuildingKit> {
  const meta: Meta = await (await fetch(BASE + 'buildings.json')).json();
  const [flat, flatC, flatN, hi, kitC, kitN] = await Promise.all([
    geometries(BASE + 'buildings_flat.glb', '_layer'),
    loadLayerStrip(BASE + 'flat_c.webp', true),
    opts.normals ? loadLayerStrip(BASE + 'flat_n.webp', false) : Promise.resolve(null),
    opts.hi ? geometries(BASE + 'buildings.glb', '_slot') : Promise.resolve(null),
    opts.hi ? loadLayerStrip(BASE + 'kit_c_1k.webp', true) : Promise.resolve(null),
    opts.hi && opts.normals ? loadLayerStrip(BASE + 'kit_n_1k.webp', false) : Promise.resolve(null),
  ]);
  const types: BuildingType[] = meta.types.map((t) => ({ ...t, flat: flat.get(t.id)!, hi: hi?.get(t.id) ?? null }));
  return {
    types,
    byId: new Map(types.map((t) => [t.id, t])),
    flatMaterial: flatMaterial(flatC, flatN),
    hiMaterial: kitC ? kitMaterial({ color: kitC, normal: kitN, layers: meta.layers }, meta.slots) : null,
  };
}
