import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import { quality } from '../core/config';
import type { Assets } from '../core/assets';
import type { Site } from './site';
import { InstanceCuller, SHADOW_ONLY_LAYER } from './instanceCuller';
import { makeInstanced, trs, type InstanceSpec } from './instancing';
import { facadeNight, worldUVMaterial } from './materials';
import type { StreetLamp } from './layout';
import { streetLightPole, streetLightHead, treeTrunk, treeCrown } from './city';
import { buildShowroom, type Arrange, type Placement, type Showroom } from '../product/showroom';
import { CarCard, testDriveIn } from '../product/carCard';
import { LINEUP, lookOf, whiteMode, WHITE, defaultPaint } from '../product/fleet';
import { fetchCarFile } from '../car/carFile';
import { MockAdvisor, type TestEnv } from '../advisor/advisor';
import { LlmAdvisor } from '../advisor/llmAdvisor';
import { AdvisorChat } from '../advisor/chat';
import type { DisplayCar } from '../product/showroom';
import type { SiteControls } from './site';
import { isTouch } from '../core/config';
import { registerLotChat } from '../product/visit';
import { LOGO, logoMaterial } from '../product/livery';
import { booking, saveBooking } from '../product/booking';
import { showWelcome } from '../product/welcome';

/**
 * The Sixt lot, where the game opens: a compact branch forecourt. A paved plaza with an aisle down the middle; the
 * fleet stands on both sides at 45° (herringbone), noses toward the aisle and logo sides toward the entrance, the
 * nice cars near the entrance (on the right the motorbike first) and the vans and trucks further in. At the end the big Sixt sign between flags; on
 * the left the branch building, on the right a welcome totem, planters and benches; hedges and trees around.
 * The player starts at the entrance, a few steps from the first cars; the advisor's speech bubble says what to do.
 */
const AISLE = 4.2;              // half width of the aisle, up to the cars' noses
const ENTRY_Z = 13;             // the plaza's open (entrance) edge
const KERB_H = 0.15;
/** near the entrance → further in, on each side. Browsing order (← →): a U round the aisle, the left side from the
 *  entrance to the end, then the right side from the end back to the entrance (no jumping across the aisle) */
const LEFT = ['hyper-gt', 'sports', 'luxury', 'suv', 'pickup-electric', 'box-truck']; // the Hyper GT first: the fastest car, nearest the entrance
const RIGHT = ['motorbike', 'supercar', 'premium', 'pickup', 'transporter'];
let signZ = -34;

/** The herringbone: every car's long axis at 45°, as close to the next as its width allows (plus room for doors). */
const arrange: Arrange = (cars) => {
  const half = new Map(cars.map((c) => [c.id, c.half]));
  const out = new Map<string, Placement>();
  let order = 0;
  const orderOf = new Map<string, number>();
  for (const id of [...LEFT, ...RIGHT.slice().reverse()]) orderOf.set(id, order++);
  let far = 0;
  for (const [ids, side] of [[LEFT, -1], [RIGHT, 1]] as const) {
    const yaw = side < 0 ? Math.PI / 4 : -Math.PI / 4, ux = Math.sin(yaw), uz = Math.cos(yaw);
    let prev: { x: number; z: number; w: number } | null = null;
    for (const id of ids) {
      const h = half.get(id);
      if (!h) continue;
      // the nose corner nearest the aisle sits on its edge
      const x = side * (AISLE + (h.z + h.x) * Math.SQRT1_2);
      let z = side < 0 || h.z < 1.5 ? 5 : 2.5; // a long car on the right starts further in, clear of the welcome totem
      if (prev) {
        const need = prev.w + h.x + 1.4;
        z = prev.z - 1;
        while (Math.abs((x - prev.x) * uz - (z - prev.z) * ux) < need) z -= 0.1;
      }
      out.set(id, { x, z, yaw, order: orderOf.get(id) ?? 99 });
      prev = { x, z, w: h.x };
      far = Math.min(far, z - h.z);
    }
  }
  signZ = far - 7;
  return cars.map((c) => out.get(c.id) ?? { x: 0, z: -60, yaw: 0, order: 99 });
};

const PLAZA_X = 19, PLAZA_FAR = -35, SIGN_Z = -27;

function buildLot(scene: THREE.Scene, world: RAPIER.World, assets: Assets) {
  const culler = new InstanceCuller();
  culler.shadowRadius = quality.shadowRange;
  const fixed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const box = (cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, yaw = 0) =>
    world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(cx, cy, cz)
      .setRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)).setFriction(0.8), fixed);
  const unitBox = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const far = quality.fogFar + 20;
  const addCulled = (m: THREE.InstancedMesh, dist: number) => { scene.add(m); culler.register(m, dist); };
  const lo = quality.tier === 'low';
  const plazaW = PLAZA_X * 2, plazaD = ENTRY_Z - PLAZA_FAR, plazaZ = (ENTRY_Z + PLAZA_FAR) / 2;

  // ---------- ground: lawn all round, the paved plaza, the aisle down its middle ----------
  const grass = new THREE.Mesh(new THREE.PlaneGeometry(900, 900).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x6f8f4e, roughness: 1 }));
  grass.receiveShadow = true;
  scene.add(grass);
  // 100 m collider tiles (one huge box makes the walking capsule's shape casts imprecise, see city.ts)
  for (let x = -250; x <= 250; x += 100) for (let z = -250; z <= 250; z += 100) box(x, -1, z, 50, 1, 50);
  const plaza = new THREE.Mesh(new THREE.PlaneGeometry(plazaW, plazaD).rotateX(-Math.PI / 2),
    worldUVMaterial({ c: assets.tex.sidewalk_c, n: assets.tex.sidewalk_n, orm: assets.tex.sidewalk_orm }, 2.4, { color: 0xf1ece3, macro: 0.12 }));
  plaza.position.set(0, 0.015, plazaZ);
  plaza.receiveShadow = true;
  scene.add(plaza);
  showSpot = new THREE.SpotLight(0xfff1e0, 0, 16, 0.62, 0.7, 1.6);
  showSpot.position.set(0, 7, 0);
  scene.add(showSpot, showSpot.target);
  const aisleLen = ENTRY_Z + 1 - (SIGN_Z + 3);
  const aisle = new THREE.Mesh(new THREE.PlaneGeometry(AISLE * 2 + 0.6, aisleLen).rotateX(-Math.PI / 2),
    worldUVMaterial({ c: assets.tex.asphalt_c, n: assets.tex.asphalt_n, orm: assets.tex.asphalt_orm }, 4.5, { color: 0x9a9ea4, macro: 0.2, normalScale: 0.5 }));
  aisle.position.set(0, 0.022, ENTRY_Z + 1 - aisleLen / 2);
  aisle.receiveShadow = true;
  scene.add(aisle);

  // ---------- markings: orange aisle edges, a dashed centre line (one draw) and the Sixt logo on the floor ----------
  const lines: InstanceSpec[] = [];
  const ORANGE = 0xff5f00, WHITE = 0xf4f4f0;
  for (const s of [-1, 1]) lines.push({ matrix: trs(s * (AISLE + 0.3), 0.024, ENTRY_Z + 1 - aisleLen / 2, 0.22, 0.01, aisleLen), color: ORANGE });
  for (let z = 2; z > SIGN_Z + 4; z -= 4) lines.push({ matrix: trs(0, 0.024, z, 0.16, 0.01, 2), color: WHITE });
  scene.add(makeInstanced(unitBox, new THREE.MeshStandardMaterial({ roughness: 0.6 }), lines));
  const logoW = 5.2, floorLogo = new THREE.Mesh(new THREE.PlaneGeometry(logoW, logoW / LOGO.white.aspect).rotateX(-Math.PI / 2), logoMaterial(LOGO.white.texture));
  floorLogo.position.set(0, 0.03, 8.6);
  floorLogo.renderOrder = 1;
  scene.add(floorLogo);

  // ---------- kerb round the plaza, open at the entrance; hedges on the long sides (two draws) ----------
  const kerbs: InstanceSpec[] = [], hedges: InstanceSpec[] = [];
  const kerb = (cx: number, cz: number, sx: number, sz: number) => { kerbs.push({ matrix: trs(cx, 0, cz, sx, KERB_H, sz) }); box(cx, KERB_H / 2, cz, sx / 2, KERB_H / 2, sz / 2); };
  kerb(0, PLAZA_FAR - 0.15, plazaW + 0.6, 0.3);
  for (const s of [-1, 1]) {
    kerb(s * (PLAZA_X + 0.15), plazaZ, 0.3, plazaD);
    kerb(s * (PLAZA_X / 2 + AISLE / 2 + 2), ENTRY_Z + 0.15, PLAZA_X - AISLE - 4, 0.3); // the entrance stays open
    hedges.push({ matrix: trs(s * (PLAZA_X + 1.3), 0, plazaZ - 3, 1.4, 1.1, plazaD - 10), color: new THREE.Color(0x3f6b34) });
    box(s * (PLAZA_X + 1.3), 0.55, plazaZ - 3, 0.7, 0.55, (plazaD - 10) / 2);
  }
  scene.add(makeInstanced(unitBox, new THREE.MeshStandardMaterial({ color: 0xd8d4cc, roughness: 0.85 }), kerbs));

  // ---------- the Sixt branch on the left: white box, glass front to the aisle, an orange band, the logo ----------
  const bx = -PLAZA_X + 4.6, bz = -9, bw = 8, bd = 20, bh = 5.2;
  const white = new THREE.MeshStandardMaterial({ color: 0xf3f2ee, roughness: 0.6 });
  const building = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd).translate(bx - 0.6, bh / 2, bz), white);
  building.castShadow = building.receiveShadow = true;
  scene.add(building);
  const glass = new THREE.Mesh(new THREE.BoxGeometry(0.12, bh * 0.62, bd - 3).translate(bx + bw / 2 - 0.55, bh * 0.36, bz),
    new THREE.MeshStandardMaterial({ color: 0x1a2430, roughness: 0.05, metalness: 0.6, envMapIntensity: 1.6 }));
  scene.add(glass);
  const band = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.3, 0.55, bd + 0.3).translate(bx - 0.6, bh - 0.1, bz), new THREE.MeshStandardMaterial({ color: ORANGE, roughness: 0.5 }));
  scene.add(band);
  const facadeLogo = new THREE.Mesh(new THREE.PlaneGeometry(5, 5 / LOGO.black.aspect), logoMaterial(LOGO.black.texture));
  facadeLogo.rotation.y = Math.PI / 2;
  facadeLogo.position.set(bx + bw / 2 - 0.55, bh * 0.82, bz + 4.5);
  scene.add(facadeLogo);
  box(bx - 0.6, bh / 2, bz, bw / 2, bh / 2, bd / 2);

  // ---------- the welcome totem by the entrance, benches and planters on the right ----------
  const totem = new THREE.Mesh(new THREE.BoxGeometry(1.2, 4.2, 0.5).translate(AISLE + 3.4, 2.1, 10.5), new THREE.MeshStandardMaterial({ color: ORANGE, roughness: 0.55 }));
  totem.castShadow = true;
  scene.add(totem);
  const totemLogo = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 1.0 / LOGO.white.aspect), logoMaterial(LOGO.white.texture));
  totemLogo.position.set(AISLE + 3.4, 3.4, 10.76);
  scene.add(totemLogo);
  box(AISLE + 3.4, 2.1, 10.5, 0.6, 2.1, 0.25);
  const planters: InstanceSpec[] = [], shrubs: InstanceSpec[] = [], benches: InstanceSpec[] = [];
  const planter = (x: number, z: number) => {
    planters.push({ matrix: trs(x, 0, z, 1.3, 0.6, 1.3) });
    shrubs.push({ matrix: trs(x, 1.05, z, 0.9, 0.75, 0.9), color: new THREE.Color(0x4f7d3c).multiplyScalar(0.9 + Math.random() * 0.25) });
    box(x, 0.3, z, 0.65, 0.3, 0.65);
  };
  for (const s of [-1, 1]) { planter(s * (AISLE + 1.6), ENTRY_Z - 1.2); planter(s * (AISLE + 1.6), SIGN_Z + 1); }
  for (const z of [6, -2, -10, -18]) planter(PLAZA_X - 1.4, z);
  for (const z of [3, -14]) { benches.push({ matrix: trs(PLAZA_X - 1.2, 0, z + 3.5, 0.6, 0.45, 2.2) }); box(PLAZA_X - 1.2, 0.22, z + 3.5, 0.3, 0.22, 1.1); }
  const concrete = new THREE.MeshStandardMaterial({ color: 0xc9c5bd, roughness: 0.9 });
  scene.add(makeInstanced(unitBox, concrete, planters));
  scene.add(makeInstanced(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshStandardMaterial({ roughness: 0.85 }), shrubs, { castShadow: !lo }));
  scene.add(makeInstanced(unitBox, new THREE.MeshStandardMaterial({ color: 0x6b5442, roughness: 0.8 }), benches));

  // ---------- flags either side of the sign (two draws) ----------
  const poles: InstanceSpec[] = [], flags: InstanceSpec[] = [];
  const FLAG = [ORANGE, WHITE, 0x1b1b1d];
  for (let k = 0; k < 4; k++) for (const s of [-1, 1]) {
    const x = s * (12.5 + k * 1.8), z = SIGN_Z + 1.5 - k * 0.5;
    poles.push({ matrix: trs(x, 0, z, 0.08, 7.5, 0.08) });
    flags.push({ matrix: trs(x + s * 0.02, 5.6, z + 0.75, 0.04, 1.8, 1.4), color: FLAG[k % 3] });
    world.createCollider(RAPIER.ColliderDesc.cylinder(3.75, 0.1).setTranslation(x, 3.75, z), fixed);
  }
  const metal = new THREE.MeshStandardMaterial({ color: 0x3c4046, roughness: 0.45, metalness: 0.7 });
  scene.add(makeInstanced(unitBox, metal, poles));
  scene.add(makeInstanced(unitBox, new THREE.MeshStandardMaterial({ roughness: 0.7, side: THREE.DoubleSide }), flags));

  // ---------- trees round the plaza, light poles at its corners ----------
  const trunks: InstanceSpec[] = [], crowns: InstanceSpec[] = [];
  const tree = (x: number, z: number, s: number) => {
    trunks.push({ matrix: trs(x, 0, z, s, s, s) });
    crowns.push({ matrix: trs(x, 2.6 * s, z, s * 1.15, s * 1.15, s * 1.15), color: new THREE.Color(0x5b8a3e).multiplyScalar(0.85 + Math.random() * 0.3) });
  };
  for (let z = ENTRY_Z + 4; z > PLAZA_FAR - 8; z -= 7) for (const s of [-1, 1]) tree(s * (PLAZA_X + 4.5 + Math.random() * 2), z, 1.1 + Math.random() * 0.4);
  for (let x = -PLAZA_X; x <= PLAZA_X; x += 6) tree(x + Math.random() * 2, PLAZA_FAR - 5 - Math.random() * 3, 1.2 + Math.random() * 0.4);
  addCulled(makeInstanced(treeTrunk(), new THREE.MeshStandardMaterial({ color: 0x5a4636, roughness: 1 }), trunks, { castShadow: !lo }), far);
  addCulled(makeInstanced(treeCrown(quality.treeDetail), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), crowns, { castShadow: !lo }), far);
  const lights: InstanceSpec[] = [], lamps: StreetLamp[] = [];
  for (const [x, z, yaw] of [[-AISLE - 2.6, ENTRY_Z - 2.5, Math.PI / 2], [AISLE + 1.4, ENTRY_Z - 4, -Math.PI / 2], [PLAZA_X - 1, -24, -Math.PI / 2]] as const) {
    lights.push({ matrix: trs(x, 0, z, 1, 1, 1, yaw) });
    // its lens, for the night lights (sky/streetLights.ts): the lot is lit at night like a street
    const dx = Math.sin(yaw), dz = Math.cos(yaw);
    lamps.push({ x: x + dx * 1.75, y: 7.03, z: z + dz * 1.75, dx, dz });
    world.createCollider(RAPIER.ColliderDesc.cylinder(3.5, 0.13).setTranslation(x, 3.5, z), fixed);
  }
  addCulled(makeInstanced(streetLightPole(), metal, lights, { castShadow: true }), far);
  addCulled(makeInstanced(streetLightHead(), metal, lights), far);

  // ---------- the surroundings: a hedge round the grounds (stops the player), a ring of trees and building
  // silhouettes beyond it, so walking off the plaza doesn't show an empty field (four draws, cheap shapes) ----------
  const GX = 40, G_FRONT = 32, G_BACK = -60, HEDGE_H = 1.9;
  const fence = (cx: number, cz: number, sx: number, sz: number) => {
    hedges.push({ matrix: trs(cx, 0, cz, sx, HEDGE_H, sz), color: new THREE.Color(0x3a6431) });
    box(cx, HEDGE_H / 2, cz, sx / 2, HEDGE_H / 2, sz / 2);
  };
  for (const s of [-1, 1]) fence(s * GX, (G_FRONT + G_BACK) / 2, 1.4, G_FRONT - G_BACK + 1.4);
  fence(0, G_BACK, GX * 2, 1.4);
  fence(0, G_FRONT, GX * 2, 1.4);
  addCulled(makeInstanced(unitBox, new THREE.MeshStandardMaterial({ roughness: 0.9 }), hedges, { castShadow: !lo }), far);
  const outerTrunks: InstanceSpec[] = [], outerCrowns: InstanceSpec[] = [], blocks: InstanceSpec[] = [];
  const rnd = mulberry(7);
  const ring = (step: number, inset: number, add: (x: number, z: number) => void) => {
    for (let x = -GX - inset; x <= GX + inset; x += step) { add(x + rnd() * 2, G_BACK - inset - rnd() * 3); add(x + rnd() * 2, G_FRONT + inset + rnd() * 3); }
    for (let z = G_BACK - inset; z <= G_FRONT + inset; z += step) { add(-GX - inset - rnd() * 3, z + rnd() * 2); add(GX + inset + rnd() * 3, z + rnd() * 2); }
  };
  ring(6.5, 4, (x, z) => {
    const s = 1.1 + rnd() * 0.6;
    outerTrunks.push({ matrix: trs(x, 0, z, s, s, s) });
    outerCrowns.push({ matrix: trs(x, 3.1 * s, z, 1.9 * s, 2.2 * s, 1.9 * s, rnd() * 6), color: new THREE.Color(0x52803a).multiplyScalar(0.75 + rnd() * 0.35) });
  });
  const FACADES = [0xc9c3b8, 0xb5b0a8, 0xd8d2c6, 0x9fa4a8, 0xbfae98];
  ring(17, 34, (x, z) => {
    const w = 12 + rnd() * 10, d = 10 + rnd() * 8, h = 9 + rnd() * 18;
    blocks.push({ matrix: trs(x, 0, z, w, h, d, Math.floor(rnd() * 4) * Math.PI / 2), color: new THREE.Color(FACADES[Math.floor(rnd() * FACADES.length)]) });
  });
  addCulled(makeInstanced(new THREE.CylinderGeometry(0.12, 0.2, 2.8, 5).translate(0, 1.4, 0), new THREE.MeshStandardMaterial({ color: 0x5a4636, roughness: 1 }), outerTrunks), far);
  addCulled(makeInstanced(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true }), outerCrowns), far);
  addCulled(makeInstanced(unitBox, new THREE.MeshStandardMaterial({ roughness: 0.9 }), blocks), far + 60);

  return { culler, addFurniture: () => { /* no street furniture on the lot */ }, spots: { fronts: [], lamps } };
}

function mulberry(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Medium tier: the display cars' full meshes (~120k triangles) stop casting shadows; one coarse copy of them
 *  (vertex clustering on a ~7 cm grid, positions only) casts them instead, on the layer only the sun's shadow camera
 *  renders. The shadow pass then costs a fraction of the cars' triangles, and the shadows look the same. */
function cheapCarShadows(group: THREE.Object3D): void {
  const CELL = 0.07;
  const keyOf = new Map<string, number>(), out: number[] = [], tris = new Set<string>(), idx: number[] = [];
  const v = new THREE.Vector3();
  group.updateMatrixWorld(true);
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.castShadow || mesh.layers.mask !== 1) return;
    const pos = mesh.geometry.getAttribute('position'), index = mesh.geometry.getIndex();
    const n = index ? index.count : pos.count;
    const cell = (i: number) => {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      const k = `${Math.round(v.x / CELL)},${Math.round(v.y / CELL)},${Math.round(v.z / CELL)}`;
      let c = keyOf.get(k);
      if (c === undefined) { c = out.length / 3; keyOf.set(k, c); out.push(v.x, v.y, v.z); }
      return c;
    };
    for (let t = 0; t + 2 < n; t += 3) {
      const a = cell(index ? index.getX(t) : t), b = cell(index ? index.getX(t + 1) : t + 1), c = cell(index ? index.getX(t + 2) : t + 2);
      if (a === b || b === c || a === c) continue;
      const k = [a, b, c].sort((p, q) => p - q).join(',');
      if (tris.has(k)) continue;
      tris.add(k);
      idx.push(a, b, c);
    }
    mesh.castShadow = false;
  });
  if (!idx.length) return;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  geo.setIndex(idx);
  const proxy = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  proxy.castShadow = true;
  proxy.layers.set(SHADOW_ONLY_LAYER);
  proxy.name = 'ShowroomShadow';
  group.parent?.add(proxy);
}

/** Painted bay lines on the paving (one draw), once the cars stand: one line between two neighbouring cars and one
 *  at each end of a row, along the cars' 45°, from well behind their tails up to the aisle's edge (never on it). */
function addPads(scene: THREE.Scene, cars: DisplayCar[]): void {
  const lines: InstanceSpec[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  for (const side of [-1, 1]) {
    const row = cars.filter((c) => Math.sign(c.position.x) === side).sort((a, b) => b.position.z - a.position.z);
    if (!row.length) continue;
    const yaw = row[0].yaw, u = new THREE.Vector3(0, 0, 1).applyAxisAngle(up, yaw);
    const len = 2 * Math.max(...row.map((c) => c.half.z)) + 2.5;
    // the line positions: between neighbours, and half a spacing beyond each end
    const at: THREE.Vector3[] = [];
    for (let k = 0; k + 1 < row.length; k++) at.push(row[k].position.clone().add(row[k + 1].position).multiplyScalar(0.5));
    if (row.length > 1) {
      at.unshift(row[0].position.clone().multiplyScalar(1.5).addScaledVector(row[1].position, -0.5));
      const n = row.length;
      at.push(row[n - 1].position.clone().multiplyScalar(1.5).addScaledVector(row[n - 2].position, -0.5));
    }
    for (const m of at) {
      // along the line, the point at the aisle's edge (+0.4 m), and `len` back from there
      const tEdge = (side * (AISLE + 0.4) - m.x) / u.x;
      const mid = m.clone().addScaledVector(u, tEdge - len / 2);
      lines.push({ matrix: trs(mid.x, 0.02, mid.z, 0.14, 0.012, len, yaw) });
    }
  }
  scene.add(makeInstanced(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: 0xf6f6f2, roughness: 0.6 }), lines));
}

let showroom: Showroom | null = null;
let card: CarCard | null = null;
/** one showroom spot over the car whose card is open: at night the display cars stand in the dark otherwise. Added
 *  with the lot (off by day), so turning it on recompiles nothing. */
let showSpot: THREE.SpotLight | null = null;
let chat: AdvisorChat | null = null;

/** The advisor chat (src/advisor/): recommends cars of the lineup; "Show me" walks to the car on the lot. */
function startAdvisor(game: SiteControls): void {
  const cars = () => (showroom ? Promise.resolve(showroom.cars.map((c) => c.file)) : Promise.all(LINEUP.map((l) => fetchCarFile(l.car))));
  // Claude through the game's server; the simulated advisor without AI (?advisor=mock, or when the AI is offline)
  const mock = new MockAdvisor(cars);
  const advisor = new URLSearchParams(location.search).get('advisor') === 'mock' ? mock : new LlmAdvisor(cars, mock);
  chat = new AdvisorChat(advisor, {
    show: (carId, env) => {
      const i = showroom?.cars.findIndex((c) => c.file.id === carId) ?? -1;
      if (i < 0) return;
      if (isTouch) chat?.close(); // on a phone both are bottom sheets: the car card takes over
      showCar(i, game, env); // the card then offers the test drive the advisor suggested
    },
    testDrive: (carId, env) => testDriveIn(carId, env),
  });
  registerLotChat(() => chat?.open());
  controls = game;
  openPicked();
  // first visit of the session: say hello (not when "Show me" brought the customer straight to a car)
  if (!new URLSearchParams(location.search).get('pick')) showWelcome({ chat: () => chat?.open() });
}

/** `?pick=<car>` ("Show me" in the advisor chat during a test drive): that car's card, once the cars are there */
let controls: SiteControls | null = null;
function openPicked(): void {
  const id = new URLSearchParams(location.search).get('pick');
  const i = showroom?.cars.findIndex((c) => c.file.id === id) ?? -1;
  if (!id || i < 0 || !controls) return;
  history.replaceState(null, '', location.pathname + location.search.replace(/[?&]pick=[^&]*/, '').replace(/^&/, '?'));
  showCar(i, controls);
}

/** Where to stand to look at a display car: in the aisle, in front of its nose and a little toward the entrance,
 *  facing it. */
function viewpoint(car: DisplayCar): { position: THREE.Vector3; yaw: number } {
  const fwd = new THREE.Vector3(Math.sin(car.yaw), 0, Math.cos(car.yaw));
  const dir = fwd.add(new THREE.Vector3(-Math.sign(car.position.x) * 0.8, 0, 0)).normalize();
  const position = car.position.clone().addScaledVector(dir, car.half.z + 2.3).setY(0.2);
  return { position, yaw: Math.atan2(-dir.x, -dir.z) };
}

/** Show car i: walk the player there and open (or update) its card, with ← / → to the neighbours and, where the car
 *  comes in more than one colour, the colours to pick. The card's test drive goes to `env` (the city unless the
 *  advisor suggested another road). */
function showCar(i: number, game: SiteControls, env: TestEnv = 'city'): void {
  if (!showroom) return;
  const cars = showroom.cars, car = cars[i], id = car.file.id;
  const v = viewpoint(car);
  // desktop: the card covers the right of the screen, so look a little to the right and the car shows on the left.
  // Glide there (eased, 0.7 s) rather than cut: a cut made the chase camera swing and felt dizzy. The figure hides
  // while the card is open, so it neither slides across the picture nor stands in front of the car.
  game.movePlayer(v.position, v.yaw, isTouch ? 0 : -0.32, 0.7);
  game.setPlayerHidden(true);
  if (isTouch) game.frameAbove(0.2); // the card is a bottom sheet: show the car above it
  if (showSpot) { // at night only (the windows' night factor, 0 by day)
    showSpot.position.set(v.position.x * 0.4 + car.position.x * 0.6, 6.5, v.position.z * 0.4 + car.position.z * 0.6);
    showSpot.target.position.copy(car.position);
    showSpot.intensity = facadeNight.value * 160;
  }
  // white mode: white comes first (and is the only paint of a one-colour vehicle); its own colours after it
  const own = car.file.paints ?? [];
  const look = lookOf(id);
  const paints = whiteMode && look?.paintKey ? [WHITE, ...own.filter((c) => c.toLowerCase() !== WHITE)] : own;
  const canPaint = !!look?.paintKey && paints.length > 1;
  (card ??= new CarCard()).open({ ...car.file, paints }, (f) => testDriveIn(f.id, env), {
    prev: i > 0 ? () => showCar(i - 1, game, env) : undefined,
    next: i < cars.length - 1 ? () => showCar(i + 1, game, env) : undefined,
    driveLabel: { city: 'Test drive in the city', mountain: 'Test drive on the mountain road', 'snowy-mountain': 'Test drive on the snowy mountain road', highway: 'Test drive on the highway', 'highway-jam': 'Test drive in a highway jam' }[env],
    label: `${i + 1} / ${cars.length}`,
    onClose: () => { game.setPlayerHidden(false); game.frameAbove(0.5); if (showSpot) showSpot.intensity = 0; },
    paint: canPaint ? {
      current: booking().paint?.[id] ?? defaultPaint(id) ?? paints[0],
      pick: (hex) => {
        showroom?.paint(id, hex === own[0] ? null : hex);
        saveBooking({ paint: { ...booking().paint, [id]: hex } });
      },
    } : undefined,
  });
}

export const LOT_SITE: Site = {
  id: 'lot',
  build: buildLot,
  // no loose car: every car stands on display; pick one there and test-drive it
  cars: [],
  player: new THREE.Vector3(0, 0.1, ENTRY_Z - 3),
  cameraYaw: Math.PI, // looking down the aisle toward the sign
  streetLife: false,
  stream: async (scene, world, renderer, camera) => {
    showroom = await buildShowroom(scene, world, renderer, camera, arrange, () => ({ x: 0, z: Math.min(SIGN_Z, signZ), width: 18 }));
    addPads(scene, showroom.cars);
    if (quality.tier === 'medium') { const g = scene.getObjectByName('Showroom'); if (g) cheapCarShadows(g); }
    // the colours picked earlier in this visit (white mode: white where none was picked)
    for (const car of showroom.cars) {
      const id = car.file.id, hex = booking().paint?.[id] ?? defaultPaint(id);
      if (hex) showroom.paint(id, hex === car.file.paints?.[0] ? null : hex);
    }
    openPicked();
  },
  nearby: (p) => {
    const car = showroom?.nearest(p);
    if (!car) return null;
    return {
      label: `${isTouch ? 'Tap E' : 'Press E'} · ${car.file.name}`,
      run: (game) => showCar(showroom!.cars.indexOf(car), game),
    };
  },
  busy: () => (card?.blocking ?? false) || (chat?.blocking ?? false),
  start: (game) => startAdvisor(game),
};
