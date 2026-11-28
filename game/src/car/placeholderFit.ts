import type * as THREE from 'three';
import type { CarVisual } from './carModel';
import { DEFAULT_CAR, type CarSpec } from './carSpec';

/**
 * Placeholder for catalog cars that have no 3D model yet: the sedan model is stretched to the car's
 * length / width / height and its wheels to the car's radius, so what you see matches what collides.
 * The wheel pivots already follow the physics wheels (Vehicle.sync), so they sit at the spec-sheet
 * wheelbase and track. Heights scale about the ground, like the collider in car/carCatalog.ts.
 *
 * Called whenever a visual is attached to a vehicle. The hero visual moves between cars, so a
 * stretched visual is put back to the sedan's shape when it goes to a car with its own geometry.
 * A car's own model (later, by its loading code) must have its wheels at these spec-sheet numbers
 * and replaces this placeholder.
 */
export function fitPlaceholder(v: CarVisual, spec: CarSpec): void {
  const fit = spec.catalog?.modelFromSedan === true;
  const ud = v.group.userData as { fit?: { node: THREE.Object3D; pos: THREE.Vector3; scale: THREE.Vector3 }[] };
  if (!fit && !ud.fit) return; // the default sedan is never touched
  const b = DEFAULT_CAR.dims, d = spec.dims;
  const sx = fit ? d.halfWidth / b.halfWidth : 1, sy = fit ? d.height / b.height : 1, sz = fit ? d.halfLength / b.halfLength : 1;
  const rh = fit ? d.rideHeight : b.rideHeight, ws = fit ? d.wheelRadius / b.wheelRadius : 1;
  // remember the sedan pose of every body node once (the children that are not wheel pivots)
  ud.fit ??= v.group.children.filter((c) => !v.wheels.includes(c)).map((node) => ({ node, pos: node.position.clone(), scale: node.scale.clone() }));
  for (const { node, pos, scale } of ud.fit) {
    // body frame, ground at -rideHeight: x and z scale about the origin, y about the ground
    node.position.set(pos.x * sx, (pos.y + b.rideHeight) * sy - rh, pos.z * sz);
    node.scale.set(scale.x * sx, scale.y * sy, scale.z * sz);
  }
  for (const pivot of v.wheels) pivot.children[0]?.scale.setScalar(ws);
}
