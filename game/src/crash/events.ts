import type * as THREE from 'three';

/** The crash event of the game flow (CONTRACTS.md §4). The product layer answers it with an insurance offer. */
export interface CrashEvents {
  /** driving: an impact of the player's car; `speed` in m/s, the closing speed just before the hit */
  crash: { carId: string; speed: number };
  /** internal, richer version of the same impact for the crash effects (sound, slow motion, screen, vibration) */
  impact: Impact;
}

/** One impact, as the damage system reported it (damage/damage.ts, onHit), with the car and the direction. */
export interface Impact {
  carId: string;
  /** closing speed just before the hit, m/s (damage's HitInfo.speed) */
  speed: number;
  /** 0 at the threshold … 1 at about 50 km/h and above */
  intensity: number;
  /** world-space impact point on the body */
  point: THREE.Vector3;
  /** world-space horizontal unit vector from the car toward what it hit */
  normal: THREE.Vector3;
  /** the front of the car took it */
  frontal: boolean;
  zone: 'front' | 'rear' | 'left' | 'right';
}

type Listener<T> = (payload: T) => void;

/** A minimal typed emitter: modules listen, they don't call each other. */
export class Emitter<E> {
  private listeners: { [K in keyof E]?: Listener<E[K]>[] } = {};

  on<K extends keyof E>(type: K, fn: Listener<E[K]>): () => void {
    (this.listeners[type] ??= []).push(fn);
    return () => { this.listeners[type] = this.listeners[type]?.filter((f) => f !== fn); };
  }

  emit<K extends keyof E>(type: K, payload: E[K]): void {
    for (const fn of this.listeners[type] ?? []) fn(payload);
  }
}
