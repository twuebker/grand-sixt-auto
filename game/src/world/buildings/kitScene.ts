import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Dev-only access to the raw MegaKit (assets-src/buildings/megakit, not committed): loads kit pieces and the
 * artist-made example buildings as glTF, and builds a building from a piece list (the format of
 * data/buildings/examples/<name>.json). Used by /buildings.html (Originals / Reconstructions) and by
 * tools/buildings/recover/compare.ts. Needs the dev server: vite.config.ts serves the kit and data/buildings/ under
 * /__repo/ (dev only).
 */

/** One placed kit piece. world = position + Ry(rotationY) · Mx · diag(scale) · stretchY(local). */
export interface PiecePlacement {
  piece: string;
  position: [number, number, number];
  rotationY: number;
  mirror: boolean;
  scale?: [number, number, number];
  /** y ≤ from[0] stays, y ≥ from[1] moves by `by`, linear in between (the artist moving a piece's top edge) */
  stretch?: { from: [number, number]; by: number };
  /** kit material name → material used instead (e.g. MI_FakeInterior → MI_FakeInterior_3) */
  materials?: Record<string, string>;
}

/** where the dev server serves the raw kit and the recovered/generated building data */
export const KIT_URL = '/__repo/assets-src/buildings/megakit';
export const DATA_URL = '/__repo/data/buildings';

export class KitLoader {
  private cache = new Map<string, Promise<THREE.Group>>();
  private loader: GLTFLoader;
  /** every kit material by name (first one loaded wins), so all buildings share them */
  readonly materials = new Map<string, THREE.Material>();

  constructor(private kit = KIT_URL) {
    const manager = new THREE.LoadingManager();
    // the glTFs reference their textures by bare file name; they live in Textures/
    manager.setURLModifier((url) => (url.endsWith('.png') ? `${this.kit}/Textures/${url.split('/').pop()}` : url));
    this.loader = new GLTFLoader(manager);
  }

  /** a kit glTF (piece or example building); COLOR_0/1 are wear masks for the kit's own shader, not colours */
  load(name: string): Promise<THREE.Group> {
    let p = this.cache.get(name);
    if (!p) {
      p = this.loader.loadAsync(encodeURI(`${this.kit}/Exports/glTF (Godot)/${name}.gltf`)).then((g) => {
        g.scene.traverse((o) => {
          if (!(o instanceof THREE.Mesh)) return;
          const m = o.material as THREE.MeshStandardMaterial;
          const shared = this.materials.get(m.name);
          if (shared) o.material = shared;
          else { m.vertexColors = false; this.materials.set(m.name, m); }
          o.castShadow = o.receiveShadow = true;
        });
        return g.scene;
      });
      this.cache.set(name, p);
    }
    return p;
  }

  /** Build a building from placed pieces: one mesh per piece primitive, or with `merge` one mesh per material. */
  async build(placements: PiecePlacement[], merge = false): Promise<THREE.Group> {
    await Promise.all([...new Set(placements.map((p) => p.piece))].map((n) => this.load(n)));
    const out = new THREE.Group();
    for (const p of placements) {
      const src = await this.load(p.piece);
      src.updateMatrixWorld(true);
      const m = new THREE.Matrix4().makeTranslation(...p.position)
        .multiply(new THREE.Matrix4().makeRotationY((p.rotationY * Math.PI) / 180))
        .multiply(new THREE.Matrix4().makeScale(p.mirror ? -1 : 1, 1, 1))
        .multiply(new THREE.Matrix4().makeScale(...(p.scale ?? [1, 1, 1])));
      src.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        const g = (o.geometry as THREE.BufferGeometry).clone().applyMatrix4(o.matrixWorld); // piece space
        if (p.stretch) stretchY(g, p.stretch.from[0], p.stretch.from[1], p.stretch.by);
        g.applyMatrix4(m);
        const own = (o.material as THREE.Material).name;
        const mat = this.materials.get(p.materials?.[own] ?? own) ?? (o.material as THREE.Material);
        const mesh = new THREE.Mesh(g, mat);
        mesh.castShadow = mesh.receiveShadow = true;
        out.add(mesh);
      });
    }
    return merge ? mergeByMaterial(out) : out;
  }
}

/** Move vertices above `b` by `by`, keep those below `a`, interpolate in between. */
export function stretchY(g: THREE.BufferGeometry, a: number, b: number, by: number) {
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    pos.setY(i, y <= a ? y : y >= b ? y + by : y + ((y - a) / (b - a || 1)) * by);
  }
  pos.needsUpdate = true;
  g.computeBoundingBox();
  g.computeBoundingSphere();
}

/** Merge a group's meshes per material (position, normal, uv only: all the kit materials sample). */
export function mergeByMaterial(group: THREE.Group): THREE.Group {
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  group.updateMatrixWorld(true);
  group.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const src = (o.geometry as THREE.BufferGeometry).clone().applyMatrix4(o.matrixWorld);
    const g = new THREE.BufferGeometry();
    for (const a of ['position', 'normal', 'uv']) if (src.attributes[a]) g.setAttribute(a, src.attributes[a]);
    g.setIndex(src.index);
    const ng = g.index ? g.toNonIndexed() : g; // indices differ per piece: merge non-indexed, simple and robust
    (byMat.get(o.material as THREE.Material) ?? byMat.set(o.material as THREE.Material, []).get(o.material as THREE.Material)!).push(ng);
  });
  const out = new THREE.Group();
  for (const [mat, gs] of byMat) {
    const merged = mergeGeometries(gs.filter((g) => g.attributes.uv), false);
    if (!merged) continue;
    const m = new THREE.Mesh(merged, mat);
    m.castShadow = m.receiveShadow = true;
    out.add(m);
  }
  return out;
}
