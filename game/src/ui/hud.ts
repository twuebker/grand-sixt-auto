import { isTouch } from '../core/config';

/** DOM overlay: help, speedometer, enter prompt, FPS / draw calls, toasts. */
export class Hud {
  private speed: HTMLElement;
  private prompt: HTMLElement;
  private fps: HTMLElement;
  private toastEl: HTMLElement;
  private help: HTMLElement;
  private frames = 0;
  private acc = 0;
  private toastT = 0;

  constructor() {
    const mk = (cls: string, html = '') => {
      const el = document.createElement('div');
      el.className = `hud ${cls}`;
      el.innerHTML = html;
      document.body.appendChild(el);
      return el;
    };
    this.help = mk('hud-top-left');
    this.speed = mk('hud-speed');
    this.prompt = mk('hud-prompt');
    this.fps = mk('hud-fps');
    this.toastEl = mk('hud-toast');
    if (isTouch) document.body.classList.add('touch');
    // on a phone the fps · draws line is a developer tool: shown only with ?debug (the perf tools read window.game.stats)
    if (new URLSearchParams(location.search).has('debug')) document.body.classList.add('debug');
  }

  setMode(driving: boolean, camName: string): void {
    this.speed.style.display = driving ? 'block' : 'none';
    const keys = driving
      ? '<kbd>W</kbd><kbd>S</kbd> gas / brake·reverse · <kbd>A</kbd><kbd>D</kbd> steer · <kbd>Space</kbd> handbrake<br><kbd>E</kbd> exit · <kbd>C</kbd> camera (' + camName + ') · <kbd>R</kbd> reset · <kbd>L</kbd> lights · <kbd>M</kbd> mute · mouse drag: look'
      : '<kbd>WASD</kbd> walk · <kbd>Shift</kbd> run · <kbd>Space</kbd> jump<br><kbd>E</kbd> enter car · click: mouse look';
    this.help.innerHTML = `<b>${driving ? 'Driving' : 'On foot'}</b><div class="keys">${keys}</div>`;
  }

  setSpeed(ms: number, gear: number | string = ''): void {
    this.speed.innerHTML = `${Math.round(Math.abs(ms) * 3.6)}<small>km/h ${gear}</small>`;
  }

  showPrompt(text: string | null): void {
    this.prompt.style.display = text ? 'block' : 'none';
    if (text) this.prompt.textContent = text;
  }

  toast(text: string): void {
    this.toastEl.textContent = text;
    this.toastEl.style.opacity = '1';
    this.toastT = 1.2;
  }

  tick(dt: number, drawCalls: number, triangles = 0, tier = ''): void {
    this.frames++;
    this.acc += dt;
    if (this.acc >= 0.5) {
      this.fps.textContent = `${Math.round(this.frames / this.acc)} fps · ${drawCalls} draws · ${Math.round(triangles / 1000)}k tris · ${tier}`;
      this.frames = 0;
      this.acc = 0;
    }
    if (this.toastT > 0) {
      this.toastT -= dt;
      if (this.toastT <= 0) this.toastEl.style.opacity = '0';
    }
  }
}
