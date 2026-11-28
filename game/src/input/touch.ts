import type { InputState } from './input';

const DEADZONE = 0.08;

/**
 * Thumb steering: an expo curve, so small thumb movements steer a little and the edge of the pad is still full lock
 * (half deflection = 25 % lock instead of 50 %). Starts from 0 at the dead zone, so there is no jump. The car adds
 * its own speed-sensitive lock on top (car/vehicle.ts).
 */
export function steerCurve(x: number): number {
  const a = Math.min(1, (Math.abs(x) - DEADZONE) / (1 - DEADZONE));
  if (a <= 0) return 0;
  return Math.sign(x) * (0.35 * a + 0.65 * a * a * a);
}

/** On-screen joystick (left), pedals + action buttons (right), drag-to-look on the rest of the screen. */
export class TouchControls {
  private joyX = 0;
  private joyY = 0;
  private gas = false;
  private brake = false;
  private hand = false;
  private jump = false;
  private driving = false;
  private speed = 0; // m/s
  private exitTimer = 0;

  /** Leaving a moving car (> 10 km/h) needs E held this long, so a mis-tap next to the pedals can't throw you out. */
  static readonly EXIT_HOLD_MS = 450;
  static readonly EXIT_HOLD_SPEED = 10 / 3.6;

  /** Set every frame: whether the player drives, and how fast (steering curve, hold-to-exit). */
  setDriveContext(driving: boolean, speedMs: number): void {
    this.driving = driving;
    this.speed = Math.abs(speedMs);
    document.body.classList.toggle('exit-hold', driving && this.speed > TouchControls.EXIT_HOLD_SPEED);
  }

  constructor(state: InputState) {
    const root = document.createElement('div');
    root.className = 'touch-ui';
    root.innerHTML = `
      <div class="joy"><div class="joy-base"><div class="joy-knob"></div></div></div>
      <div class="tbtn tbtn-gas" data-b="gas">GAS</div>
      <div class="tbtn tbtn-brake" data-b="brake">BRAKE</div>
      <div class="tbtn tbtn-hand" data-b="hand">DRIFT</div>
      <div class="tbtn tbtn-jump" data-b="jump">JUMP</div>
      <div class="tbtn tbtn-enter" data-b="enter">E</div>
      <div class="tbtn tbtn-cam" data-b="cam">CAM</div>`;
    document.body.appendChild(root);

    // --- joystick (floating: centres where the thumb lands) ---
    const joy = root.querySelector<HTMLElement>('.joy')!;
    const base = root.querySelector<HTMLElement>('.joy-base')!;
    const knob = root.querySelector<HTMLElement>('.joy-knob')!;
    const R = 55;
    let joyId: number | null = null;
    let cx = 0, cy = 0;
    const setKnob = (dx: number, dy: number) => { knob.style.transform = `translate(${dx}px, ${dy}px)`; };
    joy.addEventListener('pointerdown', (e) => {
      if (joyId !== null) return;
      joyId = e.pointerId;
      try { joy.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
      const r = joy.getBoundingClientRect();
      cx = e.clientX; cy = e.clientY;
      base.style.left = `${cx - r.left}px`;
      base.style.top = `${cy - r.top}px`;
      setKnob(0, 0);
      e.preventDefault();
    });
    joy.addEventListener('pointermove', (e) => {
      if (e.pointerId !== joyId) return;
      let dx = e.clientX - cx, dy = e.clientY - cy;
      const len = Math.hypot(dx, dy);
      if (len > R) { dx = (dx / len) * R; dy = (dy / len) * R; }
      setKnob(dx, dy);
      this.joyX = dx / R;
      this.joyY = -dy / R;
    });
    const joyEnd = (e: PointerEvent) => {
      if (e.pointerId !== joyId) return;
      joyId = null; this.joyX = 0; this.joyY = 0; setKnob(0, 0);
    };
    joy.addEventListener('pointerup', joyEnd);
    joy.addEventListener('pointercancel', joyEnd);

    // --- buttons ---
    root.querySelectorAll<HTMLElement>('.tbtn').forEach((btn) => {
      const name = btn.dataset.b!;
      const set = (on: boolean) => {
        btn.classList.toggle('active', on);
        if (name === 'gas') this.gas = on;
        if (name === 'brake') this.brake = on;
        if (name === 'hand') this.hand = on;
        if (name === 'jump') this.jump = on;
        if (name === 'enter') {
          clearTimeout(this.exitTimer);
          btn.classList.remove('holding');
          if (on && this.driving && this.speed > TouchControls.EXIT_HOLD_SPEED) {
            btn.classList.add('holding'); // a ring fills over EXIT_HOLD_MS (style.css); letting go early cancels
            this.exitTimer = window.setTimeout(() => { btn.classList.remove('holding'); state.enter = true; }, TouchControls.EXIT_HOLD_MS);
          } else if (on) state.enter = true;
        }
        if (on && name === 'cam') state.camera = true;
      };
      btn.addEventListener('pointerdown', (e) => { try { btn.setPointerCapture(e.pointerId); } catch { /* synthetic */ } set(true); e.preventDefault(); e.stopPropagation(); });
      btn.addEventListener('pointerup', () => set(false));
      btn.addEventListener('pointercancel', () => set(false));
    });

    // --- look: drag anywhere else ---
    const app = document.getElementById('app')!;
    let lookId: number | null = null, lx = 0, ly = 0;
    app.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' || lookId !== null) return;
      lookId = e.pointerId; lx = e.clientX; ly = e.clientY;
    });
    app.addEventListener('pointermove', (e) => {
      if (e.pointerId !== lookId) return;
      state.lookX += (e.clientX - lx) * 1.6; state.lookY += (e.clientY - ly) * 1.6;
      lx = e.clientX; ly = e.clientY;
    });
    const lookEnd = (e: PointerEvent) => { if (e.pointerId === lookId) lookId = null; };
    app.addEventListener('pointerup', lookEnd);
    app.addEventListener('pointercancel', lookEnd);
  }

  /** Merge touch state into the shared input (touch wins when active). */
  apply(s: InputState): void {
    if (Math.abs(this.joyX) > DEADZONE) s.moveX = this.driving ? steerCurve(this.joyX) : this.joyX;
    if (Math.abs(this.joyY) > DEADZONE) s.moveY = this.joyY;
    if (this.gas) s.throttle = 1;
    if (this.brake) s.brake = 1;
    if (this.hand) s.handbrake = true;
    if (this.jump) s.jump = true;
  }
}
