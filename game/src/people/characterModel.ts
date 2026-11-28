import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { toFloat32 } from '../car/merge';

/**
 * Shared character model for the player and the pedestrians (Quaternius Animated Men/Women, CC0).
 *
 * - Each model is merged into ONE skinned mesh (1 draw call) and prepared once; instances share the
 *   geometry and clone only the skeleton (SkeletonUtils.clone).
 * - Clothing tints: every vertex knows its part (skin / top / bottom / other). A per-character material
 *   clone recolours the parts; all clones share one shader program.
 * - The packs only ship Walk and Idle here, so Run is derived from Walk at load time (bigger stride,
 *   bigger arm swing). Lean, hop, dodge, falling over and getting up are procedural, on a `body` group
 *   between the root and the skeleton.
 */

export const CHARACTER_HEIGHT = 1.74;
/** ground speed (m/s) of the Walk clip at timeScale 1 */
const WALK_CLIP_SPEED = 1.4;
/** ground speed of the derived Run clip at timeScale 1 (stride × 1.8) */
const RUN_CLIP_SPEED = 2.6;

/** Part ids stored per vertex. Skin, top and bottom can be recoloured; other parts keep their colour. */
const PART: Record<string, number> = { skin: 0, shirt: 1, pants: 2 };
function partOf(materialName: string): number {
  const n = materialName.toLowerCase();
  if (n.startsWith('skin')) return PART.skin;
  if (n.startsWith('shirt')) return PART.shirt;
  if (n.startsWith('pants')) return PART.pants;
  return 3;
}

export interface CharacterTemplate {
  scene: THREE.Object3D;
  material: THREE.MeshStandardMaterial;
  clips: { idle: THREE.AnimationClip; walk: THREE.AnimationClip; run: THREE.AnimationClip };
  scale: number;
}

const prepared = new WeakMap<GLTF, CharacterTemplate>();

/** Merge all parts of a character into one SkinnedMesh with vertex colours and part ids. Cached per glTF. */
export function prepareCharacter(g: GLTF): CharacterTemplate {
  const cached = prepared.get(g);
  if (cached) return cached;
  const scene = g.scene;
  const skinned: THREE.SkinnedMesh[] = [];
  scene.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) skinned.push(o as THREE.SkinnedMesh); });
  const first = skinned[0];
  const indexed = skinned.every((m) => m.geometry.index);
  const geos = skinned.map((m) => {
    const geo = toFloat32(m.geometry);
    for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'skinIndex', 'skinWeight'].includes(k)) geo.deleteAttribute(k);
    // skinIndex may be Uint8 or Uint16: normalise so all parts match
    const si = geo.getAttribute('skinIndex') as THREE.BufferAttribute;
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(Array.from(si.array as ArrayLike<number>), 4));
    const mat = m.material as THREE.MeshStandardMaterial;
    const col = mat.color ?? new THREE.Color(0.5, 0.5, 0.5);
    const n = geo.getAttribute('position').count;
    const colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.toArray(colors, i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('part', new THREE.BufferAttribute(new Float32Array(n).fill(partOf(mat.name ?? '')), 1));
    return indexed ? geo : (geo.index ? geo.toNonIndexed() : geo);
  });
  const merged = mergeGeometries(geos)!;
  const material = makeTintMaterial();
  const mesh = new THREE.SkinnedMesh(merged, material);
  mesh.frustumCulled = false; // culled per character by the owner (bind-pose bounds are useless here)
  first.parent!.add(mesh);
  mesh.position.copy(first.position); mesh.quaternion.copy(first.quaternion); mesh.scale.copy(first.scale);
  mesh.bind(first.skeleton, first.bindMatrix);
  for (const m of skinned) m.removeFromParent();
  // measure the skinned (bind-pose) height: world matrices and bone matrices must be current, otherwise
  // the box is ~50× too tall and the character ends up a 3 cm speck
  scene.updateMatrixWorld(true);
  mesh.skeleton.update();
  const box = new THREE.Box3().setFromObject(scene, true);
  const scale = CHARACTER_HEIGHT / Math.max(box.max.y - box.min.y, 0.01);
  const clip = (suffix: string) => g.animations.find((a) => a.name.endsWith(suffix)) ?? g.animations[0];
  const walk = clip('Walk');
  const tpl: CharacterTemplate = { scene, material, clips: { idle: clip('Idle'), walk, run: deriveRun(walk) }, scale };
  prepared.set(g, tpl);
  return tpl;
}

// ---------- tint material ----------

/** Linear-space colours per part; `on` = 0 keeps the model's own colour for that part. */
export interface Tint { skin?: THREE.ColorRepresentation; top?: THREE.ColorRepresentation; bottom?: THREE.ColorRepresentation }

function makeTintMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 });
  m.userData.tint = { value: [new THREE.Color(), new THREE.Color(), new THREE.Color()] };
  m.userData.tintOn = { value: new THREE.Vector3(0, 0, 0) };
  attachTintShader(m);
  return m;
}

function attachTintShader(m: THREE.MeshStandardMaterial): void {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTint = m.userData.tint;
    sh.uniforms.uTintOn = m.userData.tintOn;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float part;\nuniform vec3 uTint[3];\nuniform vec3 uTintOn;')
      .replace('#include <color_vertex>', `#include <color_vertex>
        if (part < 2.5) {
          int p = int(part + 0.5);
          float on = p == 0 ? uTintOn.x : (p == 1 ? uTintOn.y : uTintOn.z);
          vColor.rgb = mix(vColor.rgb, uTint[p], on);
        }`);
  };
  // every clone compiles to the same program
  m.customProgramCacheKey = () => 'character-tint';
}

/** A material for one character: shares the program with all others, only the uniforms differ. */
export function tintedMaterial(tpl: CharacterTemplate, tint: Tint | null): THREE.MeshStandardMaterial {
  const m = tpl.material.clone();
  m.userData.tint = { value: [new THREE.Color(), new THREE.Color(), new THREE.Color()] };
  m.userData.tintOn = { value: new THREE.Vector3(0, 0, 0) };
  attachTintShader(m);
  if (tint) {
    const keys = ['skin', 'top', 'bottom'] as const;
    keys.forEach((k, i) => {
      const c = tint[k];
      if (c === undefined) return;
      m.userData.tint.value[i].set(c);
      m.userData.tintOn.value.setComponent(i, 1);
    });
  }
  return m;
}

// ---------- derived Run clip ----------

const SWING_BONES = /^(UpperLeg|LowerLeg|Foot|UpperArm|LowerArm|Shoulder)/;

/**
 * Run = Walk with every limb's swing around its average pose scaled up (quaternion power), so the stride
 * is longer and the arms pump. Done once per model. Hip bob is scaled up too.
 */
function deriveRun(walk: THREE.AnimationClip): THREE.AnimationClip {
  const run = walk.clone();
  run.name = 'Run';
  const mean = new THREE.Quaternion(), q = new THREE.Quaternion(), d = new THREE.Quaternion(), inv = new THREE.Quaternion();
  for (const track of run.tracks) {
    const [node, prop] = splitTrack(track.name);
    if (prop === 'quaternion' && SWING_BONES.test(node)) {
      const k = /Arm/.test(node) ? 2.0 : 1.8;
      const v = track.values;
      // average orientation of the cycle (all samples in one hemisphere)
      let x = 0, y = 0, z = 0, w = 0;
      for (let i = 0; i < v.length; i += 4) {
        const s = (v[i] * v[0] + v[i + 1] * v[1] + v[i + 2] * v[2] + v[i + 3] * v[3]) < 0 ? -1 : 1;
        x += v[i] * s; y += v[i + 1] * s; z += v[i + 2] * s; w += v[i + 3] * s;
      }
      mean.set(x, y, z, w).normalize();
      inv.copy(mean).invert();
      for (let i = 0; i < v.length; i += 4) {
        q.fromArray(v, i);
        d.multiplyQuaternions(inv, q);
        if (d.w < 0) d.set(-d.x, -d.y, -d.z, -d.w);
        const angle = 2 * Math.acos(Math.min(d.w, 1));
        const sinHalf = Math.sqrt(Math.max(1 - d.w * d.w, 0));
        if (sinHalf > 1e-5) {
          const a = Math.min(angle * k, Math.PI * 0.9) / 2, s = Math.sin(a) / sinHalf;
          d.set(d.x * s, d.y * s, d.z * s, Math.cos(a));
        }
        q.multiplyQuaternions(mean, d).toArray(v, i);
      }
    } else if (prop === 'position' && /^(Hips|Body)$/.test(node)) {
      // vertical bob × 2 around the average height
      const v = track.values;
      let avg = 0;
      for (let i = 1; i < v.length; i += 3) avg += v[i];
      avg /= v.length / 3;
      for (let i = 1; i < v.length; i += 3) v[i] = avg + (v[i] - avg) * 2;
    }
  }
  return run;
}

function splitTrack(name: string): [string, string] {
  const i = name.lastIndexOf('.');
  return [name.slice(0, i), name.slice(i + 1)];
}

// ---------- one animated character ----------

/** Procedural poses layered on top of the clips. */
export type BodyPose = 'upright' | 'dodge' | 'fallen' | 'enterCar';

/**
 * One animated character: `root` (place it in the world, yaw = rotation.y), `body` (procedural lean / tilt /
 * hop) and the skinned model. Call `setLocomotion` with the ground speed, then `update(dt)`.
 */
export class CharacterRig {
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  readonly mesh: THREE.SkinnedMesh;
  readonly material: THREE.MeshStandardMaterial;
  private mixer: THREE.AnimationMixer;
  private idle: THREE.AnimationAction;
  private walk: THREE.AnimationAction;
  private run: THREE.AnimationAction;
  private wIdle = 1; private wWalk = 0; private wRun = 0;
  private speed = 0;
  // procedural pose state (radians / metres)
  private lean = 0;       // forward lean when running
  private tilt = 0;       // falling over backwards (π/2 = lying)
  private roll = 0;       // sideways lean (dodge)
  private hop = 0;        // vertical offset
  /** target values set by the owner each frame */
  pose = { tilt: 0, roll: 0, hop: 0, duck: 0 };

  constructor(tpl: CharacterTemplate, tint: Tint | null = null) {
    const model = SkeletonUtils.clone(tpl.scene);
    model.scale.setScalar(tpl.scale);
    let mesh: THREE.SkinnedMesh | null = null;
    model.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) mesh = o as THREE.SkinnedMesh; });
    this.mesh = mesh!;
    this.material = tint ? tintedMaterial(tpl, tint) : tpl.material;
    this.mesh.material = this.material;
    this.body.add(model);
    this.root.add(this.body);
    this.mixer = new THREE.AnimationMixer(model);
    this.idle = this.mixer.clipAction(tpl.clips.idle);
    this.walk = this.mixer.clipAction(tpl.clips.walk);
    this.run = this.mixer.clipAction(tpl.clips.run);
    for (const a of [this.idle, this.walk, this.run]) { a.play(); a.setEffectiveWeight(0); }
    this.idle.setEffectiveWeight(1);
    // walk and run cycles stay in phase so blending doesn't double-step
    this.run.syncWith(this.walk);
    const phase = Math.random();
    this.walk.time = phase * tpl.clips.walk.duration;
    this.run.time = phase * tpl.clips.run.duration;
    this.idle.time = Math.random() * tpl.clips.idle.duration;
  }

  set castShadow(on: boolean) { this.mesh.castShadow = on; }

  /** Recolour (only for rigs created with a tint, which own their material). */
  setTint(tint: Tint): void {
    (['skin', 'top', 'bottom'] as const).forEach((k, i) => {
      const c = tint[k];
      this.material.userData.tint.value[i].set(c ?? 0);
      this.material.userData.tintOn.value.setComponent(i, c === undefined ? 0 : 1);
    });
  }

  /** Ground speed in m/s: 0 idles, ~1.4 walks, ≥ 4 runs, blended in between. */
  setLocomotion(speed: number): void { this.speed = speed; }

  /**
   * Advance animation and pose. `animDt` can be larger than `dt` (distant characters animate at a lower
   * rate and pass the time they skipped); pass 0 to freeze the clips (off-screen) but keep the pose.
   */
  update(dt: number, animDt = dt): void {
    const s = this.speed;
    const tRun = THREE.MathUtils.smoothstep(s, 2.4, 4.2);
    const tMove = THREE.MathUtils.smoothstep(s, 0.15, 0.6);
    const k = 1 - Math.exp(-10 * dt);
    this.wIdle += (1 - tMove - this.wIdle) * k;
    this.wWalk += (tMove * (1 - tRun) - this.wWalk) * k;
    this.wRun += (tMove * tRun - this.wRun) * k;
    this.idle.setEffectiveWeight(this.wIdle);
    this.walk.setEffectiveWeight(this.wWalk);
    this.run.setEffectiveWeight(this.wRun);
    // one time scale for both (synced): matches the dominant clip's stride to the ground speed
    const stride = THREE.MathUtils.lerp(WALK_CLIP_SPEED, RUN_CLIP_SPEED, tRun);
    this.walk.timeScale = THREE.MathUtils.clamp(s / stride, 0.6, 2.8);
    if (animDt > 0) this.mixer.update(animDt);

    const p = this.pose;
    const kp = 1 - Math.exp(-12 * dt);
    this.lean += (tRun * 0.2 + p.duck * 0.5 - this.lean) * kp;
    this.tilt += (p.tilt - this.tilt) * (1 - Math.exp(-(p.tilt > this.tilt ? 9 : 4) * dt));
    this.roll += (p.roll - this.roll) * kp;
    this.hop += (p.hop - this.hop) * (1 - Math.exp(-25 * dt));
    // pivot: lean pivots at the feet; falling backwards pivots at the feet as well, then lies on the ground
    this.body.rotation.set(this.lean - this.tilt, 0, this.roll, 'YXZ');
    this.body.position.set(0, this.hop + Math.sin(this.tilt) * 0.12, -Math.sin(this.tilt) * 0.1);
  }
}

/** Convenience: an untinted rig (the player). */
export function createCharacter(g: GLTF, tint: Tint | null = null): CharacterRig {
  return new CharacterRig(prepareCharacter(g), tint);
}
