import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RAPIER } from '../core/physics';
import { quality } from '../core/config';
import type { Assets } from '../core/assets';
import type { Site } from './site';
import { InstanceCuller } from './instanceCuller';
import { makeInstanced, trs, type InstanceSpec } from './instancing';
import { worldUVMaterial } from './materials';
import { treeTrunk, treeCrown } from './city';
import { mulberry32 } from './layout';
import { buildRoadNet, type RoadNet } from '../scenic/roadNet';
import { makeAmbient } from '../scenic/ambient';

/**
 * A mountain pass (`?env=mountain`): a 2.5 km loop. From the valley it climbs the mountain's south face in a
 * serpentine, five ramps joined by four hairpins, to ~65 m, crosses the ridge and comes back down the east flank in
 * long sweeping bends. Now and then a car comes the other way (scenic/ambient.ts). By default in winter: snow-covered
 * slopes, an overcast sky with falling snow, and tyres that grip like on packed snow (Site.grip). With
 * `&weather=clear` (the advisor's summer mountain trips): green slopes and rock, the normal sky, dry grip.
 * Built from a road network (scenic/roadNet.ts) in the style of the tile city: the same asphalt, white edges and
 * yellow centre line, the city's trees as firs, the city's dark metal for the guard rails.
 */
const SNOWY = typeof location === 'undefined' || new URLSearchParams(location.search).get('weather') !== 'clear';
const WIDTH = 8;
const P = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** the centre line of the loop, valley → serpentine → ridge → descent → valley */
function loopPoints(): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  // the valley, coming from the east, round to the foot of the serpentine
  for (const [x, z] of [[-100, 284], [-158, 240], [-150, 182], [-118, 150]]) pts.push(P(x, 3, z));
  // the serpentine: ramps across the slope at 6.5 %, hairpins of radius 13 m at 4 %
  const X = 85, R = 13, Z0 = 140, RAMPS = 5;
  let y = 3.5;
  for (let k = 0; k < RAMPS; k++) {
    const dir = k % 2 ? -1 : 1, z = Z0 - k * 2 * R;
    for (let x = -dir * X; dir * x <= X; x += dir * 10) {
      if (x !== -dir * X) y += 0.065 * 10;
      pts.push(P(x, y, z + 2.5 * Math.sin(x / 23 + k)));
    }
    if (k === RAMPS - 1) break;
    for (let i = 1; i < 10; i++) {
      const a = (i / 10) * Math.PI;
      y += 0.04 * (Math.PI * R) / 10;
      pts.push(P(dir * (X + R * Math.sin(a)), y, z - R + R * Math.cos(a)));
    }
  }
  const top = y;
  // the last ramp ends on the east side: on over the ridge (a little higher still), then down the east flank in long
  // bends and back west along the valley floor
  const rest: [number, number][] = [[140, -10], [175, -70], [240, -60], [318, 10], [300, 100], [352, 170], [300, 250], [190, 292], [70, 300], [-30, 292]];
  const crest = 3;
  let len = 0;
  const end = pts[pts.length - 1];
  const lens = rest.map(([x, z], i) => { len += i ? Math.hypot(x - rest[i - 1][0], z - rest[i - 1][1]) : Math.hypot(x - end.x, z - end.z); return len; });
  rest.forEach(([x, z], i) => {
    const u = lens[i] / len;
    // up to the crest over the first quarter, then down to the valley floor, easing out at the bottom
    const h = u < 0.25 ? top + crest * Math.sin((u / 0.25) * Math.PI / 2) : 3 + (top + crest - 3) * (1 - smooth(0.25, 1, u));
    pts.push(P(x, h, z));
  });
  return pts;
}

function smooth(a: number, b: number, x: number): number { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }

let netCache: RoadNet | null = null;
const net = () => (netCache ??= (() => {
  const pts = loopPoints();
  // one road that ends where it starts: a loop (the start is a point in the valley)
  return buildRoadNet([{ id: 'S', pos: pts[0] }], [{ id: 'loop', from: 'S', to: 'S', via: pts.slice(1), width: WIDTH, speed: 60 / 3.6 }]);
})());

/** the land away from the road: the mountain inside the loop, mountains all round the valley, rolling detail */
function natural(x: number, z: number): number {
  const peak = 125 * Math.exp(-((x / 175) ** 2 + ((z + 40) / 150) ** 2));
  const rim = Math.max(0, Math.hypot(x, z * 1.15) - 420) * 0.55;
  const detail = 5 * Math.sin(x * 0.031) * Math.cos(z * 0.027) + 2.5 * Math.sin(x * 0.083 + z * 0.061);
  return 2 + peak + rim + detail;
}

function buildMountain(scene: THREE.Scene, world: RAPIER.World, assets: Assets) {
  const culler = new InstanceCuller();
  culler.shadowRadius = quality.shadowRange;
  const roads = net(), road = roads.roads[0];
  const rnd = mulberry32(2026);
  const fixed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const half = WIDTH / 2;

  // ---------- overcast winter light (a clear day keeps the sky of world/environment.ts) ----------
  if (SNOWY) {
    scene.background = new THREE.Color(0xc5ced6);
    scene.fog = new THREE.Fog(0xcbd3da, quality.fogNear * 0.5, Math.min(quality.fogFar, 320));
    scene.environmentIntensity = quality.envIntensity * 0.75;
    scene.traverse((o) => {
      if ((o as THREE.DirectionalLight).isDirectionalLight) (o as THREE.DirectionalLight).intensity *= 0.55;
      if ((o as THREE.HemisphereLight).isHemisphereLight) (o as THREE.HemisphereLight).intensity *= 2.2;
    });
  }

  // ---------- terrain: the slope between the ramps follows the road (a weighted blend of the road heights nearby),
  // the land further away is the mountain itself; just below the road under and beside it ----------
  const CELL = 24, buckets = new Map<string, THREE.Vector3[]>();
  for (const p of road.points) { const k = `${Math.floor(p.x / CELL)},${Math.floor(p.z / CELL)}`; (buckets.get(k) ?? buckets.set(k, []).get(k)!).push(p); }
  const REACH = 48;
  const height = (x: number, z: number) => {
    let sw = 0, swy = 0, dMin = Infinity, yMin = 0;
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL), n = Math.ceil(REACH / CELL);
    for (let dx = -n; dx <= n; dx++) for (let dz = -n; dz <= n; dz++) for (const p of buckets.get(`${cx + dx},${cz + dz}`) ?? []) {
      const d = Math.hypot(x - p.x, z - p.z);
      if (d >= REACH) continue;
      const w = (1 - d / REACH) ** 3 / (d + 1.5);
      sw += w; swy += w * p.y;
      if (d < dMin) { dMin = d; yMin = p.y; }
    }
    const nat = natural(x, z), wn = 0.004;
    const blended = (swy + wn * nat) / (sw + wn);
    // under the road and its shoulders: a little below the road surface
    if (dMin < half + 6) return THREE.MathUtils.lerp(yMin - 0.25, blended, smooth(half + 1.2, half + 6, dMin));
    return blended;
  };
  const GRID = 900, SEG = quality.tier === 'low' ? 110 : 160;
  const terrain = new THREE.PlaneGeometry(GRID, GRID, SEG, SEG).rotateX(-Math.PI / 2);
  const tp = terrain.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < tp.count; i++) tp.setY(i, height(tp.getX(i), tp.getZ(i)));
  terrain.computeVertexNormals();
  const tn = terrain.getAttribute('normal') as THREE.BufferAttribute, colors = new Float32Array(tp.count * 3), c = new THREE.Color();
  const snow = new THREE.Color(SNOWY ? 0xf1f4f8 : 0x5f7a45), rock = new THREE.Color(0x6e6a66), slush = new THREE.Color(SNOWY ? 0xbcc0c4 : 0x8a8478);
  for (let i = 0; i < tp.count; i++) {
    const steep = smooth(0.82, 0.62, tn.getY(i)), d = roads.nearest(tp.getX(i), tp.getZ(i)).d;
    c.copy(snow).lerp(slush, smooth(half + 4, half + 0.5, d)).lerp(rock, steep * 0.85);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  terrain.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const ground = new THREE.Mesh(terrain, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
  ground.receiveShadow = true;
  scene.add(ground);
  world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(tp.array), new Uint32Array(terrain.index!.array)).setFriction(0.6), fixed);

  // ---------- the road (with its own smooth collider) and its markings ----------
  const asphalt = worldUVMaterial({ c: assets.tex.asphalt_c, n: assets.tex.asphalt_n, orm: assets.tex.asphalt_orm }, 4.5, { macro: 0.35, normalScale: 0.8 });
  const roadMesh = new THREE.Mesh(roads.asphalt, asphalt);
  roadMesh.receiveShadow = true;
  scene.add(roadMesh);
  const ap = roads.asphalt.getAttribute('position') as THREE.BufferAttribute;
  world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(ap.array), new Uint32Array(roads.asphalt.index!.array)).setFriction(0.6), fixed);
  scene.add(new THREE.Mesh(roads.markings, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })));

  // ---------- guard rails on both sides: posts and rail segments in the city's dark metal (two draws) ----------
  const metal = new THREE.MeshStandardMaterial({ color: 0x3c4046, roughness: 0.45, metalness: 0.7 });
  const posts: InstanceSpec[] = [], rails: InstanceSpec[] = [];
  const RAIL_OFF = half + 0.7, STEP = 3, zAxis = new THREE.Vector3(0, 0, 1), pts = road.points;
  const railPoint = (i: number, sd: 1 | -1) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], p = pts[i];
    const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
    return new THREE.Vector3(p.x - (dz / l) * RAIL_OFF * sd, p.y, p.z + (dx / l) * RAIL_OFF * sd);
  };
  for (let i = 4; i + STEP < pts.length - 4; i += STEP) for (const sd of [1, -1] as const) {
    const a0 = railPoint(i, sd), a1 = railPoint(i + STEP, sd), dir = a1.clone().sub(a0), len = dir.length();
    dir.normalize();
    posts.push({ matrix: new THREE.Matrix4().makeTranslation(a0.x, a0.y, a0.z) });
    const q = new THREE.Quaternion().setFromUnitVectors(zAxis, dir), mid = a0.clone().add(a1).multiplyScalar(0.5).setY((a0.y + a1.y) / 2 + 0.62);
    rails.push({ matrix: new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, len + 0.05)) });
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.08, 0.45, len / 2).setTranslation(mid.x, mid.y - 0.1, mid.z).setRotation(q).setFriction(0.3), fixed);
  }
  const far = quality.fogFar + 20;
  const addCulled = (m: THREE.InstancedMesh, dist: number) => { scene.add(m); culler.register(m, dist); };
  addCulled(makeInstanced(new THREE.BoxGeometry(0.12, 0.75, 0.12).translate(0, 0.375, 0), metal, posts), far * 0.5);
  addCulled(makeInstanced(new THREE.BoxGeometry(0.05, 0.3, 1), metal, rails, { castShadow: quality.tier === 'high' }), far * 0.6);

  // ---------- firs: the city's trees, grown tall and narrow ----------
  const trunks: InstanceSpec[] = [], crowns: InstanceSpec[] = [];
  for (let k = 0; k < 4000 && crowns.length < (quality.tier === 'low' ? 380 : 520); k++) {
    const x = (rnd() - 0.5) * GRID * 0.94, z = (rnd() - 0.5) * GRID * 0.94;
    if (roads.nearest(x, z).d < half + 9) continue;
    const sc = 1.1 + rnd() * 0.7, y = height(x, z) - 0.15, g = 0.75 + rnd() * 0.3;
    trunks.push({ matrix: trs(x, y, z, sc, sc * 1.3, sc, rnd() * 6) });
    crowns.push({ matrix: trs(x, y + 3.4 * sc, z, sc * 0.75, sc * 1.7, sc * 0.75, rnd() * 6), color: SNOWY ? new THREE.Color(0.55 * g, 0.75 * g, 0.62 * g) : new THREE.Color(0.6 * g, 0.8 * g, 0.55 * g) });
  }
  addCulled(makeInstanced(treeTrunk(), new THREE.MeshStandardMaterial({ color: 0x4e3d2e, roughness: 1 }), trunks, { castShadow: quality.tier !== 'low' }), far);
  addCulled(makeInstanced(treeCrown(quality.treeDetail), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), crowns, { castShadow: quality.tier !== 'low' }), far);

  // ---------- far peaks around the valley (one draw) ----------
  const peaks: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + rnd() * 0.2, r = 640 + rnd() * 140, h = 170 + rnd() * 160;
    peaks.push(new THREE.ConeGeometry(130 + rnd() * 90, h, 7, 1).translate(Math.cos(a) * r, h / 2 + 30, Math.sin(a) * r).toNonIndexed());
  }
  const peakGeo = mergeGeometries(peaks)!;
  peakGeo.computeVertexNormals();
  scene.add(new THREE.Mesh(peakGeo, new THREE.MeshStandardMaterial({ color: SNOWY ? 0xe4e9ee : 0x8c939b, roughness: 1, fog: true })));

  return { culler, addFurniture: () => { /* none on the mountain */ } };
}

// ---------- falling snow: points in a box that follows the camera (one draw) ----------
let snowfall: THREE.Points | null = null;
const SNOW_BOX = new THREE.Vector3(70, 30, 70);
function makeSnowfall(scene: THREE.Scene): THREE.Points {
  const n = quality.tier === 'low' ? 900 : quality.tier === 'medium' ? 1600 : 2600, rnd = mulberry32(7);
  const p = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) p.set([(rnd() - 0.5) * SNOW_BOX.x, rnd() * SNOW_BOX.y, (rnd() - 0.5) * SNOW_BOX.z], i * 3);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const pts = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 0.09, transparent: true, opacity: 0.85, depthWrite: false }));
  pts.frustumCulled = false;
  scene.add(pts);
  return pts;
}

/** the test-drive car in the valley, on its lane, heading toward the serpentine; the player at the roadside */
function start() {
  const lane = net().graph.lanes.find((l) => l.id === 'loop>')!;
  const p = lane.points[12], q = lane.points[13], yaw = Math.atan2(q.x - p.x, q.z - p.z);
  const right = new THREE.Vector3(-Math.cos(yaw), 0, Math.sin(yaw));
  return { pos: p.clone().setY(p.y + 0.1), yaw, player: p.clone().addScaledVector(right, 1.9).setY(p.y + 0.3) }; // `p` is the lane centre: a step from the car, inside the guard rail
}
let startCache: ReturnType<typeof start> | null = null;
const begin = () => (startCache ??= start());

export const MOUNTAIN_SITE: Site = {
  id: 'mountain',
  build: (scene, world, assets) => {
    const out = buildMountain(scene, world, assets);
    if (SNOWY) snowfall = makeSnowfall(scene);
    return out;
  },
  get cars() { const s = begin(); return [{ pos: s.pos, yaw: s.yaw }]; },
  get player() { return begin().player; },
  get cameraYaw() { return begin().yaw; },
  streetLife: false,
  grip: SNOWY ? 0.45 : undefined, // packed snow, winter tyres; dry asphalt on a clear day
  // now and then a car: half the coast's traffic on one long road
  ambient: ({ scene, world, trafficLo, variants, avoid }) => {
    const n = net();
    return makeAmbient(scene, world, n.graph, n.junctionOf, trafficLo, variants, avoid, { trafficShare: 0.5, paths: [], walkers: 0 });
  },
  update: (dt, camera) => {
    if (!snowfall) return;
    // flakes live in world space (so they stream past a moving car), fall at ~1.6 m/s with a little drift, and wrap
    // around inside a box centred on the camera
    const p = snowfall.geometry.getAttribute('position') as THREE.BufferAttribute, a = p.array as Float32Array;
    const cx = camera.position.x, cy = camera.position.y - SNOW_BOX.y * 0.4, cz = camera.position.z;
    const wrap = (v: number, c: number, size: number) => c + ((((v - c + size / 2) % size) + size) % size) - size / 2;
    for (let i = 0; i < a.length; i += 3) {
      a[i + 1] -= 1.6 * dt;
      a[i] += Math.sin(a[i + 1] * 0.7 + i) * 0.25 * dt;
      a[i] = wrap(a[i], cx, SNOW_BOX.x);
      a[i + 1] = wrap(a[i + 1], cy + SNOW_BOX.y / 2, SNOW_BOX.y);
      a[i + 2] = wrap(a[i + 2], cz, SNOW_BOX.z);
    }
    p.needsUpdate = true;
  },
};
