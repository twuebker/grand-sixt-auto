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
    this.eye.copy(this.pickEye(car, center, push));
  }

  /** A spot 2.6 m out from the dent and 1.1 m up, turned to the side so it isn't inside what was hit; the first one
   *  the camera can see the dent from (a ray against the world, the car itself excluded). */
  private pickEye(car: Vehicle, center: THREE.Vector3, push: THREE.Vector3): THREE.Vector3 {
    const g = car.visual.group;
    g.updateMatrixWorld(true);
    const from = center.clone().applyMatrix4(g.matrixWorld);
    const outward = push.clone().negate().setY(0).normalize();
    for (const deg of [55, -55, 85, -85, 125, -125]) {
      const local = _d.copy(outward).applyAxisAngle(_up, THREE.MathUtils.degToRad(deg)).multiplyScalar(2.6).add(center).setY(center.y + 1.1);
      const to = _o.copy(local).applyMatrix4(g.matrixWorld);
      const dir = to.clone().sub(from), len = dir.length();
      const hit = this.world.castRay(new RAPIER.Ray(from, dir.divideScalar(len)), len, true, undefined, undefined, undefined, car.body);
      if (!hit) return local.clone();
    }
    return center.clone().addScaledVector(outward, 0.8).setY(center.y + 3); // from above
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
    _p.copy(this.eye).applyMatrix4(g.matrixWorld);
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
