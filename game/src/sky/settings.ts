import { openMenu, type MenuItem } from '../product/menu';
import { TIME_MODES, saveMode, savedMode, type TimeMode } from './timeOfDay';

/**
 * "Time of day" in the game's menu: the day and night cycle, or always day, sunset or night. The choice applies at
 * once (where the day and night run) and is kept on this device for the next visit. Styled like the menu
 * (product/menu.ts) and placed where it opens.
 */
const CSS = `
.tdp { position: fixed; right: 20px; bottom: 136px; z-index: 46; width: 260px; padding: 8px; border-radius: 16px; background: rgba(16,16,18,.95);
  box-shadow: 0 18px 50px rgba(0,0,0,.5); font-family: system-ui, sans-serif; color: #f2f2f2; display: none;
  max-height: calc(100dvh - 156px); overflow-y: auto; overscroll-behavior: contain; box-sizing: border-box; }
.tdp.open { display: block; }
.tdp h4 { margin: 6px 12px 6px; font-size: 12px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: #999; }
.tdp button { width: 100%; display: flex; align-items: center; gap: 12px; padding: 11px 12px; border: 0; border-radius: 11px; background: none;
  color: #f2f2f2; text-align: left; cursor: pointer; font: 700 15px system-ui, sans-serif; }
.tdp button:hover, .tdp button:focus-visible { background: rgba(255,255,255,.08); outline: none; }
.tdp button i { font-style: normal; font-size: 20px; width: 28px; text-align: center; }
.tdp button.on { background: rgba(255,95,0,.18); color: #ff7a26; }
.tdp button.on::after { content: '✓'; margin-left: auto; }
.tdp button.back { color: #aaa; font-size: 13px; }
.tdp p { margin: 6px 12px 4px; font-size: 12px; color: #999; }
body.touch .tdp { right: auto; left: 50%; bottom: auto; top: 98px; transform: translateX(-50%); }`;

let el: HTMLDivElement | null = null;

/** the mode in use now (where the day and night run) or the one that will be used */
let current: () => TimeMode = () => savedMode() ?? 'cycle';
/** applies a mode where the day and night run; null where they don't (the lot in daylight) */
let apply: ((m: TimeMode) => void) | null = null;

/** The sky (index.ts) hands over its clock, so a choice applies at once. */
export function bindTimeSettings(now: () => TimeMode, set: (m: TimeMode) => void): void { current = now; apply = set; }

function show(on: boolean): void {
  if (!el) {
    const st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);
    el = document.createElement('div');
    el.className = 'tdp';
    el.setAttribute('role', 'dialog');
    document.body.appendChild(el);
    // its own clicks: no mouse look; a click anywhere else closes it
    for (const ev of ['pointerdown', 'touchstart', 'mousedown'] as const) el.addEventListener(ev, (e) => e.stopPropagation());
    window.addEventListener('pointerdown', () => show(false));
    window.addEventListener('keydown', (e) => { if (e.code === 'Escape') show(false); });
  }
  if (on) {
    const now = current();
    el.innerHTML = `<button data-back class="back"><i>‹</i><b>Back</b></button><h4>Time of day</h4>${TIME_MODES.map((t) => `<button data-mode="${t.mode}" class="${t.mode === now ? 'on' : ''}"><i>${t.icon}</i>${t.label}</button>`).join('')}`
      + (apply ? '' : '<p>The lot stays in daylight; your pick applies on the test drive.</p>');
    el.querySelector('[data-back]')!.addEventListener('click', () => { show(false); setTimeout(openMenu); });
    for (const b of el.querySelectorAll<HTMLButtonElement>('button[data-mode]')) {
      b.addEventListener('click', () => {
        const m = b.dataset.mode as TimeMode;
        saveMode(m);
        apply?.(m);
        show(false);
      });
    }
    document.exitPointerLock?.();
  }
  el.classList.toggle('open', on);
}

/** the menu entry (product/visit.ts puts it in the menu) */
export function timeMenuItem(): MenuItem {
  return { id: 'time', icon: '🌗', label: 'Time of day', hint: 'Cycle, day, sunset or night', run: () => setTimeout(() => show(true)) };
}
