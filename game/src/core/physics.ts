import RAPIER from '@dimforge/rapier3d-compat';

export { RAPIER };
export type World = RAPIER.World;

export async function createPhysicsWorld(): Promise<RAPIER.World> {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  return world;
}

/** Ray-cast against static geometry only (buildings, ground, poles). Returns hit distance or null. */
export function castStatic(
  world: RAPIER.World,
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  maxDist: number,
): number | null {
  const ray = new RAPIER.Ray({ x: ox, y: oy, z: oz }, { x: dx, y: dy, z: dz });
  const hit = world.castRay(
    ray, maxDist, true,
    RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
    undefined, undefined, undefined,
    // thin poles / tree trunks (cylinders) should not shove the camera around
    (c) => c.shapeType() !== RAPIER.ShapeType.Cylinder,
  );
  return hit ? hit.timeOfImpact : null;
}
