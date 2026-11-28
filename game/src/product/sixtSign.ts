import * as THREE from 'three';
import { RAPIER } from '../core/physics';

/** Outlines traced from the logo by tools/build-logo-shape.mjs: logo 1 wide, x centred, y up from 0. */
interface LogoShapes { aspect: number; letters: { outer: [number, number][]; holes: [number, number][][] }[]; arc: LogoShapes['letters'] }

const BASE = import.meta.env.BASE_URL + 'assets/';

/**
 * The big Sixt sign of the lot: the logo as extruded 3D letters (gloss black, the arc in Sixt orange) standing on a
 * dark plinth. Faces +Z. 3 draw calls. `width` is the logo's width in metres; it is width / 2.44 tall.
 */
export async function buildSixtSign(world: RAPIER.World, at: { x: number; z: number; width: number }): Promise<THREE.Group> {
  const logo = (await fetch(BASE + 'livery/sixt_shape.json').then((r) => r.json())) as LogoShapes;
  const W = at.width, H = W / logo.aspect, DEPTH = Math.max(0.6, W * 0.045), PLINTH = 1.4;
  const shapes = (list: LogoShapes['letters']) => list.map(({ outer, holes }) => {
    const s = new THREE.Shape(outer.map(([x, y]) => new THREE.Vector2(x * W, y * W)));
    for (const h of holes) s.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x * W, y * W))));
    return s;
  });
  const extrude = (list: LogoShapes['letters']) => new THREE.ExtrudeGeometry(shapes(list), {
    depth: DEPTH, bevelEnabled: true, bevelThickness: DEPTH * 0.08, bevelSize: W * 0.0025, bevelSegments: 2, curveSegments: 1,
  }).translate(0, PLINTH, -DEPTH / 2);

  const group = new THREE.Group();
  group.position.set(at.x, 0, at.z);
  const letters = new THREE.Mesh(extrude(logo.letters), new THREE.MeshStandardMaterial({ color: 0x0e0f11, roughness: 0.22, metalness: 0.35, envMapIntensity: 1.4 }));
  const arc = new THREE.Mesh(extrude(logo.arc), new THREE.MeshStandardMaterial({ color: 0xff5000, emissive: 0xff4a00, emissiveIntensity: 0.45, roughness: 0.6, envMapIntensity: 0.35 }));
  // plinth: dark stone block, a little wider and deeper than the letters
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(W * 1.06, PLINTH, DEPTH * 3.2).translate(0, PLINTH / 2, 0),
    new THREE.MeshStandardMaterial({ color: 0x2b2e33, roughness: 0.6, metalness: 0.1 }));
  for (const m of [letters, arc, plinth]) { m.castShadow = true; m.receiveShadow = true; group.add(m); }

  const fixed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(at.x, 0, at.z));
  world.createCollider(RAPIER.ColliderDesc.cuboid(W * 0.53, PLINTH / 2, DEPTH * 1.6).setTranslation(0, PLINTH / 2, 0), fixed);
  world.createCollider(RAPIER.ColliderDesc.cuboid(W / 2, H / 2, DEPTH / 2).setTranslation(0, PLINTH + H / 2, 0), fixed);
  return group;
}
