import * as THREE from 'three';
import type { InstanceCuller } from '../instanceCuller';
import type { BuildingKit } from './buildingKit';

/** One building in the city: a type from the kit, where its footprint centre is, which way its front faces
 *  (yaw as everywhere: 0 = +Z) and how much it is stretched along its own width (sx) and depth (sz). */
export interface BuildingPlacement {
  type: string;
  x: number;
  z: number;
  yaw: number;
  sx: number;
  sz: number;
  /** street-accent colour (shop fronts, dark trim) */
  accent?: THREE.ColorRepresentation;
}

export interface BuildingSetOptions {
  /** the full 3D version is drawn up to this distance (needs a kit loaded with `hi`), the flat one beyond */
  hiDist: number;
  /** nothing is drawn beyond this */
  farDist: number;
  castShadow: boolean;
}

const ACCENTS = [0x1d2a24, 0x2b2f36, 0x3a2a22, 0x1f2b3a, 0x40201f, 0x222222];

/**
 * All buildings of a map: per building type one InstancedMesh of the flat version (one draw call for every building
 * of that type) and, with a 3D kit, one of the 3D version for the near ones. Both are culled per instance.
 */
export function addBuildings(root: THREE.Object3D, culler: InstanceCuller, kit: BuildingKit, placements: BuildingPlacement[], opts: BuildingSetOptions): void {
  const byType = new Map<string, BuildingPlacement[]>();
  for (const p of placements) {
    if (!kit.byId.has(p.type)) { console.warn(`buildings: unknown type ${p.type}`); continue; }
    (byType.get(p.type) ?? byType.set(p.type, []).get(p.type)!).push(p);
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), t = new THREE.Vector3(), c = new THREE.Color();
  const up = new THREE.Vector3(0, 1, 0);
  let k = 0;
  for (const [id, list] of byType) {
    const type = kit.byId.get(id)!;
    const make = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
      const mesh = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((p, i) => {
        mesh.setMatrixAt(i, m.compose(t.set(p.x, 0, p.z), q.setFromAxisAngle(up, p.yaw), s.set(p.sx, 1, p.sz)));
        mesh.setColorAt(i, c.set(p.accent ?? ACCENTS[(k + i) % ACCENTS.length]));
      });
      mesh.castShadow = opts.castShadow;
      mesh.receiveShadow = true;
      mesh.name = `buildings-${id}`;
      mesh.computeBoundingSphere();
      root.add(mesh);
      return mesh;
    };
    const near = type.hi && kit.hiMaterial ? opts.hiDist : 0;
    culler.register(make(type.flat, kit.flatMaterial), opts.farDist, near);
    if (near) culler.register(make(type.hi!, kit.hiMaterial!), near);
    k++;
  }
}

/** The colliders of placed buildings: one box per building (footprint × height). */
export function buildingBoxes(kit: BuildingKit, placements: BuildingPlacement[]): { cx: number; cz: number; hx: number; hz: number; h: number }[] {
  return placements.filter((p) => kit.byId.has(p.type)).map((p) => {
    const t = kit.byId.get(p.type)!;
    const turned = Math.abs(Math.sin(p.yaw)) > 0.5;
    const w = t.footprint[0] * p.sx, d = t.footprint[1] * p.sz;
    return { cx: p.x, cz: p.z, hx: (turned ? d : w) / 2, hz: (turned ? w : d) / 2, h: t.height };
  });
}
