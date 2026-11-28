import * as THREE from 'three';

/**
 * Crash particles: sparks (bright, additive) and shards (paint, plastic, lamp glass) thrown out of the impact, falling
 * and bouncing on the road for about a second. Two point clouds from fixed pools, drawn only while something flies.
 */
class Pool {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private col: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private ground: Float32Array;
  private n = 0;
  constructor(readonly max: number, material: THREE.PointsMaterial) {
    this.pos = new Float32Array(max * 3); this.col = new Float32Array(max * 3); this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max); this.ground = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    this.points = new THREE.Points(g, material);
    this.points.frustumCulled = false;
    this.points.visible = false;
  }
  add(p: THREE.Vector3, v: THREE.Vector3, c: THREE.Color, life: number, ground: number): void {
    const i = this.n < this.max ? this.n++ : Math.floor(Math.random() * this.max); // full: replace a random one
    this.pos.set([p.x, p.y, p.z], i * 3); this.vel.set([v.x, v.y, v.z], i * 3); this.col.set([c.r, c.g, c.b], i * 3);
    this.life[i] = life; this.ground[i] = ground;
  }
  update(dt: number): void {
    if (!this.n && !this.points.visible) return; // nothing flying: no work, no upload
    const { pos, vel, life } = this;
    for (let i = 0; i < this.n; i++) {
      life[i] -= dt;
      if (life[i] <= 0) { // swap the last one in
        const j = --this.n;
        for (const a of [pos, vel, this.col]) a.copyWithin(i * 3, j * 3, j * 3 + 3);
        life[i] = life[j]; this.ground[i] = this.ground[j];
        i--; continue;
      }
      vel[i * 3 + 1] -= 9.8 * dt;
      for (let k = 0; k < 3; k++) pos[i * 3 + k] += vel[i * 3 + k] * dt;
      if (pos[i * 3 + 1] < this.ground[i]) { // bounce, with friction
        pos[i * 3 + 1] = this.ground[i]; vel[i * 3 + 1] *= -0.3; vel[i * 3] *= 0.6; vel[i * 3 + 2] *= 0.6;
      }
    }
    const g = this.points.geometry;
    g.setDrawRange(0, this.n);
    g.getAttribute('position').needsUpdate = true;
    g.getAttribute('color').needsUpdate = true;
    this.points.visible = this.n > 0;
  }
}

const SPARK = new THREE.Color(2.4, 1.3, 0.35), GLASS = new THREE.Color(0.85, 0.9, 0.95), LAMP = new THREE.Color(0.9, 0.08, 0.05);
const _v = new THREE.Vector3(), _c = new THREE.Color();

export class Debris {
  private sparks = new Pool(96, new THREE.PointsMaterial({ size: 0.07, vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
  private shards = new Pool(96, new THREE.PointsMaterial({ size: 0.09, vertexColors: true }));
  constructor(scene: THREE.Scene) { scene.add(this.sparks.points, this.shards.points); }

  /**
   * A burst at `at` (world), thrown out along `out` (away from the car, toward what it hit), carried along with the
   * car's velocity. `strength` 0..1; `paint` the body colour for the shards; `lamps` adds lamp glass.
   */
  burst(at: THREE.Vector3, out: THREE.Vector3, carVel: THREE.Vector3, ground: number, strength: number, paint: THREE.Color, lamps: number): void {
    const n = Math.round(8 + strength * 34);
    const spray = () => _v.copy(out).multiplyScalar(1 + Math.random() * 3)
      .add({ x: (Math.random() - 0.5) * 4, y: 1 + Math.random() * 3, z: (Math.random() - 0.5) * 4 } as THREE.Vector3)
      .multiplyScalar(0.5 + strength).addScaledVector(carVel, 0.6);
    for (let i = 0; i < n; i++) this.sparks.add(at, spray(), SPARK, 0.25 + Math.random() * 0.4, ground);
    for (let i = 0; i < n * 0.6; i++) {
      const c = lamps && i % 3 === 0 ? (i % 2 ? GLASS : LAMP) : _c.copy(paint).multiplyScalar(0.6 + Math.random() * 0.5);
      this.shards.add(at, spray().multiplyScalar(0.6), c, 0.8 + Math.random() * 0.8, ground + 0.02);
    }
  }

  update(dt: number): void {
    this.sparks.update(dt);
    this.shards.update(dt);
  }
}
