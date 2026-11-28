/**
 * The clock of the day and night cycle, and its test controls. Off unless the URL has `?time=`:
 *   ?time=cycle          the clock runs, starting at 17:30 (one day = 120 s, `?daylen=<seconds>` changes it)
 *   ?time=night|dusk|dawn|noon|<hour>   a fixed time, e.g. ?time=21.5 (the clock stands until you press play)
 * Controls (shown only with the flag): a slider and play/pause button at the top, and on a keyboard
 * `[` / `]` one hour back / ahead, `\` play / pause, `=` faster, `-` slower.
 */
const NAMED: Record<string, number> = {
  dawn: 6.3, morning: 9, noon: 13, day: 13, afternoon: 16, golden: 18.2, dusk: 19, sunset: 19, evening: 20.2, night: 23, midnight: 0,
};

export interface TimeFlags { hour: number; running: boolean; dayLength: number }

export function timeFlags(search = location.search): TimeFlags | null {
  const q = new URLSearchParams(search);
  const t = q.get('time');
  if (t === null) return null;
  const dayLength = Math.max(Number(q.get('daylen')) || 120, 5);
  const fixed = NAMED[t] ?? parseFloat(t);
  if (t === 'cycle' || t === '' || !Number.isFinite(fixed)) return { hour: 17.5, running: true, dayLength };
  return { hour: ((fixed % 24) + 24) % 24, running: false, dayLength };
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
  private speedIdx = 2;
  private readonly baseHoursPerSec: number;
  private el: HTMLElement;
  private label: HTMLElement;
  private slider: HTMLInputElement;
  private playBtn: HTMLButtonElement;
  private speedBtn: HTMLButtonElement;

  constructor(flags: TimeFlags) {
    this.hour = flags.hour;
    this.running = flags.running;
    this.baseHoursPerSec = 24 / flags.dayLength;
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    this.el = document.createElement('div');
    this.el.className = 'tod';
    this.el.innerHTML = `<button class="tod-play"></button><span class="tod-time"></span>
      <input class="tod-slider" type="range" min="0" max="24" step="0.05"><button class="tod-speed"></button>`;
    document.body.appendChild(this.el);
    this.label = this.el.querySelector('.tod-time')!;
    this.slider = this.el.querySelector('.tod-slider')!;
    this.playBtn = this.el.querySelector('.tod-play')!;
    this.speedBtn = this.el.querySelector('.tod-speed')!;
    // the panel's touches and clicks are its own: no mouse look, no joystick
    for (const ev of ['pointerdown', 'touchstart', 'mousedown'] as const) this.el.addEventListener(ev, (e) => e.stopPropagation());
    this.slider.addEventListener('input', () => { this.hour = parseFloat(this.slider.value) % 24; this.refresh(); });
    this.playBtn.addEventListener('click', () => { this.running = !this.running; this.refresh(); });
    this.speedBtn.addEventListener('click', () => { this.speedIdx = (this.speedIdx + 1) % SPEEDS.length; this.refresh(); });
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

  tick(dt: number): void {
    if (this.running) this.hour = (this.hour + dt * this.baseHoursPerSec * SPEEDS[this.speedIdx]) % 24;
    this.refresh(false);
  }

  private shown = '';
  private refresh(force = true): void {
    const h = Math.floor(this.hour), m = Math.floor((this.hour - h) * 60);
    const text = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    if (!force && text === this.shown) return;
    this.shown = text;
    this.label.textContent = text;
    this.slider.value = this.hour.toFixed(2);
    this.playBtn.textContent = this.running ? '❚❚' : '▶';
    this.speedBtn.textContent = `${SPEEDS[this.speedIdx]}×`;
  }
}
