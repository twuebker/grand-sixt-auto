import * as THREE from 'three';
import { ACTIVE_CAR, DEFAULT_CAR } from '../car/carSpec';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { quality } from './config';

/** Assets needed for the first frame, loaded behind the loading screen. The hero car model and the street
 *  furniture stream in afterwards (loadHeroModel, loadFurniture) to keep the first download small. */
export interface Assets {
  /** LOD model of the drivable car (parked cars) */
  carLo: GLTF;
  /** LOD model of the traffic cars: always the default sedan */
  trafficLo: GLTF;
  sky: THREE.Texture;
  sun: { dir: THREE.Vector3; horizon: THREE.Color; zenith: THREE.Color };
  tex: Record<'asphalt_c' | 'asphalt_n' | 'asphalt_orm' | 'sidewalk_c' | 'sidewalk_n' | 'sidewalk_orm' | 'facade_c' | 'facade_n' | 'facade_orm', THREE.Texture>;
}

const BASE = import.meta.env.BASE_URL + 'assets/';

export function makeManager(onProgress: (f: number) => void): THREE.LoadingManager {
  const m = new THREE.LoadingManager();
  m.onProgress = (_url, loaded, total) => onProgress(loaded / total);
  return m;
}

export function gltfLoader(manager?: THREE.LoadingManager): GLTFLoader {
  const l = new GLTFLoader(manager);
  l.setMeshoptDecoder(MeshoptDecoder);
  return l;
}

export async function loadAssets(manager: THREE.LoadingManager, renderer: THREE.WebGLRenderer, carLoUrl = ACTIVE_CAR.models.lo): Promise<Assets> {
  const gltf = gltfLoader(manager);
  const tl = new THREE.TextureLoader(manager);
  const aniso = Math.min(renderer.capabilities.getMaxAnisotropy(), quality.tier === 'high' ? 8 : 4);
  // normal maps are only bound when quality.normalMaps (fixed at start, also across tier switches): skip the download on Low
  const tex = (name: string, srgb: boolean) =>
    !quality.normalMaps && /_n(_|$)/.test(name) ? Promise.resolve(new THREE.Texture()) :
    tl.loadAsync(BASE + 'tex/' + name + '.webp').then((t) => {
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = aniso;
      return t;
    });
  const r = quality.textureRes;
  const names = ['asphalt_c', 'asphalt_n', 'asphalt_orm', 'sidewalk_c', 'sidewalk_n', 'sidewalk_orm'] as const;
  const carLoP = gltf.loadAsync(BASE + carLoUrl);
  const trafficLoP = carLoUrl === DEFAULT_CAR.models.lo ? carLoP : gltf.loadAsync(BASE + DEFAULT_CAR.models.lo);
  const [carLo, trafficLo, sky, sunJson, facadeC, facadeN, facadeORM, ...ground] = await Promise.all([
    carLoP,
    trafficLoP,
    tl.loadAsync(BASE + `sky/sky_${r}.jpg`),
    fetch(BASE + 'sky/sky.json').then((x) => x.json()),
    tex(`facade_c_${r}`, true),
    tex(`facade_n_${r}`, false),
    tex(`facade_orm_${r}`, false),
    ...names.map((n) => tex(n, n.endsWith('_c'))),
  ]);
  sky.mapping = THREE.EquirectangularReflectionMapping;
  sky.colorSpace = THREE.SRGBColorSpace;
  // atlas: no repeat-wrap (we address tiles manually), mipmaps on
  for (const t of [facadeC, facadeN, facadeORM]) t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  const texMap = Object.fromEntries(names.map((n, i) => [n, ground[i]])) as Assets['tex'];
  texMap.facade_c = facadeC; texMap.facade_n = facadeN; texMap.facade_orm = facadeORM;
  const sun = {
    dir: new THREE.Vector3(...(sunJson.sun as [number, number, number])).normalize(),
    horizon: new THREE.Color(...(sunJson.horizon as [number, number, number])).multiplyScalar(sunJson.exposure),
    zenith: new THREE.Color(...(sunJson.zenith as [number, number, number])).multiplyScalar(sunJson.exposure),
  };
  return { carLo, trafficLo, sky, sun, tex: texMap };
}

export type Furniture = { bench: GLTF; trash: GLTF; hydrant: GLTF };

/** Full-detail model of the car the player drives (streams in after the first frame). */
export function loadHeroModel(): Promise<GLTF> {
  return gltfLoader().loadAsync(BASE + ACTIVE_CAR.models.hi);
}

/** Benches, trash cans and hydrants (stream in after the first frame). */
export async function loadFurniture(): Promise<Furniture> {
  const l = gltfLoader();
  const [bench, trash, hydrant] = await Promise.all(['bench', 'trash_can', 'hydrant'].map((n) => l.loadAsync(BASE + 'props/' + n + '.glb')));
  return { bench, trash, hydrant };
}

/** Lazily loaded after the game starts (keeps the initial download small). */
export async function loadPedestrianModels(): Promise<GLTF[]> {
  const l = gltfLoader();
  return Promise.all(['man_casual', 'woman_casual', 'man_suit', 'woman_tank'].map((n) => l.loadAsync(BASE + 'peds/' + n + '.glb')));
}
