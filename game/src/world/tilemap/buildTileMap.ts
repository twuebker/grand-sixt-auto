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

const H = TILE / 2;
const SIXT_ORANGE = 0xff5f00;
const SLAB_ZONES = new Set<Zone>(['downtown', 'residential', 'oldtown', 'showroom', 'park', 'plaza']);

// muted, realistic tints multiplied into the facade atlas (same palette as the grid city)
const CITY_TINTS = [0xffffff, 0xf2e6d4, 0xe8d2bc, 0xd9e0e6, 0xcfd6c8, 0xf0dccb, 0xe0cfc0, 0xc9ccd1, 0xffe9cf, 0xd6c3b0];
// old-town plaster: warm pastels
const OLD_TINTS = [0xf3d9a4, 0xf2c6b4, 0xf5eccd, 0xcfdcc2, 0xe8b98f, 0xffffff, 0xe2d3e6, 0xc4d7e2, 0xf0e0b0];
const ROOF_TINTS = [0x9c4a32, 0x8a3f2c, 0xa85b3c, 0x6f3426, 0x4d4f55];

export interface TileMapOptions {
  layout?: readonly string[];
  seed?: number;
}

/**
 * Builds the tile city: ground, roads, kerbs, markings, buildings, trees, lights, the Sixt lot, colliders and
 * the road graph, all from one ASCII layout (layout.ts). Repeated things are instanced or merged, so the
 * whole map is ~20 draw calls before culling.
 */
export function buildTileMap(world: RAPIER.World, assets: Assets, opts: TileMapOptions = {}): WorldMap {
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

  // ---------- ground ----------
  const ext = Math.max(grid.halfX, grid.halfZ);
  addMesh(new THREE.Mesh(new THREE.PlaneGeometry(ext * 2 + 1400, ext * 2 + 1400).rotateX(-Math.PI / 2), grassMat));
  // 100 m collider tiles: one huge box makes the character controller's shape casts imprecise
  const gExt = Math.ceil((ext + 300) / 100) * 100;
  for (let x = -gExt; x <= gExt; x += 100) for (let z = -gExt; z <= gExt; z += 100) box(x, -1, z, 50, 1, 50);

  // ---------- road surfaces ----------
  const asphaltCells: { x: number; z: number }[] = [], pavedCells: { x: number; z: number }[] = [];
  grid.forEach((i, j) => {
    const zone = grid.zone(i, j), spec = grid.road(i, j);
    const c = { x: grid.centerX(i), z: grid.centerZ(j) };
    if (spec?.name === 'lane') pavedCells.push(c);
    else if (spec || zone === 'lot' || zone === 'driveway') asphaltCells.push(c);
  });
  addMesh(new THREE.Mesh(cellQuads(asphaltCells, 0.02), asphaltMat));
  if (pavedCells.length) addMesh(new THREE.Mesh(cellQuads(pavedCells, 0.02), pavedMat));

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

  // ---------- buildings ----------
  const buildings: InstanceSpec[] = [], facadeIdx: number[] = [], ledges: InstanceSpec[] = [], roofs: InstanceSpec[] = [], accents: InstanceSpec[] = [];
  const addBuilding = (x0: number, x1: number, z0: number, z1: number, h: number, kind: number, tint: number, opts2: { collide?: boolean; ledge?: boolean } = {}) => {
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, w = x1 - x0, d = z1 - z0;
    buildings.push({ matrix: trs(cx, 0, cz, w, h, d), color: tint }); facadeIdx.push(kind);
    if (opts2.ledge !== false) ledges.push({ matrix: trs(cx, h, cz, w + 0.3, 0.45, d + 0.3), color: 0x8a8884 });
    if (opts2.collide !== false) box(cx, h / 2, cz, w / 2, h / 2, d / 2);
  };
  // a building cell grows into a neighbouring straight road cell, up to that road's sidewalk width
  const footprint = (i: number, j: number) => {
    const cx = grid.centerX(i), cz = grid.centerZ(j);
    const f = [cx + H, cz + H, cx - H, cz - H]; // per side: x1, z1, x0, z0
    for (let s = 0; s < 4; s++) {
      const n = tiles.at(i + DIRS[s][0], j + DIRS[s][1]);
      if (!n || n.kind !== 'straight' || n.arms[s]) continue;
      const grow = Math.max(0, H - n.half[(s + 1) % 4] - n.spec.sidewalk);
      f[s] += (s < 2 ? 1 : -1) * grow;
    }
    return { x0: f[2], x1: f[0], z0: f[3], z1: f[1] };
  };
  const mapR = Math.hypot(grid.halfX, grid.halfZ);
  const showroomCells: [number, number][] = [];
  grid.forEach((i, j) => {
    const zone = grid.zone(i, j);
    if (zone === 'showroom') { showroomCells.push([i, j]); return; }
    if (zone !== 'downtown' && zone !== 'residential' && zone !== 'oldtown') return;
    const { x0, x1, z0, z1 } = footprint(i, j);
    if (zone === 'downtown') {
      const centre = Math.max(0, 1 - Math.hypot(grid.centerX(i), grid.centerZ(j)) / mapR);
      const h = 20 + rnd() * 18 + centre * rnd() * 45;
      const kind = rnd() < 0.6 ? 0 : 1;
      const tint = CITY_TINTS[Math.floor(rnd() * CITY_TINTS.length)];
      addBuilding(x0 + 0.1, x1 - 0.1, z0 + 0.1, z1 - 0.1, h, kind, tint);
      if (h > 34 && rnd() < 0.55) {
        const w = x1 - x0, d = z1 - z0, h2 = h * (0.2 + rnd() * 0.35), cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
        buildings.push({ matrix: trs(cx, h, cz, w * 0.6, h2, d * 0.6), color: tint }); facadeIdx.push(kind);
        ledges.push({ matrix: trs(cx, h + h2, cz, w * 0.6 + 0.3, 0.45, d * 0.6 + 0.3), color: 0x8a8884 });
      }
      if (rnd() < 0.6) ledges.push({ matrix: trs((x0 + x1) / 2 + (rnd() - 0.5) * 8, h + 0.45, (z0 + z1) / 2 + (rnd() - 0.5) * 8, 2 + rnd() * 2, 1.3, 2 + rnd() * 2), color: 0xa9abad });
      return;
    }
    // residential and old town: split the cell into 2–3 houses along one axis
    const alongX = rnd() < 0.5;
    const n = zone === 'oldtown' ? 2 + Math.floor(rnd() * 2) : 2;
    const a0 = alongX ? x0 : z0, a1 = alongX ? x1 : z1;
    const cuts = [a0];
    for (let k = 1; k < n; k++) cuts.push(a0 + ((a1 - a0) * k) / n + (rnd() - 0.5) * 3);
    cuts.push(a1);
    for (let k = 0; k < n; k++) {
      const bx0 = alongX ? cuts[k] : x0, bx1 = alongX ? cuts[k + 1] : x1;
      const bz0 = alongX ? z0 : cuts[k], bz1 = alongX ? z1 : cuts[k + 1];
      if (zone === 'residential') {
        const h = 12 + Math.floor(rnd() * 3) * 3.4;
        addBuilding(bx0 + 0.1, bx1 - 0.1, bz0 + 0.1, bz1 - 0.1, h, rnd() < 0.5 ? 2 : 3, CITY_TINTS[Math.floor(rnd() * CITY_TINTS.length)]);
      } else {
        const h = 8.5 + Math.floor(rnd() * 3) * 2.8;
        const tint = OLD_TINTS[Math.floor(rnd() * OLD_TINTS.length)];
        addBuilding(bx0 + 0.05, bx1 - 0.05, bz0 + 0.05, bz1 - 0.05, h, rnd() < 0.8 ? 3 : 2, tint, { ledge: false });
        // gable roof, ridge along the long side of the house
        const w = bx1 - bx0, d = bz1 - bz0, ridgeZ = d >= w;
        const rh = 2.6 + rnd() * 1.8;
        roofs.push({ matrix: trs((bx0 + bx1) / 2, h, (bz0 + bz1) / 2, (ridgeZ ? w : d) + 0.6, rh, (ridgeZ ? d : w) + 0.6, ridgeZ ? 0 : Math.PI / 2), color: ROOF_TINTS[Math.floor(rnd() * ROOF_TINTS.length)] });
      }
    }
  });

  // Sixt showroom: one glass pavilion over all X cells, orange fascia, sign facing the lot
  const signs: THREE.BufferGeometry[] = [];
  if (showroomCells.length) {
    const fps = showroomCells.map(([i, j]) => footprint(i, j));
    const x0 = Math.min(...fps.map((f) => f.x0)) + 0.3, x1 = Math.max(...fps.map((f) => f.x1)) - 0.3;
    const z0 = Math.min(...fps.map((f) => f.z0)) + 0.3, z1 = Math.max(...fps.map((f) => f.z1)) - 0.3;
    const h = 9;
    addBuilding(x0, x1, z0, z1, h, 1, 0xe8eef2, { ledge: false });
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

  // skyline ring beyond the map edge (no colliders; mostly hidden in the fog)
  for (let k = 0; k < 60; k++) {
    const a = (k / 60) * Math.PI * 2 + rnd() * 0.05;
    const x = Math.cos(a) * (grid.halfX + 70 + rnd() * 90), z = Math.sin(a) * (grid.halfZ + 70 + rnd() * 90), s = 14 + rnd() * 18;
    addBuilding(x - s / 2, x + s / 2, z - s / 2, z + s / 2, 15 + rnd() * 50, Math.floor(rnd() * 4), CITY_TINTS[Math.floor(rnd() * CITY_TINTS.length)], { collide: false });
  }

  const bMesh = makeInstanced(unitBox, facadeMaterial(assets), buildings, { castShadow: true });
  bMesh.geometry = unitBox.clone();
  bMesh.geometry.setAttribute('aFacade', new THREE.InstancedBufferAttribute(new Float32Array(facadeIdx), 1));
  addCulled(bMesh, quality.cameraFar);
  if (ledges.length) addCulled(makeInstanced(unitBox, worldUVMaterial({ c: assets.tex.sidewalk_c, n: assets.tex.sidewalk_n, orm: assets.tex.sidewalk_orm }, 4, { color: 0x9a9894 }), ledges, { castShadow: true }), quality.cameraFar);
  if (roofs.length) addCulled(makeInstanced(gableRoof(), new THREE.MeshStandardMaterial({ roughness: 0.8 }), roofs, { castShadow: true }), quality.cameraFar);
  if (accents.length) root.add(makeInstanced(unitBox, new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.1 }), accents, { castShadow: true }));
  if (signs.length) {
    const tex = sixtSignTexture();
    root.add(new THREE.Mesh(merge(signs), new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.35, roughness: 0.4 })));
  }

  // ---------- street lights and trees ----------
  const poles: InstanceSpec[] = [], heads: InstanceSpec[] = [], lamps: InstanceSpec[] = [];
  const trunks: InstanceSpec[] = [], crowns: InstanceSpec[] = [];
  const addLight = (x: number, z: number, dirX: number, dirZ: number) => {
    const ry = Math.atan2(dirX, dirZ);
    for (const list of [poles, heads, lamps]) list.push({ matrix: trs(x, KERB_H, z, 1, 1, 1, ry) });
    cyl(x, KERB_H + 3.5, z, 3.5, 0.13);
  };
  const addTree = (x: number, y: number, z: number, scale = 1) => {
    trunks.push({ matrix: trs(x, y, z, scale, scale, scale, rnd() * 6) });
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

/** Unit gable roof: footprint 1 × 1 centred on the origin, eaves at y = 0, ridge along Z at y = 1. */
function gableRoof(): THREE.BufferGeometry {
  const a = [-0.5, 0, -0.5], b = [0.5, 0, -0.5], c = [0.5, 0, 0.5], d = [-0.5, 0, 0.5], r0 = [0, 1, -0.5], r1 = [0, 1, 0.5];
  const tris = [a, r1, r0, a, d, r1, b, r0, r1, b, r1, c, a, r0, b, d, c, r1, a, b, c, a, c, d];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(), 3));
  g.computeVertexNormals();
  return g;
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
