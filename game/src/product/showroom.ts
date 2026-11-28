import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RAPIER } from '../core/physics';
import { quality } from '../core/config';
import { gltfLoader } from '../core/assets';
import { toFloat32 } from '../car/merge';
import { fetchCarFile, type CarFile } from '../car/carFile';
import { LOGO, frontLogoGeometry, liveryEnabled, logoMesh, sideLogoGeometry } from './livery';
import { LINEUP, liveryOf, logoFor, paintKeysOf, type FleetLook } from './fleet';
import { buildSixtSign } from './sixtSign';
import { repaintTexture, repaintVertices } from './paint';

/**
 * The rental fleet on display at the Sixt lot: every car of LINEUP (src/product/fleet.ts), from its car file and 3D
 * model, parked still with the Sixt logo on both sides, and the big Sixt sign. Where each car stands is the lot's
 * choice (`arrange`, given each car's size). Everything is batched: one draw per material over all vehicles, one
 * per logo colour; a car can still be repainted on its own (`paint`).
 */
export const SHOWROOM_BAYS = LINEUP.length;

const ASSETS = import.meta.env.BASE_URL + 'assets/';

/** Where a car stands: footprint centre, heading (rad about Y), and its place in the browsing order (← →). */
export interface Placement { x: number; z: number; yaw: number; order: number }
/** The lot's layout: a placement for every car, given their ids and half sizes (x: width, z: length). */
export type Arrange = (cars: { id: string; half: THREE.Vector3 }[]) => Placement[];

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
  /** in browsing order */
  cars: DisplayCar[];
  /** the display car whose footprint is within `reach` metres of `p`, nearest first */
  nearest(p: THREE.Vector3, reach?: number): DisplayCar | null;
  /** repaint a car (`hex` null: its own colour); only cars with a `paintKey` */
  paint(carId: string, hex: string | null): void;
}

/** Loads the fleet and the sign and adds them to the scene (compiled first, so they appear without a hitch). */
export async function buildShowroom(
  scene: THREE.Scene, world: RAPIER.World, renderer: THREE.WebGLRenderer, camera: THREE.Camera,
  arrange: Arrange, sign: () => { x: number; z: number; width: number },
): Promise<Showroom> {
  const loader = gltfLoader();
  const files = await Promise.all(LINEUP.map((l) => fetchCarFile(l.car)));
  const gltfs = await Promise.all(LINEUP.map((l, i) => loader.loadAsync(ASSETS + (l.display ?? files[i].model?.hi ?? ''))));
  const group = new THREE.Group();
  group.name = 'Showroom';

  // each car in its own frame first: its parts, and its size
  const local = LINEUP.map((look, i) => {
    const root = gltfs[i].scene;
    root.updateMatrixWorld(true);
    const parts: { mat: THREE.Material; geo: THREE.BufferGeometry }[] = [], body: THREE.BufferGeometry[] = [];
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const g = toFloat32(mesh.geometry).applyMatrix4(mesh.matrixWorld); // dequantised, in the vehicle's frame
      parts.push({ mat: mesh.material as THREE.Material, geo: g });
      const p = new THREE.BufferGeometry();
      p.setAttribute('position', g.getAttribute('position')); p.setAttribute('normal', g.getAttribute('normal')); p.setIndex(g.getIndex());
      body.push(p.index ? p.toNonIndexed() : p);
    });
    const merged = mergeGeometries(body)!;
    merged.computeBoundingBox();
    const bb = merged.boundingBox!;
    return { look, parts, merged, half: bb.getSize(new THREE.Vector3()).multiplyScalar(0.5), centre: bb.getCenter(new THREE.Vector3()) };
  });
  const places = arrange(local.map((l) => ({ id: l.look.car, half: l.half })));
  group.add(await buildSixtSign(world, sign())); // where the layout leaves room for it

  const fixed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const buckets = new Map<string, { material: THREE.Material; geos: THREE.BufferGeometry[]; owners: number[] }>();
  // every car's logo goes into both colours' meshes; the one not showing is folded away (setLogo below)
  const logos: Record<keyof typeof LOGO, { geos: THREE.BufferGeometry[]; owners: number[] }> = { white: { geos: [], owners: [] }, black: { geos: [], owners: [] } };
  const cars: (DisplayCar & { order: number })[] = [];
  local.forEach(({ look, parts, merged, half, centre }, i) => {
    const pl = places[i];
    // the footprint centre goes to the placement (the model's origin may sit off its middle)
    const rot = new THREE.Matrix4().makeRotationY(pl.yaw);
    const off = centre.clone().setY(0).applyMatrix4(rot);
    const place = rot.clone().setPosition(pl.x - off.x, 0, pl.z - off.z);
    for (const { mat, geo } of parts) {
      const b = buckets.get(mat.name) ?? buckets.set(mat.name, { material: mat, geos: [], owners: [] }).get(mat.name)!;
      b.geos.push(geo.clone().applyMatrix4(place));
      b.owners.push(i);
    }
    const c = centre.clone().applyMatrix4(place);
    world.createCollider(RAPIER.ColliderDesc.cuboid(half.x - 0.05, half.y, half.z - 0.05).setTranslation(c.x, c.y, c.z)
      .setRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), pl.yaw)), fixed);
    cars.push({ look, file: files[i], position: new THREE.Vector3(c.x, 0, c.z), yaw: pl.yaw, half, order: pl.order });
    if (liveryEnabled) {
      const l = liveryOf(look, half.x);
      const logo = look.front ? frontLogoGeometry(merged, [0, look.y, look.z], l.width, l.aspect, l.depth) : sideLogoGeometry(merged, l.center, l.width, l.aspect, l.depth);
      if (logo) { logo.applyMatrix4(place); for (const k of ['white', 'black'] as const) { logos[k].geos.push(logo.clone()); logos[k].owners.push(i); } }
      else console.warn('showroom: no surface for the logo on', look.car);
    }
  });

  // one mesh per material; remember which vertices belong to which car (for repainting one car)
  const shadows = quality.tier !== 'low';
  const ranges: { geo: THREE.BufferGeometry; mat: THREE.Material; car: number; start: number; count: number }[] = [];
  for (const { material, geos, owners } of buckets.values()) {
    const geo = mergeGeometries(geos)!;
    let start = 0;
    geos.forEach((g, k) => { const n = g.getAttribute('position').count; ranges.push({ geo, mat: material, car: owners[k], start, count: n }); start += n; });
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = shadows && !material.transparent;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  const logoRanges: { colour: keyof typeof LOGO; geo: THREE.BufferGeometry; car: number; start: number; count: number }[] = [];
  for (const k of Object.keys(logos) as (keyof typeof LOGO)[]) {
    if (!logos[k].geos.length) continue;
    const geo = mergeGeometries(logos[k].geos)!;
    geo.userData.orig = Float32Array.from(geo.getAttribute('position').array as Float32Array);
    let start = 0;
    logos[k].geos.forEach((g, n) => { const c = g.getAttribute('position').count; logoRanges.push({ colour: k, geo, car: logos[k].owners[n], start, count: c }); start += c; });
    group.add(logoMesh(geo, LOGO[k].texture));
  }
  /** show car i's logo in `colour`: its range in the other colour's mesh collapses to a point */
  const setLogo = (i: number, colour: keyof typeof LOGO) => {
    for (const r of logoRanges) {
      if (r.car !== i) continue;
      const p = r.geo.getAttribute('position') as THREE.BufferAttribute, a = p.array as Float32Array, o = r.geo.userData.orig as Float32Array;
      for (let v = r.start; v < r.start + r.count; v++) for (let c = 0; c < 3; c++) a[v * 3 + c] = r.colour === colour ? o[v * 3 + c] : o[r.start * 3 + c];
      p.needsUpdate = true;
    }
  };
  LINEUP.forEach((look, i) => setLogo(i, look.logo));
  await renderer.compileAsync(group, camera, scene);
  scene.add(group);

  cars.sort((a, b) => a.order - b.order);
  const tmp = new THREE.Vector3();
  return {
    cars,
    nearest(p, reach = 2.8) {
      let best: DisplayCar | null = null, bestD = reach;
      for (const car of cars) {
        // distance from p to the car's footprint rectangle
        tmp.copy(p).sub(car.position).applyAxisAngle(new THREE.Vector3(0, 1, 0), -car.yaw);
        const d = Math.hypot(Math.max(Math.abs(tmp.x) - car.half.x, 0), Math.max(Math.abs(tmp.z) - car.half.z, 0));
        if (d < bestD) { bestD = d; best = car; }
      }
      return best;
    },
    paint(carId, hex) {
      const i = LINEUP.findIndex((l) => l.car === carId), look = LINEUP[i];
      if (i < 0 || !look.paintKey) return;
      setLogo(i, hex ? logoFor(hex) : look.logo); // black letters on light paint, white on dark
      for (const r of ranges) {
        if (r.car !== i) continue;
        if (look.paintTexture) { if ((r.mat as THREE.MeshStandardMaterial).map) repaintTexture(r.mat as THREE.MeshStandardMaterial, look.paintKey, hex); }
        else for (const key of paintKeysOf(look)) repaintVertices(r.geo, key, hex, r.start, r.count, look.paintBelow, look.paintFlatBelow);
      }
    },
  };
}
