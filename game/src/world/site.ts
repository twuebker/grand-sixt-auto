import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import type { Assets, Furniture } from '../core/assets';
import type { InstanceCuller } from './instanceCuller';
import { buildCity, type CitySpots } from './city';
import { roadCoord, ROAD_W, LANE_OFFSET } from './layout';
import { LOT_SITE } from './lot';
import { MOUNTAIN_SITE } from './mountain';
import { HIGHWAY_SITE } from '../scenic/highway';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import type { TrafficVariant } from '../traffic/variants';
import type { Ambient } from '../scenic/ambient';

/** What a site may do to the game while running one of its actions. */
export interface SiteControls {
  /** put the player on foot at `position`, turned to `yaw`, with the camera looking the same way turned by
   *  `lookOffset` rad (negative: to the right, so what the player faces shows left of the middle). With `seconds`,
   *  player and camera glide there, eased, instead of cutting. */
  movePlayer(position: THREE.Vector3, yaw: number, lookOffset?: number, seconds?: number): void;
  /** hide the player's figure (it keeps its place), e.g. while a menu shows a car */
  setPlayerHidden(hidden: boolean): void;
  /** phones: a card covers the lower part of the screen, so move the middle of the picture up to `top` (0..0.5 of
   *  the screen height from the top; 0.5 or less than 0 = normal) */
  frameAbove(top: number): void;
}

/** What a place to drive gives the game. main.ts only talks to the world through this. */
export interface Site {
  id: 'city' | 'lot' | 'mountain' | 'highway';
  /** static ground, buildings, markings + colliders */
  build(scene: THREE.Scene, world: RAPIER.World, assets: Assets): { culler: InstanceCuller; addFurniture: (f: Furniture) => void; spots?: CitySpots };
  /** drivable cars (ground position, heading). The first is the test-drive car. */
  cars: { pos: THREE.Vector3; yaw: number }[];
  /** where the player starts on foot, and the camera's starting view direction (0 = looking along +Z) */
  player: THREE.Vector3;
  cameraYaw: number;
  /** the city's street life: traffic, traffic lights, pedestrians and the cones and crates on the roads */
  streetLife: boolean;
  /** extra content streamed in after the first frame (the lot's display cars and sign) */
  stream?(scene: THREE.Scene, world: RAPIER.World, renderer: THREE.WebGLRenderer, camera: THREE.Camera): Promise<void>;
  /** something the player on foot can do here (shown as the prompt, run with E), e.g. look at a car on the lot */
  nearby?(position: THREE.Vector3): { label: string; run(game: SiteControls): void } | null;
  /** a menu of the site is open: the game ignores movement and E meanwhile */
  busy?(): boolean;
  /** road surface grip relative to dry asphalt (e.g. 0.55 on packed snow); scales the driven car's tyre grip */
  grip?: number;
  /** the sky's look through the day and night (sky/): 'overcast' = grey all day, no sunset, a dark grey night */
  sky?: 'overcast';
  /** called once, when the game runs: the site may keep the controls for its own UI (e.g. the advisor chat) */
  start?(game: SiteControls): void;
  /** a site off the city grid with cars and people of its own (scenic/ambient.ts): made after build(), once the
   *  traffic car types are loaded; `avoid`: keep the cars away from here at the start (the test-drive car) */
  ambient?(ctx: { scene: THREE.Scene; world: RAPIER.World; trafficLo: GLTF; variants: TrafficVariant[]; avoid: THREE.Vector3 }): Ambient;
  /** per frame, after the camera moved (e.g. falling snow around the camera) */
  update?(dt: number, camera: THREE.Camera): void;
}

const laneZ = roadCoord(2) + LANE_OFFSET;
const carSpawn = new THREE.Vector3(roadCoord(1) + ROAD_W / 2 + 4, 0, laneZ);

/** The default: the city grid, test-drive car on the main street (road 2, heading +X), player on the sidewalk. */
export const CITY_SITE: Site = {
  id: 'city',
  build: buildCity,
  cars: [
    { pos: carSpawn, yaw: Math.PI / 2 }, // only the picked test-drive car: no other Sixt cars on the streets
  ],
  player: new THREE.Vector3(carSpawn.x - 1.5, 0.15, roadCoord(2) + ROAD_W / 2 + 1.2),
  cameraYaw: 2.55,
  streetLife: true,
};

/**
 * Where the game opens. Without flags: the Sixt lot, where the customer picks a car. A test drive (`?car=<id>`) is in
 * the city, on the mountain road with `?env=mountain`, or on the highway with `?env=highway` (`&traffic=jam`: rush hour;
 * old `?env=coast` links lead there too). `?scene=city` opens the city without a picked car (the old
 * start: on foot next to the test sedan), for development and the checks in tools/.
 */
export function activeSite(): Site {
  const q = new URLSearchParams(location.search);
  const scene = q.get('scene');
  if (scene === 'lot') return LOT_SITE;
  if (q.get('env') === 'mountain') return MOUNTAIN_SITE;
  if (q.get('env') === 'highway' || q.get('env') === 'coast') return HIGHWAY_SITE;
  if (scene === 'city' || q.has('car')) return CITY_SITE;
  return LOT_SITE;
}
