import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import type { Assets, Furniture } from '../core/assets';
import type { InstanceCuller } from './instanceCuller';
import { buildCity } from './city';
import { roadCoord, ROAD_W, LANE_OFFSET } from './layout';
import { LOT_SITE } from './lot';

/** What a site may do to the game while running one of its actions. */
export interface SiteControls {
  /** put the player on foot at `position`, turned to `yaw`, with the camera looking the same way turned by
   *  `lookOffset` rad (negative: to the right, so what the player faces shows left of the middle) */
  movePlayer(position: THREE.Vector3, yaw: number, lookOffset?: number): void;
}

/** What a place to drive gives the game. main.ts only talks to the world through this. */
export interface Site {
  id: 'city' | 'lot';
  /** static ground, buildings, markings + colliders */
  build(scene: THREE.Scene, world: RAPIER.World, assets: Assets): { culler: InstanceCuller; addFurniture: (f: Furniture) => void };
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
}

const laneZ = roadCoord(2) + LANE_OFFSET;
const carSpawn = new THREE.Vector3(roadCoord(1) + ROAD_W / 2 + 4, 0, laneZ);

/** The default: the city grid, test-drive car on the main street (road 2, heading +X), player on the sidewalk. */
export const CITY_SITE: Site = {
  id: 'city',
  build: buildCity,
  cars: [
    { pos: carSpawn, yaw: Math.PI / 2 },
    { pos: new THREE.Vector3(roadCoord(1) - LANE_OFFSET, 0, roadCoord(2) + 20), yaw: Math.PI },
    { pos: new THREE.Vector3(roadCoord(3) + 16, 0, roadCoord(3) - LANE_OFFSET), yaw: -Math.PI / 2 },
  ],
  player: new THREE.Vector3(carSpawn.x - 1.5, 0.15, roadCoord(2) + ROAD_W / 2 + 1.2),
  cameraYaw: 2.55,
  streetLife: true,
};

/** `?scene=lot` opens the Sixt lot; anything else (or nothing) the city. */
export function activeSite(): Site {
  return new URLSearchParams(location.search).get('scene') === 'lot' ? LOT_SITE : CITY_SITE;
}
