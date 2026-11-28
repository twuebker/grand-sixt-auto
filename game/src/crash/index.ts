import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import type { Vehicle } from '../car/vehicle';
import type { HitInfo } from '../damage/damage';
import { CrashAudio, type AudioOut } from './crashAudio';
import { ScreenFx } from './screenFx';
import { isTouch } from '../core/config';
import { Emitter, type CrashEvents, type Impact } from './events';

export type { CrashEvents, Impact } from './events';

/** Crash effects (with damage and total loss) are on by default; `?crash=0` turns them off, and then nothing here is created. */
export function crashEnabled(search = location.search): boolean {
  const v = new URLSearchParams(search).get('crash');
  return !(v === '0' || v === 'off' || v === 'false');
}

/** Below MIN_SPEED (m/s, ≈ 11 km/h) a hit is a nudge: the damage system may still dent the car, but it's no crash
 *  here (no event, no effects). Intensity runs from 0 there to 1 at FULL_SPEED (≈ 50 km/h). */
const MIN_SPEED = 3, FULL_SPEED = 13.9;

const _ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });

/**
 * What a crash adds on top of the damage system (damage/damage.ts, which detects the hit, dents the car, throws
 * sparks and shakes the camera): the CONTRACTS §4 `crash` event, slow motion and screen effects for a hard hit,
 * a phone buzz, and extra sound (glass, a tyre screech before the hit). It listens to the damage system's `onHit`.
 * main.ts wires it: frame() scales the frame's time step (slow motion), setCar() when the player gets in or out,
 * onHit() from the damage hooks, update() once per frame, applyCamera()/restoreCamera() around the render.
 */
export class CrashSystem {
  readonly events = new Emitter<CrashEvents>();
  /** every impact so far (for tests), newest last */
  readonly log: { carId: string; speed: number; frontal: boolean; zone: string; point: number[]; normal: number[] }[] = [];

  readonly audio: CrashAudio;
  readonly screen = new ScreenFx();
  private car: Vehicle | null = null;

  /** `audioOut`: CarAudio's context and master bus (CarAudio.output) */
  constructor(private world: RAPIER.World, audioOut: AudioOut) {
    this.audio = new CrashAudio(audioOut);
  }

  setCar(v: Vehicle | null): void { this.car = v; if (!v) this.audio.screech(false); }

  /** The damage system's onHit hook: every impact it accepts. */
  onHit(h: HitInfo): void {
    const car = this.car;
    if (!car || h.speed < MIN_SPEED) return;
    const i: Impact = {
      carId: car.spec.id,
      speed: h.speed,
      intensity: THREE.MathUtils.clamp((h.speed - MIN_SPEED) / (FULL_SPEED - MIN_SPEED), 0, 1),
      point: h.point.clone(),
      normal: h.dir.clone().negate(),
      frontal: h.zone === 'front',
      zone: h.zone,
    };
    this.audio.impact(i);
    this.screen.trigger(i);
    vibrate(i.intensity);
    this.log.push({ carId: i.carId, speed: i.speed, frontal: i.frontal, zone: i.zone, point: i.point.toArray(), normal: i.normal.toArray() });
    this.events.emit('impact', i);
    this.events.emit('crash', { carId: i.carId, speed: i.speed });
  }

  /** First thing each frame: advances the effects in real time, returns the game's (possibly slowed) time step. */
  frame(realDt: number): number { return this.screen.frame(realDt); }

  applyCamera(camera: THREE.PerspectiveCamera): void { this.screen.apply(camera); }
  restoreCamera(camera: THREE.PerspectiveCamera): void { this.screen.restore(camera); }

  /** Once per frame, after the physics steps. */
  update(): void {
    // tyres screech before the hit: braking hard with an obstacle less than half a second ahead
    const car = this.car;
    const braking = !!car && car.telemetry.brake > 0.5;
    const tth = braking ? this.timeToHit(car!, 0.5, 6) : null;
    if (tth !== null && !this.audio.screeching) this.audio.screech(true, Math.abs(car!.speed));
    else if (!braking && this.audio.screeching) this.audio.screech(false);
  }

  /** Seconds until the car's nose reaches an obstacle along its velocity, or null (nothing within `horizon` s, or
   *  slower than `minSpeed`). One ray at bumper height; static geometry and traffic count. */
  timeToHit(car: Vehicle, horizon: number, minSpeed: number): number | null {
    const lv = car.body.linvel(), v = Math.hypot(lv.x, lv.z);
    if (v < minSpeed) return null;
    const t = car.body.translation(), nose = car.spec.dims.halfLength + car.spec.dims.centerZ;
    _ray.origin = { x: t.x, y: t.y + 0.05, z: t.z };
    _ray.dir = { x: lv.x / v, y: 0, z: lv.z / v };
    const hit = this.world.castRay(_ray, nose + v * horizon, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, undefined, car.body);
    return hit ? Math.max(hit.timeOfImpact - nose, 0) / v : null;
  }
}

/** A short buzz on phones that support it (Android; iOS Safari has no Vibration API), stronger for harder hits. */
function vibrate(k: number): void {
  if (!isTouch || typeof navigator.vibrate !== 'function') return;
  const ms = Math.round(40 + 140 * k);
  try { navigator.vibrate(k > 0.6 ? [ms, 50, Math.round(ms * 0.4)] : ms); } catch { /* blocked before the first tap */ }
}
