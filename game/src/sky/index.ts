import * as THREE from 'three';
import type { Assets } from '../core/assets';
import type { Environment } from '../world/environment';
import type { CitySpots } from '../world/city';
import type { InstanceCuller } from '../world/instanceCuller';
import { TimeOfDay, timeFlags } from './timeOfDay';
import { bindTimeSettings } from './settings';
export { timeMenuItem } from './settings';
import { DayNight } from './dayNight';
import { CityNeon } from './neon';
import { StreetLights } from './streetLights';

/** The car the player drives, as far as the night lights care (car/vehicle.ts Vehicle fits). */
export interface LitCar {
  position(out: THREE.Vector3): THREE.Vector3;
  forward(out: THREE.Vector3): THREE.Vector3;
  visual: { headlights?: boolean };
}

export interface Sky { readonly time: TimeOfDay; update(dt: number, car: LitCar | null, view: THREE.Vector3): void }

/**
 * Day and night cycle with neon city lights. On by default on a test drive; the lot stays in daylight unless a time
 * was picked in the menu; `?time=off` turns it off (timeOfDay.ts). null where it doesn't run.
 * Every site gets the changing light and sky; the city (which knows its buildings and lamps) also gets the neon and
 * the street lights.
 */
export function createSky(scene: THREE.Scene, env: Environment, assets: Assets, culler: InstanceCuller, site: string, spots?: CitySpots): Sky | null {
  const flags = timeFlags(site);
  if (!flags) return null;
  const time = new TimeOfDay(flags);
  bindTimeSettings(() => time.mode, (m) => time.setMode(m));
  const light = new DayNight(scene, env, assets);
  const neon = spots ? new CityNeon(scene, spots, culler) : null;
  const lamps = spots?.lamps.length ? new StreetLights(scene, spots.lamps) : null;
  const pos = new THREE.Vector3(), fwd = new THREE.Vector3();
  const carView = { position: pos, forward: fwd };
  light.apply(time.hour);
  return {
    time,
    update(dt, car, view) {
      time.tick(dt);
      light.apply(time.hour);
      const lit = car && car.visual.headlights !== false ? (car.position(pos), car.forward(fwd).setY(0).normalize(), carView) : null;
      neon?.update(light.night, lit);
      lamps?.update(light.night, view);
    },
  };
}
