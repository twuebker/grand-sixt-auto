import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RAPIER } from '../core/physics';
import { quality } from '../core/config';
import type { Assets } from '../core/assets';
import type { Site } from '../world/site';
import { InstanceCuller } from '../world/instanceCuller';
import { makeInstanced, trs, type InstanceSpec } from '../world/instancing';
import { worldUVMaterial } from '../world/materials';
import { streetLightPole, streetLightHead } from '../world/city';
import { mulberry32 } from '../world/layout';
import { buildRoadNet, type NetNode, type NetRoad, type RoadNet } from './roadNet';
import { makeAmbient } from './ambient';

/**
 * The coast road (`?env=coast`): a summer seaside. A coast road bends along the beach for ~900 m; in the middle a
 * small seaside town climbs inland with its own streets and junctions, a road winds up to a viewpoint, another loops
 * back to the coast over a hill, and a branch runs out to the lighthouse on the headland. Pastel houses with
 * terracotta roofs, palms along the promenade, umbrellas on the sand, sailing boats on the sea. Cars on the roads
 * and people on the promenade and pavements (scenic/ambient.ts).
 * Everything is generated in code from the road network (scenic/roadNet.ts); ~25 draw calls plus traffic.
 */
const SEA_Y = -0.75;
const rnd = mulberry32(1907);

/** where land meets sea (sea toward +Z): a wavy line, pushed out into a headland in the west for the lighthouse */
function shoreZ(x: number): number {
  const headland = 70 * Math.exp(-(((x + 385) / 55) ** 2));
  return 150 + 30 * Math.sin(x / 110) + 12 * Math.sin(x / 43 + 1.3) + headland;
}
/** the coast road's centre: behind the beach, following the shore more calmly */
const coastZ = (x: number) => 150 + 30 * Math.sin(x / 110) + 6 * Math.sin(x / 43 + 1.3) - 48;
const P = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const along = (x0: number, x1: number, step = 45) => {
  const out: THREE.Vector3[] = [];
  const n = Math.max(1, Math.round(Math.abs(x1 - x0) / step));
  for (let i = 1; i < n; i++) { const x = x0 + ((x1 - x0) * i) / n; out.push(P(x, 0, coastZ(x))); }
  return out;
};

function layout(): { nodes: NetNode[]; roads: NetRoad[] } {
  const c = (id: string, x: number) => ({ id, pos: P(x, 0, coastZ(x)) });
  const nodes: NetNode[] = [
    c('W', -470), c('J0', -300), c('J1', -110), c('J2', 0), c('J3', 115), c('J4', 330), c('E', 470),
    { id: 'T1', pos: P(-122, 0, coastZ(-110) - 92) }, { id: 'T2', pos: P(4, 0, coastZ(0) - 98) }, { id: 'T3', pos: P(124, 0, coastZ(115) - 86) },
    { id: 'V', pos: P(-70, 24, -235) }, { id: 'H', pos: P(255, 7, -105) },
    { id: 'L', pos: P(-388, 0.3, shoreZ(-388) - 26) },
  ];
  const coast = (a: string, b: string, x0: number, x1: number, pavement = 0): NetRoad =>
    ({ id: `${a}-${b}`, from: a, to: b, via: along(x0, x1), width: 10, speed: 60 / 3.6, pavement, centre: pavement ? 'dashed' : 'solid' });
  const town = { width: 8, speed: 30 / 3.6, pavement: 3 };
  const roads: NetRoad[] = [
    coast('W', 'J0', -470, -300), coast('J0', 'J1', -300, -110), coast('J1', 'J2', -110, 0, 4), coast('J2', 'J3', 0, 115, 4),
    coast('J3', 'J4', 115, 330), coast('J4', 'E', 330, 470),
    // the town: three streets up from the coast road, joined by a street across
    { id: 'J1-T1', from: 'J1', to: 'T1', via: [P(-118, 0, coastZ(-110) - 45)], ...town },
    { id: 'J2-T2', from: 'J2', to: 'T2', via: [P(-4, 0, coastZ(0) - 50)], ...town },
    { id: 'J3-T3', from: 'J3', to: 'T3', via: [P(122, 0, coastZ(115) - 42)], ...town },
    { id: 'T1-T2', from: 'T1', to: 'T2', via: [P(-58, 0, coastZ(-55) - 102)], ...town },
    { id: 'T2-T3', from: 'T2', to: 'T3', via: [P(66, 0, coastZ(60) - 98)], ...town },
    // up to the viewpoint (a dead end with room to turn), winding
    { id: 'T2-V', from: 'T2', to: 'V', via: [P(20, 2, -92), P(-8, 6, -128), P(-58, 10, -140), P(-30, 16, -185), P(-80, 21, -205)], width: 7.5, speed: 40 / 3.6 },
    // over the hill and back down to the coast
    { id: 'T3-H', from: 'T3', to: 'H', via: [P(170, 3, -60), P(215, 6, -118)], width: 8, speed: 50 / 3.6 },
    { id: 'H-J4', from: 'H', to: 'J4', via: [P(300, 6, -70), P(290, 4, 10), P(340, 2, 50)], width: 8, speed: 50 / 3.6 },
    // out to the lighthouse
    { id: 'J0-L', from: 'J0', to: 'L', via: [P(-330, 0, coastZ(-330) + 8), P(-370, 0.2, shoreZ(-370) - 40)], width: 7, speed: 30 / 3.6, centre: 'none' },
  ];
  return { nodes, roads };
}

let netCache: RoadNet | null = null;
const net = () => (netCache ??= (() => { const l = layout(); return buildRoadNet(l.nodes, l.roads); })());

/** the land: low near the coast, hills rising inland, the beach sloping into the sea */
function natural(x: number, z: number): number {
  const d = shoreZ(x) - z; // metres inland from the waterline
  if (d < 0) return SEA_Y - 0.4 + d * 0.06; // sea floor
  if (d < 34) return SEA_Y - 0.3 + (d / 34) * 1.3; // the beach
  const inland = Math.max(0, d - 120);
  return 0.25 + inland * 0.09 + 12 * smooth(150, 420, d) + 3 * Math.sin(x * 0.021) * Math.cos(z * 0.017) * smooth(60, 160, d)
    + 30 * smooth(330, 520, d);
}
function smooth(a: number, b: number, x: number): number { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }

function buildCoast(scene: THREE.Scene, world: RAPIER.World, assets: Assets) {
  const culler = new InstanceCuller();
  culler.shadowRadius = quality.shadowRange;
  const roads = net();
  const fixed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const far = quality.fogFar + 20;
  const addCulled = (m: THREE.InstancedMesh, dist: number) => { scene.add(m); culler.register(m, dist); };
  const lo = quality.tier === 'low';

  // ---------- terrain: carved flat under and beside the roads ----------
  const height = (x: number, z: number) => {
    const n = roads.nearest(x, z), h = natural(x, z);
    if (n.d === Infinity) return h;
    const under = n.y - (n.y > 0.5 ? 0.25 : 0.04); // just below the road (more on slopes: 5 m cells cut corners)
    return THREE.MathUtils.lerp(under, Math.max(h, n.d < n.half + 2 ? under : h), smooth(n.half + 1.5, n.half + 16, n.d));
  };
  const W = 1150, D = 820, CX = 0, CZ = -40, cell = lo ? 8 : 5;
  const terrain = new THREE.PlaneGeometry(W, D, Math.round(W / cell), Math.round(D / cell)).rotateX(-Math.PI / 2).translate(CX, 0, CZ);
  const tp = terrain.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < tp.count; i++) tp.setY(i, height(tp.getX(i), tp.getZ(i)));
  terrain.computeVertexNormals();
  const tn = terrain.getAttribute('normal') as THREE.BufferAttribute, cols = new Float32Array(tp.count * 3), col = new THREE.Color();
  const SAND = new THREE.Color(0xe6d3a2), WET = new THREE.Color(0xb9a77d), GRASS = new THREE.Color(0x86a85e), DRY = new THREE.Color(0xa8a265), ROCK = new THREE.Color(0x9a8f80);
  for (let i = 0; i < tp.count; i++) {
    const x = tp.getX(i), z = tp.getZ(i), y = tp.getY(i), d = shoreZ(x) - z;
    const steep = smooth(0.9, 0.7, tn.getY(i));
    col.copy(GRASS).lerp(DRY, smooth(80, 300, d) * 0.7 + 0.15 * Math.sin(x * 0.05) * Math.sin(z * 0.04));
    col.lerp(SAND, smooth(44, 30, d)).lerp(WET, smooth(4, -2, d)).lerp(ROCK, steep * 0.8);
    if (y < SEA_Y - 0.2) col.copy(WET).multiplyScalar(0.8);
    cols.set([col.r, col.g, col.b], i * 3);
  }
  terrain.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  const ground = new THREE.Mesh(terrain, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
  ground.receiveShadow = true;
  scene.add(ground);
  world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(tp.array), new Uint32Array(terrain.index!.array)).setFriction(0.7), fixed);

  // ---------- roads: asphalt (with a collider of its own: smooth on the hill roads), markings, pavements ----------
  const asphalt = worldUVMaterial({ c: assets.tex.asphalt_c, n: assets.tex.asphalt_n, orm: assets.tex.asphalt_orm }, 4.5, { macro: 0.35, normalScale: 0.8 });
  const roadMesh = new THREE.Mesh(roads.asphalt, asphalt);
  roadMesh.receiveShadow = true;
  scene.add(roadMesh);
  const ap = roads.asphalt.getAttribute('position') as THREE.BufferAttribute;
  world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(ap.array), new Uint32Array(roads.asphalt.index!.array)).setFriction(0.7), fixed);
  scene.add(new THREE.Mesh(roads.markings, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })));
  if (roads.pavements) {
    const paving = worldUVMaterial({ c: assets.tex.sidewalk_c, n: assets.tex.sidewalk_n, orm: assets.tex.sidewalk_orm }, 2.5, { color: 0xf3e7d3 });
    const pv = new THREE.Mesh(roads.pavements, paving);
    pv.receiveShadow = true;
    scene.add(pv);
  }

  // ---------- the sea, and a line of surf along the beach ----------
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000).rotateX(-Math.PI / 2).translate(0, SEA_Y, 1500),
    new THREE.MeshStandardMaterial({ color: 0x1f7f9a, roughness: 0.07, metalness: 0.15, transparent: true, opacity: 0.9, envMapIntensity: 1.3 }));
  sea.receiveShadow = true;
  scene.add(sea);
  const surf: number[] = [], surfIdx: number[] = [];
  for (let x = -560, k = 0; x <= 560; x += 4, k++) {
    const z = shoreZ(x);
    surf.push(x, SEA_Y + 0.03, z - 0.4, x, SEA_Y + 0.03, z + 2.2);
    if (k) { const b = (k - 1) * 2; surfIdx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
  }
  const surfGeo = new THREE.BufferGeometry();
  surfGeo.setAttribute('position', new THREE.Float32BufferAttribute(surf, 3));
  surfGeo.setIndex(surfIdx);
  surfGeo.computeVertexNormals();
  scene.add(new THREE.Mesh(surfGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, roughness: 0.4, side: THREE.DoubleSide, depthWrite: false })));

  // ---------- houses: pastel walls with windows and shutters, terracotta roofs (two draws) ----------
  const houses: InstanceSpec[] = [], roofs: InstanceSpec[] = [];
  const PASTEL = [0xf7e3c4, 0xf4c9b8, 0xfbf3e4, 0xd8e7d8, 0xf2d48f, 0xe7c9dd, 0xcfe0ea, 0xf6dcc0, 0xffffff];
  const taken: THREE.Vector3[] = [];
  for (let k = 0; k < 4000 && houses.length < (lo ? 55 : 80); k++) {
    const x = -260 + rnd() * 560, z = -230 + rnd() * 300;
    const w = 8 + rnd() * 5, dpt = 8 + rnd() * 5, floors = 2 + Math.floor(rnd() * 2), h = floors * 3.1;
    const n = roads.nearest(x, z), back = Math.max(w, dpt) / 2 + 3; // the house clear of the road and its pavement
    if (n.d < n.half + back || n.d > n.half + back + 16 || shoreZ(x) - z < 70) continue;
    const p = new THREE.Vector3(x, 0, z);
    if (taken.some((q) => q.distanceTo(p) < 13)) continue;
    taken.push(p);
    const y = height(x, z) - 0.3, yaw = Math.atan2(n.dx, n.dz);
    houses.push({ matrix: trs(x, y + h / 2, z, w, h + 0.6, dpt, yaw), color: PASTEL[Math.floor(rnd() * PASTEL.length)] });
    roofs.push({ matrix: trs(x, y + h + 0.3, z, w * 1.12, 1.6 + rnd() * 0.8, dpt * 1.12, yaw), color: new THREE.Color(0xb5583a).multiplyScalar(0.85 + rnd() * 0.3) });
    world.createCollider(RAPIER.ColliderDesc.cuboid(w / 2, h / 2 + 0.3, dpt / 2).setTranslation(x, y + h / 2, z)
      .setRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)).setFriction(0.8), fixed);
  }
  addCulled(makeInstanced(new THREE.BoxGeometry(1, 1, 1), wallMaterial(), houses, { castShadow: true }), far);
  addCulled(makeInstanced(hipRoof(), new THREE.MeshStandardMaterial({ roughness: 0.8 }), roofs, { castShadow: !lo }), far);

  // ---------- palms: along the promenade, in the town, scattered on the hills (two draws) ----------
  const trunks: InstanceSpec[] = [], crowns: InstanceSpec[] = [];
  const palm = (x: number, z: number, s = 0.85 + rnd() * 0.35) => {
    const y = height(x, z) - 0.1, yaw = rnd() * Math.PI * 2;
    trunks.push({ matrix: trs(x, y, z, s, s, s, yaw) });
    world.createCollider(RAPIER.ColliderDesc.cylinder(3.5 * s, 0.28 * s).setTranslation(x, y + 3.5 * s, z), fixed);
    crowns.push({ matrix: trs(x, y, z, s, s, s, yaw), color: new THREE.Color(0x4f8a3a).multiplyScalar(0.85 + rnd() * 0.3) });
  };
  for (const r of roads.roads) {
    if (!r.def.pavement) continue;
    // every ~14 m on the sea side of the promenade, every ~22 m on town streets
    const every = r.def.id.startsWith('J') && r.def.width === 10 ? 7 : 11;
    for (let i = 3; i < r.points.length - 3; i += every) {
      const a = r.points[i], b = r.points[i + 1], sx = -(b.z - a.z), sz = b.x - a.x, l = Math.hypot(sx, sz) || 1, off = r.half + r.def.pavement + 1.2;
      palm(a.x + (sx / l) * off, a.z + (sz / l) * off);
      if (r.def.width !== 10) palm(a.x - (sx / l) * off, a.z - (sz / l) * off);
    }
  }
  for (let k = 0; k < 900 && trunks.length < (lo ? 110 : 170); k++) {
    const x = (rnd() - 0.5) * 1000, z = -330 + rnd() * 450, n = roads.nearest(x, z), d = shoreZ(x) - z;
    if (n.d < n.half + 5 || d < 28 || taken.some((q) => Math.hypot(q.x - x, q.z - z) < 9)) continue;
    palm(x, z);
  }
  addCulled(makeInstanced(palmTrunk(), new THREE.MeshStandardMaterial({ color: 0x8a6d4e, roughness: 0.9 }), trunks, { castShadow: !lo }), far);
  addCulled(makeInstanced(palmCrown(), new THREE.MeshStandardMaterial({ roughness: 0.75, side: THREE.DoubleSide }), crowns, { castShadow: !lo }), far);

  // ---------- the beach: umbrellas in summer colours and loungers (three draws) ----------
  const poles: InstanceSpec[] = [], shades: InstanceSpec[] = [], beds: InstanceSpec[] = [];
  const SUMMER = [0xe8483b, 0xffffff, 0x2f7fd1, 0xf5c430, 0xf08a24, 0x31a58b];
  for (let x = -250; x < 260; x += 9 + rnd() * 6) {
    for (const d of [10, 18]) {
      if (rnd() < 0.25) continue;
      const z = shoreZ(x) - d - rnd() * 2, y = height(x, z);
      poles.push({ matrix: trs(x, y, z) });
      shades.push({ matrix: trs(x, y + 2.3, z, 1, 1, 1, rnd() * 6), color: SUMMER[Math.floor(rnd() * SUMMER.length)] });
      for (const side of [-1, 1]) beds.push({ matrix: trs(x + side * 1.1, y + 0.18, z + 0.6, 0.65, 0.12, 1.9, 0.1 * side), color: 0xf4f1ea });
    }
  }
  addCulled(makeInstanced(new THREE.CylinderGeometry(0.035, 0.035, 2.4, 6).translate(0, 1.2, 0), new THREE.MeshStandardMaterial({ color: 0xdedede }), poles), far * 0.5);
  addCulled(makeInstanced(new THREE.ConeGeometry(1.5, 0.55, 10, 1, true), new THREE.MeshStandardMaterial({ roughness: 0.8, side: THREE.DoubleSide }), shades, { castShadow: !lo }), far * 0.6);
  addCulled(makeInstanced(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.7 }), beds), far * 0.4);

  // ---------- street lights along the coast road, on the land side (two draws) ----------
  const lights: InstanceSpec[] = [];
  for (const r of roads.roads) {
    if (r.def.width !== 10) continue;
    for (let i = 4; i < r.points.length - 4; i += 18) {
      const a = r.points[i], b = r.points[i + 1], dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
      const sx = dz / l, sz = -dx / l, off = r.half + (r.def.pavement ?? 0) + 0.8; // to the left of travel = inland
      lights.push({ matrix: trs(a.x + sx * off, a.y, a.z + sz * off, 1, 1, 1, Math.atan2(-sx, -sz)) });
    }
  }
  const metal = new THREE.MeshStandardMaterial({ color: 0x3c4046, roughness: 0.45, metalness: 0.7 });
  addCulled(makeInstanced(streetLightPole(), metal, lights, { castShadow: !lo }), far);
  addCulled(makeInstanced(streetLightHead(), metal, lights), far);

  // ---------- the lighthouse on the headland, and sailing boats ----------
  const lhx = -398, lhz = shoreZ(-398) - 12;
  scene.add(lighthouse(lhx, height(lhx, lhz) - 0.2, lhz));
  world.createCollider(RAPIER.ColliderDesc.cylinder(10, 2.3).setTranslation(lhx, height(lhx, lhz) + 9.8, lhz), fixed);
  world.createCollider(RAPIER.ColliderDesc.cuboid(3, 1.5, 2.5).setTranslation(lhx + 4.5, height(lhx, lhz) + 1.3, lhz), fixed);
  const hulls: InstanceSpec[] = [], sails: InstanceSpec[] = [];
  for (let i = 0; i < 9; i++) {
    const x = -420 + rnd() * 840, z = shoreZ(x) + 60 + rnd() * 260, yaw = rnd() * Math.PI * 2, s = 0.8 + rnd() * 0.6;
    hulls.push({ matrix: trs(x, SEA_Y + 0.15, z, s, s, s, yaw) });
    sails.push({ matrix: trs(x, SEA_Y + 0.15, z, s, s, s, yaw), color: rnd() < 0.3 ? 0xe8483b : 0xfaf8f2 });
  }
  scene.add(makeInstanced(boatHull(), new THREE.MeshStandardMaterial({ color: 0xf6f6f2, roughness: 0.5 }), hulls));
  scene.add(makeInstanced(boatSail(), new THREE.MeshStandardMaterial({ roughness: 0.7, side: THREE.DoubleSide }), sails));

  return { culler, addFurniture: () => { /* no city furniture by the sea */ } };
}

// ---------- shapes ----------

/** White wall with rows of windows and green shutters; tinted per house by the instance colour. */
function wallMaterial(): THREE.MeshStandardMaterial {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 256, 256);
  for (let row = 0; row < 3; row++) for (let k = 0; k < 3; k++) {
    const x = 28 + k * 78, y = 30 + row * 78;
    g.fillStyle = '#3f6f5a'; g.fillRect(x - 12, y, 10, 40); g.fillRect(x + 34, y, 10, 40); // shutters
    g.fillStyle = '#2b3440'; g.fillRect(x, y, 32, 40);
    g.fillStyle = '#cfd8de'; g.fillRect(x + 15, y, 2, 40); g.fillRect(x, y + 18, 32, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 });
}

/** A low hipped roof over a unit footprint, from y = 0 to 1. */
function hipRoof(): THREE.BufferGeometry {
  return new THREE.ConeGeometry(Math.SQRT1_2, 1, 4, 1).rotateY(Math.PI / 4).translate(0, 0.5, 0);
}

/** A slightly leaning palm trunk, 7 m. */
function palmTrunk(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.16, 0.26, 7, 7, 6).translate(0, 3.5, 0);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setX(i, p.getX(i) + 0.012 * y * y); }
  g.computeVertexNormals();
  return g;
}

/** Eight drooping fronds at the top of the trunk (palmTrunk's lean). */
function palmCrown(): THREE.BufferGeometry {
  const leaves: THREE.BufferGeometry[] = [];
  const top = new THREE.Vector3(0.012 * 49, 7, 0);
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2, pos: number[] = [], L = 3.4, N = 6;
    for (let i = 0; i <= N; i++) {
      const u = i / N, w = 0.5 * Math.sin(Math.PI * Math.min(1, u * 1.1)) + 0.05;
      const r = u * L, y = 0.6 * u - 1.6 * u * u; // up, then drooping
      for (const s of [-1, 1]) pos.push(Math.cos(a) * r - Math.sin(a) * w * s, y + Math.abs(s) * 0.05 * (1 - u), Math.sin(a) * r + Math.cos(a) * w * s);
    }
    const idx: number[] = [];
    for (let i = 0; i < N; i++) { const b = i * 2; idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    leaves.push(g.toNonIndexed().translate(top.x, top.y, top.z));
  }
  const g = mergeGeometries(leaves)!;
  g.computeVertexNormals();
  return g;
}

function lighthouse(x: number, y: number, z: number): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  const paint = (g: THREE.BufferGeometry, c: number) => {
    const n = g.getAttribute('position').count, col = new THREE.Color(c), a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) a.set([col.r, col.g, col.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color') g.deleteAttribute(k);
    parts.push(g.index ? g.toNonIndexed() : g);
  };
  for (let i = 0; i < 6; i++) paint(new THREE.CylinderGeometry(2.3 - (i + 1) * 0.12, 2.3 - i * 0.12, 2.8, 16).translate(0, 1.4 + i * 2.8, 0), i % 2 ? 0xc8302c : 0xf6f4ee);
  paint(new THREE.CylinderGeometry(2.1, 2.1, 0.4, 16).translate(0, 17, 0), 0x2b2f35);
  paint(new THREE.CylinderGeometry(1.2, 1.2, 1.8, 12).translate(0, 18.1, 0), 0xfff1b8);
  paint(new THREE.ConeGeometry(1.5, 1.4, 12).translate(0, 19.7, 0), 0xc8302c);
  paint(new THREE.BoxGeometry(6, 3, 5).translate(4.5, 1.5, 0), 0xf6f4ee);
  const m = new THREE.Mesh(mergeGeometries(parts)!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }));
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}

function boatHull(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-1.3, 0); s.lineTo(1.3, 0); s.lineTo(1.1, -0.7); s.lineTo(-1.1, -0.7); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 7, bevelEnabled: false }).translate(0, 0.5, -3.5);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) { const z = p.getZ(i); if (z > 2) p.setX(i, p.getX(i) * (1 - (z - 2) / 2)); } // pointed bow
  g.computeVertexNormals();
  return g;
}

function boatSail(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.8, -2.2, 0, 8.5, 0.2, 0, 0.8, 1.6], 3));
  g.computeVertexNormals();
  return mergeGeometries([g, new THREE.CylinderGeometry(0.06, 0.06, 9, 5).translate(0, 4.8, 0.3).toNonIndexed()].map((x) => { for (const k of Object.keys(x.attributes)) if (k !== 'position' && k !== 'normal') x.deleteAttribute(k); return x; }))!;
}

// ---------- where things start ----------
function start(): { pos: THREE.Vector3; yaw: number; player: THREE.Vector3 } {
  const lane = net().graph.lanes.find((l) => l.id === 'J2-J3>')!;
  const i = Math.min(10, lane.points.length - 2), p = lane.points[i], q = lane.points[i + 1];
  const yaw = Math.atan2(q.x - p.x, q.z - p.z);
  // the player beside the car, a step from its right side (toward the sea), within reach of E
  const right = new THREE.Vector3(-Math.cos(yaw), 0, Math.sin(yaw));
  return { pos: p.clone().setY(0.1), yaw, player: p.clone().addScaledVector(right, 2.1).setY(0.3) };
}
let startCache: ReturnType<typeof start> | null = null;
const begin = () => (startCache ??= start());

/** footpaths for the people: the middle of every pavement (promenade and town streets), on both sides */
function footpaths(): THREE.Vector3[][] {
  const out: THREE.Vector3[][] = [];
  for (const r of net().roads) {
    const pw = r.def.pavement ?? 0;
    if (!pw) continue;
    for (const side of [1, -1]) {
      out.push(r.points.map((p, i) => {
        const a = r.points[Math.max(0, i - 1)], b = r.points[Math.min(r.points.length - 1, i + 1)];
        const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1, off = (r.half + pw / 2) * side;
        return new THREE.Vector3(p.x - (dz / l) * off, p.y + 0.02, p.z + (dx / l) * off);
      }));
    }
  }
  return out;
}

export const COAST_SITE: Site = {
  id: 'coast',
  build: (scene, world, assets) => buildCoast(scene, world, assets),
  get cars() { const s = begin(); return [{ pos: s.pos, yaw: s.yaw }]; },
  get player() { return begin().player; },
  get cameraYaw() { return begin().yaw; },
  streetLife: false,
  ambient: ({ scene, world, trafficLo, variants, avoid }) => {
    const n = net();
    return makeAmbient(scene, world, n.graph, n.junctionOf, trafficLo, variants, avoid, { trafficShare: 1, paths: footpaths(), walkers: 22 });
  },
};
