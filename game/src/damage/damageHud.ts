/** The four sides of a car that take damage. */
export type Zone = 'front' | 'rear' | 'left' | 'right';
export const ZONES: Zone[] = ['front', 'rear', 'left', 'right'];

/**
 * A small top-down car in the corner while driving a damaged car: each side coloured from green (fine) through
 * yellow to red (wrecked), and the total as a percentage. Hidden until the first crash.
 */
export class DamageHud {
  private el: HTMLElement;
  private parts: Record<Zone, SVGElement>;
  private pct: HTMLElement;
  private last: string | null = null;

  constructor() {
    const css = document.createElement('style');
    css.textContent = `
.dmg { position: fixed; top: 34px; right: 12px; z-index: 5; display: none; flex-direction: column; align-items: center;
  gap: 3px; padding: 7px 9px 6px; border-radius: 10px; background: rgba(12, 14, 18, .62); color: #e8e8e8;
  font: 600 10px system-ui, sans-serif; letter-spacing: .06em; pointer-events: none; }
.dmg.on { display: flex; }
.dmg svg { width: 34px; height: 58px; }
.dmg b { font-size: 12px; letter-spacing: 0; white-space: pre-line; text-align: center; line-height: 1.15; }
.dmg path, .dmg rect { transition: fill .3s; }
/* phones: below the touch E button and its HOLD label (style.css .tbtn-enter) */
body.touch .dmg { top: 124px; right: 14px; }`;
    document.head.appendChild(css);
    this.el = document.createElement('div');
    this.el.className = 'dmg';
    // nose up: front at the top, the car's left on the left
    this.el.innerHTML = `<span>DAMAGE</span>
<svg viewBox="0 0 34 58">
  <rect x="7" y="9" width="20" height="40" rx="3" fill="#2a2e35"/>
  <rect x="10" y="17" width="14" height="9" rx="2" fill="#5a6270"/>
  <rect x="10" y="35" width="14" height="7" rx="2" fill="#5a6270"/>
  <path data-z="front" d="M6 9 Q6 2 17 2 Q28 2 28 9 Z"/>
  <path data-z="rear" d="M6 49 L28 49 Q28 56 17 56 Q6 56 6 49 Z"/>
  <rect data-z="left" x="2" y="11" width="4" height="36" rx="2"/>
  <rect data-z="right" x="28" y="11" width="4" height="36" rx="2"/>
</svg><b>0%</b>`;
    document.body.appendChild(this.el);
    const q = (z: Zone) => this.el.querySelector(`[data-z="${z}"]`) as SVGElement;
    this.parts = { front: q('front'), rear: q('rear'), left: q('left'), right: q('right') };
    this.pct = this.el.querySelector('b')!;
    this.show(null);
  }

  /** null hides it */
  show(zones: Record<Zone, number> | null, totalLoss = false): void {
    const key = zones ? ZONES.map((z) => zones[z].toFixed(3)).join() + totalLoss : '';
    if (key === this.last) return; // called every frame: touch the DOM only on a change
    this.last = key;
    this.el.classList.toggle('on', !!zones);
    if (!zones) return;
    for (const z of ZONES) this.parts[z].setAttribute('fill', colour(zones[z]));
    // a total loss is 100%, whatever the sides add up to (damage/totalLoss.ts)
    this.pct.textContent = totalLoss ? '100%\nTOTAL LOSS' : `${Math.round((ZONES.reduce((s, z) => s + zones[z], 0) / 4) * 100)}%`;
    this.pct.style.color = totalLoss ? '#ff4d3d' : '';
  }
}

/** 0 green, 0.25 yellow, 0.5 and more red: a dent that shows already counts */
function colour(d: number): string {
  const h = 120 * (1 - Math.min(Math.max(d * 2, 0), 1));
  return `hsl(${h} 80% 48%)`;
}
