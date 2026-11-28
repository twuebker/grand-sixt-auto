import * as THREE from 'three';
import type { Vehicle } from '../car/vehicle';
import type { Zone } from './damageHud';
import { backToLot } from '../product/backToLot';

/**
 * Total loss (with ?damage=1 or ?crash=1): one hard crash, or enough small ones, and the engine dies. The car rolls
 * out (brakes and steering still work), black smoke rises from the bonnet, and after the crash close-up an overlay
 * offers a fresh car or the way back to the lot.
 */

/** a single hit this fast (km/h), any side this damaged (0..1), or all sides together this much, is a total loss */
export const TOTAL_KMH = 70, TOTAL_ZONE = 0.9, TOTAL_SUM = 2.0;

export function isTotalLoss(kmh: number, zones: Record<Zone, number>): boolean {
  const v = Object.values(zones);
  return kmh >= TOTAL_KMH || Math.max(...v) >= TOTAL_ZONE || v.reduce((a, b) => a + b, 0) >= TOTAL_SUM;
}

/** puffs alive at once, seconds each, metres per second up */
const MAX = 56, LIFE = 4.6, EVERY = LIFE / 52, RISE = 1.4;
const WIND = new THREE.Vector3(0.7, 0, 0.35);
const _p = new THREE.Vector3(), _s = new THREE.Vector2();

/** a lumpy puff (a few soft blobs, so a turning puff shows it), drawn once on a canvas; all inside the inscribed
 *  circle, so any rotation of it fits the point sprite */
function puffTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const blob = (x: number, y: number, r: number, a: number) => {
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(255,255,255,${a})`);
    gr.addColorStop(0.6, `rgba(255,255,255,${a * 0.45})`);
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
  };
  blob(64, 64, 44, 0.75);
  for (const [x, y, r, a] of [[46, 52, 24, 0.55], [82, 48, 22, 0.5], [74, 82, 26, 0.55], [44, 80, 20, 0.45], [64, 36, 18, 0.4]]) blob(x, y, r, a);
  return new THREE.CanvasTexture(c);
}

/**
 * Black smoke: ~50 puffs from a fixed pool, one draw call. Each puff is fairly see-through, so the column gets dense
 * where they overlap and stays soft at the edges; it rises, grows, turns, drifts apart and with the wind, and goes
 * from near black at the bonnet to a lighter grey as it thins out.
 */
class Smoke {
  readonly points: THREE.Points;
  private pos = new Float32Array(MAX * 3);
  private vel = new Float32Array(MAX * 3);
  /** per puff: size (m), opacity, rotation (rad), shade (grey 0..1) */
  private data = new Float32Array(MAX * 4);
  /** per puff: its own sideways drift (m/s, x and z) and turn rate (rad/s) */
  private drift = new Float32Array(MAX * 3);
  private age = new Float32Array(MAX).fill(LIFE);
  private next = 0;
  private timer = 0;
  private uH = { value: 800 };

  constructor(scene: THREE.Scene) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aData', new THREE.BufferAttribute(this.data, 4).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      uniforms: { map: { value: puffTexture() }, uH: this.uH },
      vertexShader: `
        attribute vec4 aData; uniform float uH; varying float vA; varying float vShade; varying vec2 vCS;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aData.x * projectionMatrix[1][1] * uH * 0.5 / max(-mv.z, 0.1);
          vA = aData.y; vShade = aData.w; vCS = vec2(cos(aData.z), sin(aData.z));
        }`,
      fragmentShader: `
        uniform sampler2D map; varying float vA; varying float vShade; varying vec2 vCS;
        void main() {
          vec2 q = gl_PointCoord - 0.5;
          q = vec2(vCS.x * q.x - vCS.y * q.y, vCS.y * q.x + vCS.x * q.y) + 0.5;
          float a = texture2D(map, q).a * vA;
          if (a < 0.008) discard;
          gl_FragColor = vec4(vec3(vShade), a);
        }`,
      transparent: true, depthWrite: false,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.visible = false;
    this.points.renderOrder = 2;
    this.points.onBeforeRender = (r) => { this.uH.value = r.getDrawingBufferSize(_s).y; };
    scene.add(this.points);
  }

  /** `from` (world) the bonnet, or null to stop making new puffs */
  update(dt: number, from: THREE.Vector3 | null, carVel: THREE.Vector3): void {
    let alive = 0;
    const { pos, vel, data, drift } = this;
    if (from) {
      this.timer -= dt;
      while (this.timer <= 0) {
        this.timer += EVERY;
        const i = this.next; this.next = (i + 1) % MAX;
        const ang = Math.random() * Math.PI * 2, out = 0.25 + Math.random() * 0.55;
        drift.set([Math.cos(ang) * out, Math.sin(ang) * out, (Math.random() - 0.5) * 1.4], i * 3);
        pos.set([from.x + (Math.random() - 0.5) * 0.5, from.y, from.z + (Math.random() - 0.5) * 0.5], i * 3);
        vel.set([carVel.x * 0.5, RISE + Math.random() * 0.7, carVel.z * 0.5], i * 3);
        data[i * 4 + 2] = Math.random() * Math.PI * 2;
        this.age[i] = 0;
      }
    }
    const drag = Math.exp(-1.2 * dt);
    for (let i = 0; i < MAX; i++) {
      const a = (this.age[i] += dt), d = i * 4;
      if (a >= LIFE) { data[d] = 0; data[d + 1] = 0; continue; }
      alive++;
      const k = i * 3, t = a / LIFE;
      // eases toward the wind plus its own drift outward, keeps rising (a little slower up high)
      const tx = WIND.x + drift[k], ty = RISE * (1 - 0.35 * t), tz = WIND.z + drift[k + 1];
      vel[k] = tx + (vel[k] - tx) * drag; vel[k + 1] = ty + (vel[k + 1] - ty) * drag; vel[k + 2] = tz + (vel[k + 2] - tz) * drag;
      for (let j = 0; j < 3; j++) pos[k + j] += vel[k + j] * dt;
      data[d] = 0.8 + Math.sqrt(t) * 4.4;                                   // wider as it rises
      data[d + 1] = Math.min(1, a * 4) * Math.pow(1 - t, 1.1) * 0.42;       // see-through: density comes from overlap
      data[d + 2] += drift[k + 2] * dt;                                       // turns slowly
      data[d + 3] = 0.07 + t * 0.3;                                          // near black at the bonnet, lighter up high
    }
    const g = this.points.geometry;
    g.getAttribute('position').needsUpdate = true;
    g.getAttribute('aData').needsUpdate = true;
    this.points.visible = alive > 0;
  }
}

const CSS = `
.tl-back{position:fixed;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;padding:16px;
  background:rgba(10,10,12,.55);font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;animation:tl-in .35s ease-out}
.tl-card{max-width:360px;width:100%;background:#16171a;color:#f2f2f2;border-radius:14px;padding:22px 20px 18px;
  box-shadow:0 12px 40px rgba(0,0,0,.5);text-align:center}
.tl-card h2{margin:0 0 6px;font-size:26px;letter-spacing:.02em}
.tl-card p{margin:0 0 6px;color:#bbb;font-size:15px;line-height:1.35}
.tl-card p b{color:#ff7a00}
.tl-btns{display:flex;flex-direction:column;gap:8px;margin-top:16px}
.tl-btns button{font:inherit;font-size:16px;font-weight:600;border:0;border-radius:10px;padding:12px;cursor:pointer}
.tl-go{background:#ff7a00;color:#111}.tl-lot{background:#2a2c31;color:#eee}
@keyframes tl-in{from{opacity:0}to{opacity:1}}
.tl-banner{position:fixed;left:0;right:0;top:22%;z-index:61;text-align:center;pointer-events:none;color:#fff;
  font:900 clamp(40px,11vw,88px)/1 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;letter-spacing:.04em;
  text-shadow:0 3px 18px rgba(0,0,0,.7);animation:tl-pop .35s cubic-bezier(.2,1.6,.4,1)}
.tl-banner span{display:inline-block;padding:10px 22px;background:#d8261b;border-radius:10px}
.tl-banner small{display:block;margin-top:10px;font-size:clamp(15px,4vw,22px);font-weight:700;letter-spacing:.02em}
@keyframes tl-pop{from{opacity:0;transform:scale(1.6)}to{opacity:1;transform:none}}`;

function addCss(): void {
  if (document.getElementById('tl-css')) return;
  const st = document.createElement('style');
  st.id = 'tl-css'; st.textContent = CSS;
  document.head.appendChild(st);
}

export class TotalLoss {
  private car: Vehicle | null = null;
  private smoke: Smoke;
  private shown = false;
  private overlay: HTMLElement | null = null;
  private banner: HTMLElement | null = null;

  constructor(scene: THREE.Scene) { this.smoke = new Smoke(scene); }

  get active(): boolean { return !!this.car; }
  /** the overlay is open: the game takes no driving input */
  get open(): boolean { return !!this.overlay; }

  /** the engine of `car` dies now */
  start(car: Vehicle): void {
    if (this.car) return;
    this.car = car;
    car.engineDead = true;
    // at once (just after the hit): a big TOTAL LOSS banner, until the overlay with the buttons comes
    setTimeout(() => {
      if (this.overlay) return;
      addCss();
      const b = document.createElement('div');
      b.className = 'tl-banner';
      b.innerHTML = '<span>TOTAL LOSS</span><small>The engine is dead</small>';
      document.body.appendChild(b);
      this.banner = b;
    }, 300);
  }

  /** Once per frame. `closeUp`: the crash close-up is still on (the overlay waits for it). */
  update(dt: number, closeUp: boolean): void {
    const car = this.car;
    let from: THREE.Vector3 | null = null;
    if (car) {
      const D = car.spec.dims, g = car.visual.group;
      g.updateMatrixWorld(true);
      from = _p.set(0, -D.rideHeight + D.height * 0.72, D.centerZ + D.halfLength * 0.6).applyMatrix4(g.matrixWorld);
      if (!closeUp && !this.shown) { this.shown = true; setTimeout(() => this.show(), 600); }
    }
    const lv = car?.body.linvel();
    this.smoke.update(dt, from, lv ? new THREE.Vector3(lv.x, lv.y, lv.z) : new THREE.Vector3());
  }

  private show(): void {
    addCss();
    this.banner?.remove();
    this.banner = null;
    const el = document.createElement('div');
    el.className = 'tl-back';
    el.innerHTML = `<div class="tl-card" role="dialog" aria-label="Total loss">
      <h2>Total loss</h2>
      <p>The engine is gone. This car won’t drive any further.</p>
      <p>With full protection, you’d pay <b>€0</b> for this.</p>
      <div class="tl-btns"><button class="tl-go">Restart test drive</button><button class="tl-lot">Back to the lot</button></div>
    </div>`;
    // a fresh start of the same test drive: same car, same settings, no damage
    el.querySelector('.tl-go')!.addEventListener('click', () => location.reload());
    el.querySelector('.tl-lot')!.addEventListener('click', () => backToLot());
    document.body.appendChild(el);
    this.overlay = el;
  }
}
