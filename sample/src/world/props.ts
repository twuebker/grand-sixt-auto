import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import { blockRect, roadCoord, mulberry32, ROAD_W, CURB_H } from './layout';

interface PropKind {
  mesh: THREE.InstancedMesh;
  bodies: RAPIER.RigidBody[];
}

const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3(1, 1, 1);

/** Knock-over-able dynamic props (traffic cones, crates, barrels). Each kind is one InstancedMesh. */
export class DynamicProps {
  private kinds: PropKind[] = [];

  constructor(scene: THREE.Scene, private world: RAPIER.World) {
    const rnd = mulberry32(99);
    const cones: THREE.Vector3[] = [];
    const crates: THREE.Vector3[] = [];
    const barrels: THREE.Vector3[] = [];

    // a slalom of cones on the road next to the spawn
    const rz = roadCoord(2) + 3;
    for (let i = 0; i < 8; i++) cones.push(new THREE.Vector3(roadCoord(1) + 14 + i * 5, 0, rz + (i % 2 ? 1.2 : -1.2)));
    // crate pyramid + barrels in the park plaza
    const park = blockRect(2, 2);
    const px = (park.x0 + park.x1) / 2, pz = (park.z0 + park.z1) / 2;
    for (let row = 0; row < 4; row++) for (let i = 0; i < 4 - row; i++) {
      crates.push(new THREE.Vector3(px - 1.6 + i * 1.05 + row * 0.52, CURB_H + 0.06 + row * 1.0, pz));
    }
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      barrels.push(new THREE.Vector3(px + Math.cos(a) * 6, CURB_H + 0.06, pz + Math.sin(a) * 6));
    }
    // random roadwork spots
    for (let k = 0; k < 6; k++) {
      const i = Math.floor(rnd() * 6), j = Math.floor(rnd() * 5);
      const along = roadCoord(j) + ROAD_W / 2 + 10 + rnd() * 30;
      const across = roadCoord(i) + (rnd() < 0.5 ? -4.5 : 4.5);
      const alongX = rnd() < 0.5;
      for (let c = 0; c < 4; c++) {
        const a2 = along + c * 2.2;
        cones.push(alongX ? new THREE.Vector3(a2, 0, across) : new THREE.Vector3(across, 0, a2));
      }
    }

    // standard street cone: 50 cm tall, 34 cm square base
    const cone = new THREE.ConeGeometry(0.15, 0.48, 10).translate(0, 0.27, 0);
    const coneBase = new THREE.BoxGeometry(0.34, 0.03, 0.34).translate(0, 0.015, 0);
    this.add(scene, mergeTwo(cone, coneBase), new THREE.MeshStandardMaterial({ color: 0xff6a1a, roughness: 0.6 }), cones,
      RAPIER.ColliderDesc.cone(0.25, 0.16).setTranslation(0, 0.25, 0), 2.5);
    this.add(scene, new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: 0xa8773f, roughness: 0.9 }), crates,
      RAPIER.ColliderDesc.cuboid(0.5, 0.5, 0.5).setTranslation(0, 0.5, 0), 25);
    this.add(scene, new THREE.CylinderGeometry(0.4, 0.4, 1.1, 12).translate(0, 0.55, 0), new THREE.MeshStandardMaterial({ color: 0x2f6fb5, roughness: 0.5, metalness: 0.3 }), barrels,
      RAPIER.ColliderDesc.cylinder(0.55, 0.4).setTranslation(0, 0.55, 0), 20);
  }

  private add(scene: THREE.Scene, geo: THREE.BufferGeometry, mat: THREE.Material, pts: THREE.Vector3[], col: RAPIER.ColliderDesc, mass: number) {
    const mesh = new THREE.InstancedMesh(geo, mat, pts.length);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    const bodies: RAPIER.RigidBody[] = [];
    pts.forEach((p, i) => {
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(p.x, p.y, p.z).setLinearDamping(0.3).setAngularDamping(0.5).setCanSleep(true).setSleeping(true),
      );
      this.world.createCollider(col.setMass(mass).setFriction(0.7).setRestitution(0.2), body);
      bodies.push(body);
      mesh.setMatrixAt(i, _m.compose(p, _q.identity(), _s));
    });
    scene.add(mesh);
    this.kinds.push({ mesh, bodies });
  }

  sync(): void {
    for (const k of this.kinds) {
      let dirty = false;
      k.bodies.forEach((b, i) => {
        if (b.isSleeping()) return;
        const t = b.translation(), r = b.rotation();
        _p.set(t.x, t.y, t.z); _q.set(r.x, r.y, r.z, r.w);
        k.mesh.setMatrixAt(i, _m.compose(_p, _q, _s));
        dirty = true;
      });
      if (dirty) k.mesh.instanceMatrix.needsUpdate = true;
    }
  }
}

function mergeTwo(a: THREE.BufferGeometry, b: THREE.BufferGeometry): THREE.BufferGeometry {
  // tiny local merge so we don't need BufferGeometryUtils for this one case
  const ga = a.index ? a.toNonIndexed() : a, gb = b.index ? b.toNonIndexed() : b;
  const g = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const A = ga.getAttribute(name) as THREE.BufferAttribute, B = gb.getAttribute(name) as THREE.BufferAttribute;
    const arr = new Float32Array(A.array.length + B.array.length);
    arr.set(A.array as Float32Array, 0); arr.set(B.array as Float32Array, A.array.length);
    g.setAttribute(name, new THREE.BufferAttribute(arr, A.itemSize));
  }
  return g;
}
