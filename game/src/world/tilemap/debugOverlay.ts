import * as THREE from 'three';
import type { RoadGraph, RoadLane } from './types';

/** Colours used by the overlay (also shown as the legend on /map.html). */
export const GRAPH_COLORS = {
  slow: 0x3ad1c4,     // road lane ≤ 35 km/h
  medium: 0xffd23a,   // road lane ≤ 55 km/h
  fast: 0xff5f00,     // road lane > 55 km/h
  straight: 0xffffff, // through a junction
  left: 0xc77dff,
  right: 0x7dd3ff,
  uturn: 0xff7dbd,
  junction: 0xffffff, // node where traffic chooses
  node: 0x8a8f98,
};

function laneColor(l: RoadLane): number {
  if (l.kind !== 'road') return GRAPH_COLORS[l.kind];
  const kmh = l.speedLimit * 3.6;
  return kmh <= 35 ? GRAPH_COLORS.slow : kmh <= 55 ? GRAPH_COLORS.medium : GRAPH_COLORS.fast;
}

/**
 * Lanes as lines with an arrow head at the middle (pointing in the driving direction), nodes as dots.
 * Drawn on top of everything (no depth test) so you can check it from above or from the driver's seat.
 */
export function roadGraphOverlay(graph: RoadGraph, y = 0.4): THREE.Group {
  const pos: number[] = [], col: number[] = [];
  const c = new THREE.Color();
  const seg = (a: THREE.Vector3, b: THREE.Vector3) => {
    pos.push(a.x, y, a.z, b.x, y, b.z);
    col.push(c.r, c.g, c.b, c.r, c.g, c.b);
  };
  const dir = new THREE.Vector3(), tip = new THREE.Vector3(), wing = new THREE.Vector3();
  for (const l of graph.lanes) {
    c.setHex(laneColor(l));
    for (let k = 1; k < l.points.length; k++) seg(l.points[k - 1], l.points[k]);
    // arrow head at half length
    let acc = 0;
    for (let k = 1; k < l.points.length; k++) {
      const d = l.points[k].distanceTo(l.points[k - 1]);
      if (acc + d >= l.length / 2) {
        dir.subVectors(l.points[k], l.points[k - 1]).normalize();
        tip.copy(l.points[k - 1]).addScaledVector(dir, l.length / 2 - acc);
        for (const s of [-1, 1]) {
          wing.copy(dir).multiplyScalar(-1.3).applyAxisAngle(THREE.Object3D.DEFAULT_UP, s * 0.45).add(tip);
          seg(tip, wing);
        }
        break;
      }
      acc += d;
    }
  }
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  lg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, fog: false, transparent: true }));

  const dots = (filter: (j: boolean) => boolean, color: number, size: number) => {
    const p = graph.nodes.filter((n) => filter(n.junction)).flatMap((n) => [n.position.x, y, n.position.z]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    return new THREE.Points(g, new THREE.PointsMaterial({ color, size, sizeAttenuation: false, depthTest: false, fog: false, transparent: true }));
  };
  const group = new THREE.Group();
  group.name = 'road-graph';
  group.add(lines, dots((j) => !j, GRAPH_COLORS.node, 4), dots((j) => j, GRAPH_COLORS.junction, 7));
  group.traverse((o) => { o.renderOrder = 999; o.frustumCulled = false; });
  return group;
}
