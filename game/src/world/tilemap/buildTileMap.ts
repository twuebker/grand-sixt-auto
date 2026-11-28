import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RAPIER } from '../../core/physics';
import { quality } from '../../core/config';
import type { Assets } from '../../core/assets';
import { worldUVMaterial, facadeMaterial } from '../materials';
import { InstanceCuller } from '../instanceCuller';
import { makeInstanced, trs, type InstanceSpec } from '../instancing';
import { mulberry32 } from '../layout';
import { streetLightPole, streetLightHead, treeTrunk, treeCrown } from '../city';
import { CITY_LAYOUT, DIRS, KERB_H, TILE, TileGrid, type Zone } from './layout';
import { RoadTiles } from './roads';
import { buildRoadGraph } from './roadGraph';
import { tileSidewalks, cellSlab, cellQuads, PaintBuilder, tileMarkings, merge } from './geometry';
import type { Pose, WorldMap } from './types';
import type { BuildingKit } from '../buildings/buildingKit';
import { addBuildings, buildingBoxes } from '../buildings/buildingSet';
import { placeCityBuildings, skylineRing, validatePlacement } from './cityBlocks';

const H = TILE / 2;
const SIXT_ORANGE = 0xff5f00;
const SLAB_ZONES = new Set<Zone>(['downtown', 'residential', 'oldtown', 'showroom', 'park', 'plaza']);

/** the canal: water surface and how deep the banks go */
const WATER_Y = -1.1, BANK_Y = -2.2;

export interface TileMapOptions {
  /** the MegaKit buildings (world/buildings/buildingKit.ts), loaded beforehand */
  kit: BuildingKit;
  layout?: readonly string[];
  seed?: number;
}

/**
 * Builds the tile city: ground, roads, kerbs, markings, buildings, trees, lights, the Sixt lot, colliders and
 * the road graph, all from one ASCII layout (layout.ts). Repeated things are instanced or merged, so the
 * whole map is ~20 draw calls before culling.
 */
export function buildTileMap(world: RAPIER.World, assets: Assets, opts: TileMapOptions): WorldMap {
  const grid = new TileGrid(opts.layout ?? CITY_LAYOUT);
  const tiles = new RoadTiles(grid);
  const roadGraph = buildRoadGraph(tiles);
  const rnd = mulberry32(opts.seed ?? 2026);
  const root = new THREE.Group();
  root.name = 'tile-map';
  const culler = new InstanceCuller();
  culler.shadowRadius = quality.shadowRange;
  const high = quality.tier === 'high';
  const far = quality.fogFar + 20;

  // ---------- colliders ----------
  const colliders: RAPIER.Collider[] = [];
  const fixed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const box = (cx: number, cy: number, cz: number, hx: number, hy: number, hz: number) =>
    colliders.push(world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(cx, cy, cz).setFriction(0.8), fixed));
  const cyl = (cx: number, cy: number, cz: number, halfH: number, r: number) =>
    colliders.push(world.createCollider(RAPIER.ColliderDesc.cylinder(halfH, r).setTranslation(cx, cy, cz), fixed));

  // ---------- materials (shared with the grid city) ----------
  const asphaltMat = worldUVMaterial({ c: assets.tex.asphalt_c, n: assets.tex.asphalt_n, orm: assets.tex.asphalt_orm }, 4.5, { macro: 0.35, normalScale: 0.8 });
  const concreteMat = worldUVMaterial({ c: assets.tex.sidewalk_c, n: assets.tex.sidewalk_n, orm: assets.tex.sidewalk_orm }, 3.0, { macro: 0.2 });
  // old-town lanes: the paver texture at a smaller scale, darkened, reads as a cobbled street
  const pavedMat = worldUVMaterial({ c: assets.tex.sidewalk_c, n: assets.tex.sidewalk_n, orm: assets.tex.sidewalk_orm }, 1.6, { macro: 0.45, color: 0x8f877e });
  const grassMat = new THREE.MeshStandardMaterial({ color: 0x5f7a45, roughness: 1 });
  const parkMat = new THREE.MeshStandardMaterial({ color: 0x5b7f3e, roughness: 1 });
  const unitBox = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const addMesh = (m: THREE.Mesh, receive = true) => { m.receiveShadow = receive; root.add(m); return m; };
  const addCulled = (m: THREE.InstancedMesh, dist: number) => { root.add(m); culler.register(m, dist); };

  // ---------- ground: grass everywhere except the canal (water cells and the bridges over it) ----------
  const isBridge = (i: number, j: number) => !!grid.road(i, j) && DIRS.some(([dx, dz]) => grid.zone(i + dx, j + dz) === 'water');
  const isCanal = (i: number, j: number) => grid.zone(i, j) === 'water' || isBridge(i, j);
  const ext = Math.max(grid.halfX, grid.halfZ);
  {
    const quads: { x: number; z: number; sx: number; sz: number }[] = [];
    const E = ext + 700, hx = grid.halfX, hz = grid.halfZ;
    quads.push({ x: 0, z: -(hz + E) / 2, sx: 2 * E, sz: E - hz }, { x: 0, z: (hz + E) / 2, sx: 2 * E, sz: E - hz });
    quads.push({ x: -(hx + E) / 2, z: 0, sx: E - hx, sz: 2 * hz }, { x: (hx + E) / 2, z: 0, sx: E - hx, sz: 2 * hz });
    grid.forEach((i, j) => { if (!isCanal(i, j)) quads.push({ x: grid.centerX(i), z: grid.centerZ(j), sx: TILE, sz: TILE }); });
    addMesh(new THREE.Mesh(merge(quads.map((q) => new THREE.PlaneGeometry(q.sx, q.sz).rotateX(-Math.PI / 2).translate(q.x, 0, q.z).toNonIndexed())), grassMat));
  }
  // 100 m collider tiles: one huge box makes the character controller's shape casts imprecise. They run under the
  // canal too: the railings along the banks keep everyone out of it.
  const gExt = Math.ceil((ext + 300) / 100) * 100;
  for (let x = -gExt; x <= gExt; x += 100) for (let z = -gExt; z <= gExt; z += 100) box(x, -1, z, 50, 1, 50);

  // ---------- road surfaces ----------
  const asphaltCells: { x: number; z: number }[] = [], pavedCells: { x: number; z: number }[] = [];
  const asphaltDecks: THREE.BufferGeometry[] = [], pavedDecks: THREE.BufferGeometry[] = [];
  grid.forEach((i, j) => {
    const zone = grid.zone(i, j), spec = grid.road(i, j);
    const c = { x: grid.centerX(i), z: grid.centerZ(j) };
    const t = tiles.at(i, j);
    if (t?.bridge) {
      // a bridge: surface only as wide as the deck
      const d = RoadTiles.deckHalf(t);
      const g = new THREE.PlaneGeometry(t.arms[0] ? TILE : 2 * d, t.arms[0] ? 2 * d : TILE).rotateX(-Math.PI / 2).translate(c.x, 0.02, c.z).toNonIndexed();
      (spec?.name === 'lane' ? pavedDecks : asphaltDecks).push(g);
    } else if (spec?.name === 'lane') pavedCells.push(c);
    else if (spec || zone === 'lot' || zone === 'driveway') asphaltCells.push(c);
  });
  addMesh(new THREE.Mesh(merge([cellQuads(asphaltCells, 0.02), ...asphaltDecks]), asphaltMat));
  if (pavedCells.length || pavedDecks.length) addMesh(new THREE.Mesh(merge([cellQuads(pavedCells, 0.02), ...pavedDecks]), pavedMat));

  // ---------- sidewalks, kerbs and slabs (one mesh, one triangle-mesh collider) ----------
  const walkGeos: THREE.BufferGeometry[] = [];
  for (const t of tiles.list) walkGeos.push(...tileSidewalks(t, high ? 16 : 10));
  grid.forEach((i, j) => { if (SLAB_ZONES.has(grid.zone(i, j))) walkGeos.push(cellSlab(grid, i, j)); });
  const walkGeo = merge(walkGeos);
  addMesh(new THREE.Mesh(walkGeo, concreteMat));
  {
    const c = new THREE.BufferGeometry();
    c.setAttribute('position', walkGeo.getAttribute('position'));
    const idx = mergeVertices(c, 1e-3);
    const verts = new Float32Array(idx.getAttribute('position').array);
    const tris = new Uint32Array(idx.index!.array);
    colliders.push(world.createCollider(RAPIER.ColliderDesc.trimesh(verts, tris, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setFriction(0.8), fixed));
  }

  // ---------- parks: lawn on the slab, a paved border toward the street ----------
  const lawns: InstanceSpec[] = [];
  grid.forEach((i, j) => {
    if (grid.zone(i, j) !== 'park') return;
    const inset = DIRS.map(([dx, dz]) => (grid.zone(i + dx, j + dz) === 'park' ? 0 : 2.2));
    const x0 = grid.centerX(i) - H + inset[2], x1 = grid.centerX(i) + H - inset[0];
    const z0 = grid.centerZ(j) - H + inset[3], z1 = grid.centerZ(j) + H - inset[1];
    lawns.push({ matrix: trs((x0 + x1) / 2, KERB_H, (z0 + z1) / 2, x1 - x0, 0.06, z1 - z0) });
  });
  if (lawns.length) root.add(makeInstanced(unitBox, parkMat, lawns));

  // ---------- markings + lot paint (one draw call) ----------
  const paint = new PaintBuilder(0.03);
  for (const t of tiles.list) tileMarkings(t, paint);

  // ---------- Sixt lot ----------
  const lotCells: [number, number][] = [];
  grid.forEach((i, j) => { const z = grid.zone(i, j); if (z === 'lot' || z === 'driveway') lotCells.push([i, j]); });
  const isLot = (i: number, j: number) => { const z = grid.zone(i, j); return z === 'lot' || z === 'driveway'; };
  for (const [i, j] of lotCells) {
    const cx = grid.centerX(i), cz = grid.centerZ(j);
    for (let s = 0; s < 4; s++) {
      const [dx, dz] = DIRS[s];
      if (isLot(i + dx, j + dz)) continue;
      if (grid.zone(i, j) === 'driveway' && grid.road(i + dx, j + dz)) continue; // the way in stays open
      const ex = cx + dx * (H - 0.5), ez = cz + dz * (H - 0.5);
      paint.rect(ex, ez, dz !== 0 ? 1 : 0, dx !== 0 ? 1 : 0, TILE, 0.3, SIXT_ORANGE);
    }
  }
  let lotBox = new THREE.Box2(new THREE.Vector2(-H, -H), new THREE.Vector2(H, H));
  const lotCars: Pose[] = [];
  let showroomPose: Pose = { position: new THREE.Vector3(0, KERB_H, 0), yaw: 0 };
  let carPose: Pose = { position: new THREE.Vector3(4, 0, 0), yaw: 0 };
  if (lotCells.length) {
    lotBox = new THREE.Box2().setFromPoints(lotCells.flatMap(([i, j]) => [
      new THREE.Vector2(grid.centerX(i) - H, grid.centerZ(j) - H), new THREE.Vector2(grid.centerX(i) + H, grid.centerZ(j) + H)]));
    // a row of cars along the long side of the lot, noses toward the showroom (south, +Z)
    const spacing = 5.6;
    const count = Math.min(12, Math.floor((lotBox.max.x - lotBox.min.x - 16) / spacing));
    const rowZ = lotBox.max.y - 11;
    const x0 = (lotBox.min.x + lotBox.max.x) / 2 - ((count - 1) * spacing) / 2;
    for (let k = 0; k < count; k++) lotCars.push({ position: new THREE.Vector3(x0 + k * spacing, 0, rowZ), yaw: 0 });
    // orange stall lines between the cars, plus a front line
    for (let k = 0; k <= count; k++) paint.rect(x0 + (k - 0.5) * spacing, rowZ, 0, 1, 6.2, 0.16, SIXT_ORANGE);
    paint.rect(x0 + ((count - 1) * spacing) / 2, rowZ + 3.1, 1, 0, count * spacing, 0.16, SIXT_ORANGE);
    // hatched walkway in front of the showroom
    for (let x = lotBox.min.x + 2; x < lotBox.max.x - 2; x += 1.6) paint.rect(x, lotBox.max.y - 2.2, 0.7071, 0.7071, 2.2, 0.35, 0xdcdcd6);
    showroomPose = { position: new THREE.Vector3(x0 - 5, 0.1, rowZ + 6), yaw: Math.PI / 2 };
    // the test-drive car waits at the driveway, facing the road
    const dw = lotCells.find(([i, j]) => grid.zone(i, j) === 'driveway' && DIRS.some(([dx, dz]) => grid.road(i + dx, j + dz)));
    if (dw) {
      const s = DIRS.findIndex(([dx, dz]) => grid.road(dw[0] + dx, dw[1] + dz));
      const [dx, dz] = DIRS[s];
      carPose = { position: new THREE.Vector3(grid.centerX(dw[0]) - dx * 4, 0, grid.centerZ(dw[1]) - dz * 4), yaw: Math.atan2(dx, dz) };
    }
  }
  const paintMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  addMesh(new THREE.Mesh(paint.build(), paintMat));

  // ---------- buildings (MegaKit, world/buildings/) ----------
  // a building cell grows into a neighbouring straight road cell, up to that road's sidewalk width
  const footprint = (i: number, j: number) => {
    const cx = grid.centerX(i), cz = grid.centerZ(j);
    const f = [cx + H, cz + H, cx - H, cz - H]; // per side: x1, z1, x0, z0
    for (let s = 0; s < 4; s++) {
      const n = tiles.at(i + DIRS[s][0], j + DIRS[s][1]);
      if (!n || n.kind !== 'straight' || n.arms[s] || isBridge(n.i, n.j)) continue;
      const grow = Math.max(0, H - n.half[(s + 1) % 4] - n.spec.sidewalk);
      f[s] += (s < 2 ? 1 : -1) * grow;
    }
    // a bend diagonally next to the cell: its curved sidewalk would be cut, so don't grow toward it
    for (let s = 0; s < 4; s++) {
      const s2 = (s + 1) % 4, d = tiles.at(i + DIRS[s][0] + DIRS[s2][0], j + DIRS[s][1] + DIRS[s2][1]);
      if (d?.kind === 'corner') { f[s] = [cx + H, cz + H, cx - H, cz - H][s]; f[s2] = [cx + H, cz + H, cx - H, cz - H][s2]; }
    }
    return { x0: f[2], x1: f[0], z0: f[3], z1: f[1] };
  };
  const city = placeCityBuildings(grid, tiles, footprint, opts.kit, rnd);
  addBuildings(root, culler, opts.kit, [...city, ...skylineRing(grid, opts.kit, rnd)], {
    hiDist: 40, farDist: quality.cameraFar, castShadow: true,
  });
  const cityBoxes = buildingBoxes(opts.kit, city);
  for (const b of cityBoxes) box(b.cx, b.h / 2, b.cz, b.hx, b.h / 2, b.hz);

  // the old box buildings remain only for the Sixt showroom (replaced in the lot rework)
  const buildings: InstanceSpec[] = [], facadeIdx: number[] = [], accents: InstanceSpec[] = [];
  const addBuilding = (x0: number, x1: number, z0: number, z1: number, h: number, kind: number, tint: number) => {
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, w = x1 - x0, d = z1 - z0;
    buildings.push({ matrix: trs(cx, 0, cz, w, h, d), color: tint }); facadeIdx.push(kind);
    box(cx, h / 2, cz, w / 2, h / 2, d / 2);
  };
  const showroomCells: [number, number][] = [];
  grid.forEach((i, j) => { if (grid.zone(i, j) === 'showroom') showroomCells.push([i, j]); });

  // Sixt showroom: one glass pavilion over all X cells, orange fascia, sign facing the lot
  const signs: THREE.BufferGeometry[] = [];
  if (showroomCells.length) {
    const fps = showroomCells.map(([i, j]) => footprint(i, j));
    const x0 = Math.min(...fps.map((f) => f.x0)) + 0.3, x1 = Math.max(...fps.map((f) => f.x1)) - 0.3;
    const z0 = Math.min(...fps.map((f) => f.z0)) + 0.3, z1 = Math.max(...fps.map((f) => f.z1)) - 0.3;
    const h = 9;
    addBuilding(x0, x1, z0, z1, h, 1, 0xe8eef2);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    accents.push({ matrix: trs(cx, h - 1.6, cz, x1 - x0 + 0.4, 1.8, z1 - z0 + 0.4), color: SIXT_ORANGE });
    accents.push({ matrix: trs(cx, h + 0.2, cz, x1 - x0 + 0.4, 0.4, z1 - z0 + 0.4), color: 0x111111 });
    // sign on the fascia, facing the lot (north, −Z)
    signs.push(new THREE.PlaneGeometry(9, 1.6).rotateY(Math.PI).translate(cx, h - 1.6, z0 - 0.22));
    // pylon at the driveway
    const dwCell = lotCells.find(([i, j]) => grid.zone(i, j) === 'driveway');
    if (dwCell) {
      const px = grid.centerX(dwCell[0]) + 7, pz = grid.centerZ(dwCell[1]) - H + 2;
      accents.push({ matrix: trs(px, 0, pz, 0.35, 6.2, 0.35), color: 0x222222 });
      accents.push({ matrix: trs(px, 6.2, pz, 3.4, 1.9, 0.5), color: SIXT_ORANGE });
      cyl(px, 3.1, pz, 3.1, 0.25);
      signs.push(new THREE.PlaneGeometry(3.2, 1.6).rotateY(Math.PI).translate(px, 7.15, pz - 0.26));
      signs.push(new THREE.PlaneGeometry(3.2, 1.6).translate(px, 7.15, pz + 0.26));
    }
  }

  if (buildings.length) {
    const bMesh = makeInstanced(unitBox, facadeMaterial(assets), buildings, { castShadow: true });
    bMesh.geometry = unitBox.clone();
    bMesh.geometry.setAttribute('aFacade', new THREE.InstancedBufferAttribute(new Float32Array(facadeIdx), 1));
    addCulled(bMesh, quality.cameraFar);
  }
  if (accents.length) root.add(makeInstanced(unitBox, new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.1 }), accents, { castShadow: true }));
  if (signs.length) {
    const tex = sixtSignTexture();
    root.add(new THREE.Mesh(merge(signs), new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.35, roughness: 0.4 })));
  }

  // ---------- street lights and trees ----------
  const poles: InstanceSpec[] = [], heads: InstanceSpec[] = [], lamps: InstanceSpec[] = [];
  const trunks: InstanceSpec[] = [], crowns: InstanceSpec[] = [];
  const posts: { x: number; z: number; r: number }[] = []; // for the placement check
  const addLight = (x: number, z: number, dirX: number, dirZ: number) => {
    const ry = Math.atan2(dirX, dirZ);
    posts.push({ x, z, r: 0.13 });
    for (const list of [poles, heads, lamps]) list.push({ matrix: trs(x, KERB_H, z, 1, 1, 1, ry) });
    cyl(x, KERB_H + 3.5, z, 3.5, 0.13);
  };
  const addTree = (x: number, y: number, z: number, scale = 1) => {
    trunks.push({ matrix: trs(x, y, z, scale, scale, scale, rnd() * 6) });
    posts.push({ x, z, r: 0.2 * scale });
    const g = 0.8 + rnd() * 0.35;
    crowns.push({ matrix: trs(x, y + 2.3 * scale, z, scale * (0.9 + rnd() * 0.25), scale * (0.9 + rnd() * 0.3), scale * (0.9 + rnd() * 0.25), rnd() * 6), color: new THREE.Color(0.75 * g, 0.85 * g, 0.65 * g) });
    cyl(x, y + 1.2, z, 1.2, 0.2 * scale);
  };
  for (const t of tiles.list) {
    if (t.spec.name === 'lane') continue;
    if (t.kind === 'straight') {
      const alongX = t.arms[0];
      const h = t.half[alongX ? 0 : 1];
      for (const side of [-1, 1]) {
        const zSide = alongX ? (side > 0 ? 1 : 3) : (side > 0 ? 0 : 2);
        if (t.open[zSide]) continue;
        const o = h + 0.7, along = side * 6;
        const x = alongX ? t.cx + along : t.cx + side * o, z = alongX ? t.cz + side * o : t.cz + along;
        addLight(x, z, alongX ? 0 : -side, alongX ? -side : 0);
        if (t.spec.name === 'boulevard') {
          const to = h + 2.3;
          addTree(alongX ? t.cx - along : t.cx + side * to, KERB_H, alongX ? t.cz + side * to : t.cz - along, 1.05 + rnd() * 0.2);
        }
      }
    } else if (t.kind === 'corner') {
      const { a, sx, sz } = RoadTiles.cornerOf(t);
      const r = H + t.half[a] + 0.9, k = Math.SQRT1_2;
      addLight(t.cx + sx * H - sx * k * r, t.cz + sz * H - sz * k * r, sx * k, sz * k);
    }
  }
  grid.forEach((i, j) => {
    const zone = grid.zone(i, j);
    const cx = grid.centerX(i), cz = grid.centerZ(j);
    if (zone === 'trees') {
      const n = 3 + Math.floor(rnd() * 3);
      for (let k = 0; k < n; k++) addTree(cx + (rnd() - 0.5) * (TILE - 6), 0, cz + (rnd() - 0.5) * (TILE - 6), 1.1 + rnd() * 0.6);
    } else if (zone === 'park') {
      for (let k = 0; k < 3; k++) addTree(cx + (rnd() - 0.5) * (TILE - 7), KERB_H + 0.06, cz + (rnd() - 0.5) * (TILE - 7), 1.1 + rnd() * 0.5);
    } else if (zone === 'plaza' && rnd() < 0.7) {
      addTree(cx + (rnd() - 0.5) * 8, KERB_H, cz + (rnd() - 0.5) * 8, 1.0);
    }
  });
  const metal = new THREE.MeshStandardMaterial({ color: 0x3c4046, roughness: 0.45, metalness: 0.7 });
  addCulled(makeInstanced(streetLightPole(), metal, poles, { castShadow: true }), far);
  addCulled(makeInstanced(streetLightHead(), metal, heads, { castShadow: high }), far * 0.6);
  addCulled(makeInstanced(new THREE.BoxGeometry(0.3, 0.04, 0.55).translate(0, 7.05, 1.75), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff1d0, emissiveIntensity: 1.6 }), lamps), far * 0.6);
  addCulled(makeInstanced(treeTrunk(), new THREE.MeshStandardMaterial({ color: 0x4e3d2e, roughness: 1 }), trunks, { castShadow: true }), far);
  addCulled(makeInstanced(treeCrown(quality.treeDetail), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), crowns, { castShadow: true }), far);

  // ---------- canal: water, quay walls, railings along the banks, bridges ----------
  {
    const water: { x: number; z: number }[] = [];
    const walls: InstanceSpec[] = [], rails: InstanceSpec[] = [];
    const isWater = (i: number, j: number) => grid.zone(i, j) === 'water';
    /** a railing from (x0, z0) to (x1, z1) (axis-aligned) standing at height y: posts every 2 m, two rails, a collider */
    const railing = (x0: number, z0: number, x1: number, z1: number, y: number) => {
      const len = Math.hypot(x1 - x0, z1 - z0), alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0);
      if (len < 0.3) return;
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, n = Math.max(1, Math.round(len / 2));
      for (let k = 0; k <= n; k++) rails.push({ matrix: trs(x0 + ((x1 - x0) * k) / n, y, z0 + ((z1 - z0) * k) / n, 0.07, 1.05, 0.07) });
      for (const h of [1.0, 0.55]) rails.push({ matrix: trs(cx, y + h, cz, alongX ? len : 0.06, 0.06, alongX ? 0.06 : len) });
      box(cx, y + 0.6, cz, alongX ? len / 2 : 0.12, 0.6, alongX ? 0.12 : len / 2);
    };
    grid.forEach((i, j) => {
      if (!isCanal(i, j)) return;
      const cx = grid.centerX(i), cz = grid.centerZ(j);
      water.push({ x: cx, z: cz });
      const t = tiles.at(i, j);
      if (t?.bridge) {
        // deck and a railing on each edge; where the road meets the bank, railings close the bank beside it
        const d = RoadTiles.deckHalf(t), ax = t.arms[0];
        walls.push({ matrix: trs(cx, -0.9, cz, ax ? TILE : 2 * d, 0.9, ax ? 2 * d : TILE), color: 0xb9b3a8 });
        for (const s of [-1, 1]) {
          if (ax) railing(cx - H, cz + s * (d - 0.12), cx + H, cz + s * (d - 0.12), KERB_H);
          else railing(cx + s * (d - 0.12), cz - H, cx + s * (d - 0.12), cz + H, KERB_H);
        }
        for (const e of [-1, 1]) for (const s of [-1, 1]) {
          const at = e * (H - 0.15);
          if (ax) railing(cx + at, cz + s * d, cx + at, cz + s * H, KERB_H);
          else railing(cx + s * d, cz + at, cx + s * H, cz + at, KERB_H);
        }
      }
      for (let s = 0; s < 4; s++) {
        const [dx, dz] = DIRS[s], ni = i + dx, nj = j + dz;
        if (isCanal(ni, nj)) continue; // the water runs on (under a bridge)
        const along = dx === 0, T = 0.6;
        const ex = cx + dx * (H - T / 2), ez = cz + dz * (H - T / 2);
        const top = grid.road(ni, nj) || SLAB_ZONES.has(grid.zone(ni, nj)) ? KERB_H : 0;
        walls.push({ matrix: trs(ex, BANK_Y, ez, along ? TILE : T, top - BANK_Y, along ? T : TILE), color: 0xb9b3a8 });
        if (!isWater(i, j)) continue;
        const rx = cx + dx * (H - 0.15), rz = cz + dz * (H - 0.15);
        railing(rx - (along ? H : 0), rz - (along ? 0 : H), rx + (along ? H : 0), rz + (along ? 0 : H), top);
      }
    });
    const waterMat = new THREE.MeshStandardMaterial({ color: 0x22383a, roughness: 0.35, metalness: 0, envMapIntensity: 0.3 });
    addMesh(new THREE.Mesh(cellQuads(water, WATER_Y), waterMat));
    addCulled(makeInstanced(unitBox, worldUVMaterial({ c: assets.tex.sidewalk_c, n: assets.tex.sidewalk_n, orm: assets.tex.sidewalk_orm }, 3, { color: 0xb5afa4 }), walls, { castShadow: true }), far);
    addCulled(makeInstanced(unitBox, metal, rails, { castShadow: high }), far * 0.7);
  }

  // ---------- placement check: nothing on roads, walkways, the lot or the canal ----------
  const issues = validatePlacement(grid, tiles, cityBoxes, posts);
  if (issues.length) console.warn(`tile map: ${issues.length} placement problems\n` + issues.slice(0, 20).join('\n'));
  else console.info('tile map: placement check passed');

  // ---------- boundary wall ----------
  const wall: InstanceSpec[] = [];
  const bx = grid.halfX + 0.3, bz = grid.halfZ + 0.3;
  for (const [x, z, sx, sz] of [[0, bz, bx * 2 + 0.6, 0.6], [0, -bz, bx * 2 + 0.6, 0.6], [bx, 0, 0.6, bz * 2 + 0.6], [-bx, 0, 0.6, bz * 2 + 0.6]] as const) {
    wall.push({ matrix: trs(x, 0, z, sx, 1.1, sz), color: 0xd8d4cc });
    box(x, 1, z, sx / 2, 2, sz / 2);
  }
  root.add(makeInstanced(unitBox, concreteMat, wall, { castShadow: true }));

  const groundAt = (x: number, z: number) => {
    const [i, j] = grid.cellAt(x, z);
    const t = tiles.at(i, j);
    if (t) return RoadTiles.isSidewalk(t, x - t.cx, z - t.cz) ? KERB_H : 0;
    return SLAB_ZONES.has(grid.zone(i, j)) ? KERB_H : 0;
  };

  return {
    root,
    colliders,
    roadGraph,
    spawnPoints: { showroom: showroomPose, playerCar: carPose, lotCars },
    bounds: { minX: -grid.halfX, maxX: grid.halfX, minZ: -grid.halfZ, maxZ: grid.halfZ },
    groundAt,
    update: (camera, focus) => culler.update(camera, focus),
  };
}

/** "SIXT" lettering for the signs (the Sixt brand is allowed; no other logos). */
function sixtSignTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ff5f00'; g.fillRect(0, 0, 512, 256);
  g.fillStyle = '#ffffff';
  g.font = '900 150px system-ui, -apple-system, "Segoe UI", Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('SIXT', 256, 136);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
