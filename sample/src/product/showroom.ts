import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RAPIER } from '../core/physics';
import { quality } from '../core/config';
import { gltfLoader } from '../core/assets';
import { toFloat32 } from '../car/merge';
import { LOGO, liveryEnabled, logoMesh, sideLogoGeometry } from './livery';
import { buildSixtSign } from './sixtSign';

/**
 * The rental fleet on display at the Sixt lot (`?scene=lot`): static cars and vans (built by tools/build-fleet.mjs,
 * see CREDITS.md), each with the Sixt logo on both sides (black letters on light paint, white on dark), and the big
 * Sixt sign behind the row. Everything is batched: one draw per material over all vehicles, one per logo colour.
 */
interface Display {
  id: string;
  logo: keyof typeof LOGO;
  /** logo centre on the left side: height above the ground and position along the vehicle (+ = toward the front), m */
  y: number;
  z: number;
  /** logo width, m */
  width: number;
}

// display order, left to right as seen from the front. Trucks and vans: a big logo on the cargo side (like the real
// Sixt vans); cars: on the doors.
const DISPLAY: Display[] = [
  { id: 'box_truck', logo: 'black', y: 1.72, z: -1.25, width: 3.2 },
  { id: 'panel_van', logo: 'black', y: 1.55, z: -1.0, width: 1.95 },
  { id: 'pickup_steel', logo: 'black', y: 0.92, z: 0.55, width: 1.1 },
  { id: 'suv_blue', logo: 'white', y: 0.9, z: 0.2, width: 1.1 },
  { id: 'concept_black', logo: 'white', y: 0.6, z: 0.35, width: 1.05 },
  { id: 'supercar_red', logo: 'white', y: 0.55, z: 0.25, width: 0.95 },
  { id: 'sports_orange', logo: 'white', y: 0.6, z: 0.25, width: 1.0 },
  { id: 'gt_white', logo: 'black', y: 0.62, z: 0.3, width: 1.0 },
  { id: 'pickup_green', logo: 'white', y: 0.8, z: 0.4, width: 1.0 },
];
export const SHOWROOM_BAYS = DISPLAY.length;

const BASE = import.meta.env.BASE_URL + 'assets/';

/** A fanned-out row: vehicle i stands at x = (i − (n − 1) / 2) · spacing, its centre `depth`/2 behind the front edge
 *  (z = front) along its own axis. Vehicles left of the middle turn their noses outward (−X) by `angle`, so their left
 *  sides face the viewer at +Z; those right of it turn the other way and show their right sides. Both sides carry the
 *  logo. The middle one turns like the left half. */
export interface ShowroomRow { front: number; spacing: number; depth: number; angle: number }

/** Loads the fleet and the sign and adds them to the scene (compiled first, so they appear without a hitch). */
export async function buildShowroom(
  scene: THREE.Scene, world: RAPIER.World, renderer: THREE.WebGLRenderer, camera: THREE.Camera,
  row: ShowroomRow,
): Promise<void> {
  const loader = gltfLoader();
  const [gltfs, sign] = await Promise.all([
    Promise.all(DISPLAY.map((d) => loader.loadAsync(BASE + `fleet/${d.id}.glb`))),
    buildSixtSign(world, { x: 0, z: row.front - row.depth - 10, width: 26 }),
  ]);
  const group = new THREE.Group();
  group.name = 'Showroom';
  group.add(sign);

  const fixed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const buckets = new Map<string, { material: THREE.Material; geos: THREE.BufferGeometry[] }>();
  const logos: Record<keyof typeof LOGO, THREE.BufferGeometry[]> = { white: [], black: [] };
  DISPLAY.forEach((d, i) => {
    const x = (i - (DISPLAY.length - 1) / 2) * row.spacing, yaw = x > 0 ? row.angle : -row.angle;
    const place = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, 0, row.front - Math.cos(row.angle) * row.depth / 2);
    const root = gltfs[i].scene;
    root.updateMatrixWorld(true);
    const body: THREE.BufferGeometry[] = [];
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const g = toFloat32(mesh.geometry).applyMatrix4(mesh.matrixWorld); // dequantised, in the vehicle's frame
      const mat = mesh.material as THREE.Material;
      const b = buckets.get(mat.name) ?? buckets.set(mat.name, { material: mat, geos: [] }).get(mat.name)!;
      b.geos.push(g.clone().applyMatrix4(place));
      const p = new THREE.BufferGeometry();
      p.setAttribute('position', g.getAttribute('position')); p.setAttribute('normal', g.getAttribute('normal')); p.setIndex(g.getIndex());
      body.push(p);
    });
    const merged = mergeGeometries(body)!;
    merged.computeBoundingBox();
    const bb = merged.boundingBox!, half = bb.getSize(new THREE.Vector3()).multiplyScalar(0.5), c = bb.getCenter(new THREE.Vector3()).applyMatrix4(place);
    world.createCollider(RAPIER.ColliderDesc.cuboid(half.x - 0.05, half.y, half.z - 0.05).setTranslation(c.x, c.y, c.z)
      .setRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)), fixed);
    if (liveryEnabled) {
      // the projector sits just inside the widest point (mirrors) and reaches across the side panel
      const logo = sideLogoGeometry(merged, [half.x - 0.3, d.y, d.z], d.width, LOGO[d.logo].aspect, 1.0);
      if (logo) logos[d.logo].push(logo.applyMatrix4(place));
      else console.warn('showroom: no surface for the logo on', d.id);
    }
  });

  const shadows = quality.tier !== 'low';
  for (const { material, geos } of buckets.values()) {
    const mesh = new THREE.Mesh(mergeGeometries(geos)!, material);
    mesh.castShadow = shadows;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  for (const k of Object.keys(logos) as (keyof typeof LOGO)[]) {
    if (logos[k].length) group.add(logoMesh(mergeGeometries(logos[k])!, LOGO[k].texture));
  }
  await renderer.compileAsync(group, camera, scene);
  scene.add(group);
}
