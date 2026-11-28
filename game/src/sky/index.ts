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
import { HeadlightBeam } from './headlightBeam';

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
/** `ground(car)`: the ground's height under the driven car (a ray down, main.ts), for its headlight beam. `look`:
 *  'overcast' for a grey sky by day and by night (the snowy mountain road), else the usual one */
export function createSky(scene: THREE.Scene, env: Environment, assets: Assets, culler: InstanceCuller, site: string, spots?: CitySpots, ground?: (car: LitCar) => number | null, look?: 'overcast'): Sky | null {
  const flags = timeFlags(site);
  if (!flags) return null;
  const time = new TimeOfDay(flags);
  bindTimeSettings(() => time.mode, (m) => time.setMode(m));
  const light = new DayNight(scene, env, assets, look === 'overcast');
  const neon = spots?.fronts.length ? new CityNeon(scene, spots, culler) : null;
  const lamps = spots?.lamps.length ? new StreetLights(scene, spots.lamps) : null;
  const beam = new HeadlightBeam(scene); // every route
  const pos = new THREE.Vector3(), fwd = new THREE.Vector3();
  const carView = { position: pos, forward: fwd, groundY: 0 };
  light.apply(time.hour);
  return {
    time,
    update(dt, car, view) {
      time.tick(dt);
      light.apply(time.hour);
      let lit: typeof carView | null = null;
      if (car && car.visual.headlights !== false) {
        car.position(pos); car.forward(fwd).normalize();
        const g = ground?.(car);
        carView.groundY = g ?? pos.y - 0.5;
        lit = carView;
      }
      neon?.update(light.night);
      beam.update(light.night, lit);
      lamps?.update(light.night, view);
    },
  };
}
