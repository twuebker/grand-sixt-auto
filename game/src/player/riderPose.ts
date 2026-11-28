import * as THREE from 'three';
import type { BikeSpec } from '../car/carSpec';

/**
 * Seats a Rocketbox avatar (3ds Max Biped skeleton) on a motorbike: hips on the seat, the upper body leaning
 * forward, hands on the grips and feet on the pegs. The arms and legs are placed by two-bone IK, in world space,
 * so it works whatever the Biped's local bone axes are. A still pose, set once: the avatar is parented to the bike
 * (`frame`, model frame of the bike) and leans with it, and its animation mixer is never run.
 */

/** forward lean of the upper body (rad), split over the two upper spine bones, and the head held up against it */
const LEAN_LOWER = 0.55, LEAN_UPPER = 0.4, HEAD_UP = -0.8;
/** wrist behind and above the middle of the grip, ankle above and behind the peg (model frame, m) */
const WRIST: [number, number, number] = [0, 0.03, -0.08];
const ANKLE: [number, number, number] = [0, 0.09, -0.1];
/** hip joint above the seat surface */
const HIP_ABOVE_SEAT = 0.1;

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion(), _qc = new THREE.Quaternion();

export function seatRider(root: THREE.Object3D, bike: BikeSpec, frame: THREE.Object3D): void {
  // glTF names lose their spaces in three.js ('Bip01 L Thigh' → 'Bip01_L_Thigh')
  const bone = (name: string) => root.getObjectByName(name) ?? root.getObjectByName(name.replace(/ /g, '_'));
  const pelvis = bone('Bip01 Pelvis');
  if (!pelvis) { console.warn('rider: no Biped skeleton, not posed'); return; }
  const at = (p: readonly number[], off: readonly number[] = [0, 0, 0], side = 1) =>
    frame.localToWorld(new THREE.Vector3(p[0] * side + off[0] * side, p[1] + off[1], p[2] + off[2]));
  const axis = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).transformDirection(frame.matrixWorld);

  // hips on the seat
  root.position.set(0, 0, 0);
  root.quaternion.identity();
  frame.updateWorldMatrix(true, true);
  const hip = frame.worldToLocal(pelvis.getWorldPosition(new THREE.Vector3()));
  root.position.set(bike.seat[0] - hip.x, bike.seat[1] + HIP_ABOVE_SEAT - hip.y, bike.seat[2] - hip.z);
  frame.updateWorldMatrix(true, true);

  // upper body forward (about the bike's lateral axis: +angle tips the top forward), head up to look ahead
  const lateral = axis(1, 0, 0);
  rotateWorld(bone('Bip01 Spine1'), lateral, LEAN_LOWER);
  rotateWorld(bone('Bip01 Spine2'), lateral, LEAN_UPPER);
  rotateWorld(bone('Bip01 Neck'), lateral, HEAD_UP * 0.5);
  rotateWorld(bone('Bip01 Head'), lateral, HEAD_UP * 0.5);

  for (const [side, s] of [['L', 1], ['R', -1]] as const) {
    // arms: elbows bent out and down
    twoBone(bone(`Bip01 ${side} UpperArm`), bone(`Bip01 ${side} Forearm`), bone(`Bip01 ${side} Hand`),
      at(bike.grip, WRIST, s), axis(0.8 * s, -0.6, -0.2));
    // legs: knees forward and a little out, against the tank
    twoBone(bone(`Bip01 ${side} Thigh`), bone(`Bip01 ${side} Calf`), bone(`Bip01 ${side} Foot`),
      at(bike.peg, ANKLE, s), axis(0.3 * s, 0.25, 1));
  }
}

/** Turn a bone by `angle` about a world-space axis. */
function rotateWorld(bone: THREE.Object3D | undefined, axisW: THREE.Vector3, angle: number): void {
  if (!bone?.parent) return;
  bone.updateWorldMatrix(true, false);
  const parentW = bone.parent.getWorldQuaternion(_qa);
  const boneW = bone.getWorldQuaternion(_qb);
  const turned = _qc.setFromAxisAngle(axisW, angle).multiply(boneW);
  bone.quaternion.copy(parentW.invert().multiply(turned));
  bone.updateWorldMatrix(false, true);
}

/** Turn `bone` so that `child` lies in the direction of `target` from it (world space). */
function aim(bone: THREE.Object3D, child: THREE.Object3D, target: THREE.Vector3): void {
  bone.updateWorldMatrix(true, true);
  const from = bone.getWorldPosition(_a);
  const cur = child.getWorldPosition(_b).sub(from).normalize();
  const want = _c.copy(target).sub(from).normalize();
  const turn = new THREE.Quaternion().setFromUnitVectors(cur, want);
  const parentW = bone.parent!.getWorldQuaternion(_qa);
  const boneW = bone.getWorldQuaternion(_qb);
  bone.quaternion.copy(parentW.invert().multiply(turn.multiply(boneW)));
  bone.updateWorldMatrix(false, true);
}

/** Two-bone IK: put `end` at `target` (or as near as the limb reaches), the middle joint bent toward `pole`. */
function twoBone(upper?: THREE.Object3D, lower?: THREE.Object3D, end?: THREE.Object3D, target?: THREE.Vector3, pole?: THREE.Vector3): void {
  if (!upper || !lower || !end || !target || !pole) return;
  upper.updateWorldMatrix(true, true);
  const A = upper.getWorldPosition(new THREE.Vector3());
  const B = lower.getWorldPosition(new THREE.Vector3());
  const C = end.getWorldPosition(new THREE.Vector3());
  const l1 = A.distanceTo(B), l2 = B.distanceTo(C);
  const toT = target.clone().sub(A);
  const d = THREE.MathUtils.clamp(toT.length(), Math.abs(l1 - l2) + 1e-3, l1 + l2 - 1e-3);
  const dir = toT.normalize();
  // the middle joint: a along the line to the target, h off it toward the pole
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(l1 * l1 - a * a, 0));
  const side = pole.clone().addScaledVector(dir, -pole.dot(dir)).normalize();
  const mid = A.clone().addScaledVector(dir, a).addScaledVector(side, h);
  aim(upper, lower, mid);
  aim(lower, end, A.clone().addScaledVector(dir, d));
}
