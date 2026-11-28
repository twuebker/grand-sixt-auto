import type * as THREE from 'three';
import type { RAPIER } from '../../core/physics';

/** Position + heading. yaw = atan2(dirX, dirZ): 0 faces +Z, π/2 faces +X (same as `Vehicle`). */
export interface Pose { position: THREE.Vector3; yaw: number }

export interface RoadNode {
  id: string;
  position: THREE.Vector3;
  /** more than one lane leaves or enters here (a decision point for traffic) */
  junction: boolean;
}

export type LaneKind = 'road' | 'straight' | 'left' | 'right' | 'uturn';

/** One directed lane (right-hand traffic). `kind` 'road' = between junctions, the others = a movement through a junction. */
export interface RoadLane {
  id: string;
  from: string;
  to: string;
  /** m/s */
  speedLimit: number;
  /** lane centre line in driving order, y = 0 */
  points: THREE.Vector3[];
  /** metres */
  length: number;
  kind: LaneKind;
}

export interface RoadGraph {
  nodes: RoadNode[];
  lanes: RoadLane[];
  node(id: string): RoadNode;
  /** lanes that start at this node */
  outgoing(nodeId: string): RoadLane[];
}

/** Everything a game needs from a map. See CONTRACTS.md §3. */
export interface WorldMap {
  root: THREE.Group;
  /** static colliders, already created in the Rapier world that was passed to the builder */
  colliders: RAPIER.Collider[];
  roadGraph: RoadGraph;
  spawnPoints: { showroom: Pose; playerCar: Pose; lotCars: Pose[] };
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** surface height: 0 on roads and grass, kerb height on sidewalks and plazas */
  groundAt(x: number, z: number): number;
  /** call once per frame: per-instance culling of trees, lights and buildings */
  update(camera: THREE.Camera, focus: THREE.Vector3): void;
}
