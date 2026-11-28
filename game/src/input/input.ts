import { isTouch } from '../core/config';
import { TouchControls, type DriveCar } from './touch';

/**
 * Unified input state from keyboard, mouse and touch.
 * Game code reads `state` once per frame; edge-triggered actions are cleared by `endFrame()`.
 */
export interface InputState {
  moveX: number;      // -1 left .. +1 right (steer / strafe)
  moveY: number;      // -1 back .. +1 forward (walk)
  throttle: number;   // 0..1
  brake: number;      // 0..1
  handbrake: boolean;
  sprint: boolean;
  jump: boolean;
  enter: boolean;     // edge: pressed this frame
  reset: boolean;     // edge
  lights: boolean;    // edge: the head lamp switch
  lookX: number;      // accumulated look delta (pixels) this frame
  lookY: number;
}

/** A key pressed while a text field has the focus belongs to that field, not to the game. */
export function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
}

export class Input {
  readonly state: InputState = {
    moveX: 0, moveY: 0, throttle: 0, brake: 0, handbrake: false, sprint: false, jump: false,
    enter: false, reset: false, lights: false, lookX: 0, lookY: 0,
  };
  private keys = new Set<string>();
  private touch: TouchControls | null = null;
  private dragging = false;

  constructor(canvas: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      if (isTyping(e)) return; // typing in a text field (e.g. the advisor chat) is not driving
      if (e.repeat) { if (['Space', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault(); return; }
      this.keys.add(e.code);
      if (e.code === 'KeyE' || e.code === 'KeyF' || e.code === 'Enter') this.state.enter = true;
      if (e.code === 'KeyR') this.state.reset = true;
      if (e.code === 'KeyL') this.state.lights = true;
      if (e.code === 'KeyM') { this.muteFn?.(); this.touch?.flipMuteIcon(); } // the icon follows M too
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());

    // mouse look: drag, or pointer lock after a click
    canvas.addEventListener('mousedown', () => { this.dragging = true; });
    window.addEventListener('mouseup', () => { this.dragging = false; });
    canvas.addEventListener('click', () => {
      if (!isTouch && document.pointerLockElement !== canvas) canvas.requestPointerLock?.()?.catch?.(() => {});
    });
    window.addEventListener('mousemove', (e) => {
      if (this.dragging || document.pointerLockElement === canvas) {
        this.state.lookX += e.movementX;
        this.state.lookY += e.movementY;
      }
    });

    if (isTouch) this.touch = new TouchControls(this.state);
  }

  /** Driving state for the touch controls (steering curve, hold-to-exit, Enter / Exit, reset). Call every frame. */
  setDriveContext(car: DriveCar | null, nearCar: boolean): void {
    this.touch?.setDriveContext(car, nearCar);
  }

  /** The touch mute icon calls this (and M on a keyboard, outside text fields). */
  set onMute(fn: () => void) { this.muteFn = fn; if (this.touch) this.touch.onMute = fn; }
  private muteFn?: () => void;

  setOnFoot(onFoot: boolean): void {
    document.body.classList.toggle('on-foot', onFoot);
  }

  /** Recompute continuous axes; call at the start of each frame. */
  update(): void {
    const k = this.keys;
    const s = this.state;
    const left = k.has('KeyA') || k.has('ArrowLeft');
    const right = k.has('KeyD') || k.has('ArrowRight');
    const up = k.has('KeyW') || k.has('ArrowUp');
    const down = k.has('KeyS') || k.has('ArrowDown');
    s.moveX = (right ? 1 : 0) - (left ? 1 : 0);
    s.moveY = (up ? 1 : 0) - (down ? 1 : 0);
    s.throttle = up ? 1 : 0;
    s.brake = down ? 1 : 0;
    s.handbrake = k.has('Space');
    s.jump = k.has('Space');
    s.sprint = k.has('ShiftLeft') || k.has('ShiftRight');
    if (this.touch) this.touch.apply(s);
  }

  /** Clear per-frame edges and deltas. */
  endFrame(): void {
    this.state.enter = false;
    this.state.reset = false;
    this.state.lights = false;
    this.state.lookX = 0;
    this.state.lookY = 0;
  }
}
