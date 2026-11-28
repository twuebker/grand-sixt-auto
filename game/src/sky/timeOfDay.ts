/**
 * The clock of the day and night cycle.
 *
 * For players: on a test drive the day and night cycle runs by default (one day = 24 minutes, from 14:00). The menu's
 * "Time of day" (settings.ts) picks the cycle, day, sunset or night, and the choice is kept on this device. The Sixt lot
 * (the showroom) stays in daylight unless a time was picked.
 *
 * For testing, the URL overrides that and shows a test panel:
 *   ?time=cycle          the clock runs from 17:30, one day = 120 s (`?daylen=<seconds>` changes it)
 *   ?time=night|dusk|dawn|noon|<hour>   a fixed time, e.g. ?time=21.5 (the clock stands until you press play)
 *   ?time=off            no day and night at all (the plain daylight game)
 * Test panel: a slider and play/pause button at the top, and on a keyboard `[` / `]` one hour back / ahead,
 * `\` play / pause, `=` faster, `-` slower.
 */
const NAMED: Record<string, number> = {
  dawn: 6.3, morning: 9, noon: 13, day: 13, afternoon: 16, golden: 18.2, dusk: 19, sunset: 19, evening: 20.2, night: 23, midnight: 0,
};

export type TimeMode = 'cycle' | 'day' | 'sunset' | 'night';
export const TIME_MODES: { mode: TimeMode; icon: string; label: string }[] = [
  { mode: 'cycle', icon: '🌗', label: 'Day & night cycle' },
  { mode: 'day', icon: '☀️', label: 'Day' },
  { mode: 'sunset', icon: '🌇', label: 'Sunset' },
  { mode: 'night', icon: '🌃', label: 'Night' },
];
const MODE_HOUR: Record<Exclude<TimeMode, 'cycle'>, number> = { day: 13, sunset: 19.1, night: 23 };
const PLAY_DAY = 1440; // s per day for players: 24 min, so a test drive from 14:00 reaches sunset after about 5 min
const TEST_DAY = 120;  // s per day with ?time=cycle

const KEY = 'gsa.timeOfDay';
export function savedMode(): TimeMode | null {
  try {
    const m = localStorage.getItem(KEY);
    return TIME_MODES.some((t) => t.mode === m) ? (m as TimeMode) : null;
  } catch { return null; }
}
export function saveMode(mode: TimeMode): void {
  try { localStorage.setItem(KEY, mode); } catch { /* private mode: just not remembered */ }
}

export interface TimeFlags { hour: number; running: boolean; dayLength: number; /** show the test panel */ test: boolean; mode: TimeMode }

/** How the clock starts on `site`, or null for no day and night at all. */
export function timeFlags(site: string, search = location.search): TimeFlags | null {
  const q = new URLSearchParams(search);
  const t = q.get('time');
  if (t === 'off') return null;
  if (t !== null) {
    const dayLength = Math.max(Number(q.get('daylen')) || TEST_DAY, 5);
    const fixed = NAMED[t] ?? parseFloat(t);
    if (t === 'cycle' || t === '' || !Number.isFinite(fixed)) return { hour: 17.5, running: true, dayLength, test: true, mode: 'cycle' };
    const hour = ((fixed % 24) + 24) % 24;
    return { hour, running: false, dayLength, test: true, mode: hour >= 20.5 || hour < 5.5 ? 'night' : hour >= 18 ? 'sunset' : 'day' };
  }
  const mode = savedMode() ?? (site === 'lot' ? null : 'cycle');
  if (!mode) return null;
  const dayLength = Math.max(Number(q.get('daylen')) || PLAY_DAY, 5);
  return mode === 'cycle' ? { hour: 14, running: true, dayLength, test: false, mode } : { hour: MODE_HOUR[mode], running: false, dayLength, test: false, mode };
}

const SPEEDS = [0.25, 0.5, 1, 2, 4, 10];

const CSS = `
.tod { position: fixed; top: 10px; left: 50%; transform: translateX(-50%); z-index: 20; display: flex; align-items: center; gap: 8px;
  padding: 6px 10px; border-radius: 10px; background: rgba(10,4,20,.55); color: #fff; font: 600 13px system-ui, sans-serif;
  border: 1px solid rgba(255,60,170,.45); box-shadow: 0 0 12px rgba(255,40,160,.25); user-select: none; touch-action: none; }
.tod button { background: rgba(255,255,255,.12); color: #fff; border: 0; border-radius: 6px; min-width: 34px; height: 28px; font: inherit; }
.tod-time { font-variant-numeric: tabular-nums; min-width: 42px; text-align: center; color: #ff8ad0; }
.tod-slider { width: 160px; accent-color: #ff3aa8; }
body.touch .tod { top: 124px; }
body.touch .tod-slider { width: 130px; }`;

export class TimeOfDay {
  hour: number;
  running: boolean;
  mode: TimeMode;
  private speedIdx = 2;
  private readonly baseHoursPerSec: number;
  private panel: { label: HTMLElement; slider: HTMLInputElement; play: HTMLButtonElement; speed: HTMLButtonElement } | null = null;

  constructor(flags: TimeFlags) {
    this.hour = flags.hour;
    this.running = flags.running;
    this.mode = flags.mode;
    this.baseHoursPerSec = 24 / flags.dayLength;
    if (flags.test) this.buildPanel();
  }

  /** the player's choice from the menu: the cycle runs on from the time it is now, the others stand at their hour */
  setMode(mode: TimeMode): void {
    this.mode = mode;
    if (mode === 'cycle') this.running = true;
    else { this.hour = MODE_HOUR[mode]; this.running = false; }
    this.refresh();
  }

  tick(dt: number): void {
    if (this.running) this.hour = (this.hour + dt * this.baseHoursPerSec * SPEEDS[this.speedIdx]) % 24;
    this.refresh(false);
  }

  private buildPanel(): void {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    const el = document.createElement('div');
    el.className = 'tod';
    el.innerHTML = `<button class="tod-play"></button><span class="tod-time"></span>
      <input class="tod-slider" type="range" min="0" max="24" step="0.05"><button class="tod-speed"></button>`;
    document.body.appendChild(el);
    const p = this.panel = {
      label: el.querySelector<HTMLElement>('.tod-time')!, slider: el.querySelector<HTMLInputElement>('.tod-slider')!,
      play: el.querySelector<HTMLButtonElement>('.tod-play')!, speed: el.querySelector<HTMLButtonElement>('.tod-speed')!,
    };
    // the panel's touches and clicks are its own: no mouse look, no joystick
    for (const ev of ['pointerdown', 'touchstart', 'mousedown'] as const) el.addEventListener(ev, (e) => e.stopPropagation());
    p.slider.addEventListener('input', () => { this.hour = parseFloat(p.slider.value) % 24; this.refresh(); });
    p.play.addEventListener('click', () => { this.running = !this.running; this.refresh(); });
    p.speed.addEventListener('click', () => { this.speedIdx = (this.speedIdx + 1) % SPEEDS.length; this.refresh(); });
    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement | null)?.closest?.('input, textarea')) return;
      if (e.code === 'BracketLeft') this.hour = (this.hour + 23) % 24;
      else if (e.code === 'BracketRight') this.hour = (this.hour + 1) % 24;
      else if (e.code === 'Backslash') this.running = !this.running;
      else if (e.code === 'Equal') this.speedIdx = Math.min(this.speedIdx + 1, SPEEDS.length - 1);
      else if (e.code === 'Minus') this.speedIdx = Math.max(this.speedIdx - 1, 0);
      else return;
      this.refresh();
    });
    this.refresh();
  }

  private shown = '';
  private refresh(force = true): void {
    const p = this.panel;
    if (!p) return;
    const h = Math.floor(this.hour), m = Math.floor((this.hour - h) * 60);
    const text = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    if (!force && text === this.shown) return;
    this.shown = text;
    p.label.textContent = text;
    p.slider.value = this.hour.toFixed(2);
    p.play.textContent = this.running ? '❚❚' : '▶';
    p.speed.textContent = `${SPEEDS[this.speedIdx]}×`;
  }
}
