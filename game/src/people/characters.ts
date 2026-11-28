import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { gltfLoader } from '../core/assets';

/**
 * Rocketbox characters (MIT, see CREDITS.md), converted by tools/convert_characters.py.
 * Shared by the player and the pedestrians: load an avatar once, then `instantiate()` it as often as
 * needed (geometry and textures are shared, each instance gets its own skeleton and mixer).
 */

export type Sex = 'm' | 'f';
export type ClipName = 'idle' | 'look' | 'walk' | 'run' | 'sprint';
/** full = full mesh, 1024 px textures; '512' = full mesh, 512 px; lod = decimated, 512 px */
export type Variant = 'full' | '512' | 'lod';

export interface AvatarInfo { id: string; sex: Sex; height: number; tris: number; lodTris: number; player: boolean }
export interface Manifest {
  avatars: AvatarInfo[];
  /** root speed of each clip in m/s, measured from the root motion before it was removed */
  clips: Record<`${Sex}_${ClipName}`, { speed: number; duration: number }>;
}

const BASE = import.meta.env.BASE_URL + 'assets/characters/';
const CLIPS: ClipName[] = ['idle', 'look', 'walk', 'run', 'sprint'];

export function loadManifest(): Promise<Manifest> {
  return fetch(BASE + 'characters.json').then((r) => {
    if (!r.ok) throw new Error(`characters.json: ${r.status}`);
    return r.json() as Promise<Manifest>;
  });
}

/** A loaded avatar: one template to clone, plus clips fitted to its skeleton. */
export class CharacterTemplate {
  readonly clips = new Map<ClipName, THREE.AnimationClip>();

  constructor(readonly info: AvatarInfo, private readonly scene: THREE.Object3D) {}

  /** A new posable copy: shares geometry and materials with the template. */
  instantiate(): CharacterInstance {
    return new CharacterInstance(this, SkeletonUtils.clone(this.scene));
  }
}

/** One character in the world. Origin at the feet, facing +Z (yaw as in CONTRACTS.md). */
export class CharacterInstance {
  readonly mixer: THREE.AnimationMixer;
  private actions = new Map<ClipName, THREE.AnimationAction>();
  current: ClipName | null = null;

  constructor(readonly template: CharacterTemplate, readonly root: THREE.Object3D) {
    this.mixer = new THREE.AnimationMixer(root);
    for (const [name, clip] of template.clips) this.actions.set(name, this.mixer.clipAction(clip));
  }

  action(name: ClipName): THREE.AnimationAction { return this.actions.get(name)!; }

  /** Cross-fade to a clip (no-op if it is already playing). */
  play(name: ClipName, fade = 0.25): THREE.AnimationAction {
    const next = this.actions.get(name)!;
    if (this.current === name) return next;
    const prev = this.current ? this.actions.get(this.current)! : null;
    next.reset().setEffectiveWeight(1).play();
    if (prev) {
      // keep the feet in step when switching between walk, run and sprint
      if (name !== 'idle' && name !== 'look' && this.current !== 'idle' && this.current !== 'look') {
        next.time = (prev.time / prev.getClip().duration) * next.getClip().duration;
      }
      prev.crossFadeTo(next, fade, false);
    }
    this.current = name;
    return next;
  }

  update(dt: number): void { this.mixer.update(dt); }
}

let clipCache: Promise<Map<string, THREE.AnimationClip>> | null = null;

/** All clips (m_/f_ × idle, look, walk, run, sprint), loaded once. */
function loadClips(): Promise<Map<string, THREE.AnimationClip>> {
  clipCache ??= (async () => {
    const loader = gltfLoader();
    const map = new Map<string, THREE.AnimationClip>();
    await Promise.all((['m', 'f'] as Sex[]).flatMap((sex) => CLIPS.map(async (c) => {
      const g = await loader.loadAsync(`${BASE}anims/${sex}_${c}.glb`);
      const clip = g.animations[0];
      clip.name = c;
      // remember the clip skeleton's rest root position, to fit the root track to other avatars
      const root = g.scene.getObjectByName('Bip01');
      if (!root) throw new Error(`anims/${sex}_${c}.glb: no Bip01 node`);
      clip.userData = { restRoot: root.position.clone() };
      map.set(`${sex}_${c}`, clip);
    })));
    return map;
  })();
  return clipCache;
}

/**
 * Fit a clip to one avatar: drop tracks for bones the avatar doesn't have (fingers, eyes) and scale
 * the root (pelvis) translation by the avatar's own rest pelvis height, so shorter avatars don't sink
 * into the ground and taller ones don't float.
 */
function fitClip(clip: THREE.AnimationClip, avatar: THREE.Object3D): THREE.AnimationClip {
  const names = new Set<string>();
  avatar.traverse((o) => names.add(o.name));
  const restRoot = (clip.userData as { restRoot: THREE.Vector3 }).restRoot;
  const avatarRoot = avatar.getObjectByName('Bip01')!;
  const k = avatarRoot.position.length() / restRoot.length();
  const tracks: THREE.KeyframeTrack[] = [];
  for (const t of clip.tracks) {
    const node = t.name.slice(0, t.name.lastIndexOf('.'));
    if (!names.has(node)) continue;
    if (node === 'Bip01' && t.name.endsWith('.position')) {
      const c = t.clone();
      for (let i = 0; i < c.values.length; i++) c.values[i] *= k;
      tracks.push(c);
    } else tracks.push(t);
  }
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}

function prepareScene(g: GLTF, maxAniso: number): THREE.Object3D {
  g.scene.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isMesh) return;
    m.castShadow = true;
    m.receiveShadow = true;
    // skinned bounds come from the bind pose; widen them so animated limbs aren't culled early
    m.geometry.computeBoundingSphere();
    m.geometry.boundingSphere!.radius *= 1.3;
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      const s = mat as THREE.MeshStandardMaterial;
      for (const t of [s.map, s.normalMap]) if (t) t.anisotropy = maxAniso;
      if (s.alphaTest > 0) s.alphaToCoverage = true; // softer hair edges when MSAA is on
    }
  });
  return g.scene;
}

/** Load one avatar in the given variant, with its clips. */
export async function loadCharacter(info: AvatarInfo, variant: Variant, maxAniso = 4): Promise<CharacterTemplate> {
  const file = variant === 'full' ? `${info.id}.glb` : `${info.id}_${variant}.glb`;
  const [g, clips] = await Promise.all([gltfLoader().loadAsync(BASE + file), loadClips()]);
  const scene = prepareScene(g, maxAniso);
  const tpl = new CharacterTemplate(info, scene);
  for (const c of CLIPS) tpl.clips.set(c, fitClip(clips.get(`${info.sex}_${c}`)!, scene));
  return tpl;
}
