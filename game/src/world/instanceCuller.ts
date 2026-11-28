import * as THREE from 'three';

/** Layer that only the sun's shadow camera renders (see InstanceCuller.attachShadowCamera). */
export const SHADOW_ONLY_LAYER = 1;

/**
 * Per-instance culling for static InstancedMeshes. Three.js culls an InstancedMesh as a whole, so a
 * city-wide mesh of trees or lamps always draws every instance, in the colour pass and again in the
 * shadow pass. This keeps the full instance data aside and re-packs:
 *  - the visible mesh with the instances that are within `maxDist` and inside the (padded) view frustum;
 *  - for shadow casters, a shadow-only proxy (on SHADOW_ONLY_LAYER) with the instances near the focus,
 *    so the shadow pass doesn't redraw every far-away tree the camera can see.
 * Re-packing runs only after the camera moved or turned a little.
 */
interface Packed {
  mesh: THREE.InstancedMesh;
  attrs: { attr: THREE.InstancedBufferAttribute; src: Float32Array; size: number }[];
}
interface Entry {
  view: Packed;
  shadow: Packed | null;
  centers: Float32Array;   // xyz per instance
  radii: Float32Array;
  maxDist: number;
  /** hidden closer than this (a more detailed version takes over), 0 = never */
  minDist: number;
}

const _frustum = new THREE.Frustum();
const _pv = new THREE.Matrix4();
const _sphere = new THREE.Sphere();
const _m = new THREE.Matrix4();
const _c = new THREE.Vector3();
const _s = new THREE.Vector3();
const _q = new THREE.Quaternion();

function packedOf(mesh: THREE.InstancedMesh): Packed {
  const attrs: Packed['attrs'] = [{ attr: mesh.instanceMatrix, src: (mesh.instanceMatrix.array as Float32Array).slice(), size: 16 }];
  if (mesh.instanceColor) attrs.push({ attr: mesh.instanceColor, src: (mesh.instanceColor.array as Float32Array).slice(), size: 3 });
  for (const a of Object.values(mesh.geometry.attributes)) {
    const ia = a as THREE.InstancedBufferAttribute;
    if (ia.isInstancedBufferAttribute) attrs.push({ attr: ia, src: (ia.array as Float32Array).slice(), size: ia.itemSize });
  }
  mesh.frustumCulled = false; // culled per instance here
  return { mesh, attrs };
}

function repack(p: Packed, keep: (i: number) => boolean, n: number): void {
  let k = 0;
  for (let i = 0; i < n; i++) {
    if (!keep(i)) continue;
    // always copy: slot k may still hold a different instance from an earlier repack
    for (const a of p.attrs) (a.attr.array as Float32Array).set(a.src.subarray(i * a.size, (i + 1) * a.size), k * a.size);
    k++;
  }
  p.mesh.count = k;
  p.mesh.visible = k > 0;
  for (const a of p.attrs) a.attr.needsUpdate = true;
}

export class InstanceCuller {
  private entries: Entry[] = [];
  private lastPos = new THREE.Vector3(1e9, 0, 0);
  private lastDir = new THREE.Vector3();
  private lastFocus = new THREE.Vector3(1e9, 0, 0);
  /** instances within this distance of the focus cast shadows */
  shadowRadius = 40;
  /** extra radius when testing against the frustum, so instances don't pop in at the screen edge */
  margin = 6;

  /** Register a static InstancedMesh that is already in the scene. With `minDist`, instances closer than that are
   *  hidden too (and cast no shadow): a level of detail, with a more detailed mesh registered up to `minDist`. */
  register(mesh: THREE.InstancedMesh, maxDist: number, minDist = 0): void {
    const n = mesh.count;
    const geo = mesh.geometry;
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    const bs = geo.boundingSphere!;
    const centers = new Float32Array(n * 3), radii = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      mesh.getMatrixAt(i, _m);
      _m.decompose(_c, _q, _s);
      _c.copy(bs.center).applyMatrix4(_m);
      centers.set([_c.x, _c.y, _c.z], i * 3);
      radii[i] = bs.radius * Math.max(_s.x, _s.y, _s.z);
    }
    let shadow: Packed | null = null;
    if (mesh.castShadow && mesh.parent) {
      // own geometry copy: per-instance geometry attributes (e.g. aFacade) are packed differently
      const proxy = new THREE.InstancedMesh(geo.clone(), mesh.material, n);
      proxy.instanceMatrix.copy(mesh.instanceMatrix);
      if (mesh.instanceColor) proxy.instanceColor = mesh.instanceColor.clone() as THREE.InstancedBufferAttribute;
      proxy.castShadow = true;
      proxy.receiveShadow = false;
      proxy.layers.set(SHADOW_ONLY_LAYER);
      mesh.castShadow = false;
      mesh.parent.add(proxy);
      shadow = packedOf(proxy);
    }
    this.entries.push({ view: packedOf(mesh), shadow, centers, radii, maxDist, minDist });
  }

  /** Let the sun's shadow camera see the shadow-only proxies (it keeps rendering layer 0 too). */
  static attachShadowCamera(light: THREE.DirectionalLight): void {
    light.shadow.camera.layers.enable(SHADOW_ONLY_LAYER);
  }

  update(camera: THREE.Camera, focus: THREE.Vector3, force = false): void {
    camera.updateMatrixWorld();
    const dir = camera.getWorldDirection(_c);
    const viewDirty = force || camera.position.distanceToSquared(this.lastPos) >= 1 || dir.dot(this.lastDir) <= 0.998;
    const shadowDirty = force || focus.distanceToSquared(this.lastFocus) >= 4;
    if (viewDirty) {
      this.lastPos.copy(camera.position);
      this.lastDir.copy(dir);
      _frustum.setFromProjectionMatrix(_pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      const cp = camera.position;
      for (const e of this.entries) {
        const md2 = e.maxDist * e.maxDist, mn2 = e.minDist * e.minDist, c = e.centers;
        repack(e.view, (i) => {
          const dx = c[i * 3] - cp.x, dz = c[i * 3 + 2] - cp.z, d2 = dx * dx + dz * dz;
          if (d2 > md2 || d2 < mn2) return false;
          _sphere.center.set(c[i * 3], c[i * 3 + 1], c[i * 3 + 2]);
          _sphere.radius = e.radii[i] + this.margin;
          return _frustum.intersectsSphere(_sphere);
        }, e.radii.length);
      }
    }
    if (shadowDirty) {
      this.lastFocus.copy(focus);
      for (const e of this.entries) {
        if (!e.shadow) continue;
        const c = e.centers, mn2 = e.minDist * e.minDist, mx2 = e.maxDist * e.maxDist;
        repack(e.shadow, (i) => {
          const dx = c[i * 3] - focus.x, dz = c[i * 3 + 2] - focus.z, d2 = dx * dx + dz * dz;
          const r = this.shadowRadius + e.radii[i];
          return d2 <= r * r && d2 >= mn2 && d2 <= mx2;
        }, e.radii.length);
      }
    }
  }
}
