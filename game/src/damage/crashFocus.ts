import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import type { Vehicle } from '../car/vehicle';

/**
 * After a real crash, the camera shows the damage: it waits a moment on the normal view, glides to a spot outside the
 * dent looking at it, holds there (while the protection offer is open), then glides back. It runs after the follow
 * camera has aimed, blending from that view to the close-up, so it needs nothing from the camera itself.
 *
 * Timeline (seconds after the crash): 0–1 normal view, 1–1.9 glide in, then hold. `atCloseUp` runs at 2 s, and the
 * glide back starts when the promise it returns settles (at least 1.2 s of close-up).
 */
const WAIT = 1, GLIDE_IN = 0.9, GLIDE_OUT = 0.7, CALL_AT = 2, MIN_HOLD = 1.2;

const smooth = (t: number) => { t = Math.min(Math.max(t, 0), 1); return t * t * t * (t * (t * 6 - 15) + 10); };
const _p = new THREE.Vector3(), _look = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4();
const _o = new THREE.Vector3(), _d = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);

export class CrashFocus {
  private car: Vehicle | null = null;
  private t = 0;
  private out = -1;          // time the glide back started, -1 before
  private called = false;
  private done = false;      // the close-up may end
  /** the dent and the camera spot, in the car's frame (CarVisual.group) */
  private target = new THREE.Vector3();
  private eye = new THREE.Vector3();
  private atCloseUp: (() => Promise<void>) | null = null;

  get active(): boolean { return !!this.car; }

  constructor(private world: RAPIER.World) {}

  /** `center`: the dent; `push`: the direction the car was pushed (into the car at the dent); both in the car's frame */
  start(car: Vehicle, center: THREE.Vector3, push: THREE.Vector3, atCloseUp: (() => Promise<void>) | null): void {
    this.car = car; this.t = 0; this.out = -1; this.called = false; this.done = !atCloseUp;
    this.atCloseUp = atCloseUp;
    this.target.copy(center);
    // rays start inside the car, behind the dent: the dent itself often touches (or sits in) what was hit, and a ray
    // starting inside a collider is blocked at once
    this.inside.copy(push).setY(0).normalize().multiplyScalar(0.7).add(center).setY(center.y + 0.25);
    this.eye.copy(this.pickEye(car, center, push));
  }

  private inside = new THREE.Vector3();
  /** the camera looks out of a building at the dent (see pickEye) */
  private cutaway = false;

  /** `to` (car frame) is inside solid colliders, and those are all that is between it and the car */
  private insideWhatWasHit(car: Vehicle, to: THREE.Vector3): boolean {
    const g = car.visual.group;
    const eye = to.clone().applyMatrix4(g.matrixWorld);
    const around = new Set<number>();
    this.world.intersectionsWithPoint(eye, (c) => { around.add(c.handle); return true; }, undefined, undefined, undefined, car.body);
    if (!around.size) return false;
    const from = this.inside.clone().applyMatrix4(g.matrixWorld);
    const dir = eye.clone().sub(from), len = dir.length();
    let other = false;
    this.world.intersectionsWithRay(new RAPIER.Ray(from, dir.divideScalar(len)), len, true, (hit) => {
      if (!around.has(hit.collider.handle)) other = true;
      return !other;
    }, undefined, undefined, undefined, car.body);
    return !other;
  }

  /** How far a ray from inside the car toward `to` (both in the car's frame) gets before it hits something other than
   *  the car (Infinity: nothing within `len` + `margin`). */
  private reach(car: Vehicle, to: THREE.Vector3, margin: number): { free: number; len: number } {
    const g = car.visual.group;
    const from = _o.copy(this.inside).applyMatrix4(g.matrixWorld);
    const dir = _d.copy(to).applyMatrix4(g.matrixWorld).sub(from);
    const len = dir.length();
    const hit = this.world.castRay(new RAPIER.Ray(from, dir.divideScalar(len)), len + margin, true, undefined, undefined, undefined, car.body);
    return { free: hit ? hit.timeOfImpact : Infinity, len };
  }

  /**
   * Where the camera looks from: out from the dent, turned to the side (what was hit is straight out), 1.1 or 1.7 m
   * up; the first spot with a clear line to it and 0.4 m of room behind it, nearest the preferred one. Otherwise from
   * above; and while the close-up lasts, update() keeps the camera in front of anything that comes between.
   */
  private pickEye(car: Vehicle, center: THREE.Vector3, push: THREE.Vector3): THREE.Vector3 {
    car.visual.group.updateMatrixWorld(true);
    const outward = push.clone().negate().setY(0).normalize();
    const spot = new THREE.Vector3();
    const place = (deg: number, dist: number, up: number) =>
      spot.copy(outward).applyAxisAngle(_up, THREE.MathUtils.degToRad(deg)).multiplyScalar(dist).add(center).setY(center.y + up);
    const tryAt = (deg: number, dist: number, up: number) => { place(deg, dist, up); return this.reach(car, spot, 0.4).free === Infinity; };
    this.cutaway = false;
    // in front of the dent and to the side, looking at it across what was hit
    const front = [45, -45, 30, -30, 60, -60];
    for (const up of [1.1, 1.7]) for (const dist of [2.6, 2.0, 1.6]) for (const deg of front) if (tryAt(deg, dist, up)) return spot.clone();
    // Hard against a building, the dent faces its wall: look from inside the building. Buildings are drawn one-sided,
    // so from inside their walls are not drawn and the building is see-through, as long as nothing else is between.
    for (const up of [1.1, 1.7]) for (const deg of front) if (this.insideWhatWasHit(car, place(deg, 2.6, up))) { this.cutaway = true; return spot.clone(); }
    // beside the car
    for (const up of [1.1, 1.7]) for (const dist of [2.6, 2.0]) for (const deg of [85, -85, 100, -100]) if (tryAt(deg, dist, up)) return spot.clone();
    // hard against a building: from above the car, looking down over the bonnet (or boot) at the dent
    for (const [dist, up] of [[-0.9, 2.6], [-1.6, 2.2], [-0.4, 3.2]]) if (tryAt(0, dist, up)) return spot.clone();
    // last: from the car's side, further back
    for (const deg of [125, -125]) if (tryAt(deg, 2.4, 1.4)) return spot.clone();
    return center.clone().addScaledVector(outward, -1).setY(center.y + 3);
  }

  /** Once per frame, after the follow camera has placed `camera`. */
  update(dt: number, camera: THREE.PerspectiveCamera): void {
    const car = this.car;
    if (!car) return;
    this.t += dt;
    if (!this.called && this.t >= CALL_AT && this.atCloseUp) {
      this.called = true;
      const shown = this.t;
      this.atCloseUp().catch(() => {}).finally(() => {
        // keep the close-up at least MIN_HOLD after it was reached
        const wait = Math.max(0, MIN_HOLD - (this.t - shown));
        setTimeout(() => { this.done = true; }, wait * 1000);
      });
    }
    if (this.done && this.out < 0 && this.t >= WAIT + GLIDE_IN + MIN_HOLD) this.out = this.t;
    const w = this.out >= 0 ? 1 - smooth((this.t - this.out) / GLIDE_OUT) : smooth((this.t - WAIT) / GLIDE_IN);
    if (this.out >= 0 && this.t - this.out >= GLIDE_OUT) { this.car = null; return; }
    if (w <= 0) return;
    // the close-up pose, following the car (it may still roll a little)
    const g = car.visual.group;
    g.updateMatrixWorld(true);
    // never behind a wall: if something is between the car and the spot (the car may still slide), come closer
    const r = this.cutaway ? null : this.reach(car, this.eye, 0.3);
    _p.copy(this.eye).applyMatrix4(g.matrixWorld);
    if (r && r.free < r.len + 0.3) {
      const from = _o.copy(this.inside).applyMatrix4(g.matrixWorld);
      _p.sub(from).setLength(Math.max(r.free - 0.3, 0.5)).add(from);
    }
    _look.copy(this.target).applyMatrix4(g.matrixWorld);
    // leave room for what is shown over the close-up: the dent in the left third on a wide screen (a panel on the
    // right), in the upper third on a tall one (a sheet from the bottom)
    const dist = _p.distanceTo(_look), wide = camera.aspect >= 1;
    _d.subVectors(_look, _p).cross(_up).normalize();
    if (wide) _look.addScaledVector(_d, dist * 0.3); else _look.y -= dist * 0.28;
    _q.setFromRotationMatrix(_m.lookAt(_p, _look, _up));
    camera.position.lerp(_p, w);
    camera.quaternion.slerp(_q, w);
  }
}
