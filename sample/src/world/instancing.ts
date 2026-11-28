import * as THREE from 'three';

export interface InstanceSpec {
  matrix: THREE.Matrix4;
  color?: THREE.ColorRepresentation;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

export function trs(x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, ry = 0, rx = 0, rz = 0): THREE.Matrix4 {
  _p.set(x, y, z);
  _s.set(sx, sy, sz);
  _q.setFromEuler(_e.set(rx, ry, rz));
  return new THREE.Matrix4().compose(_p, _q, _s);
}

/** Build one InstancedMesh (= one draw call) from a list of transforms + optional colours. */
export function makeInstanced(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  specs: InstanceSpec[],
  opts: { castShadow?: boolean; receiveShadow?: boolean } = {},
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(specs.length, 1));
  mesh.count = specs.length;
  const c = new THREE.Color();
  specs.forEach((s, i) => {
    mesh.setMatrixAt(i, s.matrix ?? _m.identity());
    if (s.color !== undefined) mesh.setColorAt(i, c.set(s.color));
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = opts.castShadow ?? false;
  mesh.receiveShadow = opts.receiveShadow ?? true;
  mesh.computeBoundingSphere();
  return mesh;
}
