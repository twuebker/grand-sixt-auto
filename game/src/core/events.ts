/**
 * Game events (CONTRACTS.md §4). Modules don't call each other: they emit and listen.
 *   import { events } from '../core/events';
 *   events.on('crash', ({ carId, speed }) => …);
 *   events.emit('crash', { carId: 'sedan', speed: 6.2 });
 */
export interface GameEvents {
  carSelected: { carId: string };
  /** driving: impact above a threshold (m/s), incl. bumping a pedestrian */
  crash: { carId: string; speed: number; what?: 'pedestrian' | 'world' };
  offerClosed: { accepted: boolean };
  bookingDone: { carId: string };
  /** the player sat down in a car (after the enter animation) */
  playerEnteredCar: { carId: string };
  /** the player stepped out of a car */
  playerExitedCar: { carId: string };
}

type Handler<T> = (payload: T) => void;

export class EventBus<E extends object> {
  private handlers = new Map<keyof E, Set<Handler<never>>>();

  on<K extends keyof E>(name: K, fn: Handler<E[K]>): () => void {
    let set = this.handlers.get(name);
    if (!set) this.handlers.set(name, set = new Set());
    set.add(fn as Handler<never>);
    return () => set!.delete(fn as Handler<never>);
  }

  emit<K extends keyof E>(name: K, payload: E[K]): void {
    const set = this.handlers.get(name);
    if (set) for (const fn of set) (fn as Handler<E[K]>)(payload);
  }
}

/** The one game-wide bus. */
export const events = new EventBus<GameEvents>();
