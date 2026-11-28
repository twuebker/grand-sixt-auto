import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { toFloat32 } from '../car/merge';

const HEIGHT = 1.74;

interface Template { scene: THREE.Object3D; walk: THREE.AnimationClip; idle: THREE.AnimationClip; scale: number }
interface Slot { root: THREE.Object3D; mixer: THREE.AnimationMixer; walk: THREE.AnimationAction; idle: THREE.AnimationAction; ped: number; model: number }

/** What the pool needs to know about each pedestrian. */
export interface PedView {
  pos: THREE.Vector3; yaw: number; speed: number; model: number; down: boolean;
  /** knocked over: lean angle (0 upright, π/2 lying) and whether still flying through the air */
  tilt: number; airborne: boolean;
}

/**
 * Pool of skinned, animated Quaternius characters (CC0). Each model is merged into a single
 * vertex-coloured SkinnedMesh (1 draw call). Every frame the pool is assigned to the pedestrians
 * nearest to the camera; the rest stay as cheap instanced figures.
 */
export class AnimatedPedPool {
  private templates: Template[] = [];
  private slots: Slot[] = [];
  readonly assigned = new Set<number>();

  constructor(private scene: THREE.Scene, models: GLTF[], private size: number) {
    for (const g of models) this.templates.push(prepare(g));
  }

  get modelCount(): number { return this.templates.length; }

  update(dt: number, peds: PedView[], camPos: THREE.Vector3): void {
    // choose nearest N standing pedestrians
    const order = peds
      .map((p, i) => ({ i, d: p.down ? Infinity : p.pos.distanceToSquared(camPos) }))
      .filter((x) => x.d < 70 * 70)
      .sort((a, b) => a.d - b.d)
      .slice(0, this.size)
      .map((x) => x.i);
    const want = new Set(order);
    // free slots whose ped is no longer wanted
    for (const s of this.slots) if (s.ped >= 0 && !want.has(s.ped)) { s.ped = -1; s.root.visible = false; }
    this.assigned.clear();
    for (const s of this.slots) if (s.ped >= 0) this.assigned.add(s.ped);
    for (const i of order) {
      if (this.assigned.has(i)) continue;
      const model = peds[i].model % this.templates.length;
      let slot = this.slots.find((s) => s.ped < 0 && s.model === model);
      if (!slot && this.slots.length < this.size * 2) slot = this.makeSlot(model);
      if (!slot) continue;
      slot.ped = i;
      slot.root.visible = true;
      this.assigned.add(i);
    }
    for (const s of this.slots) {
      if (s.ped < 0) continue;
      const p = peds[s.ped];
      s.root.position.copy(p.pos);
      s.root.rotation.y = p.yaw;
      const walking = p.speed > 0.2;
      s.walk.setEffectiveWeight(walking ? 1 : 0);
      s.idle.setEffectiveWeight(walking ? 0 : 1);
      s.walk.timeScale = p.speed / 1.4;
      s.mixer.update(dt);
    }
  }

  private makeSlot(model: number): Slot {
    const t = this.templates[model];
    const root = SkeletonUtils.clone(t.scene);
    root.scale.setScalar(t.scale);
    root.visible = false;
    this.scene.add(root);
    const mixer = new THREE.AnimationMixer(root);
    const walk = mixer.clipAction(t.walk);
    const idle = mixer.clipAction(t.idle);
    walk.play(); idle.play();
    walk.time = Math.random() * t.walk.duration;
    const s: Slot = { root, mixer, walk, idle, ped: -1, model };
    this.slots.push(s);
    return s;
  }
}

const prepared = new WeakMap<GLTF, Template>();

/** A single animated character instance (used for the player). */
export function createCharacter(g: GLTF): { root: THREE.Object3D; mixer: THREE.AnimationMixer; walk: THREE.AnimationAction; idle: THREE.AnimationAction } {
  const t = prepare(g);
  const root = SkeletonUtils.clone(t.scene);
  root.scale.setScalar(t.scale);
  const mixer = new THREE.AnimationMixer(root);
  const walk = mixer.clipAction(t.walk), idle = mixer.clipAction(t.idle);
  walk.play(); idle.play();
  return { root, mixer, walk, idle };
}

/** Merge all skinned primitives of a character into one SkinnedMesh with vertex colours. */
function prepare(g: GLTF): Template {
  const cached = prepared.get(g);
  if (cached) return cached;
  const scene = g.scene;
  const skinned: THREE.SkinnedMesh[] = [];
  scene.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) skinned.push(o as THREE.SkinnedMesh); });
  const first = skinned[0];
  const geos = skinned.map((m) => {
    const geo = toFloat32(m.geometry);
    for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'skinIndex', 'skinWeight'].includes(k)) geo.deleteAttribute(k);
    // skinIndex may be Uint8/16 – normalise to Uint16 so all parts match
    const si = geo.getAttribute('skinIndex') as THREE.BufferAttribute;
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(Array.from(si.array as ArrayLike<number>), 4));
    const col = (m.material as THREE.MeshStandardMaterial).color ?? new THREE.Color(0.5, 0.5, 0.5);
    const n = geo.getAttribute('position').count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.toArray(arr, i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return geo.index ? geo.toNonIndexed() : geo;
  });
  const merged = mergeGeometries(geos)!;
  const mesh = new THREE.SkinnedMesh(merged, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }));
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  first.parent!.add(mesh);
  mesh.position.copy(first.position); mesh.quaternion.copy(first.quaternion); mesh.scale.copy(first.scale);
  mesh.bind(first.skeleton, first.bindMatrix);
  for (const m of skinned) m.removeFromParent();
  // measure the skinned (bind-pose) height: world matrices and bone matrices must be current, otherwise
  // the box is ~50× too tall and the character ends up a 3 cm speck
  scene.updateMatrixWorld(true);
  mesh.skeleton.update();
  const box = new THREE.Box3().setFromObject(scene, true);
  const scale = HEIGHT / Math.max(box.max.y - box.min.y, 0.01);
  const clip = (suffix: string) => g.animations.find((a) => a.name.endsWith(suffix)) ?? g.animations[0];
  const tpl = { scene, walk: clip('Walk'), idle: clip('Idle'), scale };
  prepared.set(g, tpl);
  return tpl;
}
