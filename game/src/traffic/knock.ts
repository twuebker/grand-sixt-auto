import * as THREE from 'three';
import { RAPIER } from '../core/physics';

/**
 * Traffic cars knocked by a crash. A traffic car is a kinematic body (infinite mass), so a hit used to feel
 * like a wall. A slightly larger sensor box sees a heavy dynamic body (the player's car) closing in fast; the
 * car then turns dynamic (its real mass, sliding flat on the road with tyre-like damping) so the hit shoves
 * or spins it. Once it has settled it goes back to kinematic and traffic.ts decides: a small knock steers back
 * onto its lane at low speed; a big one (spun round, far off the lane) stays parked until it is out of view and
 * is then recycled. A hard hit leaves the car standing for a few seconds first.
 */
const MASS = 1400;           // kg, a mid-size car
const MARGIN = 0.35;         // sensor box margin, m: a few sub-steps of warning before the boxes touch
const MIN_CLOSING = 1.5;     // m/s: slower contact (parking, nudging) still meets a solid car
const MIN_OTHER_MASS = 500;  // kg: people on foot and props don't knock cars
const SETTLE_V = 0.4, SETTLE_W = 0.3, SETTLE_T = 0.6, MAX_T = 6;

export interface KnockState {
  sensor: RAPIER.Collider;
  /** seconds since the hit; < 0 = driving normally */
  knocked: number;
  calm: number;
  /** after the knock: 'lane' = normal, 'rejoin' = steering back onto its lane, 'parked' = left where it stopped */
  mode: 'lane' | 'rejoin' | 'parked';
  /** seconds parked */
  parked: number;
  /** closing speed of the hit, m/s */
  hitSpeed: number;
  /** seconds the car still stands after settling (a hard hit: the driver takes a moment) */
  wait: number;
}

/** A knock, for other systems (e.g. car-to-car damage): the hit body, closing speed (m/s), contact point, the hitter. */
export type KnockListener = (body: RAPIER.RigidBody, speed: number, point: THREE.Vector3, other: RAPIER.RigidBody) => void;

const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();

export class TrafficKnock {
  /** called once per knock, when the car turns dynamic */
  onKnock: KnockListener | null = null;
  constructor(private world: RAPIER.World) {}

  /** Give a traffic body its mass and the sensor that detects a crash. */
  attach(body: RAPIER.RigidBody, collider: RAPIER.Collider, half: { x: number; y: number; z: number }, centre: { y: number; z: number }): KnockState {
    collider.setMass(MASS);
    const sensor = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(half.x + MARGIN, half.y, half.z + MARGIN).setTranslation(0, centre.y, centre.z).setSensor(true).setMass(0),
      body,
    );
    return { sensor, knocked: -1, calm: 0, mode: 'lane', parked: 0, hitSpeed: 0, wait: 0 };
  }

  /**
   * Per sub-step, before the AI moves the car. Returns true while the car is knocked (physics drives it;
   * `pos`/`fwd` are filled from the body for rendering and for other cars to avoid).
   * `vel` is the car's current velocity along its lane.
   */
  step(k: KnockState, body: RAPIER.RigidBody, dt: number, vel: THREE.Vector3, pos: THREE.Vector3, fwd: THREE.Vector3): boolean {
    if (k.knocked < 0) {
      if (!this.hit(k, body, vel)) return false;
      body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
      body.setGravityScale(0, true);
      body.setEnabledTranslations(true, false, true, true);
      body.setEnabledRotations(false, true, false, true);
      body.setLinearDamping(0.8);   // the tyres scrub the shove off
      body.setAngularDamping(2.0);
      body.setLinvel({ x: vel.x, y: 0, z: vel.z }, true);
      body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      k.knocked = 0; k.calm = 0;
    }
    k.knocked += dt;
    const lv = body.linvel(), av = body.angvel();
    k.calm = Math.hypot(lv.x, lv.z) < SETTLE_V && Math.abs(av.y) < SETTLE_W ? k.calm + dt : 0;
    const t = body.translation(), r = body.rotation();
    pos.set(t.x, pos.y, t.z);
    _q.set(r.x, r.y, r.z, r.w);
    fwd.set(0, 0, 1).applyQuaternion(_q).setY(0).normalize();
    if (k.calm > SETTLE_T || k.knocked > MAX_T) {
      body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
      k.knocked = -1;
      k.wait = k.hitSpeed > 5 ? 2 + Math.min(3, (k.hitSpeed - 5) * 0.4) : 0.5;
      return false; // the caller picks rejoin or parked
    }
    return true;
  }

  /** A heavy dynamic body inside the sensor, closing faster than MIN_CLOSING. */
  private hit(k: KnockState, body: RAPIER.RigidBody, vel: THREE.Vector3): boolean {
    let hit = false;
    const me = body.translation();
    k.hitSpeed = 0;
    this.world.intersectionPairsWith(k.sensor, (other) => {
      if (hit) return;
      const ob = other.parent();
      if (!ob || ob === body || !ob.isDynamic() || ob.mass() < MIN_OTHER_MASS) return;
      const p = ob.translation(), v = ob.linvel();
      _d.set(p.x - me.x, 0, p.z - me.z).normalize();
      const closing = -((v.x - vel.x) * _d.x + (v.z - vel.z) * _d.z);
      if (closing > MIN_CLOSING) {
        hit = true; k.hitSpeed = closing;
        this.onKnock?.(body, closing, new THREE.Vector3((p.x + me.x) / 2, (p.y + me.y) / 2, (p.z + me.z) / 2), ob);
      }
    });
    return hit;
  }
}
