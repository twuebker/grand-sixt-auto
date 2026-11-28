import type { CarSpec, EscMode } from './carSpec';
import { loadCarSpec } from './carCatalog';

/**
 * URL flags for the driven car (all optional; no flags = today's sedan on the slip-based tyre model):
 *  - `?car=<id>`             a car from public/cars/<id>.json (car/carCatalog.ts), for the test-drive car only
 *  - `?esc=normal|sport|off` override the car's ESC/ASR mode (ABS always stays on, as in real cars)
 *  - `?tyre=legacy`          fall back to Rapier's built-in wheel friction (the pre-handling model)
 */
export interface HandlingFlags { spec: CarSpec; esc?: EscMode; legacy: boolean }

export async function readHandlingFlags(search: string = typeof location !== 'undefined' ? location.search : ''): Promise<HandlingFlags> {
  const q = new URLSearchParams(search);
  const spec = await loadCarSpec(q.get('car'));
  const e = q.get('esc');
  const esc = e === 'normal' || e === 'sport' || e === 'off' ? e : undefined;
  return { spec, esc, legacy: q.get('tyre') === 'legacy' };
}
