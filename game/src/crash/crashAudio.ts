import type { Impact } from './events';

export type AudioOut = () => { ctx: AudioContext; bus: AudioNode } | null;

/** Above this impact speed (m/s, ≈ 30 km/h) glass tinkles. */
const GLASS_SPEED = 8.3;

/**
 * Crash sound layers on top of the damage system's thump and crunch (CarAudio.impact), with WebAudio through
 * CarAudio's context and master bus (so mute and the iOS unlock apply; nothing plays before the first gesture).
 * Every sound is a handful of one-shot nodes that stop themselves; nothing is downloaded.
 *  - glass: above ~30 km/h, short high pings and a bright noise sparkle scattered over half a second, through a
 *    soft limiter so a big hit doesn't clip on phone speakers
 *  - screech: band-passed noise that starts *before* the hit when the driver brakes toward an obstacle
 */
export class CrashAudio {
  private noise: AudioBuffer | null = null;
  private screechNodes: { src: AudioBufferSourceNode; gain: GainNode; ctx: AudioContext } | null = null;

  constructor(private out: AudioOut) {}

  impact(i: Impact): void {
    this.screech(false);
    if (i.speed < GLASS_SPEED) return;
    const o = this.out();
    if (!o) return;
    const { ctx, bus } = o;
    const k = i.intensity, t0 = ctx.currentTime + 0.005;
    const mix = ctx.createGain();
    mix.gain.value = 0.55 + 0.75 * k;
    // soft limiter so a big hit doesn't clip on phone speakers
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10; comp.knee.value = 8; comp.ratio.value = 6; comp.attack.value = 0.002; comp.release.value = 0.2;
    mix.connect(comp).connect(bus);
    setTimeout(() => { mix.disconnect(); comp.disconnect(); }, 2500);

    const g = Math.min((i.speed - GLASS_SPEED) / 6, 1);
    this.burst(ctx, mix, t0 + 0.02, 'highpass', 5000, 0.7, 0.12 + 0.12 * g, 0.18 + 0.12 * g);
    const pings = 5 + Math.round(9 * g);
    for (let p = 0; p < pings; p++) {
      const tp = t0 + 0.03 + Math.random() * (0.25 + 0.3 * g);
      const s = ctx.createOscillator();
      s.type = 'triangle';
      s.frequency.value = 2800 + Math.random() * 4200;
      const sg = ctx.createGain();
      env(sg.gain, tp, 0.001, 0.05 + Math.random() * 0.06, 0.04 + Math.random() * 0.06);
      s.connect(sg).connect(mix);
      s.start(tp); s.stop(tp + 0.15);
    }
  }

  /** Tyres screeching under braking toward an obstacle; `false` fades it out (and the hit cuts it). */
  screech(on: boolean, speed = 0): void {
    const o = this.out();
    if (!o) return;
    const { ctx, bus } = o;
    const t = ctx.currentTime;
    if (on && !this.screechNodes) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer(ctx);
      src.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.Q.value = 9;
      bp.frequency.setValueAtTime(1000 + speed * 12, t);
      bp.frequency.linearRampToValueAtTime(850 + speed * 8, t + 0.6);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(Math.min(0.18 + speed * 0.012, 0.4), t + 0.06);
      src.connect(bp).connect(gain).connect(bus);
      src.start(t);
      src.stop(t + 1.2); // never longer than this, even if nothing stops it
      src.onended = () => { gain.disconnect(); if (this.screechNodes?.src === src) this.screechNodes = null; };
      this.screechNodes = { src, gain, ctx };
    } else if (!on && this.screechNodes) {
      const { src, gain } = this.screechNodes;
      gain.gain.cancelScheduledValues(t);
      gain.gain.setTargetAtTime(0, t, 0.03);
      try { src.stop(t + 0.15); } catch { /* already stopping */ }
      this.screechNodes = null;
    }
  }

  get screeching(): boolean { return !!this.screechNodes; }

  private burst(ctx: AudioContext, dest: AudioNode, t: number, type: BiquadFilterType, freq: number, q: number, peak: number, decay: number): void {
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer(ctx);
    src.loop = true;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    env(g.gain, t, 0.002, peak, decay);
    src.connect(f).connect(g).connect(dest);
    src.start(t, Math.random() * 0.5);
    src.stop(t + decay * 4 + 0.05);
  }

  private noiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noise && this.noise.sampleRate === ctx.sampleRate) return this.noise;
    const len = ctx.sampleRate;
    const b = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return (this.noise = b);
  }
}

/** attack to `peak`, then an exponential decay with time constant `decay` (s) */
function env(p: AudioParam, t: number, attack: number, peak: number, decay: number): void {
  p.setValueAtTime(0, t);
  p.linearRampToValueAtTime(peak, t + attack);
  p.setTargetAtTime(0, t + attack, decay / 3);
}
