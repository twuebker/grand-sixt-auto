import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RAPIER } from '../core/physics';
import { quality } from '../core/config';
import { gltfLoader } from '../core/assets';
import { toFloat32 } from '../car/merge';
import { fetchCarFile, type CarFile } from '../car/carFile';
import { LOGO, liveryEnabled, logoMesh, sideLogoGeometry } from './livery';
import { LINEUP, liveryOf, type FleetLook } from './fleet';
import { buildSixtSign } from './sixtSign';

/**
 * The rental fleet on display at the Sixt lot (the start screen): every car of LINEUP (src/product/fleet.ts), from its
 * car file and 3D model, parked still with the Sixt logo on both sides, and the big Sixt sign behind the row.
 * Everything is batched: one draw per material over all vehicles, one per logo colour.
 */
export const SHOWROOM_BAYS = LINEUP.length;

const ASSETS = import.meta.env.BASE_URL + 'assets/';

/** A fanned-out row: vehicle i stands at x = (i − (n − 1) / 2) · spacing, its centre `depth`/2 behind the front edge
 *  (z = front) along its own axis. Vehicles left of the middle turn their noses outward (−X) by `angle`, so their left
 *  sides face the viewer at +Z; those right of it turn the other way and show their right sides. Both sides carry the
 *  logo. The middle one turns like the left half. */
export interface ShowroomRow { front: number; spacing: number; depth: number; angle: number }

/** One car on display: what it is, and where it stands. */
export interface DisplayCar {
  look: FleetLook;
  file: CarFile;
  /** footprint centre, heading (rad about Y) and half size (x: width, z: length) */
  position: THREE.Vector3;
  yaw: number;
  half: THREE.Vector3;
}

export interface Showroom {
  cars: DisplayCar[];
  /** the display car whose footprint is within `reach` metres of `p`, nearest first */
  nearest(p: THREE.Vector3, reach?: number): DisplayCar | null;
}

/** Loads the fleet and the sign and adds them to the scene (compiled first, so they appear without a hitch). */
export async function buildShowroom(
  scene: THREE.Scene, world: RAPIER.World, renderer: THREE.WebGLRenderer, camera: THREE.Camera,
  row: ShowroomRow,
): Promise<Showroom> {
  const loader = gltfLoader();
  const files = await Promise.all(LINEUP.map((l) => fetchCarFile(l.car)));
  const [gltfs, sign] = await Promise.all([
    Promise.all(LINEUP.map((l, i) => loader.loadAsync(ASSETS + (l.display ?? files[i].model?.hi ?? '')))),
    buildSixtSign(world, { x: 0, z: row.front - row.depth - 10, width: 26 }),
  ]);
  const group = new THREE.Group();
  group.name = 'Showroom';
  group.add(sign);

  const fixed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const buckets = new Map<string, { material: THREE.Material; geos: THREE.BufferGeometry[] }>();
  const logos: Record<keyof typeof LOGO, THREE.BufferGeometry[]> = { white: [], black: [] };
  const cars: DisplayCar[] = [];
  LINEUP.forEach((look, i) => {
    const x = (i - (LINEUP.length - 1) / 2) * row.spacing, yaw = x > 0 ? row.angle : -row.angle;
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
      body.push(p.index ? p.toNonIndexed() : p);
    });
    const merged = mergeGeometries(body)!;
    merged.computeBoundingBox();
    const bb = merged.boundingBox!, half = bb.getSize(new THREE.Vector3()).multiplyScalar(0.5), c = bb.getCenter(new THREE.Vector3()).applyMatrix4(place);
    world.createCollider(RAPIER.ColliderDesc.cuboid(half.x - 0.05, half.y, half.z - 0.05).setTranslation(c.x, c.y, c.z)
      .setRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)), fixed);
    cars.push({ look, file: files[i], position: new THREE.Vector3(c.x, 0, c.z), yaw, half });
    if (liveryEnabled) {
      const l = liveryOf(look, half.x);
      const logo = sideLogoGeometry(merged, l.center, l.width, l.aspect, l.depth);
      if (logo) logos[look.logo].push(logo.applyMatrix4(place));
      else console.warn('showroom: no surface for the logo on', look.car);
    }
  });

  const shadows = quality.tier !== 'low';
  for (const { material, geos } of buckets.values()) {
    const mesh = new THREE.Mesh(mergeGeometries(geos)!, material);
    mesh.castShadow = shadows && !material.transparent;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  for (const k of Object.keys(logos) as (keyof typeof LOGO)[]) {
    if (logos[k].length) group.add(logoMesh(mergeGeometries(logos[k])!, LOGO[k].texture));
  }
  await renderer.compileAsync(group, camera, scene);
  scene.add(group);

  const local = new THREE.Vector3();
  return {
    cars,
    nearest(p, reach = 2.8) {
      let best: DisplayCar | null = null, bestD = reach;
      for (const car of cars) {
        // distance from p to the car's footprint rectangle
        local.copy(p).sub(car.position).applyAxisAngle(new THREE.Vector3(0, 1, 0), -car.yaw);
        const d = Math.hypot(Math.max(Math.abs(local.x) - car.half.x, 0), Math.max(Math.abs(local.z) - car.half.z, 0));
        if (d < bestD) { bestD = d; best = car; }
      }
      return best;
    },
  };
}
