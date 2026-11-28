import type { Telemetry } from '../car/vehicle';

/**
 * Procedural car audio with WebAudio (no sample downloads, no licensing):
 *  - engine: two detuned oscillators at the 4-cylinder firing frequency + harmonics, through a
 *    waveshaper and a throttle-dependent low-pass; volume follows load
 *  - tyres: band-passed noise driven by slip (squeal) and a low rumble driven by speed
 *  - wind: low-passed noise rising with speed
 * The AudioContext is created/resumed on the first user gesture (iOS requirement).
 */
export class CarAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private engGain!: GainNode;
  private engFilter!: BiquadFilterNode;
  private osc: OscillatorNode[] = [];
  private squealGain!: GainNode;
  private squealFilter!: BiquadFilterNode;
  private roadGain!: GainNode;
  private windGain!: GainNode;
  private muted = false;
  private crunchNoise: AudioBuffer | null = null;
  private active = false;

  constructor() {
    const start = () => this.unlock();
    for (const ev of ['pointerdown', 'keydown', 'touchend'] as const) window.addEventListener(ev, start, { passive: true });
    // M (outside text fields) and the touch icon both reach toggleMute through the input (main.ts)
  }

  get started(): boolean { return !!this.ctx && this.ctx.state === 'running'; }

  /** The shared AudioContext and its master bus (mute applies), once the first gesture unlocked it; for one-shot effects. */
  get output(): { ctx: AudioContext; bus: AudioNode } | null { return this.started ? { ctx: this.ctx!, bus: this.master } : null; }

  toggleMute(): void {
    this.muted = !this.muted;
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.6, this.ctx.currentTime, 0.05);
  }

  /** A crash: a low thump and a burst of crunching noise, louder and brighter for a harder hit (0..1). Muted with M. */
  impact(strength: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const k = Math.min(Math.max(strength, 0), 1), t = ctx.currentTime;
    const env = (g: GainNode, peak: number, decay: number) => {
      g.gain.setValueAtTime(peak, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + decay);
    };
    const crunch = ctx.createBufferSource();
    crunch.buffer = this.crunchNoise ??= noiseBuffer(ctx);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 500 + k * 2500;
    const cg = ctx.createGain();
    env(cg, 0.25 + k * 0.9, 0.25 + k * 0.35);
    crunch.connect(f).connect(cg).connect(this.master);
    crunch.start(t, Math.random() * 0.5);
    crunch.stop(t + 0.7);
    const thump = ctx.createOscillator();
    thump.frequency.setValueAtTime(90, t);
    thump.frequency.exponentialRampToValueAtTime(38, t + 0.25);
    const tg = ctx.createGain();
    env(tg, 0.4 + k * 0.8, 0.3);
    thump.connect(tg).connect(this.master);
    thump.start(t);
    thump.stop(t + 0.35);
  }

  private unlock(): void {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.6;
    this.master.connect(ctx.destination);

    // ---- engine ----
    this.engFilter = ctx.createBiquadFilter();
    this.engFilter.type = 'lowpass';
    this.engFilter.Q.value = 2.5;
    const shaper = ctx.createWaveShaper();
    shaper.curve = distortionCurve(18);
    this.engGain = ctx.createGain();
    this.engGain.gain.value = 0;
    shaper.connect(this.engFilter).connect(this.engGain).connect(this.master);
    const mix = ctx.createGain();
    mix.gain.value = 0.35;
    mix.connect(shaper);
    const types: OscillatorType[] = ['sawtooth', 'square', 'sawtooth', 'triangle'];
    const mults = [1, 0.5, 2, 1.5];
    const gains = [0.6, 0.45, 0.22, 0.3];
    types.forEach((t, i) => {
      const o = ctx.createOscillator();
      o.type = t;
      o.frequency.value = 30 * mults[i];
      o.detune.value = (i - 1.5) * 6;
      const g = ctx.createGain();
      g.gain.value = gains[i];
      o.connect(g).connect(mix);
      o.start();
      this.osc.push(o);
    });

    // ---- noise sources ----
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer(ctx);
    noise.loop = true;
    noise.start();
    // squeal
    this.squealFilter = ctx.createBiquadFilter();
    this.squealFilter.type = 'bandpass';
    this.squealFilter.frequency.value = 950;
    this.squealFilter.Q.value = 9;
    this.squealGain = ctx.createGain();
    this.squealGain.gain.value = 0;
    noise.connect(this.squealFilter).connect(this.squealGain).connect(this.master);
    // road rumble
    const road = ctx.createBiquadFilter();
    road.type = 'lowpass';
    road.frequency.value = 220;
    this.roadGain = ctx.createGain();
    this.roadGain.gain.value = 0;
    noise.connect(road).connect(this.roadGain).connect(this.master);
    // wind
    const wind = ctx.createBiquadFilter();
    wind.type = 'bandpass';
    wind.frequency.value = 600;
    wind.Q.value = 0.4;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    noise.connect(wind).connect(this.windGain).connect(this.master);
  }

  /** Call every frame. `tel` = null when nobody is driving (engine idles quietly or goes silent). */
  update(tel: Telemetry | null): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    const on = !!tel;
    if (on !== this.active) this.active = on;
    const rpm = tel ? tel.rpm : 0;
    const throttle = tel ? tel.throttle : 0;
    const speed = tel ? Math.abs(tel.speed) : 0;
    // 4-stroke 4-cyl: 2 firings per revolution
    const fire = (rpm / 60) * 2;
    const mults = [1, 0.5, 2, 1.5];
    this.osc.forEach((o, i) => o.frequency.setTargetAtTime(Math.max(fire * mults[i], 20), t, 0.03));
    this.engFilter.frequency.setTargetAtTime(300 + throttle * 1800 + rpm * 0.25, t, 0.05);
    this.engGain.gain.setTargetAtTime(on ? 0.16 + throttle * 0.22 + (rpm / 7000) * 0.12 : 0, t, on ? 0.08 : 0.4);
    const slip = tel ? tel.slip : 0;
    this.squealGain.gain.setTargetAtTime(slip * 0.22, t, 0.06);
    this.squealFilter.frequency.setTargetAtTime(800 + slip * 400 + speed * 4, t, 0.1);
    this.roadGain.gain.setTargetAtTime(on ? Math.min(speed / 40, 1) * 0.25 : 0, t, 0.2);
    this.windGain.gain.setTargetAtTime(on ? Math.pow(Math.min(speed / 50, 1), 2) * 0.12 : 0, t, 0.3);
  }
}

function distortionCurve(k: number): Float32Array<ArrayBuffer> {
  const n = 1024, c = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i * 2) / n - 1; c[i] = ((1 + k) * x) / (1 + k * Math.abs(x)); }
  return c;
}

function noiseBuffer(ctx: AudioContext): AudioBuffer {
  const len = ctx.sampleRate * 2;
  const b = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return b;
}
