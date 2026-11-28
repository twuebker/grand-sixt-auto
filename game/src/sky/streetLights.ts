import * as THREE from 'three';
import { quality, type Tier } from '../core/config';
import { CURB_H, type StreetLamp } from '../world/layout';
import { radialTexture, glowMaterial, instanced, type Instance } from './glow';

/**
 * Street lights at night, built like the real thing. A street light points down: you see its lens glowing from below
 * and the light where it lands, and no beam in clear air. So each lamp gets:
 *  - its lens, lit (a bright, unlit face under the head, shaped like the lens; it blooms on High);
 *  - the lens's glare: a soft glow in the lens's plane, so it only shows from below, never around the head;
 *  - its pool of light on the road and pavement, wider across the street than along it (how street lights throw
 *    their light).
 * Those three are one draw call each for every lamp in the city. On top, the lamps nearest the camera get a real
 * spot light, so cars, people and walls passing under them are lit too (High 6, Medium 2, Low none). The painted pool
 * stays (dim real light on dark asphalt reads olive, not sodium orange), a little dimmer under a real light; the real
 * lights fade with their distance from the camera, so they hand over from lamp to lamp without popping.
 */
const SODIUM = new THREE.Color(1.0, 0.62, 0.3); // high-pressure sodium: the warm orange of a city at night
// the real lights a little redder: dim orange light turns olive through the tone mapping otherwise
const SODIUM_LIGHT = new THREE.Color(1.0, 0.4, 0.26);
const LENS_HDR = 4.0; // the lens: well over 1, the brightest thing in the street (blooms on High)
const POOL = 1.3; // the painted pool's brightness
/** real lights per tier, and over which distance from the camera they fade out (m) */
const REAL: Record<Tier, { n: number; from: number; to: number }> = {
  low: { n: 0, from: 0, to: 0 }, medium: { n: 2, from: 7, to: 13 }, high: { n: 6, from: 15, to: 25 },
};
const REAL_INTENSITY = 70; // candela: modest; the painted pool keeps doing most of the work on the ground

export class StreetLights {
  private readonly lensMat: THREE.MeshBasicMaterial;
  private readonly glareMat: THREE.MeshBasicMaterial;
  private readonly poolMat: THREE.MeshBasicMaterial;
  private readonly pools: THREE.InstancedMesh;
  private readonly lights: THREE.SpotLight[] = [];
  /** each lamp's share of real light (0: painted pool only) */
  private readonly weight: Float32Array;
  private readonly dist: Float32Array;
  private readonly order: number[];

  constructor(scene: THREE.Scene, private readonly lamps: StreetLamp[]) {
    const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), flat = new THREE.Quaternion();
    const lens: Instance[] = [], glare: Instance[] = [], pools: Instance[] = [];
    for (const l of lamps) {
      const yaw = Math.atan2(l.dx, l.dz);
      q.setFromAxisAngle(up, yaw);
      flat.copy(q).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2));
      // local z: along the arm. The lens face sits just under the model's lens.
      lens.push({ m: new THREE.Matrix4().compose(new THREE.Vector3(l.x, l.y - 0.025, l.z), q, new THREE.Vector3(0.3, 0.03, 0.62)), c: SODIUM.clone().lerp(new THREE.Color(1, 1, 1), 0.35).multiplyScalar(LENS_HDR) });
      glare.push({ m: new THREE.Matrix4().compose(new THREE.Vector3(l.x, l.y - 0.06, l.z), flat, new THREE.Vector3(1.5, 2.1, 1)), c: SODIUM.clone().multiplyScalar(1.2) });
      // the pool: right under the lens, 15 m across the street, 12 m along it; bright under the lamp and fading out
      // well before the middle of the road, so the pools of the lamps on both sides stay apart
      pools.push({ m: new THREE.Matrix4().compose(new THREE.Vector3(l.x + l.dx * 0.5, CURB_H + 0.02, l.z + l.dz * 0.5), flat, new THREE.Vector3(12, 15, 1)), c: SODIUM.clone().multiplyScalar(POOL) });
    }
    this.lensMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const lensMesh = instanced(new THREE.BoxGeometry(1, 1, 1), this.lensMat, lens);
    lensMesh.name = 'LampLenses';
    this.glareMat = glowMaterial(radialTexture(0.8), 'lamp-glare');
    const glareMesh = instanced(new THREE.PlaneGeometry(1, 1), this.glareMat, glare);
    glareMesh.name = 'LampGlare';
    glareMesh.renderOrder = 4;
    this.poolMat = glowMaterial(radialTexture(2.2), 'lamp-pool');
    this.pools = instanced(new THREE.PlaneGeometry(1, 1), this.poolMat, pools);
    this.pools.name = 'LampPools';
    this.pools.renderOrder = 3;
    // the pools fade per lamp (see update): they keep their slots, so no per-instance culling
    for (const m of [lensMesh, glareMesh, this.pools]) { m.frustumCulled = false; scene.add(m); }

    // the real lights: a fixed set (changing how many there are would recompile every material), moved to the
    // nearest lamps each frame
    for (let i = 0; i < REAL.high.n; i++) {
      const s = new THREE.SpotLight(SODIUM_LIGHT, 0, 22, 0.92, 0.85, 2);
      s.castShadow = false;
      s.name = `StreetLight${i}`;
      scene.add(s, s.target);
      this.lights.push(s);
    }
    this.weight = new Float32Array(lamps.length);
    this.dist = new Float32Array(lamps.length);
    this.order = lamps.map((_, i) => i);
  }

  /** `night` 0..1 (DayNight.night); `view`: the camera's position */
  update(night: number, view: THREE.Vector3): void {
    const on = night > 0.02;
    this.lensMat.visible = this.glareMat.visible = this.poolMat.visible = on;
    this.lensMat.color.setScalar(night);
    this.glareMat.color.setScalar(night);
    this.poolMat.color.setScalar(night);
    const real = REAL[quality.tier];
    // the fps governor can step the tier down: the spare lights go (one recompile, at that moment only)
    this.lights.forEach((s, i) => { s.visible = on && i < real.n; });
    if (!on || real.n === 0) { this.setWeights(null); return; }

    // the nearest lamps get the real lights
    const { lamps, dist, order } = this;
    for (let i = 0; i < lamps.length; i++) dist[i] = Math.hypot(lamps[i].x - view.x, lamps[i].z - view.z);
    order.sort((a, b) => dist[a] - dist[b]);
    const near = order.slice(0, real.n);
    this.setWeights(near.map((i) => [i, 1 - THREE.MathUtils.smoothstep(dist[i], real.from, real.to)] as const));
    near.forEach((i, k) => {
      const l = lamps[i], s = this.lights[k], w = this.weight[i];
      s.position.set(l.x, l.y - 0.05, l.z);
      s.target.position.set(l.x + l.dx * 1.5, CURB_H, l.z + l.dz * 1.5);
      s.intensity = REAL_INTENSITY * w * night;
    });
  }

  /** each lamp's real-light share; its painted pool gives way a little */
  private readonly col = new THREE.Color();
  private setWeights(near: (readonly [number, number])[] | null): void {
    const next = new Float32Array(this.lamps.length);
    for (const [i, w] of near ?? []) next[i] = w;
    let changed = false;
    for (let i = 0; i < next.length; i++) {
      if (Math.abs(next[i] - this.weight[i]) < 0.002) continue;
      this.weight[i] = next[i];
      this.pools.setColorAt(i, this.col.copy(SODIUM).multiplyScalar(POOL * (1 - 0.3 * next[i])));
      changed = true;
    }
    if (changed && this.pools.instanceColor) this.pools.instanceColor.needsUpdate = true;
  }
}
