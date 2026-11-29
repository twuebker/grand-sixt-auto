import * as THREE from 'three';
import { quality } from '../core/config';
import type { PedView } from './animatedPeds';
import { loadCharacter, loadManifest, type CharacterInstance, type CharacterTemplate, type Manifest } from './characters';

/** The player and the nearest pedestrians use the Rocketbox characters; `?chars=classic` brings back the
 *  older Quaternius models (fallback, e.g. to compare). */
export const rocketboxEnabled = new URLSearchParams(location.search).get('chars') !== 'classic';

interface Slot { ch: CharacterInstance; ped: number; model: number; tilt: number; meshes: THREE.Mesh[]; shadow: boolean }

/** Phones (Low / Medium): only the characters this close to the camera cast a sun shadow. Each character is a few
 *  meshes, each drawn again in the shadow pass; a dense crowd would otherwise eat the draw-call budget. */
const SHADOW_NEAR = quality.tier === 'high' ? Infinity : 22;

/**
 * Same job as AnimatedPedPool, with Rocketbox avatars: the nearest pedestrians get an animated
 * character, the rest stay as the cheap instanced figures. Walk speed drives the clip speed, so feet
 * don't slide; characters behind the camera or far away are not animated.
 * Knocked over (slapstick, no ragdoll): limbs flail while flying, the body lies flat where it lands,
 * then springs back up. Throw and timing come from Pedestrians, as for the instanced figures.
 */
export class RocketboxCrowd {
  private slots: Slot[] = [];
  readonly assigned = new Set<number>();
  private frustum = new THREE.Frustum();
  private m = new THREE.Matrix4();
  private sphere = new THREE.Sphere(new THREE.Vector3(), 1.2);

  constructor(private scene: THREE.Scene, private templates: CharacterTemplate[], private manifest: Manifest, private size: number) {}

  update(dt: number, peds: PedView[], camera: THREE.Camera): void {
    const camPos = camera.position;
    const order = peds
      .map((p, i) => ({ i, d: p.pos.distanceToSquared(camPos) }))
      .filter((x) => x.d < 70 * 70)
      .sort((a, b) => a.d - b.d)
      .slice(0, this.size)
      .map((x) => x.i);
    const want = new Set(order);
    for (const s of this.slots) if (s.ped >= 0 && !want.has(s.ped)) { s.ped = -1; s.ch.root.visible = false; }
    this.assigned.clear();
    for (const s of this.slots) if (s.ped >= 0) this.assigned.add(s.ped);
    for (const i of order) {
      if (this.assigned.has(i)) continue;
      const model = peds[i].model % this.templates.length;
      let slot = this.slots.find((s) => s.ped < 0 && s.model === model);
      if (!slot && this.slots.length < this.size * 2) slot = this.makeSlot(model);
      if (!slot) continue;
      slot.ped = i;
      slot.ch.root.visible = true;
      this.assigned.add(i);
    }

    this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.m);
    for (const s of this.slots) {
      if (s.ped < 0) continue;
      const p = peds[s.ped], ch = s.ch;
      ch.root.position.copy(p.pos);
      // lean back while falling; spring back up quickly when the pedestrian gets up
      s.tilt = p.tilt >= s.tilt ? p.tilt : Math.max(p.tilt, s.tilt - dt * 4);
      ch.root.rotation.set(-s.tilt, p.yaw, 0, 'YXZ');
      const sex = ch.template.info.sex;
      if (p.down) {
        // flail (sped-up run) in the air, go limp on the ground
        ch.play('run', 0.1).timeScale = p.airborne ? 2.2 : 0;
      } else if (p.speed > 0.2) {
        ch.play('walk', 0.3).timeScale = p.speed / this.manifest.clips[`${sex}_walk`].speed;
      } else ch.play('idle', 0.4);
      const shadow = p.pos.distanceToSquared(camPos) < SHADOW_NEAR * SHADOW_NEAR;
      if (shadow !== s.shadow) { s.shadow = shadow; for (const m of s.meshes) m.castShadow = shadow; }
      this.sphere.center.set(p.pos.x, p.pos.y + 0.9, p.pos.z);
      if (this.frustum.intersectsSphere(this.sphere)) ch.update(dt);
    }
  }

  private makeSlot(model: number): Slot {
    const ch = this.templates[model].instantiate();
    ch.play('idle', 0);
    ch.mixer.setTime(Math.random() * 5); // don't breathe in sync
    this.scene.add(ch.root);
    const meshes: THREE.Mesh[] = [];
    ch.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
    const s: Slot = { ch, ped: -1, model, tilt: 0, meshes, shadow: true };
    this.slots.push(s);
    return s;
  }
}

let manifest: Promise<Manifest> | null = null;

/** The player's character (desktop: 1024 px, phones: 512 px) and the clip speeds. Load this first. */
export async function loadRocketboxPlayer(maxAniso: number) {
  const m = await (manifest ??= loadManifest());
  const player = await loadCharacter(m.avatars.find((a) => a.player)!, quality.tier === 'high' ? 'full' : '512', maxAniso);
  return { manifest: m, player };
}

/** The pedestrian avatars (desktop: 1024 px, phones: low-poly 512 px), as a crowd pool. */
export async function loadRocketboxCrowd(scene: THREE.Scene, maxAniso: number): Promise<RocketboxCrowd> {
  const m = await (manifest ??= loadManifest());
  const variant = quality.tier === 'high' ? 'full' : 'lod';
  const peds = await Promise.all(m.avatars.filter((a) => !a.player).map((a) => loadCharacter(a, variant, maxAniso)));
  return new RocketboxCrowd(scene, peds, m, quality.animatedPeds);
}
