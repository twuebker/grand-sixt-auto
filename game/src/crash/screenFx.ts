import * as THREE from 'three';
import type { Impact } from './events';

/** a hit at or above this speed (m/s, ≈ 40 km/h) is hard: screen effects, and slow motion when it's frontal */
export const HARD_SPEED = 11.1;
/** Real-time lengths (s) of the effects */
const FOV_S = 0.35;
const VIGNETTE_S = 0.6;
const FLASH_S = 0.16;
/** Slow motion: ease in, hold at SLOW_SCALE, ease out */
const SLOW_IN = 0.06, SLOW_HOLD = 0.4, SLOW_OUT = 0.3, SLOW_SCALE = 0.3;

const smooth = (x: number) => { const t = THREE.MathUtils.clamp(x, 0, 1); return t * t * (3 - 2 * t); };

/**
 * Screen effects of a hard crash (≥ 40 km/h); the camera shake itself is the damage system's (damage/damage.ts).
 *  - FOV punch: a brief widening, applied right before the frame renders and undone right after, so the follow
 *    camera never sees it
 *  - vignette and a short white flash (DOM overlays, no draw call)
 *  - slow motion for a hard frontal crash: `frame()` returns the game's scaled time step
 * With prefers-reduced-motion: none of it.
 */
export class ScreenFx {
  private t = Infinity;
  private k = 0;
  private slowT = Infinity;
  private fovAdd = 0;
  private vignette: HTMLDivElement;
  private flash: HTMLDivElement;
  private media = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;

  constructor() {
    const mk = (bg: string) => {
      const d = document.createElement('div');
      d.style.cssText = `position:fixed;inset:0;pointer-events:none;z-index:9;opacity:0;visibility:hidden;background:${bg}`;
      document.body.appendChild(d);
      return d;
    };
    this.vignette = mk('radial-gradient(ellipse at center, rgba(0,0,0,0) 40%, rgba(10,8,6,.85) 100%)');
    this.flash = mk('#fff');
  }

  get reducedMotion(): boolean { return !!this.media?.matches; }

  trigger(i: Impact): void {
    if (this.reducedMotion || i.speed < HARD_SPEED) return;
    this.t = 0;
    this.k = 0.6 + 0.4 * i.intensity;
    if (i.frontal) this.slowT = 0;
  }

  /** Advance with the real frame time; returns the game's time step (scaled during slow motion). */
  frame(realDt: number): number {
    this.t += realDt;
    this.slowT += realDt;
    const v = this.t < VIGNETTE_S ? (1 - this.t / VIGNETTE_S) ** 1.5 * this.k : 0;
    const f = this.t < FLASH_S ? (1 - this.t / FLASH_S) * 0.45 * this.k : 0;
    setOpacity(this.vignette, v);
    setOpacity(this.flash, f);
    return realDt * this.timeScale;
  }

  /** 1 normally; eases down to 0.3 and back after a hard frontal crash */
  get timeScale(): number {
    const s = this.slowT;
    if (s >= SLOW_IN + SLOW_HOLD + SLOW_OUT) return 1;
    const down = s < SLOW_IN ? smooth(s / SLOW_IN) : s < SLOW_IN + SLOW_HOLD ? 1 : 1 - smooth((s - SLOW_IN - SLOW_HOLD) / SLOW_OUT);
    return 1 - (1 - SLOW_SCALE) * down;
  }

  /** Widen the view for this frame (call right before rendering). */
  apply(camera: THREE.PerspectiveCamera): void {
    // a fast rise, then back over FOV_S
    this.fovAdd = this.t < FOV_S ? Math.min(this.t / 0.04, 1) * (1 - smooth(this.t / FOV_S)) * (3 + 6 * this.k) : 0;
    if (this.fovAdd) { camera.fov += this.fovAdd; camera.updateProjectionMatrix(); }
  }

  /** Undo apply() (call right after rendering). */
  restore(camera: THREE.PerspectiveCamera): void {
    if (!this.fovAdd) return;
    camera.fov -= this.fovAdd;
    camera.updateProjectionMatrix();
    this.fovAdd = 0;
  }

  dispose(): void { this.vignette.remove(); this.flash.remove(); }
}

function setOpacity(el: HTMLElement, o: number): void {
  const s = o > 0.003 ? o.toFixed(3) : '0';
  if (el.style.opacity !== s) el.style.opacity = s;
  const vis = s === '0' ? 'hidden' : 'visible';
  if (el.style.visibility !== vis) el.style.visibility = vis;
}
