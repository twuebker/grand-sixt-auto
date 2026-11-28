import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import { quality } from '../core/config';
import { gltfLoader } from '../core/assets';
import { allBlocks, mulberry32, streetFronts, SIDEWALK, CURB_H, HALF, PITCH, CITY_EXTENT, type BlockRect, type StreetFront, type StreetLamp } from './layout';
import { facadeNight } from './materials';

/**
 * The city dressed with the Downtown City Kit (Greanapple Games, see CREDITS.md; converted by
 * tools/build-city-kit.mjs): its buildings along every block's street fronts, its street lights, trees, benches,
 * bins, hydrants, bus stops, parking meters and signs, and its traffic light (drawn by traffic/signals.ts). On by
 * default; `?city=classic` keeps the old box buildings.
 *
 * Everything here is ONE material: the kit's colours are vertex colours and its textures layers of one texture array
 * (each vertex says which layer), with roughness and metalness per vertex too. The city is merged into one chunk per
 * block: near the camera the kit's models (High: full detail, then LOD1 up to 240 m; Low and Medium: LOD1 up to
 * 45 / 55 m), further away every building is a box with painted windows. The boxes of the whole city are one mesh whose
 * shader hides a chunk's boxes while the chunk's models show. So the dressing is a few draw calls per nearby block plus
 * one, and the phone tiers stay within their triangle budget.
 *
 * Variety beyond the kit's buildings: wall materials swapped (red brick, yellow brick, sandstone), window frames
 * repainted, fronts mirrored, a few floors' height added; and mixed in, the city's own box buildings of every height
 * (world/city.ts): whole blocks of them, more toward the centre, and street edges between the kit's corner buildings.
 * The tall buildings and the skyline are all box buildings. Trees: the kit's and the basic trees pack (YooGameArt).
 */
export const kitCityEnabled = typeof location === 'undefined' || new URLSearchParams(location.search).get('city') !== 'classic';

export interface CityKit {
  geo: Map<string, THREE.BufferGeometry>;
  material: THREE.MeshStandardMaterial;
  depth: THREE.MeshDepthMaterial;
  /** the traffic light: vertex colours and a `lamp` attribute (0 body, 1 red, 2 amber, 3 green), lenses toward +Z */
  signal: THREE.BufferGeometry;
  /** each building's main wall layer (1–4), for its far-away box */
  wall: Map<string, number>;
  /** the far-away boxes' material: the city's boxes are one mesh, and a box is hidden while its chunk is near (see
   *  boxView) */
  boxMaterial: THREE.MeshStandardMaterial;
  boxDepth: THREE.MeshDepthMaterial;
}

/** the camera's position, and from which distance to a chunk's box its boxes show (set by the city every frame) */
const boxView = { value: new THREE.Vector3() }, boxFrom = { value: 0 };

/** The kit's material and its shadow material: one texture array for every map (see loadCityKit). `boxed`: the
 *  far-away boxes, whose vertices carry their chunk's box (kitBoxMin, kitBoxMax) and collapse while that box is nearer
 *  the camera than boxFrom: the chunk's own models are drawing it then. */
function kitMaterials(maps: THREE.DataArrayTexture, boxed: boolean): [THREE.MeshStandardMaterial, THREE.MeshDepthMaterial] {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, alphaTest: 0.5, envMapIntensity: 1 });
  const vert = (sh: THREE.WebGLProgramParametersWithUniforms) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute float kitLayer;
attribute vec2 kitRM;
attribute vec2 kitUv;
varying float vKitLayer;
varying vec2 vKitRM;
varying vec2 vKitUv;
varying vec3 vKitWorld;${boxed ? `
attribute vec3 kitBoxMin;
attribute vec3 kitBoxMax;
uniform vec3 uKitView;
uniform float uKitBoxFrom;` : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vKitLayer = kitLayer; vKitRM = kitRM; vKitUv = kitUv; vKitWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;${boxed ? `
if (distance(clamp(uKitView, kitBoxMin, kitBoxMax), uKitView) < uKitBoxFrom) transformed = vec3(0.0, -1000.0, 0.0);` : ''}`);
    if (boxed) { sh.uniforms.uKitView = boxView; sh.uniforms.uKitBoxFrom = boxFrom; }
  };
  const frag = (sh: THREE.WebGLProgramParametersWithUniforms, sample: string) => {
    sh.uniforms.uKitMaps = { value: maps };
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform highp sampler2DArray uKitMaps;
varying float vKitLayer;
varying vec2 vKitRM;
varying vec2 vKitUv;
varying vec3 vKitWorld;`)
      .replace('#include <map_fragment>', sample);
  };
  material.onBeforeCompile = (sh) => {
    vert(sh);
    frag(sh, 'diffuseColor *= texture(uKitMaps, vec3(vKitUv, floor(vKitLayer + 0.5)));');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * vKitRM.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metalness * vKitRM.y;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
${KIT_NIGHT}`);
    sh.uniforms.uNight = facadeNight;
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight;');
  };
  material.customProgramCacheKey = () => (boxed ? 'citykit-box-n2' : 'citykit-n2');
  // shadows: the leaves' cut-out too, not their cards
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, alphaTest: 0.5 });
  depth.onBeforeCompile = (sh) => { vert(sh); frag(sh, 'diffuseColor.a *= texture(uKitMaps, vec3(vKitUv, floor(vKitLayer + 0.5))).a;'); };
  depth.customProgramCacheKey = () => (boxed ? 'citykit-box-depth' : 'citykit-depth');
  return [material, depth];
}

/** At night (?time=, sky/): some windows lit. The models' glass (opaque in the game: layer 0, roughness 0.08) and the
 *  windows painted on the far-away boxes and towers (their window grids, tools/build-city-kit.mjs). Street level:
 *  the shop windows glow warm or in a neon tint. Nothing changes while uNight is 0 (no ?time=). */
const KIT_NIGHT = /* glsl */ `
if (uNight > 0.001) {
  int kl = int(floor(vKitLayer + 0.5));
  float win = 0.0;
  vec2 cell = vec2(0.0);
  if (kl == 0 && vKitRM.x < 0.12) { win = 1.0; cell = floor(vec2(vKitWorld.x + vKitWorld.z, vKitWorld.y) / vec2(1.6, 3.4)); }
  else if ((kl >= 10 && kl <= 13) || (kl >= 16 && kl <= 19)) { // walls with painted windows (14, 15: the trees)
    vec2 t = vKitUv * 2.0, f = fract(t);
    cell = floor(t) + float(kl) * 17.0;
    bool inX = true, inY = true;
    if (kl == 13) { inX = f.x > 0.06 && f.x < 0.94; inY = f.y > 0.1 && f.y < 0.88; }
    else if (kl < 13) { inX = f.x > 0.22 && f.x < 0.78; inY = f.y > 0.2 && f.y < 0.78; }
    else if (kl == 16) { inY = f.y < 0.8; cell.x = floor(t.x * 3.0); }
    else if (kl == 17) { inX = abs(f.x - 0.25) < 0.19 || abs(f.x - 0.75) < 0.19; inY = f.y > 0.12 && f.y < 0.82; cell.x = floor(t.x * 2.0); }
    else if (kl == 18) { inX = abs(f.x - 0.29) < 0.11 || abs(f.x - 0.71) < 0.11; inY = f.y > 0.14 && f.y < 0.76; cell.x = floor(t.x * 2.0); }
    else { inY = f.y > 0.22 && f.y < 0.72; cell.x = floor(t.x * 3.0); }
    win = (inX && inY) ? 1.0 : 0.0;
  }
  if (win > 0.0) {
    float r = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
    vec3 col = mix(vec3(1.0, 0.66, 0.36), vec3(0.6, 0.72, 1.0), step(0.9, r)) * step(0.66, r) * (0.45 + r * 0.5);
    if (vKitWorld.y < 3.8) {
      // shops: a warm room behind the glass, brighter toward the ceiling; some closed, a few in a neon tint
      float s = fract(sin(dot(floor(vKitWorld.xz / 5.0), vec2(91.7, 37.3))) * 43758.5453);
      vec3 room = s < 0.8 ? vec3(1.0, 0.72, 0.45) : (s < 0.9 ? vec3(1.0, 0.45, 0.75) : vec3(0.45, 0.8, 1.0));
      col = room * step(0.3, s) * (0.12 + 0.3 * smoothstep(0.6, 3.4, vKitWorld.y));
    }
    totalEmissiveRadiance += col * win * uNight;
  }
}`;

let loaded: CityKit | null = null;
/** how many of each model the city placed (for tests and tuning) */
export const kitPlaced: Record<string, number> = {};
/** the alleys' first mouths, at the kerb, and the way in (for tests) */
export const kitAlleys: { x: number; z: number; dx: number; dz: number }[] = [];
/** the walls of the kit city's buildings that face a street or an alley (for the night lights, sky/neon.ts) */
export const kitFronts: StreetFront[] = [];
/** where the kit city's street lights shine from: the middle of each lamp's lens (for the night lights) */
export const kitLamps: StreetLamp[] = [];
/** the kit, once loadCityKit() has run (null for the classic city) */
export const cityKit = (): CityKit | null => loaded;

const LAYERS = 20; // see tools/build-city-kit.mjs: 9 materials, the leaves, 4 walls with windows (9 + wall layer), the basic trees' bark and leaves, 4 tower facades
const WALLS = [1, 2, 3]; // red brick, yellow brick, sandstone: swapped among each other for variety
const CONCRETE = 4;

export async function loadCityKit(): Promise<CityKit> {
  const base = import.meta.env.BASE_URL + 'assets/citykit/';
  const size = quality.tier === 'high' ? 1024 : 512;
  const [gltf, img] = await Promise.all([
    gltfLoader().loadAsync(base + 'kit.glb'),
    new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = base + `layers_${size}.webp`; }),
  ]);
  // the picture of layers (two per row) → a texture array, one layer at a time
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  const data = new Uint8Array(size * size * 4 * LAYERS);
  for (let k = 0; k < LAYERS; k++) {
    g.clearRect(0, 0, size, size);
    g.drawImage(img, (k % 2) * size, Math.floor(k / 2) * size, size, size, 0, 0, size, size);
    data.set(g.getImageData(0, 0, size, size).data, k * size * size * 4);
  }
  const maps = new THREE.DataArrayTexture(data, size, size, LAYERS);
  maps.format = THREE.RGBAFormat;
  maps.colorSpace = THREE.SRGBColorSpace;
  maps.wrapS = maps.wrapT = THREE.RepeatWrapping;
  maps.minFilter = THREE.LinearMipmapLinearFilter;
  maps.magFilter = THREE.LinearFilter;
  maps.generateMipmaps = true;
  maps.anisotropy = quality.tier === 'high' ? 8 : 4;
  maps.needsUpdate = true;

  const geo = new Map<string, THREE.BufferGeometry>();
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    // the file stores positions, normals, colours and roughness/metalness quantised (meshopt): to floats first, then
    // the node's transform (which also undoes the quantising); the kit's own attribute names (lowercased by the loader)
    const src = m.geometry, out = new THREE.BufferGeometry();
    const float = (name: string) => {
      const a = src.getAttribute(name) as THREE.BufferAttribute | undefined;
      if (!a) return undefined;
      const arr = new Float32Array(a.count * a.itemSize);
      for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) arr[i * a.itemSize + k] = a.getComponent(i, k);
      return new THREE.BufferAttribute(arr, a.itemSize);
    };
    out.setIndex(src.getIndex());
    for (const [from, to] of [['position', 'position'], ['normal', 'normal'], ['color', 'color'], ['uv', 'kitUv'], ['_layer', 'kitLayer'], ['_rm', 'kitRM'], ['_lamp', 'lamp']]) {
      const a = float(from);
      if (a) out.setAttribute(to, a);
    }
    out.applyMatrix4(m.matrixWorld);
    out.computeBoundingBox();
    geo.set(m.name || m.parent?.name || '', out);
  });

  const [material, depth] = kitMaterials(maps, false);
  const [boxMaterial, boxDepth] = kitMaterials(maps, true);

  // each building's main wall: the wall layer with the most triangles
  const wall = new Map<string, number>();
  for (const [name, g] of geo) {
    if (!name.startsWith('bldg_') || name.endsWith('_LOD1')) continue;
    const L = g.getAttribute('kitLayer'), I = g.getIndex()!, n = [0, 0, 0, 0, 0];
    for (let k = 0; k < I.count; k += 3) { const l = Math.round(L.getX(I.getX(k))); if (l >= 1 && l <= 4) n[l]++; }
    const best = n.indexOf(Math.max(...n));
    wall.set(name, n[best] ? best : CONCRETE);
  }
  loaded = { geo, material, depth, boxMaterial, boxDepth, signal: geo.get('prop_traffic_light')!, wall };
  return loaded;
}

/** Where the city puts its street furniture (world/city.ts decides; this module only draws it). */
export interface KitPlaces {
  lights: { x: number; z: number; dx: number; dz: number }[];
  trees: { x: number; z: number; s: number }[];
  benches: { x: number; z: number }[];
  bins: { x: number; z: number }[];
  hydrants: { x: number; z: number }[];
}

interface Variant { mirror?: boolean; sy?: number; sxz?: number; /** along the front only (filling a street edge) */ sx?: number; /** the depth only */ sz?: number; walls?: number[]; frame?: THREE.Color; tint?: THREE.Color }
/** how far a thing is drawn: buildings at every distance (as a box far away), the lights, trees and bus stops near
 *  and (High) at middle distance, small props near only */
type Kind = 'bldg' | 'major' | 'minor';

/** A chunk's detail levels, chosen by the camera's distance to the chunk's box (not its centre: a big chunk would
 *  otherwise show its far level right next to the camera): `levels[i].distance` is where level i starts. */
class ChunkLOD extends THREE.LOD {
  readonly box = new THREE.Box3();
  private static cam = new THREE.Vector3();
  override update(camera: THREE.Camera): void {
    const levels = this.levels;
    if (!levels.length) return;
    const d = this.box.distanceToPoint(ChunkLOD.cam.setFromMatrixPosition(camera.matrixWorld));
    let i = 0;
    while (i < levels.length - 1 && d >= levels[i + 1].distance) i++;
    levels.forEach((l, k) => { l.object.visible = k === i; });
  }
}

/** One chunk's merged geometry for one detail level. */
class Bucket {
  pos: number[] = []; nor: number[] = []; col: number[] = []; uv: number[] = []; layer: number[] = []; rm: number[] = []; idx: number[] = [];
  add(g: THREE.BufferGeometry, m: THREE.Matrix4, v: Variant): void {
    const base = this.pos.length / 3;
    const P = g.getAttribute('position'), N = g.getAttribute('normal'), C = g.getAttribute('color'), U = g.getAttribute('kitUv'), L = g.getAttribute('kitLayer'), R = g.getAttribute('kitRM');
    const nm = new THREE.Matrix3().getNormalMatrix(m), p = new THREE.Vector3(), n = new THREE.Vector3();
    for (let i = 0; i < P.count; i++) {
      p.fromBufferAttribute(P, i).applyMatrix4(m);
      n.fromBufferAttribute(N, i).applyMatrix3(nm).normalize();
      this.pos.push(p.x, p.y, p.z); this.nor.push(n.x, n.y, n.z);
      let l = Math.round(L.getX(i));
      if (v.walls && l >= 1 && l <= 3) l = v.walls[l - 1];
      let r = C.getX(i), gg = C.getY(i), b = C.getZ(i);
      if (l === 0 && v.frame && r > 0.25 && Math.abs(r - b) < 0.12) { r *= v.frame.r; gg *= v.frame.g; b *= v.frame.b; } // light window frames
      else if (l > 0 && v.tint) { r *= v.tint.r; gg *= v.tint.g; b *= v.tint.b; }
      this.col.push(r, gg, b); this.uv.push(U.getX(i), U.getY(i)); this.layer.push(l); this.rm.push(R.getX(i), R.getY(i));
    }
    const I = g.getIndex()!, flip = m.determinant() < 0; // mirrored: turn every triangle back the right way out
    for (let k = 0; k < I.count; k += 3) {
      const a = I.getX(k) + base, b = I.getX(k + 1) + base, c = I.getX(k + 2) + base;
      if (flip) this.idx.push(a, c, b); else this.idx.push(a, b, c);
    }
  }
  /** A building far away: its footprint and height as a box with a windowed wall layer and a concrete roof. `x`, `z`:
   *  the box centre; `w` along the front (local x), `d` the depth; turned by `yaw`. */
  addBox(x: number, y0: number, z: number, w: number, d: number, h: number, yaw: number, wall: number, tint?: THREE.Color, rough = 0.85): void {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const at = (lx: number, lz: number) => [x + lx * c + lz * s, z - lx * s + lz * c];
    const col = tint ?? new THREE.Color(1, 1, 1), white = new THREE.Color(1, 1, 1);
    const corners = [at(-w / 2, -d / 2), at(w / 2, -d / 2), at(w / 2, d / 2), at(-w / 2, d / 2)];
    // the walls: a tile is 2 bays (6 m) wide and 2 floors (6.8 m) high
    for (let k = 0; k < 4; k++) {
      const a = corners[k], b = corners[(k + 1) % 4], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = [(b[1] - a[1]) / len, 0, -(b[0] - a[0]) / len];
      this.quad([[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y0 + h, b[1]], [a[0], y0 + h, a[1]]], n, [[0, h / 6.8], [len / 6, h / 6.8], [len / 6, 0], [0, 0]], wall, col, rough);
    }
    const top = corners.map(([px, pz]) => [px, y0 + h, pz]);
    this.quad([top[3], top[2], top[1], top[0]], [0, 1, 0], [[0, d / 4], [w / 4, d / 4], [w / 4, 0], [0, 0]], 5, white);
  }
  /** a flat four-cornered face, turned to face along `n` (whatever the corners' order) */
  quad(pts: number[][], n: number[], uvs: number[][], layer: number, col: THREE.Color, rough = 0.85): void {
    const base = this.pos.length / 3;
    pts.forEach((p, k) => { this.pos.push(p[0], p[1], p[2]); this.nor.push(n[0], n[1], n[2]); this.col.push(col.r, col.g, col.b); this.uv.push(uvs[k][0], uvs[k][1]); this.layer.push(layer); this.rm.push(rough, 0); });
    const e1 = [pts[1][0] - pts[0][0], pts[1][1] - pts[0][1], pts[1][2] - pts[0][2]], e2 = [pts[2][0] - pts[0][0], pts[2][1] - pts[0][1], pts[2][2] - pts[0][2]];
    const cx = e1[1] * e2[2] - e1[2] * e2[1], cy = e1[2] * e2[0] - e1[0] * e2[2], cz = e1[0] * e2[1] - e1[1] * e2[0];
    if (cx * n[0] + cy * n[1] + cz * n[2] >= 0) this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    else this.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }
  /** the world box around everything in the bucket */
  bounds(): THREE.Box3 {
    const b = new THREE.Box3(), p = new THREE.Vector3();
    for (let i = 0; i < this.pos.length; i += 3) b.expandByPoint(p.set(this.pos[i], this.pos[i + 1], this.pos[i + 2]));
    return b;
  }
  /** another bucket's contents added to this one */
  append(o: Bucket): void {
    const base = this.pos.length / 3;
    this.pos.push(...o.pos); this.nor.push(...o.nor); this.col.push(...o.col); this.uv.push(...o.uv); this.layer.push(...o.layer); this.rm.push(...o.rm);
    for (const i of o.idx) this.idx.push(i + base);
  }
  geometry(offset: THREE.Vector3): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    for (let i = 0; i < this.pos.length; i += 3) { this.pos[i] -= offset.x; this.pos[i + 1] -= offset.y; this.pos[i + 2] -= offset.z; }
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('kitUv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('kitLayer', new THREE.Float32BufferAttribute(this.layer, 1));
    g.setAttribute('kitRM', new THREE.Float32BufferAttribute(this.rm, 2));
    g.setIndex(this.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}

const FRAMES = [new THREE.Color(1, 1, 1), new THREE.Color(1, 0.95, 0.82), new THREE.Color(0.7, 0.7, 0.72), new THREE.Color(0.32, 0.45, 0.36), new THREE.Color(0.3, 0.35, 0.55), new THREE.Color(0.22, 0.22, 0.24), new THREE.Color(0.62, 0.3, 0.24)];
const CHUNK = PITCH; // one block and the road beside it
const MOUTH = 5, HALF_W = MOUTH / 2; // the alleys: 5 m wide

/** `classic`: adds one of the city's own box buildings (world/city.ts draws them, with their colliders) */
export type ClassicBuilding = (x0: number, x1: number, z0: number, z1: number, h: number, kind: number) => void;

/** Dresses the city with the kit (and some of the city's own box buildings): adds the chunks to the scene, creates
 *  the colliders. */
export function dressKitCity(scene: THREE.Scene, world: RAPIER.World, kit: CityKit, places: KitPlaces, classic: ClassicBuilding): void {
  const rnd = mulberry32(2718);
  const fixed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const chunks = new Map<string, { near: Bucket; mid: Bucket; far: Bucket; centre: THREE.Vector3; n: number }>();
  const high = quality.tier === 'high';
  const chunkOf = (x: number, z: number) => {
    const r = Math.hypot(x, z) > CITY_EXTENT + 20;
    const key = r ? `ring${Math.floor((Math.atan2(z, x) + Math.PI) / (Math.PI / 4))}` : `${Math.floor((x + HALF) / CHUNK)},${Math.floor((z + HALF) / CHUNK)}`;
    let c = chunks.get(key);
    if (!c) chunks.set(key, c = { near: new Bucket(), mid: new Bucket(), far: new Bucket(), centre: new THREE.Vector3(), n: 0 });
    c.centre.add(new THREE.Vector3(x, 0, z)); c.n++;
    return c;
  };
  const up = new THREE.Vector3(0, 1, 0);
  const matrix = (x: number, y: number, z: number, yaw: number, v: Variant = {}) => new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(up, yaw),
    new THREE.Vector3((v.mirror ? -1 : 1) * (v.sx ?? v.sxz ?? 1), v.sy ?? 1, v.sz ?? v.sxz ?? 1));
  /** a model into its chunk's levels (see Kind). Near: the full model on High, its LOD1 on Low and Medium; middle
   *  distance (High): LOD1; far: a windowed box for a building */
  const put = (name: string, x: number, y: number, z: number, yaw: number, v: Variant = {}, kind: Kind = 'major') => {
    const c = chunkOf(x, z), m = matrix(x, y, z, yaw, v);
    kitPlaced[name] = (kitPlaced[name] ?? 0) + 1;
    if (name === 'prop_streetlight') {
      // the lens, under the end of the arm (the model's arm reaches toward local −Z)
      const lens = new THREE.Vector3(0, 7.28, -1.65).applyMatrix4(m), arm = new THREE.Vector3(0, 0, -1).transformDirection(m);
      kitLamps.push({ x: lens.x, y: lens.y, z: lens.z, dx: arm.x, dz: arm.z });
    }
    const full = kit.geo.get(name), lod1 = kit.geo.get(`${name}_LOD1`) ?? full;
    if (!full || !lod1) { console.warn('city kit: no model', name); return; }
    c.near.add(high ? full : lod1, m, v);
    if (high && kind !== 'minor') c.mid.add(lod1, m, v);
    if (kind === 'bldg') {
      // the box: the model's footprint and height, scaled and turned like the model
      const bb = full.boundingBox!, sx = Math.abs(v.sx ?? v.sxz ?? 1), sz = v.sz ?? v.sxz ?? 1, sy = v.sy ?? 1;
      const lc = new THREE.Vector3((bb.min.x + bb.max.x) / 2 * sx * (v.mirror ? -1 : 1), 0, (bb.min.z + bb.max.z) / 2 * sz).applyAxisAngle(up, yaw);
      const wall = kit.wall.get(name) ?? 3;
      const layer = 9 + (v.walls && wall <= 3 ? v.walls[wall - 1] : wall);
      c.far.addBox(x + lc.x, y, z + lc.z, (bb.max.x - bb.min.x) * sx, (bb.max.z - bb.min.z) * sz, bb.max.y * sy, yaw, layer, v.tint);
      // its fronts: the kit's buildings look toward local −Z; a corner building also to the side (+X, the "L" one −X)
      const w = (bb.max.x - bb.min.x) * sx, d = (bb.max.z - bb.min.z) * sz, h = bb.max.y * sy;
      const cs = Math.cos(yaw), sn = Math.sin(yaw), fx = -sn, fz = -cs;
      kitFronts.push({ x: x + lc.x + fx * d / 2, z: z + lc.z + fz * d / 2, nx: fx, nz: fz, w, h });
      if (name.startsWith('bldg_corner')) {
        const k = (name.endsWith('_L') ? -1 : 1) * (v.mirror ? -1 : 1), ox = cs * k, oz = -sn * k;
        kitFronts.push({ x: x + lc.x + ox * w / 2, z: z + lc.z + oz * w / 2, nx: ox, nz: oz, w: d, h });
      }
    }
  };
  const size = (name: string) => kit.geo.get(name)!.boundingBox!.getSize(new THREE.Vector3());
  /** a collider box for a building's footprint (turned by a multiple of 90°) */
  const solid = (name: string, x: number, z: number, yaw: number, h: number, v: Variant = {}) => {
    const s = size(name), turned = Math.abs(Math.sin(yaw)) > 0.5, k = v.sxz ?? 1, kx = v.sx ?? k;
    const hx = (turned ? s.z * k : s.x * kx) / 2, hz = (turned ? s.x * kx : s.z * k) / 2;
    world.createCollider(RAPIER.ColliderDesc.cuboid(hx - 0.1, h / 2, hz - 0.1).setTranslation(x, CURB_H + h / 2, z).setFriction(0.8), fixed);
  };
  const variant = (centre: number): Variant => {
    const walls = rnd() < 0.6 ? shuffled(WALLS, rnd) : undefined;
    if (walls && rnd() < 0.15) walls[2] = CONCRETE;
    return {
      mirror: rnd() < 0.5, sy: 1 + rnd() * 0.12 + centre * rnd() * 0.15, walls,
      frame: rnd() < 0.55 ? FRAMES[1 + Math.floor(rnd() * (FRAMES.length - 1))] : undefined,
      tint: new THREE.Color(0.9 + rnd() * 0.15, 0.9 + rnd() * 0.12, 0.88 + rnd() * 0.12),
    };
  };
  /** the city's own box buildings (world/city.ts) on a rectangle: mostly the tall office towers the kit has none of
   *  (taller toward the middle), sometimes a lower brick or plaster one. Facade kinds (world/materials.ts): 0 office
   *  windows, 2 brick, 3 plaster (1, the dark glass, reads as stripes from a distance: not used next to the kit). */
  const boxBuilding = (x0: number, x1: number, z0: number, z1: number, centre: number, tallness: number) => {
    if (rnd() < tallness) { tower(x0 + 0.15, x1 - 0.15, z0 + 0.15, z1 - 0.15, 26 + rnd() * 22 + centre * rnd() * 45); return; }
    kitPlaced.classic = (kitPlaced.classic ?? 0) + 1;
    classic(x0 + 0.15, x1 - 0.15, z0 + 0.15, z1 - 0.15, 13.6 + Math.floor(rnd() * 3) * 3.4, rnd() < 0.5 ? 2 : 3);
  };
  /** the facades a tower can have: [layer, roughness]: the four drawn for towers, and the kit's concrete, sandstone
   *  and yellow brick with windows */
  const TOWER_FACES: [number, number][] = [[16, 0.25], [17, 0.4], [18, 0.85], [19, 0.7], [13, 0.85], [12, 0.85], [11, 0.85]];
  /** A tower: a box with a facade and a tint of its own, taller ones stepping back once or twice, a plant room on
   *  the roof. Drawn at every distance (it's a dozen triangles a box); `collide`: false for the skyline. */
  const tower = (x0: number, x1: number, z0: number, z1: number, h: number, collide = true) => {
    const [layer, rough] = TOWER_FACES[Math.floor(rnd() * TOWER_FACES.length)];
    const tint = new THREE.Color().setHSL(0.08 + rnd() * 0.5, rnd() * 0.12, 0.82 + rnd() * 0.18);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, c = chunkOf(cx, cz);
    const levels = high ? [c.near, c.mid, c.far] : [c.near, c.far];
    let w = x1 - x0, d = z1 - z0, y = CURB_H, left = h, base = h;
    const steps = h > 34 ? Math.floor(rnd() * 3) : 0;
    for (let k = 0; k <= steps; k++) {
      const part = k === steps ? left : left * (0.5 + rnd() * 0.25);
      for (const b of levels) b.addBox(cx, y, cz, w, d, part, 0, layer, tint, rough);
      if (k === 0) base = part;
      y += part; left -= part;
      w *= 0.7 + rnd() * 0.12; d *= 0.7 + rnd() * 0.12;
    }
    for (const b of levels) b.addBox(cx + (rnd() - 0.5) * w * 0.3, y, cz + (rnd() - 0.5) * d * 0.3, w * 0.35, d * 0.35, 3, 0, CONCRETE, undefined, 0.9);
    if (collide) {
      world.createCollider(RAPIER.ColliderDesc.cuboid((x1 - x0) / 2, h / 2, (z1 - z0) / 2).setTranslation(cx, CURB_H + h / 2, cz).setFriction(0.8), fixed);
      kitFronts.push(...streetFronts(x0, x1, z0, z1, base, base)); // the street walls end where the tower steps back
    }
    kitPlaced.tower = (kitPlaced.tower ?? 0) + 1;
  };
  /** clear ground (the alleys' mouths): no street furniture here */
  const clear: THREE.Box2[] = [];
  const isClear = (x: number, z: number) => clear.some((r) => r.containsPoint(new THREE.Vector2(x, z)));

  /** An alley through a block, from one street to the opposite one: it leaves the first street next to a corner
   *  building, bends across the block in an S and reaches the other street next to the opposite corner. Paved, lined
   *  by the kit's smaller buildings facing it (turned along the bend), with a lamp, a tree and a bench. In the block's
   *  own frame: q runs along the alley (z when alongZ, else x), p across it; a0, a1: the street edge between the
   *  corner buildings (in p); depthStart, depthEnd: how far the buildings at the two mouths reach into the block;
   *  pLo, pHi: the open ground between the buildings along the other two streets (in p). */
  const dressAlley = (b: BlockRect, alongZ: boolean, a0: number, a1: number, depthStart: number, depthEnd: number, pLo: number, pHi: number, centre: number) => {
    const toWorld = (p: number, q: number): [number, number] => (alongZ ? [p, q] : [q, p]);
    const q0 = alongZ ? b.z0 : b.x0, q1 = alongZ ? b.z1 : b.x1;
    const iq0 = q0 + SIDEWALK + 0.3, iq1 = q1 - SIDEWALK - 0.3;
    const pS = a1 - MOUTH / 2, pE = a0 + MOUTH / 2; // the mouths' middles
    const qA = iq0 + depthStart + 0.6, qB = iq1 - depthEnd - 0.6; // the bend: between the mouths' buildings
    const t = (q: number) => THREE.MathUtils.clamp((q - qA) / (qB - qA), 0, 1);
    const pAt = (q: number) => { const k = t(q); return pS + (pE - pS) * k * k * (3 - 2 * k); };
    const slope = (q: number) => { const k = t(q); return ((pE - pS) * 6 * k * (1 - k)) / (qB - qA); };
    /** the unit vector across the alley at q, toward the side `side` (+1: larger p) */
    const across = (q: number, side: number): [number, number] => { const s = slope(q), l = Math.hypot(1, s); return [side / l, (-s * side) / l]; };
    // the mouths: no furniture there
    for (const [pm, qa, qb] of [[pS, q0, qA], [pE, qB, q1]]) {
      const [x0, z0] = toWorld(pm - HALF_W - 0.5, qa), [x1, z1] = toWorld(pm + HALF_W + 0.5, qb);
      clear.push(new THREE.Box2(new THREE.Vector2(Math.min(x0, x1), Math.min(z0, z1)), new THREE.Vector2(Math.max(x0, x1), Math.max(z0, z1))));
    }
    // the paving: kerb to kerb, a little above the pavement
    const paving = new THREE.Color(0.62, 0.6, 0.57), steps = 28;
    const ring: number[][][] = [];
    for (let i = 0; i <= steps; i++) {
      const q = q0 + ((q1 - q0) * i) / steps, p = pAt(q), [np, nq] = across(q, 1);
      ring.push([[p - np * HALF_W, q - nq * HALF_W], [p + np * HALF_W, q + nq * HALF_W]].map(([pp, qq]) => { const [x, z] = toWorld(pp, qq); return [x, CURB_H + 0.025, z]; }));
    }
    const c = chunkOf((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2);
    for (let i = 0; i < steps; i++) {
      const [l0, r0] = ring[i], [l1, r1] = ring[i + 1], v0 = (i * (q1 - q0)) / steps / 3, v1 = ((i + 1) * (q1 - q0)) / steps / 3;
      const uvs = [[0, v0], [MOUTH / 3, v0], [MOUTH / 3, v1], [0, v1]];
      for (const bucket of high ? [c.near, c.mid, c.far] : [c.near, c.far]) bucket.quad([l0, r0, r1, l1], [0, 1, 0], uvs, 5, paving, 0.9);
    }
    // the buildings facing it: one where it leaves the first street (on the side it bends toward later), one before it
    // reaches the other street (on the other side); 9 m deep
    const SMALL = ['bldg_shop_brick_2st', 'bldg_shop_brick_3st', 'bldg_shop_stone_4st', 'bldg_shop_brick_6st'];
    const taken: { p: number; q: number; np: number; nq: number; hw: number; hd: number }[] = []; // their footprints (p, q)
    for (const [side, atStart] of [[-1, true], [1, false]] as const) {
      const name = SMALL[Math.floor(rnd() * SMALL.length)], s = size(name), w = s.x, d = 9;
      const q = atStart ? qA + w / 2 + 0.5 : qB - w / 2 - 0.5, [np, nq] = across(q, side), off = HALF_W + 1.2 + d / 2;
      const [x, z] = toWorld(pAt(q) + np * off, q + nq * off);
      const [fx, fz] = toWorld(-np, -nq); // its front looks back across the alley
      const yaw = Math.atan2(-fx, -fz), v = { ...variant(centre), sz: d / s.z }, h = s.y * (v.sy ?? 1);
      put(name, x, CURB_H, z, yaw, v, 'bldg');
      taken.push({ p: pAt(q) + np * off, q: q + nq * off, np, nq, hw: w / 2, hd: d / 2 });
      world.createCollider(RAPIER.ColliderDesc.cuboid(w / 2 - 0.1, h / 2, d / 2 - 0.1).setTranslation(x, CURB_H + h / 2, z)
        .setRotation(new THREE.Quaternion().setFromAxisAngle(up, yaw)).setFriction(0.8), fixed);
    }
    // a lamp over it, a tree and a bench in the corners the bend leaves
    const qm = (qA + qB) / 2;
    const spot = (q: number, side: number, off: number) => { const [np, nq] = across(q, side); return { at: toWorld(pAt(q) + np * off, q + nq * off), toward: toWorld(-np, -nq) }; };
    const lamp = spot(qm + 3, -1, HALF_W + 0.8);
    put('prop_streetlight', lamp.at[0], CURB_H, lamp.at[1], Math.atan2(-lamp.toward[0], -lamp.toward[1]));
    world.createCollider(RAPIER.ColliderDesc.cylinder(3.5, 0.13).setTranslation(lamp.at[0], CURB_H + 3.5, lamp.at[1]), fixed);
    // trees: on the open ground beside the alley (between the buildings along the other two streets), every ~4.5 m,
    // clear of the paving, the buildings facing the alley, the lamp and the bench
    const bench = spot(qm + 5, 1, HALF_W + 1.2);
    const keepOff = [lamp.at, bench.at];
    const inBuilding = (p: number, q: number) => taken.some((t) => {
      const dp = p - t.p, dq = q - t.q, along = Math.abs(dp * -t.nq + dq * t.np), out = Math.abs(dp * t.np + dq * t.nq);
      return along < t.hw + 1.6 && out < t.hd + 1.6;
    });
    for (let q = qA + 1.2; q <= qB - 1.2; q += 4.5) for (let p = pLo + 2; p <= pHi - 2; p += 4.5) {
      const pp = p + (rnd() - 0.5) * 1.6, qq = q + (rnd() - 0.5) * 1.6;
      if (Math.abs(pp - pAt(qq)) < HALF_W + 1.3 || inBuilding(pp, qq)) continue;
      const [x, z] = toWorld(pp, qq);
      if (keepOff.some(([kx, kz]) => Math.hypot(kx - x, kz - z) < 2.2)) continue;
      const name = rnd() < 0.4 ? `tree_basic_${high ? 1 + Math.floor(rnd() * 10) : 5 + Math.floor(rnd() * 3)}` : 'prop_tree';
      const k = 0.7 + rnd() * 0.25;
      put(name, x, CURB_H, z, rnd() * 6, { sxz: k, sy: k * (0.9 + rnd() * 0.2) });
      world.createCollider(RAPIER.ColliderDesc.cylinder(1.2, 0.22).setTranslation(x, CURB_H + 1.2, z), fixed);
    }
    put('prop_bench', bench.at[0], CURB_H, bench.at[1], Math.atan2(-bench.toward[0], -bench.toward[1]), {}, 'minor');
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.6, 0.45, 0.6).setTranslation(bench.at[0], CURB_H + 0.45, bench.at[1]), fixed);
    const [mx, mz] = toWorld(pS, q0), [dx, dz] = toWorld(0, 1);
    kitAlleys.push({ x: mx, z: mz, dx, dz });
  };

  // ---------- the blocks: mostly the kit's (corner buildings, the edges between them its shops and apartments, now and
  // then a tower; some with an alley through them), a few toward the middle all towers (the classic layout) ----------
  const FRONTS = ['bldg_shop_brick_2st', 'bldg_shop_brick_3st', 'bldg_shop_brick_6st', 'bldg_shop_stone_4st', 'bldg_apartments_5st', 'bldg_bank_3st'];
  const SHALLOW = FRONTS.filter((n) => n !== 'bldg_bank_3st'); // in alley blocks: the bank reaches too far back
  for (const b of allBlocks()) {
    if (b.park) continue;
    const ix0 = b.x0 + SIDEWALK + 0.3, ix1 = b.x1 - SIDEWALK - 0.3, iz0 = b.z0 + SIDEWALK + 0.3, iz1 = b.z1 - SIDEWALK - 0.3;
    const centre = Math.max(1 - Math.hypot((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2) / (HALF * 1.2), 0);
    if (rnd() < 0.05 + centre * 0.25) {
      // the classic block: a ring of 2–3 × 2–3 box buildings around a courtyard
      const cols = 2 + Math.floor(rnd() * 2), rows = 2 + Math.floor(rnd() * 2);
      const xs = splits(ix0, ix1, cols, rnd), zs = splits(iz0, iz1, rows, rnd);
      for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) {
        if (c > 0 && c < cols - 1 && r > 0 && r < rows - 1) continue;
        boxBuilding(xs[c], xs[c + 1], zs[r], zs[r + 1], centre, 0.45 + centre * 0.5);
      }
      continue;
    }
    // an alley through some blocks: across the z edges (alongZ) or the x edges
    const alley = rnd() < 0.4, alongZ = rnd() < 0.5;
    const cw = size('bldg_corner_4st').x, ch = size('bldg_corner_4st').y;
    // facades: the plain corner looks −Z and +X, the "L" one −Z and −X (the kit's sample block)
    const corners: [string, number, number, number][] = [
      ['bldg_corner_4st_L', ix0 + cw / 2, iz0 + cw / 2, 0], ['bldg_corner_4st', ix1 - cw / 2, iz0 + cw / 2, 0],
      ['bldg_corner_4st_L', ix1 - cw / 2, iz1 - cw / 2, Math.PI], ['bldg_corner_4st', ix0 + cw / 2, iz1 - cw / 2, Math.PI],
    ];
    for (const [name, x, z, yaw] of corners) {
      const v = { ...variant(centre), mirror: false, sy: 1 };
      put(name, x, CURB_H, z, yaw, v, 'bldg');
      solid(name, x, z, yaw, ch);
    }
    // the four edges between the corners: [start, end, fixed coordinate, yaw (front toward the street), along x?]
    const edges: [number, number, number, number, boolean][] = [
      [ix0 + cw, ix1 - cw, iz0, 0, true], [ix0 + cw, ix1 - cw, iz1, Math.PI, true],
      [iz0 + cw, iz1 - cw, ix0, Math.PI / 2, false], [iz0 + cw, iz1 - cw, ix1, -Math.PI / 2, false],
    ];
    let depthStart = 0, depthEnd = 0, depthLo = 0, depthHi = 0; // + the side edges' (the alley's open ground)
    for (const [e0, e1, at, yaw, alongX] of edges) {
      const inward = alongX ? (at === iz0 ? 1 : -1) : (at === ix0 ? 1 : -1);
      // an edge the alley crosses: its mouth next to a corner building (clear of the city's lamps and trees, which
      // stand at the middle and a third of the way along); the first edge's at its far end, the second's at its start
      const crossed = alley && alongX === alongZ, first = inward > 0;
      const a0 = crossed && !first ? e0 + MOUTH : e0, a1 = crossed && first ? e1 - MOUTH : e1, len = a1 - a0;
      if (!alley && rnd() < 0.22) {
        // now and then a tower, as deep as the corners (so it never reaches into the next edge's buildings)
        const d = cw * (0.8 + rnd() * 0.2), b0 = at, b1 = at + inward * d;
        if (alongX) boxBuilding(a0, a1, Math.min(b0, b1), Math.max(b0, b1), centre, 0.85);
        else boxBuilding(Math.min(b0, b1), Math.max(b0, b1), a0, a1, centre, 0.85);
        continue;
      }
      // the kit's shops and apartments side by side, stretched a little to fill the edge exactly
      const place = (name: string, from: number, width: number, v: Variant) => {
        const d = size(name).z * (v.sxz ?? 1), mid = from + width / 2, back = at + inward * d / 2;
        const [x, z] = alongX ? [mid, back] : [back, mid];
        put(name, x, CURB_H, z, yaw, v, 'bldg');
        solid(name, x, z, yaw, size(name).y * (v.sy ?? 1), v);
        if (crossed) { if (first) depthStart = Math.max(depthStart, d); else depthEnd = Math.max(depthEnd, d); }
        else if (first) depthLo = Math.max(depthLo, d); else depthHi = Math.max(depthHi, d);
      };
      const pool = alley ? SHALLOW : FRONTS;
      const row: string[] = [];
      let sum = 0;
      while (sum < len - 4) { const n = pool[Math.floor(rnd() * pool.length)]; if (sum + size(n).x > len + 3) { if (row.length) break; } row.push(n); sum += size(n).x; }
      const k = len / sum;
      let from = a0;
      for (const n of row) { const w = size(n).x * k; place(n, from, w, { ...variant(centre), sx: k }); from += w; }
    }
    if (alley) {
      const p0 = alongZ ? ix0 : iz0, p1 = alongZ ? ix1 : iz1;
      dressAlley(b, alongZ, p0 + cw, p1 - cw, depthStart, depthEnd, p0 + Math.max(depthLo, cw), p1 - Math.max(depthHi, cw), centre);
    }
  }

  // ---------- the skyline beyond the city: towers, no colliders ----------
  for (let k = 0; k < 70; k++) {
    const a = (k / 70) * Math.PI * 2 + rnd() * 0.05, r = CITY_EXTENT + 60 + rnd() * 80;
    const x = Math.cos(a) * r, z = Math.sin(a) * r, s2 = (14 + rnd() * 18) / 2;
    tower(x - s2, x + s2, z - s2, z + s2, 18 + rnd() * 60, false);
  }

  // ---------- street furniture where the city put it, and more of the kit's ----------
  for (const l of places.lights) put('prop_streetlight', l.x, CURB_H, l.z, Math.atan2(-l.dx, -l.dz));
  // the trees: the kit's, and now and then one of the basic trees pack (Low and Medium: its three lightest)
  const basic = high ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] : [5, 6, 7];
  for (const t of places.trees) {
    if (isClear(t.x, t.z)) continue;
    if (rnd() < (high ? 0.45 : 0.3)) { const k = rnd() * 0.3 + 0.85; put(`tree_basic_${basic[Math.floor(rnd() * basic.length)]}`, t.x, CURB_H, t.z, rnd() * Math.PI * 2, { sxz: t.s * k, sy: t.s * k * (0.9 + rnd() * 0.2) }); }
    else put('prop_tree', t.x, CURB_H, t.z, rnd() * Math.PI * 2, { sxz: t.s * (0.85 + rnd() * 0.3), sy: t.s * (0.85 + rnd() * 0.35) });
  }
  const facing = (x: number, z: number) => { const o = outward(x, z); return Math.atan2(-o[0], -o[1]); };
  for (const p of places.benches) put('prop_bench', p.x, CURB_H, p.z, facing(p.x, p.z), {}, 'minor');
  for (const p of places.bins) put('prop_trash_can', p.x, CURB_H, p.z, facing(p.x, p.z), {}, 'minor');
  for (const p of places.hydrants) if (!isClear(p.x, p.z)) put('prop_fire_hydrant', p.x, CURB_H, p.z, rnd() * 6, {}, 'minor');
  for (const b of allBlocks()) {
    // a bus stop on some blocks, parking meters along some kerbs, a street sign at a corner
    const sides: [number, number, number, number][] = [
      [(b.x0 + b.x1) / 2, b.z0 + 1.4, 0, -1], [(b.x0 + b.x1) / 2, b.z1 - 1.4, 0, 1], [b.x0 + 1.4, (b.z0 + b.z1) / 2, -1, 0], [b.x1 - 1.4, (b.z0 + b.z1) / 2, 1, 0],
    ];
    if (rnd() < 0.4) {
      const [x, z, ox, oz] = sides[Math.floor(rnd() * 4)];
      const sx = x + oz * 9, sz = z - ox * 9; // off the middle, clear of the lights there
      const blocked = [-2.2, 0, 2.2].some((e) => isClear(sx + oz * e, sz - ox * e)); // not in an alley's mouth
      if (!blocked) put('prop_bus_stop', sx, CURB_H, sz, Math.atan2(-ox, -oz));
      if (!blocked) world.createCollider(RAPIER.ColliderDesc.cuboid(ox ? 0.7 : 2, 1.2, ox ? 2 : 0.7).setTranslation(sx, CURB_H + 1.2, sz), fixed);
    }
    if (rnd() < 0.5) {
      const [x, z, ox, oz] = sides[Math.floor(rnd() * 4)];
      for (const t of [-14, -7, 7, 14]) {
        const px = x + oz * t + ox * 0.75, pz = z - ox * t + oz * 0.75;
        if (!isClear(px, pz)) put('prop_parking_meter', px, CURB_H, pz, Math.atan2(-ox, -oz), {}, 'minor');
      }
      if (!isClear(x + oz * 20 + ox * 0.8, z - ox * 20 + oz * 0.8)) put('prop_sign_parking', x + oz * 20 + ox * 0.8, CURB_H, z - ox * 20 + oz * 0.8, Math.atan2(-ox, -oz), {}, 'minor');
    }
    if (!b.park) put('prop_sign_street_name', b.x1 - 0.9, CURB_H, b.z0 + 0.9, Math.PI / 4, {}, 'minor');
  }

  // ---------- the chunks: one LOD each (near: the models, middle (High): their LOD1, then nothing) and the city's
  // far-away boxes as one mesh, each chunk's boxes showing from where its LOD shows nothing ----------
  boxFrom.value = high ? 240 : quality.tier === 'medium' ? 55 : 45;
  const boxes = new Bucket(), boxMin: number[] = [], boxMax: number[] = [];
  for (const c of chunks.values()) {
    const centre = c.centre.divideScalar(Math.max(c.n, 1));
    const box = new THREE.Box3();
    for (const b of [c.near, c.mid, c.far]) box.union(b.bounds());
    // its boxes, each vertex knowing the chunk's box
    boxes.append(c.far);
    for (let i = 0; i < c.far.pos.length / 3; i++) { boxMin.push(box.min.x, box.min.y, box.min.z); boxMax.push(box.max.x, box.max.y, box.max.z); }
    if (!c.near.pos.length && !c.mid.pos.length) continue;
    const lod = new ChunkLOD();
    lod.box.copy(box);
    lod.position.copy(centre);
    if (c.near.pos.length) lod.addLevel(chunkMesh(c.near.geometry(centre), kit.material, kit.depth), 0);
    if (c.mid.pos.length) lod.addLevel(chunkMesh(c.mid.geometry(centre), kit.material, kit.depth), c.near.pos.length ? 70 : 0);
    lod.addLevel(new THREE.Object3D(), boxFrom.value);
    lod.name = 'cityKit';
    scene.add(lod);
  }
  const bg = boxes.geometry(new THREE.Vector3());
  bg.setAttribute('kitBoxMin', new THREE.Float32BufferAttribute(boxMin, 3));
  bg.setAttribute('kitBoxMax', new THREE.Float32BufferAttribute(boxMax, 3));
  const view = new BoxView();
  view.add(chunkMesh(bg, kit.boxMaterial, kit.boxDepth));
  view.name = 'cityKitBoxes';
  scene.add(view);
}

function chunkMesh(g: THREE.BufferGeometry, material: THREE.Material, depth: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(g, material);
  m.castShadow = m.receiveShadow = true;
  m.customDepthMaterial = depth;
  return m;
}

/** Holds the far-away boxes and tells their shader where the camera is (the renderer updates an LOD with the camera
 *  before it draws anything, shadows included). */
class BoxView extends THREE.LOD {
  override update(camera: THREE.Camera): void { boxView.value.setFromMatrixPosition(camera.matrixWorld); }
}

/** the street side of a point on a block's pavement: the unit direction to the nearest block edge */
function outward(x: number, z: number): [number, number] {
  let best: BlockRect | null = null;
  for (const b of allBlocks()) if (x >= b.x0 - 1 && x <= b.x1 + 1 && z >= b.z0 - 1 && z <= b.z1 + 1) { best = b; break; }
  if (!best) return [0, 1];
  const d = [x - best.x0, best.x1 - x, z - best.z0, best.z1 - z], i = d.indexOf(Math.min(...d));
  return ([[-1, 0], [1, 0], [0, -1], [0, 1]] as [number, number][])[i];
}

function shuffled(a: number[], rnd: () => number): number[] {
  const o = a.slice();
  for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; }
  return o;
}

/** `n` parts of [a, b], each 0.7–1.3 of the average (as the classic city splits its blocks) */
function splits(a: number, b: number, n: number, rnd: () => number): number[] {
  const w: number[] = [];
  for (let i = 0; i < n; i++) w.push(0.7 + rnd() * 0.6);
  const sum = w.reduce((s, v) => s + v, 0);
  const out = [a];
  let acc = a;
  for (const v of w) { acc += ((b - a) * v) / sum; out.push(acc); }
  return out;
}
