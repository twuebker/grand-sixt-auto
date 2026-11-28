import * as THREE from 'three';
import { quality } from '../core/config';
import type { PedView } from './animatedPeds';
import { loadCharacter, loadManifest, type CharacterInstance, type CharacterTemplate, type Manifest } from './characters';

/** `?chars=rocketbox`: the player and the nearest pedestrians use the Rocketbox characters (off by default). */
export const rocketboxEnabled = new URLSearchParams(location.search).get('chars') === 'rocketbox';

interface Slot { ch: CharacterInstance; ped: number; model: number }

/**
 * Same job as AnimatedPedPool, with Rocketbox avatars: the nearest pedestrians get an animated
 * character, the rest stay as the cheap instanced figures. Walk speed drives the clip speed, so feet
 * don't slide; characters behind the camera or far away are not animated.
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
      .map((p, i) => ({ i, d: p.down ? Infinity : p.pos.distanceToSquared(camPos) }))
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
      ch.root.rotation.y = p.yaw;
      const sex = ch.template.info.sex;
      if (p.speed > 0.2) {
        ch.play('walk', 0.3).timeScale = p.speed / this.manifest.clips[`${sex}_walk`].speed;
      } else ch.play('idle', 0.4);
      this.sphere.center.set(p.pos.x, p.pos.y + 0.9, p.pos.z);
      if (this.frustum.intersectsSphere(this.sphere)) ch.update(dt);
    }
  }

  private makeSlot(model: number): Slot {
    const ch = this.templates[model].instantiate();
    ch.play('idle', 0);
    ch.mixer.setTime(Math.random() * 5); // don't breathe in sync
    this.scene.add(ch.root);
    const s: Slot = { ch, ped: -1, model };
    this.slots.push(s);
    return s;
  }
}

/** Load the player character and the pedestrian avatars (desktop: 1024 px, phones: low-poly 512 px). */
export async function loadRocketboxCast(scene: THREE.Scene, maxAniso: number) {
  const manifest = await loadManifest();
  const playerInfo = manifest.avatars.find((a) => a.player)!;
  const pedVariant = quality.tier === 'high' ? 'full' : 'lod';
  const [player, ...peds] = await Promise.all([
    loadCharacter(playerInfo, quality.tier === 'high' ? 'full' : '512', maxAniso),
    ...manifest.avatars.filter((a) => !a.player).map((a) => loadCharacter(a, pedVariant, maxAniso)),
  ]);
  return { manifest, player, crowd: new RocketboxCrowd(scene, peds, manifest, quality.animatedPeds) };
}
