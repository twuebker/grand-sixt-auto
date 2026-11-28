import * as THREE from 'three';
import type { Vehicle } from '../car/vehicle';
import type { Zone } from './damageHud';
import { backToLot } from '../product/backToLot';
import { booking } from '../product/booking';
import { closeProtectionOffer } from '../product/protectionOffer';
import { RAPIER } from '../core/physics';

/**
 * Total loss (with ?damage=1 or ?crash=1): one hard crash, or enough small ones, and the engine dies. No text at
 * that moment: time slows almost to a stop for a few seconds (`timeScale`, which main.ts applies), the picture goes
 * grey and dark at the edges, the sound is muffled and the camera slowly pulls back and drifts round the wreck while
 * black smoke rises from the bonnet. Then time comes back and a small overlay offers a fresh car or the lot.
 */

/** a single hit this fast (km/h), any side this damaged (0..1), or all sides together this much, is a total loss */
export const TOTAL_KMH = 70, TOTAL_ZONE = 0.9, TOTAL_SUM = 2.0;

/** `singleKmh`: a single hit this fast is a total loss (TOTAL_KMH for a car; a motorbike takes more, see damage.ts) */
export function isTotalLoss(kmh: number, zones: Record<Zone, number>, singleKmh = TOTAL_KMH): boolean {
  const v = Object.values(zones);
  return kmh >= singleKmh || Math.max(...v) >= TOTAL_ZONE || v.reduce((a, b) => a + b, 0) >= TOTAL_SUM;
}

/** puffs alive at once, seconds each, metres per second up */
const MAX = 80, LIFE = 4.6, EVERY = LIFE / 76, RISE = 1.4;
const WIND = new THREE.Vector3(0.7, 0, 0.35);
const _from = new THREE.Vector3(), _p = new THREE.Vector3(), _s = new THREE.Vector2(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
const _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _up = new THREE.Vector3(0, 1, 0);

/** the moment, in real seconds: slow down, hold, speed up again; the overlay then */
const SLOW = 0.12, RAMP = 0.2, HOLD_END = 3.6, BACK_END = 4.3;
/** the picture is grey this soon (s); the title fades in after it */
const GREY = 1.1, TITLE_IN = 1.0, TITLE_FADE = 0.7;
const smooth = (x: number) => { const t = Math.min(Math.max(x, 0), 1); return t * t * (3 - 2 * t); };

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
  update(dt: number, from: THREE.Vector3 | null, carVel: THREE.Vector3, spawnDt = dt): void {
    let alive = 0;
    const { pos, vel, data, drift } = this;
    if (from) {
      this.timer -= spawnDt; // real time: a dense column even during the slow motion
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
      data[d + 1] = Math.min(1, a * 4) * Math.pow(1 - t, 1.1) * 0.6;        // see-through: density comes from overlap
      data[d + 2] += drift[k + 2] * dt;                                       // turns slowly
      data[d + 3] = 0.04 + t * 0.22;                                          // near black at the bonnet, lighter up high
    }
    const g = this.points.geometry;
    g.getAttribute('position').needsUpdate = true;
    g.getAttribute('aData').needsUpdate = true;
    this.points.visible = alive > 0;
  }
}

const CSS = `
.tl-back{position:fixed;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;padding:16px;
  background:rgba(10,10,12,.25);font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;animation:tl-in .6s ease-out}
.tl-card{max-width:440px;width:100%;background:rgba(22,23,26,.92);color:#f2f2f2;border-radius:14px;padding:24px 24px 20px;
  box-shadow:0 8px 28px rgba(0,0,0,.35);text-align:center}
.tl-card h2{margin:0 0 8px;font-size:30px;font-weight:700}
.tl-card p{margin:0 0 6px;color:#d0d0d0;font-size:20px;line-height:1.35}
.tl-card p b{color:#ff7a00}
.tl-btns{display:flex;flex-direction:column;gap:6px;margin-top:12px}
.tl-btns button{font:inherit;font-size:20px;font-weight:600;border:0;border-radius:10px;padding:14px;cursor:pointer}
.tl-go{background:#ff7a00;color:#111}.tl-lot{background:#2a2c31;color:#eee}
@keyframes tl-in{from{opacity:0}to{opacity:1}}
.tl-title{position:fixed;left:0;right:0;top:50%;z-index:59;transform:translateY(-50%);text-align:center;pointer-events:none;
  font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-weight:700;font-size:clamp(48px,12vw,128px);letter-spacing:.06em;line-height:1;
  color:#ececec;text-shadow:0 2px 24px rgba(0,0,0,.55);opacity:0}`;

function addCss(): void {
  if (document.getElementById('tl-css')) return;
  const st = document.createElement('style');
  st.id = 'tl-css'; st.textContent = CSS;
  document.head.appendChild(st);
}

export type AudioOut = () => { ctx: AudioContext; bus: AudioNode } | null;

export class TotalLoss {
  private car: Vehicle | null = null;
  private smoke: Smoke;
  private overlay: HTMLElement | null = null;
  /** real seconds since the total loss (-1 before) */
  private t = -1;
  private last = 0;
  private vignette: HTMLElement | null = null;
  private title: HTMLElement | null = null;
  private canvas: HTMLElement | null = null;
  private lowpass: BiquadFilterNode | null = null;
  /** the camera's start, relative to the car: distance, height, angle round it */
  private orbit: { r: number; h: number; a: number } | null = null;

  constructor(scene: THREE.Scene, private world: RAPIER.World, private audio?: AudioOut) { this.smoke = new Smoke(scene); }

  get active(): boolean { return !!this.car; }
  /** the slow moment or the overlay is on: the game takes no driving input */
  get open(): boolean { return this.t >= 0; }

  /** the game's time scale: 1, or near 0 during the moment (real time) */
  get timeScale(): number {
    const t = this.t;
    if (t < 0 || t >= BACK_END) return 1;
    const down = t < RAMP ? smooth(t / RAMP) : t < HOLD_END ? 1 : 1 - smooth((t - HOLD_END) / (BACK_END - HOLD_END));
    return 1 - (1 - SLOW) * down;
  }

  /** the engine of `car` dies now, and the moment starts */
  start(car: Vehicle): void {
    if (this.car) return;
    this.car = car;
    car.engineDead = true;
    closeProtectionOffer(); // one card at a time: the total loss replaces an open offer
    this.t = 0; this.last = performance.now(); this.orbit = null;
    this.canvas = document.querySelector('canvas');
    const v = this.vignette = document.createElement('div');
    v.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:8;opacity:0;background:radial-gradient(ellipse at center, rgba(0,0,0,0) 45%, rgba(0,0,0,.7) 100%)';
    document.body.appendChild(v);
    addCss();
    const ti = this.title = document.createElement('div');
    ti.className = 'tl-title'; ti.textContent = 'TOTAL LOSS';
    document.body.appendChild(ti);
    // muffle: the master bus through a low-pass that closes down
    const out = this.audio?.();
    if (out) {
      try {
        const f = this.lowpass = out.ctx.createBiquadFilter();
        f.type = 'lowpass'; f.frequency.value = 18000;
        out.bus.disconnect(); out.bus.connect(f).connect(out.ctx.destination);
        f.frequency.setTargetAtTime(350, out.ctx.currentTime, 0.12);
      } catch { /* no muffle */ }
    }
  }

  /** Once per frame, after the camera has been placed (it takes it over during the moment). */
  update(dt: number, camera: THREE.PerspectiveCamera): void {
    const car = this.car;
    let from: THREE.Vector3 | null = null;
    let realDt = dt;
    if (car) {
      const D = car.spec.dims, g = car.visual.group;
      g.updateMatrixWorld(true);
      from = _from.set(0, -D.rideHeight + D.height * 0.72, D.centerZ + D.halfLength * 0.6).applyMatrix4(g.matrixWorld);
      const now = performance.now();
      realDt = Math.min((now - this.last) / 1000, 0.1);
      this.t += realDt; this.last = now;
      this.moment(car, camera);
      if (this.t >= BACK_END && !this.overlay) this.show();
    }
    const lv = car?.body.linvel();
    this.smoke.update(dt, from, lv ? new THREE.Vector3(lv.x, lv.y, lv.z) : new THREE.Vector3(), realDt);
  }

  /** grey, vignette, the camera drifting out and round */
  private moment(car: Vehicle, camera: THREE.PerspectiveCamera): void {
    const t = this.t, k = smooth(t / GREY);
    const s = `grayscale(${(0.88 * k).toFixed(3)}) brightness(${(1 - 0.12 * k).toFixed(3)})`;
    if (this.canvas && this.canvas.style.filter !== s) this.canvas.style.filter = s;
    if (this.vignette) this.vignette.style.opacity = k.toFixed(3);
    if (this.title) { // in once the picture is grey, out as time comes back
      const o = smooth((t - TITLE_IN) / TITLE_FADE) * (1 - smooth((t - HOLD_END) / (BACK_END - HOLD_END)));
      this.title.style.opacity = o.toFixed(3);
      if (t >= BACK_END) { this.title.remove(); this.title = null; }
    }
    if (this.lowpass && t >= HOLD_END) { // the sound opens up again with time
      const f = this.lowpass;
      f.frequency.setTargetAtTime(6000, f.context.currentTime, 0.3);
      this.lowpass = null;
    }
    const b = car.body.translation();
    _c.set(b.x, b.y + 0.4, b.z);
    if (!this.orbit) {
      _d.subVectors(camera.position, _c);
      this.orbit = { r: Math.max(Math.hypot(_d.x, _d.z), 3), h: Math.max(_d.y, 1), a: Math.atan2(_d.x, _d.z) };
    }
    const o = this.orbit, e = smooth(t / BACK_END) * 0.75 + smooth((t - BACK_END) / 8) * 0.25; // keeps drifting a little behind the overlay
    const r = o.r + 4 * e, h = o.h + 1.6 * e, a = o.a + 0.55 * e;
    _d.set(Math.sin(a) * r, h, Math.cos(a) * r);
    // never behind a wall: come closer if something is between the wreck and the spot
    const len = _d.length();
    const hit = this.world.castRay(new RAPIER.Ray(_c, _d.clone().divideScalar(len)), len, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, undefined, car.body);
    if (hit) _d.setLength(Math.max(hit.timeOfImpact - 0.3, 1.5));
    const w = smooth(t / 0.6);
    _p.addVectors(_c, _d);
    // once the overlay comes, aim a little above the wreck, so it shows below the card
    _c.y += smooth((t - HOLD_END) / (BACK_END - HOLD_END)) * _d.length() * 0.28;
    _q.setFromRotationMatrix(_m.lookAt(_p, _c, _up));
    camera.position.lerp(_p, w);
    camera.quaternion.slerp(_q, w);
  }

  private show(): void {
    addCss();
    const el = document.createElement('div');
    el.className = 'tl-back';
    el.innerHTML = `<div class="tl-card" role="dialog" aria-label="Total loss">
      <h2>Total loss</h2>
      <p>This car can’t drive anymore.</p>
      ${booking().protection === 'all' ? '<p>You’re covered: you pay <b>€0</b>.</p>' : booking().protection === 'smart' ? '<p>Smart insurance: you pay only the <b>reduced deductible</b>.</p>' : '<p>With <b>All Inclusive insurance</b>, you’d pay <b>€0</b>.</p>'}
      <div class="tl-btns"><button class="tl-go">Try again</button><button class="tl-lot">Pick another car</button></div>
    </div>`;
    // a fresh start of the same test drive: same car, same settings, no damage
    el.querySelector('.tl-go')!.addEventListener('click', () => location.reload());
    el.querySelector('.tl-lot')!.addEventListener('click', () => backToLot());
    document.body.appendChild(el);
    this.overlay = el;
  }
}
