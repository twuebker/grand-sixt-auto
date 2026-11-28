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

/**
 * A mountain road (`?env=mountain`): a 1.1 km loop that winds around a peak and climbs ~30 m. By default in winter:
 * snow-covered terrain, an overcast sky with falling snow, and tyres that grip like on packed snow (Site.grip).
 * With `&weather=clear` (the advisor's lake and summer trips): green slopes and rock, the normal sky, dry grip.
 * No traffic or pedestrians. Everything is generated in code, in the style of the tile city (world/tilemap): the same asphalt,
 * the same white edge and yellow centre markings, the same trees (city.ts) and the same dark metal for the guard rails.
 * Draw calls: terrain, road, markings, rail posts, rails, tree trunks, tree crowns, far peaks, snowfall (+ shadows).
 */
const ROAD_HALF = 4.2;            // 8.4 m wide road
const SAMPLES = 640;              // centre line points around the loop
const GRID = 640, SEG = 128;      // terrain: 640 m square, 5 m cells
/** winter (default) or a clear, dry day (`&weather=clear`) */
const SNOWY = typeof location === 'undefined' || new URLSearchParams(location.search).get('weather') !== 'clear';

/** centre line of the loop at parameter a (0..2π): radius and height vary smoothly; max grade ≈ 12 % */
function roadPoint(a: number, out = new THREE.Vector3()): THREE.Vector3 {
  const r = 175 + 38 * Math.sin(3 * a) + 18 * Math.sin(5 * a + 1);
  const y = 22 + 11 * Math.sin(a) + 5 * Math.sin(2 * a + 0.5);
  return out.set(Math.cos(a) * r, y, Math.sin(a) * r);
}

function smoothstep(a: number, b: number, x: number): number { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }

/** the land without the road: a central peak inside the loop, rising mountains outside, rolling detail */
function naturalHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const peak = 95 * Math.exp(-((r / 95) ** 2));
  const rim = Math.max(0, r - 250) * 0.55;
  const detail = 6 * Math.sin(x * 0.031) * Math.cos(z * 0.027) + 3 * Math.sin(x * 0.083 + z * 0.061) + 1.5 * Math.cos(z * 0.13 - x * 0.05);
  return 14 + peak + rim + detail;
}

export interface MountainRoad { points: THREE.Vector3[]; nearest(x: number, z: number): { d: number; y: number; i: number } }

function buildRoad(): MountainRoad {
  const points = Array.from({ length: SAMPLES }, (_, i) => roadPoint((i / SAMPLES) * Math.PI * 2));
  // coarse buckets for the nearest-segment search
  const cell = 40, buckets = new Map<string, number[]>();
  points.forEach((p, i) => { const k = `${Math.floor(p.x / cell)},${Math.floor(p.z / cell)}`; (buckets.get(k) ?? buckets.set(k, []).get(k)!).push(i); });
  const nearest = (x: number, z: number) => {
    let best = { d: Infinity, y: 0, i: 0 };
    const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (const i of buckets.get(`${cx + dx},${cz + dz}`) ?? []) {
      const a = points[i], b = points[(i + 1) % SAMPLES];
      const abx = b.x - a.x, abz = b.z - a.z, t = Math.min(1, Math.max(0, ((x - a.x) * abx + (z - a.z) * abz) / (abx * abx + abz * abz)));
      const px = a.x + abx * t, pz = a.z + abz * t, d = Math.hypot(x - px, z - pz);
      if (d < best.d) best = { d, y: a.y + (b.y - a.y) * t, i };
    }
    return best;
  };
  return { points, nearest };
}

function buildMountain(scene: THREE.Scene, world: RAPIER.World, assets: Assets) {
  const culler = new InstanceCuller();
  culler.shadowRadius = quality.shadowRange;
  const road = buildRoad();
  const rnd = mulberry32(2026);
  const fixed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());

  // ---------- overcast winter light (a clear day keeps the sky of world/environment.ts) ----------
  if (SNOWY) {
  scene.background = new THREE.Color(0xc5ced6);
  scene.fog = new THREE.Fog(0xcbd3da, quality.fogNear * 0.5, Math.min(quality.fogFar, 300));
  scene.environmentIntensity = quality.envIntensity * 0.75;
  scene.traverse((o) => {
    if ((o as THREE.DirectionalLight).isDirectionalLight) (o as THREE.DirectionalLight).intensity *= 0.55;
    if ((o as THREE.HemisphereLight).isHemisphereLight) (o as THREE.HemisphereLight).intensity *= 2.2;
  });
  }

  // ---------- terrain: the land, carved flat under and beside the road ----------
  const height = (x: number, z: number) => {
    const n = road.nearest(x, z), h = naturalHeight(x, z);
    return n.d === Infinity ? h : THREE.MathUtils.lerp(n.y - 0.25, h, smoothstep(ROAD_HALF + 3.5, ROAD_HALF + 28, n.d)); // flat and a little below the road beside it (5 m terrain cells)
  };
  const terrain = new THREE.PlaneGeometry(GRID, GRID, SEG, SEG).rotateX(-Math.PI / 2);
  const tp = terrain.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < tp.count; i++) tp.setY(i, height(tp.getX(i), tp.getZ(i)));
  terrain.computeVertexNormals();
  // winter: snow everywhere, grey rock where it is steep, a little dirty snow beside the road. Clear day: the city's
  // grass green, rock where it is steep, a gravel verge beside the road
  const tn = terrain.getAttribute('normal') as THREE.BufferAttribute, colors = new Float32Array(tp.count * 3), c = new THREE.Color();
  const snow = new THREE.Color(SNOWY ? 0xf1f4f8 : 0x5f7a45), rock = new THREE.Color(0x6e6a66), slush = new THREE.Color(SNOWY ? 0xbcc0c4 : 0x8a8478);
  for (let i = 0; i < tp.count; i++) {
    const steep = smoothstep(0.82, 0.62, tn.getY(i)), d = road.nearest(tp.getX(i), tp.getZ(i)).d;
    c.copy(snow).lerp(slush, smoothstep(ROAD_HALF + 4, ROAD_HALF + 0.5, d)).lerp(rock, steep * 0.85);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  terrain.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const ground = new THREE.Mesh(terrain, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
  ground.receiveShadow = true;
  scene.add(ground);
  world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(tp.array), new Uint32Array(terrain.index!.array)).setFriction(0.6), fixed);

  // ---------- the road: a ribbon along the centre line ----------
  const pos: number[] = [], idx: number[] = [];
  const side = new THREE.Vector3(), tangent = new THREE.Vector3();
  road.points.forEach((p, i) => {
    tangent.subVectors(road.points[(i + 1) % SAMPLES], road.points[(i - 1 + SAMPLES) % SAMPLES]).setY(0).normalize();
    side.set(-tangent.z, 0, tangent.x);
    for (const s of [-1, 1]) pos.push(p.x + side.x * ROAD_HALF * s, p.y + 0.02, p.z + side.z * ROAD_HALF * s);
    const a = i * 2, b = ((i + 1) % SAMPLES) * 2;
    idx.push(a, a + 1, b, a + 1, b + 1, b); // counter-clockwise from above: faces up
  });
  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  roadGeo.setIndex(idx);
  roadGeo.computeVertexNormals();
  const asphalt = worldUVMaterial({ c: assets.tex.asphalt_c, n: assets.tex.asphalt_n, orm: assets.tex.asphalt_orm }, 4.5, { macro: 0.35, normalScale: 0.8 });
  const roadMesh = new THREE.Mesh(roadGeo, asphalt);
  roadMesh.receiveShadow = true;
  scene.add(roadMesh);
  world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(pos), new Uint32Array(idx)).setFriction(0.6), fixed);

  // ---------- markings as in the tile city: white edge lines, dashed yellow centre line (one draw) ----------
  const WHITE = new THREE.Color(0xe9e9e4), YELLOW = new THREE.Color(0xd9b23c);
  const mPos: number[] = [], mCol: number[] = [];
  const frame = (i: number) => {
    const p = road.points[i % SAMPLES];
    tangent.subVectors(road.points[(i + 1) % SAMPLES], road.points[(i - 1 + SAMPLES) % SAMPLES]).setY(0).normalize();
    return { p, sx: -tangent.z, sz: tangent.x };
  };
  /** a strip between centre-line samples i and i + 1, `off` m to the left of the centre, half-width hw */
  const strip = (i: number, off: number, hw: number, col: THREE.Color) => {
    const f0 = frame(i), f1 = frame(i + 1);
    const at = (f: ReturnType<typeof frame>, o: number) => [f.p.x + f.sx * o, f.p.y + 0.045, f.p.z + f.sz * o];
    const q = [at(f0, off - hw), at(f0, off + hw), at(f1, off + hw), at(f1, off - hw)];
    // counter-clockwise from above: faces up
    for (const v of [q[0], q[1], q[2], q[0], q[2], q[3]]) { mPos.push(...v); mCol.push(col.r, col.g, col.b); }
  };
  let along = 0;
  for (let i = 0; i < SAMPLES; i++) {
    strip(i, ROAD_HALF - 0.35, 0.075, WHITE);
    strip(i, -(ROAD_HALF - 0.35), 0.075, WHITE);
    if (along % 9 < 3.5) strip(i, 0, 0.07, YELLOW); // 3.5 m dashes, 9 m apart
    along += road.points[i].distanceTo(road.points[(i + 1) % SAMPLES]);
  }
  const marks = new THREE.BufferGeometry();
  marks.setAttribute('position', new THREE.Float32BufferAttribute(mPos, 3));
  marks.setAttribute('color', new THREE.Float32BufferAttribute(mCol, 3));
  marks.computeVertexNormals();
  scene.add(new THREE.Mesh(marks, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })));

  // ---------- guard rails on both sides: posts and rail segments in the city's dark metal (two draws) ----------
  const metal = new THREE.MeshStandardMaterial({ color: 0x3c4046, roughness: 0.45, metalness: 0.7 });
  const posts: InstanceSpec[] = [], rails: InstanceSpec[] = [];
  const RAIL_OFF = ROAD_HALF + 0.7, STEP = 3, up = new THREE.Vector3(0, 1, 0), zAxis = new THREE.Vector3(0, 0, 1);
  const railPoint = (i: number, side: 1 | -1) => { const f = frame(i); return new THREE.Vector3(f.p.x + f.sx * RAIL_OFF * side, f.p.y, f.p.z + f.sz * RAIL_OFF * side); };
  for (let i = 0; i < SAMPLES; i += STEP) for (const sd of [1, -1] as const) {
    const a0 = railPoint(i, sd), a1 = railPoint(i + STEP, sd), dir = a1.clone().sub(a0), len = dir.length();
    dir.normalize();
    posts.push({ matrix: new THREE.Matrix4().compose(a0, new THREE.Quaternion(), new THREE.Vector3(1, 1, 1)) });
    const q = new THREE.Quaternion().setFromUnitVectors(zAxis, dir), mid = a0.clone().add(a1).multiplyScalar(0.5).addScaledVector(up, 0.62);
    rails.push({ matrix: new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, len + 0.05)) });
    // the rail keeps cars on the road: a thin box collider along each segment
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.08, 0.45, len / 2).setTranslation(mid.x, mid.y - 0.1, mid.z).setRotation(q).setFriction(0.3), fixed);
  }
  const far = quality.fogFar + 20;
  const addCulled = (m: THREE.InstancedMesh, dist: number) => { scene.add(m); culler.register(m, dist); };
  addCulled(makeInstanced(new THREE.BoxGeometry(0.12, 0.75, 0.12).translate(0, 0.375, 0), metal, posts), far * 0.5);
  addCulled(makeInstanced(new THREE.BoxGeometry(0.05, 0.3, 1), metal, rails, { castShadow: quality.tier === 'high' }), far * 0.6);

  // ---------- trees: the city's trees, grown tall and narrow like firs, in darker winter green ----------
  const trunks: InstanceSpec[] = [], crowns: InstanceSpec[] = [];
  for (let k = 0; k < 2400 && crowns.length < 420; k++) {
    const x = (rnd() - 0.5) * GRID * 0.94, z = (rnd() - 0.5) * GRID * 0.94;
    if (road.nearest(x, z).d < ROAD_HALF + 9 || Math.hypot(x, z) < 40) continue;
    const sc = 1.1 + rnd() * 0.7, y = height(x, z) - 0.15, g = 0.75 + rnd() * 0.3;
    trunks.push({ matrix: trs(x, y, z, sc, sc * 1.3, sc, rnd() * 6) });
    crowns.push({ matrix: trs(x, y + 3.4 * sc, z, sc * 0.75, sc * 1.7, sc * 0.75, rnd() * 6), color: SNOWY ? new THREE.Color(0.55 * g, 0.75 * g, 0.62 * g) : new THREE.Color(0.6 * g, 0.8 * g, 0.55 * g) });
  }
  addCulled(makeInstanced(treeTrunk(), new THREE.MeshStandardMaterial({ color: 0x4e3d2e, roughness: 1 }), trunks, { castShadow: quality.tier !== 'low' }), far);
  addCulled(makeInstanced(treeCrown(quality.treeDetail), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), crowns, { castShadow: quality.tier !== 'low' }), far);

  // ---------- far peaks around the valley (one draw) ----------
  const peaks: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + rnd() * 0.2, r = 520 + rnd() * 120, h = 140 + rnd() * 140;
    const g = new THREE.ConeGeometry(110 + rnd() * 80, h, 7, 1).translate(Math.cos(a) * r, h / 2 + 20, Math.sin(a) * r);
    peaks.push(g.toNonIndexed());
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

const ROAD_START = buildRoad().points;
const startYaw = Math.atan2(ROAD_START[1].x - ROAD_START[0].x, ROAD_START[1].z - ROAD_START[0].z);
const startSide = new THREE.Vector3(Math.cos(startYaw), 0, -Math.sin(startYaw)); // the car's left

export const MOUNTAIN_SITE: Site = {
  id: 'mountain',
  build: (scene, world, assets) => {
    const out = buildMountain(scene, world, assets);
    if (SNOWY) snowfall = makeSnowfall(scene);
    return out;
  },
  // the test-drive car at the start of the loop, heading along the road; the player at the roadside next to it
  cars: [{ pos: ROAD_START[0].clone().setY(ROAD_START[0].y + 0.1), yaw: startYaw }],
  player: ROAD_START[0].clone().addScaledVector(startSide, ROAD_HALF - 1.0).setY(ROAD_START[0].y + 0.3),
  cameraYaw: startYaw,
  streetLife: false,
  grip: SNOWY ? 0.55 : undefined, // packed snow, winter tyres; dry asphalt on a clear day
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
