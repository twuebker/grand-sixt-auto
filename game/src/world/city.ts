import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RAPIER } from '../core/physics';
import { quality } from '../core/config';
import type { Assets, Furniture } from '../core/assets';
import {
  GRID, ROAD_W, BLOCK, SIDEWALK, CURB_H, HALF, CITY_EXTENT,
  roadCoord, allBlocks, mulberry32, streetFronts, type BlockRect, type StreetFront, type StreetLamp,
} from './layout';
import { worldUVMaterial, facadeMaterial } from './materials';
import { InstanceCuller } from './instanceCuller';
import { cityKit, dressKitCity, kitFronts, kitLamps, type KitPlaces } from './kitCity';
import { makeInstanced, trs, type InstanceSpec } from './instancing';

// muted, realistic building tints (multiplied into the facade textures)
const BUILDING_TINTS = [0xffffff, 0xf2e6d4, 0xe8d2bc, 0xd9e0e6, 0xcfd6c8, 0xf0dccb, 0xe0cfc0, 0xc9ccd1, 0xffe9cf, 0xd6c3b0];

/** Builds the static city (ground, roads, kerbs, sidewalks, buildings, lights, trees) + colliders. The furniture
 *  models stream in later: `addFurniture` places them (their colliders already exist). */
/** Where the city's buildings and street lamps are, for night lighting (sky/neon.ts). */
export interface CitySpots {
  /** the walls facing the streets and alleys (box buildings and the kit's), the skyline left out */
  fronts: StreetFront[];
  /** street lamps: their lenses, over the road */
  lamps: StreetLamp[];
}

export function buildCity(scene: THREE.Scene, world: RAPIER.World, assets: Assets): { culler: InstanceCuller; addFurniture: (f: Furniture) => void; spots: CitySpots } {
  const spots: CitySpots = { fronts: [], lamps: [] };
  const culler = new InstanceCuller();
  culler.shadowRadius = quality.shadowRange;
  const far = quality.fogFar + 20;
  // small street furniture only casts shadows on High; on Low/Medium its shadow-pass cost isn't worth it
  const smallShadows = quality.tier === 'high';
  const rnd = mulberry32(1337);
  const fixed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const box = (cx: number, cy: number, cz: number, hx: number, hy: number, hz: number) =>
    world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(cx, cy, cz).setFriction(0.8), fixed);
  const cyl = (cx: number, cy: number, cz: number, halfH: number, r: number) =>
    world.createCollider(RAPIER.ColliderDesc.cylinder(halfH, r).setTranslation(cx, cy, cz), fixed);

  const unitBox = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0); // origin at bottom: scale.y = height
  // the Downtown City Kit's buildings and street furniture (world/kitCity.ts), unless ?city=classic
  const kit = cityKit();
  const kitPlaces: KitPlaces = { lights: [], trees: [], benches: [], bins: [], hydrants: [] };

  const asphaltMat = worldUVMaterial({ c: assets.tex.asphalt_c, n: assets.tex.asphalt_n, orm: assets.tex.asphalt_orm }, 4.5, { macro: 0.35, normalScale: 0.8 });
  const concreteMat = worldUVMaterial({ c: assets.tex.sidewalk_c, n: assets.tex.sidewalk_n, orm: assets.tex.sidewalk_orm }, 3.0, { macro: 0.2 });

  // ---------- ground + asphalt ----------
  const grass = new THREE.Mesh(
    new THREE.PlaneGeometry(1400, 1400).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x5f7a45, roughness: 1 }),
  );
  grass.receiveShadow = true;
  scene.add(grass);
  // ground as 100 m tiles: one 1400 m box makes the character controller's shape casts imprecise,
  // so the walking capsule sank ~15 cm into the road and got stuck
  for (let x = -650; x <= 650; x += 100) for (let z = -650; z <= 650; z += 100) box(x, -1, z, 50, 1, 50);

  const asphalt = new THREE.Mesh(new THREE.PlaneGeometry(CITY_EXTENT * 2, CITY_EXTENT * 2).rotateX(-Math.PI / 2), asphaltMat);
  asphalt.position.y = 0.02;
  asphalt.receiveShadow = true;
  scene.add(asphalt);

  // ---------- sidewalks, kerbs, plazas, park ----------
  const walks: InstanceSpec[] = [];
  const kerbs: InstanceSpec[] = [];
  const parks: InstanceSpec[] = [];
  const KERB_W = 0.3;
  for (const b of allBlocks()) {
    const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
    walks.push({ matrix: trs(cx, 0, cz, BLOCK - KERB_W * 2, CURB_H, BLOCK - KERB_W * 2), color: 0xe6e3de });
    box(cx, CURB_H / 2, cz, BLOCK / 2, CURB_H / 2, BLOCK / 2);
    // granite-ish kerb stones framing the block
    kerbs.push({ matrix: trs(cx, 0, b.z0 + KERB_W / 2, BLOCK, CURB_H + 0.02, KERB_W), color: 0xbdbab5 });
    kerbs.push({ matrix: trs(cx, 0, b.z1 - KERB_W / 2, BLOCK, CURB_H + 0.02, KERB_W), color: 0xbdbab5 });
    kerbs.push({ matrix: trs(b.x0 + KERB_W / 2, 0, cz, KERB_W, CURB_H + 0.02, BLOCK - KERB_W * 2), color: 0xbdbab5 });
    kerbs.push({ matrix: trs(b.x1 - KERB_W / 2, 0, cz, KERB_W, CURB_H + 0.02, BLOCK - KERB_W * 2), color: 0xbdbab5 });
    const inner = BLOCK - SIDEWALK * 2;
    if (b.park) parks.push({ matrix: trs(cx, CURB_H, cz, inner, 0.08, inner) });
  }
  scene.add(makeInstanced(unitBox, concreteMat, [...walks, ...kerbs]));
  const parkMat = new THREE.MeshStandardMaterial({ color: 0x5b7f3e, roughness: 1 });
  scene.add(makeInstanced(unitBox, parkMat, parks));

  // ---------- lane markings, stop lines, crosswalks (one draw call) ----------
  const marks: InstanceSpec[] = [];
  const flat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const WHITE = 0xe9e9e4, YELLOW = 0xd9b23c;
  for (let i = 0; i <= GRID; i++) {
    const c = roadCoord(i);
    for (let j = 0; j < GRID; j++) {
      const a = roadCoord(j) + ROAD_W / 2, e = roadCoord(j + 1) - ROAD_W / 2;
      const mid = (a + e) / 2, len = e - a - 8;
      for (const off of [-0.14, 0.14]) {
        marks.push({ matrix: trs(mid, 0.03, c + off, len, 1, 0.11), color: YELLOW });
        marks.push({ matrix: trs(c + off, 0.03, mid, 0.11, 1, len), color: YELLOW });
      }
      // solid edge lines
      for (const side of [-ROAD_W / 2 + 0.5, ROAD_W / 2 - 0.5]) {
        marks.push({ matrix: trs(mid, 0.03, c + side, len, 1, 0.12), color: WHITE });
        marks.push({ matrix: trs(c + side, 0.03, mid, 0.12, 1, len), color: WHITE });
      }
      for (const [end, dir] of [[a + 1.6, 1], [e - 1.6, -1]] as const) {
        // zebra crossing
        for (let k = -ROAD_W / 2 + 0.9; k <= ROAD_W / 2 - 0.9; k += 1.0) {
          marks.push({ matrix: trs(end, 0.03, c + k, 2.6, 1, 0.5), color: WHITE });
          marks.push({ matrix: trs(c + k, 0.03, end, 0.5, 1, 2.6), color: WHITE });
        }
        // stop line on the incoming lane (right-hand traffic)
        const stop = end + dir * 2.0;
        marks.push({ matrix: trs(stop, 0.03, c - dir * 2.9, 0.35, 1, 5.4), color: WHITE });
        marks.push({ matrix: trs(c + dir * 2.9, 0.03, stop, 5.4, 1, 0.35), color: WHITE });
      }
    }
  }
  const markMat = new THREE.MeshStandardMaterial({ roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  scene.add(makeInstanced(flat, markMat, marks));

  // ---------- manhole covers ----------
  const holes: InstanceSpec[] = [];
  for (let i = 0; i <= GRID; i++) for (let j = 0; j < GRID; j++) {
    const along = roadCoord(j) + ROAD_W / 2 + 12 + rnd() * 30, off = (rnd() < 0.5 ? -1 : 1) * (1.6 + rnd() * 1.6);
    holes.push({ matrix: trs(along, 0.028, roadCoord(i) + off, 1, 1, 1, rnd() * 6) });
    holes.push({ matrix: trs(roadCoord(i) + off, 0.028, along, 1, 1, 1, rnd() * 6) });
  }
  const holeMat = new THREE.MeshStandardMaterial({ map: manholeTexture(), roughness: 0.55, metalness: 0.75, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  scene.add(makeInstanced(new THREE.CircleGeometry(0.42, 20).rotateX(-Math.PI / 2), holeMat, holes));

  // ---------- buildings (facade atlas, one draw call) ----------
  const buildings: InstanceSpec[] = [];
  const facadeIdx: number[] = [];
  const ledges: InstanceSpec[] = [];
  const addBuilding = (x0: number, x1: number, z0: number, z1: number, h: number, kind: number, collide = true) => {
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, w = x1 - x0, d = z1 - z0;
    const color = BUILDING_TINTS[Math.floor(rnd() * BUILDING_TINTS.length)];
    buildings.push({ matrix: trs(cx, 0, cz, w, h, d), color }); facadeIdx.push(kind);
    ledges.push({ matrix: trs(cx, h, cz, w + 0.3, 0.45, d + 0.3), color: 0x8a8884 });
    if (collide) { box(cx, h / 2, cz, w / 2, h / 2, d / 2); spots.fronts.push(...streetFronts(x0, x1, z0, z1, h, h)); }
    if (kind < 2 && h > 34 && rnd() < 0.6) {
      const h2 = h * (0.25 + rnd() * 0.35);
      buildings.push({ matrix: trs(cx, h, cz, w * 0.62, h2, d * 0.62), color }); facadeIdx.push(kind);
      ledges.push({ matrix: trs(cx, h + h2, cz, w * 0.62 + 0.3, 0.45, d * 0.62 + 0.3), color: 0x8a8884 });
    }
    if (rnd() < 0.6) ledges.push({ matrix: trs(cx + (rnd() - 0.5) * w * 0.4, h + 0.45, cz + (rnd() - 0.5) * d * 0.4, 2 + rnd() * 2, 1.3, 2 + rnd() * 2), color: 0xa9abad });
  };
  // with the city kit, the kit decides where the box buildings go (dressKitCity below)
  if (!kit) for (const b of allBlocks()) {
    if (b.park) continue;
    const ix0 = b.x0 + SIDEWALK + 0.4, ix1 = b.x1 - SIDEWALK - 0.4;
    const iz0 = b.z0 + SIDEWALK + 0.4, iz1 = b.z1 - SIDEWALK - 0.4;
    const cols = 2 + Math.floor(rnd() * 2), rows = 2 + Math.floor(rnd() * 2);
    const xs = splits(ix0, ix1, cols, rnd), zs = splits(iz0, iz1, rows, rnd);
    const centre = Math.max(1 - Math.hypot((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2) / (HALF * 1.2), 0);
    for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) {
      if (c > 0 && c < cols - 1 && r > 0 && r < rows - 1) continue;
      if (rnd() < 0.08) continue;
      const tall = rnd() < 0.25 + centre * 0.6;
      // European-style perimeter blocks: residential 4–6 floors, offices taller toward the centre
      const kind = tall ? (rnd() < 0.6 ? 0 : 1) : (rnd() < 0.5 ? 2 : 3);
      const h = tall ? 24 + rnd() * 20 + centre * rnd() * 40 : 13.6 + Math.floor(rnd() * 3) * 3.4;
      addBuilding(xs[c] + 0.15, xs[c + 1] - 0.15, zs[r] + 0.15, zs[r + 1] - 0.15, h, kind);
    }
  }
  // the skyline (the kit city has its own)
  if (!kit) for (let k = 0; k < 70; k++) {
    const a = (k / 70) * Math.PI * 2 + rnd() * 0.05, rad = CITY_EXTENT + 60 + rnd() * 80;
    const x = Math.cos(a) * rad, z = Math.sin(a) * rad, s = 14 + rnd() * 18;
    addBuilding(x - s / 2, x + s / 2, z - s / 2, z + s / 2, 15 + rnd() * 60, Math.floor(rnd() * 4), false);
  }
  const addBuildingMeshes = () => {
    const bMesh = makeInstanced(unitBox, facadeMaterial(assets), buildings, { castShadow: true });
    bMesh.geometry = unitBox.clone();
    bMesh.geometry.setAttribute('aFacade', new THREE.InstancedBufferAttribute(new Float32Array(facadeIdx), 1));
    scene.add(bMesh);
    culler.register(bMesh, quality.cameraFar);
    const ledgeMesh = makeInstanced(unitBox, worldUVMaterial({ c: assets.tex.sidewalk_c, n: assets.tex.sidewalk_n, orm: assets.tex.sidewalk_orm }, 4, { color: 0x9a9894 }), ledges, { castShadow: true });
    scene.add(ledgeMesh);
    culler.register(ledgeMesh, quality.cameraFar);
  };
  if (!kit) addBuildingMeshes(); // the kit adds its box buildings first

  // ---------- street lights + trees ----------
  const poles: InstanceSpec[] = [], heads: InstanceSpec[] = [], lamps: InstanceSpec[] = [];
  const trunks: InstanceSpec[] = [], crowns: InstanceSpec[] = [];
  const addLight = (x: number, z: number, dirX: number, dirZ: number) => {
    const ry = Math.atan2(dirX, dirZ);
    kitPlaces.lights.push({ x, z, dx: dirX, dz: dirZ });
    poles.push({ matrix: trs(x, CURB_H, z, 1, 1, 1, ry) });
    heads.push({ matrix: trs(x, CURB_H, z, 1, 1, 1, ry) });
    lamps.push({ matrix: trs(x, CURB_H, z, 1, 1, 1, ry) });
    cyl(x, CURB_H + 3.5, z, 3.5, 0.13);
    spots.lamps.push({ x: x + dirX * 1.75, y: CURB_H + 7.03, z: z + dirZ * 1.75, dx: dirX, dz: dirZ });
  };
  const addTree = (x: number, z: number, scale = 1) => {
    kitPlaces.trees.push({ x, z, s: scale });
    trunks.push({ matrix: trs(x, CURB_H, z, scale, scale, scale, rnd() * 6) });
    const g = 0.8 + rnd() * 0.35;
    crowns.push({ matrix: trs(x, CURB_H + 2.3 * scale, z, scale * (0.9 + rnd() * 0.25), scale * (0.9 + rnd() * 0.3), scale * (0.9 + rnd() * 0.25), rnd() * 6), color: new THREE.Color(0.75 * g, 0.85 * g, 0.65 * g) });
    cyl(x, CURB_H + 1.2, z, 1.2, 0.2 * scale);
  };
  const furniture: { bench: THREE.Matrix4[]; trash: THREE.Matrix4[]; hydrant: THREE.Matrix4[] } = { bench: [], trash: [], hydrant: [] };
  const edge = 0.8;
  for (const b of allBlocks()) {
    const mx = (b.x0 + b.x1) / 2, mz = (b.z0 + b.z1) / 2;
    const pts: [number, number, number, number][] = [
      [b.x0 + edge, mz, -1, 0], [b.x1 - edge, mz, 1, 0], [mx, b.z0 + edge, 0, -1], [mx, b.z1 - edge, 0, 1],
      [b.x0 + edge, b.z0 + 5, -1, 0], [b.x1 - edge, b.z1 - 5, 1, 0], [b.x1 - 5, b.z0 + edge, 0, -1], [b.x0 + 5, b.z1 - edge, 0, 1],
    ];
    for (const p of pts) addLight(...p);
    for (const t of [0.3, 0.7]) {
      const tx = b.x0 + BLOCK * t, tz = b.z0 + BLOCK * t;
      if (rnd() < 0.8) addTree(tx, b.z0 + edge + 0.5);
      if (rnd() < 0.8) addTree(tx, b.z1 - edge - 0.5);
      if (rnd() < 0.8) addTree(b.x0 + edge + 0.5, tz);
      if (rnd() < 0.8) addTree(b.x1 - edge - 0.5, tz);
    }
    // benches face the street, bins next to them, a hydrant per block
    const side = Math.floor(rnd() * 4);
    const along = 0.42 + rnd() * 0.16;
    const sp: [number, number, number][] = [
      [b.x0 + BLOCK * along, b.z0 + 2.2, Math.PI], [b.x0 + BLOCK * along, b.z1 - 2.2, 0],
      [b.x0 + 2.2, b.z0 + BLOCK * along, -Math.PI / 2], [b.x1 - 2.2, b.z0 + BLOCK * along, Math.PI / 2],
    ];
    const [bx, bz, by] = sp[side];
    furniture.bench.push(trs(bx, CURB_H, bz, 1, 1, 1, by));
    box(bx, CURB_H + 0.45, bz, 0.6, 0.45, 0.6);
    const ox = Math.cos(by) * 1.4, oz = -Math.sin(by) * 1.4;
    furniture.trash.push(trs(bx + ox, CURB_H, bz + oz, 1, 1, 1, by));
    cyl(bx + ox, CURB_H + 0.45, bz + oz, 0.45, 0.3);
    const hs = sp[(side + 2) % 4];
    furniture.hydrant.push(trs(hs[0] + (rnd() - 0.5) * 8, CURB_H, hs[1] + (rnd() - 0.5) * 8, 1, 1, 1, hs[2]));
    if (b.park) addParkTrees(b, addTree, rnd);
  }
  const metal = new THREE.MeshStandardMaterial({ color: 0x3c4046, roughness: 0.45, metalness: 0.7 });
  const addCulled = (m: THREE.InstancedMesh, dist: number) => { scene.add(m); culler.register(m, dist); };
  if (kit) {
    const at = (m: THREE.Matrix4) => { const p = new THREE.Vector3().setFromMatrixPosition(m); return { x: p.x, z: p.z }; };
    kitPlaces.benches = furniture.bench.map(at); kitPlaces.bins = furniture.trash.map(at); kitPlaces.hydrants = furniture.hydrant.map(at);
    dressKitCity(scene, world, kit, kitPlaces, (x0, x1, z0, z1, h, kind) => addBuilding(x0, x1, z0, z1, h, kind));
    addBuildingMeshes();
  } else {
  addCulled(makeInstanced(streetLightPole(), metal, poles, { castShadow: true }), far);
  addCulled(makeInstanced(streetLightHead(), metal, heads, { castShadow: smallShadows }), far * 0.6);
  addCulled(makeInstanced(new THREE.BoxGeometry(0.3, 0.04, 0.55).translate(0, 7.05, 1.75), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff1d0, emissiveIntensity: 1.6 }), lamps), far * 0.6);
  addCulled(makeInstanced(treeTrunk(), new THREE.MeshStandardMaterial({ color: 0x4e3d2e, roughness: 1 }), trunks, { castShadow: true }), far);
  addCulled(makeInstanced(treeCrown(quality.treeDetail), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), crowns, { castShadow: true }), far);
  } // classic lights and trees

  // furniture from Poly Haven (CC0), instanced: first primitive of each model only
  const addFurniture = (models: Furniture) => {
    if (kit) return; // the kit brings its own
    for (const [key, mats] of [['bench', furniture.bench], ['trash', furniture.trash], ['hydrant', furniture.hydrant]] as const) {
      const src = firstMesh(models[key].scene);
      if (!src) continue;
      const geo = src.geometry.clone().applyMatrix4(src.matrixWorld);
      geo.computeBoundingBox();
      const bb = geo.boundingBox!;
      geo.translate(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2);
      const mesh = new THREE.InstancedMesh(geo, src.material as THREE.Material, mats.length);
      mats.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.castShadow = smallShadows;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      addCulled(mesh, quality.tier === 'high' ? 140 : 70);
    }
  };

  // ---------- city boundary barrier ----------
  const barrier: InstanceSpec[] = [];
  const bd = CITY_EXTENT + 2, bl = bd * 2 + 1;
  for (const [x, z, sx, sz] of [[0, bd, bl, 0.6], [0, -bd, bl, 0.6], [bd, 0, 0.6, bl], [-bd, 0, 0.6, bl]] as const) {
    barrier.push({ matrix: trs(x, 0, z, sx, 1.1, sz), color: 0xd8d4cc });
    box(x, 0.55, z, sx / 2, 2, sz / 2);
  }
  scene.add(makeInstanced(unitBox, concreteMat, barrier, { castShadow: true }));
  // the kit's street lights (its lamp heads sit elsewhere than the classic ones, and the alleys have more)
  if (kit) { spots.fronts.push(...kitFronts); spots.lamps = [...kitLamps]; }
  return { culler, addFurniture, spots };
}

function firstMesh(root: THREE.Object3D): THREE.Mesh | null {
  let found: THREE.Mesh | null = null;
  root.traverse((o) => { if (!found && (o as THREE.Mesh).isMesh) found = o as THREE.Mesh; });
  if (found) (found as THREE.Mesh).updateWorldMatrix(true, false);
  return found;
}

export function streetLightPole(): THREE.BufferGeometry {
  const base = new THREE.CylinderGeometry(0.16, 0.2, 0.6, 10).translate(0, 0.3, 0);
  const pole = new THREE.CylinderGeometry(0.075, 0.12, 7, 10).translate(0, 3.5, 0);
  return mergeGeometries([base, pole])!;
}

export function streetLightHead(): THREE.BufferGeometry {
  // gently curved arm out over the road (+Z local) and a flat luminaire
  const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 6.8, 0), new THREE.Vector3(0, 7.25, 0.6), new THREE.Vector3(0, 7.15, 1.6));
  const arm = new THREE.TubeGeometry(curve, 8, 0.05, 6);
  const head = new THREE.BoxGeometry(0.36, 0.12, 0.7).translate(0, 7.12, 1.75);
  const g = mergeGeometries([arm.toNonIndexed(), head.toNonIndexed()]);
  return g!;
}

export function treeTrunk(): THREE.BufferGeometry {
  const t = new THREE.CylinderGeometry(0.1, 0.17, 2.6, 7).translate(0, 1.3, 0);
  const b1 = new THREE.CylinderGeometry(0.04, 0.07, 1.2, 5).rotateZ(0.7).translate(0.35, 2.4, 0);
  const b2 = new THREE.CylinderGeometry(0.04, 0.07, 1.1, 5).rotateX(-0.7).translate(0, 2.5, 0.3);
  return mergeGeometries([t.toNonIndexed(), b1.toNonIndexed(), b2.toNonIndexed()])!;
}

/** Clustered, noise-displaced foliage blobs with baked light/dark vertex colours (no textures). */
export function treeCrown(detail: number): THREE.BufferGeometry {
  const rnd = mulberry32(5);
  const parts: THREE.BufferGeometry[] = [];
  const blobs: [number, number, number, number][] = [[0, 0.4, 0, 1.55], [0.75, 0, 0.3, 1.1], [-0.6, 0.1, -0.4, 1.15], [0.1, 1.2, -0.1, 1.05], [-0.2, -0.2, 0.75, 1.0]];
  for (const [x, y, z, r] of blobs) {
    const g = new THREE.IcosahedronGeometry(r, detail + 1); // already non-indexed
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const col = new Float32Array(pos.count * 3);
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const n = Math.sin(v.x * 3.1 + v.y * 1.7) * Math.cos(v.z * 2.3 - v.y * 2.9);
      v.multiplyScalar(1 + n * 0.12 + (rnd() - 0.5) * 0.08);
      pos.setXYZ(i, v.x + x, v.y + y, v.z + z);
      // fake self-shadowing: darker underneath / inside
      const shade = THREE.MathUtils.clamp(0.45 + (v.y / r) * 0.35 + (rnd() - 0.5) * 0.15, 0.2, 1);
      col.set([0.22 * shade, 0.36 * shade, 0.13 * shade], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.computeVertexNormals();
    parts.push(g);
  }
  return mergeGeometries(parts)!;
}

function manholeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#3a3836'; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#26241f'; g.lineWidth = 6;
  g.beginPath(); g.arc(64, 64, 58, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 3;
  for (let k = -50; k <= 50; k += 12) { g.beginPath(); g.moveTo(14, 64 + k); g.lineTo(114, 64 + k); g.stroke(); }
  g.fillStyle = '#55524c'; g.beginPath(); g.arc(64, 64, 14, 0, Math.PI * 2); g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function splits(a: number, b: number, n: number, rnd: () => number): number[] {
  const w: number[] = [];
  for (let i = 0; i < n; i++) w.push(0.7 + rnd() * 0.6);
  const sum = w.reduce((s, v) => s + v, 0);
  const out = [a];
  let acc = a;
  for (const v of w) { acc += ((b - a) * v) / sum; out.push(acc); }
  return out;
}

function addParkTrees(b: BlockRect, addTree: (x: number, z: number, s?: number) => void, rnd: () => number) {
  const m = SIDEWALK + 4;
  for (let k = 0; k < 22; k++) {
    const x = b.x0 + m + rnd() * (BLOCK - 2 * m);
    const z = b.z0 + m + rnd() * (BLOCK - 2 * m);
    if (Math.abs(x - (b.x0 + b.x1) / 2) < 9 && Math.abs(z - (b.z0 + b.z1) / 2) < 9) continue;
    addTree(x, z, 1.1 + rnd() * 0.6);
  }
}
