import { CAR_PRESETS, DEFAULT_CAR, type CarSpec, type EscMode } from './carSpec';

/**
 * URL flags for the handling model (all optional; no flags = the economy car on the new tyre model):
 *  - `?car=premium`         premium RWD sport sedan for the test-drive car (default `economy`)
 *  - `?esc=normal|sport|off` override the car's ESC/ASR mode (ABS always stays on, as in real cars)
 *  - `?tyre=legacy`          fall back to Rapier's built-in wheel friction (the pre-handling model)
 */
export interface HandlingFlags { spec: CarSpec; esc?: EscMode; legacy: boolean }

export function readHandlingFlags(search: string = typeof location !== 'undefined' ? location.search : ''): HandlingFlags {
  const q = new URLSearchParams(search);
  const spec = CAR_PRESETS[q.get('car') ?? ''] ?? DEFAULT_CAR;
  const e = q.get('esc');
  const esc = e === 'normal' || e === 'sport' || e === 'off' ? e : undefined;
  return { spec, esc, legacy: q.get('tyre') === 'legacy' };
}
