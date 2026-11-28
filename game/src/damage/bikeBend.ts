import * as THREE from 'three';
import type { CarVisual } from '../car/carModel';
import type { BikeSpec } from '../car/carSpec';
import { twist } from './dent';
import type { Zone } from './damageHud';

/**
 * Bent parts of a crashed motorbike (looks only, like the dents): a hit on the front pushes the fork back (the
 * front wheel moves toward the engine and tilts with it) and twists the handlebar; any hard hit bends the frame a
 * little, so the whole bike sits a touch crooked. Each crash adds to it, up to a limit. `unbend` undoes it (the
 * body's vertices come back with dent.ts `repair`).
 *
 * The fork's steering head is not a node of the model: it is placed from the front axle (the WheelF pivot) and a
 * sport bike's rake, ~0.55 m up the fork, leaning back ~25°.
 */

/** most the fork bends back, the bar turns, and the frame leans and turns (rad) */
const MAX_FORK = 0.22, MAX_BAR = 0.55, MAX_LEAN = 0.06, MAX_YAW = 0.05;
const FORK_LEN = 0.55, RAKE = THREE.MathUtils.degToRad(25);

interface Bent { fork: number; bar: number; lean: number; yaw: number; wheelPos: THREE.Vector3; wheelQuat: THREE.Quaternion; rot: THREE.Euler }

const _inv = new THREE.Matrix4(), _axle = new THREE.Vector3(), _head = new THREE.Vector3(), _grip = new THREE.Vector3(), _q = new THREE.Quaternion();
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0);

/**
 * One crash: `zone` hit at `speed` (m/s); `side` > 0 if the push came from the left (+X), < 0 from the right.
 * `bike` has the grips (model frame), `rideHeight` puts them in the visual's frame.
 */
export function bendBike(v: CarVisual, bike: BikeSpec, rideHeight: number, zone: Zone, speed: number, side: number): void {
  const front = v.wheels[0];
  if (!front) return;
  const g = v.group;
  const st: Bent = (g.userData.bent as Bent | undefined) ?? (g.userData.bent = {
    fork: 0, bar: 0, lean: 0, yaw: 0, wheelPos: front.position.clone(), wheelQuat: front.quaternion.clone(), rot: g.rotation.clone(),
  });
  const k = THREE.MathUtils.clamp((speed - 3) / 14, 0, 1); // nothing bends below ~11 km/h, fully at ~60 km/h
  if (k <= 0) return;

  // the front axle and the steering head, in the visual's frame
  g.updateMatrixWorld(true);
  const toGroup = new THREE.Matrix4().copy(g.matrixWorld).invert();
  front.getWorldPosition(_axle).applyMatrix4(toGroup);
  _head.set(0, Math.cos(RAKE) * FORK_LEN, -Math.sin(RAKE) * FORK_LEN).add(_axle);

  if (zone === 'front') {
    // the fork, folding back about the steering head: the lower fork, the mudguard and the wheel
    const fork = Math.min(MAX_FORK, st.fork + 0.12 * k) - st.fork;
    if (fork > 1e-4) {
      st.fork += fork;
      twist(v, { center: _axle, radius: 0.5, pivot: _head, axis: X, angle: fork, keep: DOWN });
      // the wheel's pivot the same way, in its parent's frame
      const parent = front.parent!;
      const head = parent.worldToLocal(_grip.copy(_head).applyMatrix4(g.matrixWorld));
      const axis = _axle.copy(X).transformDirection(g.matrixWorld).transformDirection(_inv.copy(parent.matrixWorld).invert());
      _q.setFromAxisAngle(axis, fork);
      front.position.sub(head).applyQuaternion(_q).add(head);
      front.quaternion.premultiply(_q);
    }
    // the front wheel knocked a little out of line, as if the fork twisted
    front.quaternion.premultiply(_q.setFromAxisAngle(Y, 0.05 * k * (side >= 0 ? 1 : -1)));
  }

  // the handlebar turns about the steering column: the grip on the side that took it goes back
  const bar = Math.min(MAX_BAR, st.bar + (zone === 'front' ? 0.4 : 0.3) * k) - st.bar;
  if (bar > 1e-4 && zone !== 'rear') {
    st.bar += bar;
    const s = zone === 'left' ? 1 : zone === 'right' ? -1 : side >= 0 ? 1 : -1;
    _grip.set(bike.grip[0] * s, bike.grip[1] - rideHeight, bike.grip[2]);
    // about the vertical through the column, at grip height; only the side of the bar (not the screen, not the tank)
    twist(v, { center: _grip, radius: 0.24, pivot: new THREE.Vector3(0, _grip.y, _head.z + 0.1), axis: Y, angle: -bar * s, keep: new THREE.Vector3(s, 0, 0) });
  }

  // the frame: a slight lean and turn, away from the hit
  const lean = Math.min(MAX_LEAN, st.lean + 0.03 * k) - st.lean;
  st.lean += lean;
  st.yaw = Math.min(MAX_YAW, st.yaw + 0.02 * k);
  const s = side >= 0 ? -1 : 1;
  g.rotation.set(st.rot.x, st.rot.y + st.yaw * s, st.rot.z + st.lean * s);
}

/** Straightens the fork, the wheel and the frame again (the vertices: dent.ts repair). */
export function unbend(v: CarVisual): void {
  const st = v.group.userData.bent as Bent | undefined;
  if (!st) return;
  const front = v.wheels[0];
  front?.position.copy(st.wheelPos);
  front?.quaternion.copy(st.wheelQuat);
  v.group.rotation.copy(st.rot);
  delete v.group.userData.bent;
}
