import * as THREE from 'three';
import { allBlocks, mulberry32, BLOCK, SIDEWALK, CURB_H, type BlockRect } from '../world/layout';
import { CAR } from '../car/carModel';
import { quality } from '../core/config';
import type { PedView } from './animatedPeds';

const SHIRTS = [0x2b2d33, 0x6b7a8f, 0xd9d4c7, 0x7a2e2e, 0x3d4f3a, 0x1f2a44, 0xb8a58a, 0x55565a, 0x8c5a3c, 0xe8e6e1];
const PANTS = [0x2c3e66, 0x333333, 0x6b5a45, 0x1f2a3a, 0x8a8a8a];
const SKIN = [0xf0c8a0, 0xd9a57a, 0xa8754f, 0x7a4f32, 0xe8b48f];

interface Ped {
  block: BlockRect;
  s: number;           // distance along the sidewalk loop
  dir: 1 | -1;
  lane: number;        // lateral offset on the sidewalk
  speed: number;
  pause: number;
  phase: number;
  pos: THREE.Vector3;
  yaw: number;
  // knocked-over state
  model: number;       // which animated character model represents this ped up close
  down: number;        // seconds remaining lying down (0 = walking)
  vel: THREE.Vector3;
  tilt: number;
  spin: number;
  shirt: THREE.Color; pants: THREE.Color; skin: THREE.Color; // written with the instance (only visible ones get a slot)
}

/** A vehicle the pedestrians can be hit by. */
export interface Hitter { position: THREE.Vector3; forward: THREE.Vector3; velocity: THREE.Vector3 }

const _root = new THREE.Matrix4();
const _part = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);
const _d = new THREE.Vector3();
const _fr = new THREE.Frustum();
const _vp = new THREE.Matrix4();
const _sph = new THREE.Sphere(new THREE.Vector3(), 1.2);
const DRAW_FAR = 140;   // m: beyond this a figure is a few pixels (and in the fog on phones): not drawn
const SHADOW_NEAR = 15; // m: drawn even out of view (the sun shadow can fall into it)

const LOOP = (BLOCK - SIDEWALK) * 4;          // loop length around a block
const SIDE = BLOCK - SIDEWALK;

/** Pedestrians walking loops around block sidewalks; instanced (4 draw calls); can be knocked over by the player's car. */
export class Pedestrians {
  private peds: Ped[] = [];
  private torso: THREE.InstancedMesh;
  private head: THREE.InstancedMesh;
  private legs: THREE.InstancedMesh;
  private arms: THREE.InstancedMesh;
  private rnd = mulberry32(4242);
  onHit: (() => void) | null = null;
  /** pedestrians currently drawn by the animated pool (hidden here) */
  hidden: Set<number> = new Set();
  private views: PedView[] = [];
  /** the camera: only pedestrians in view and in range are drawn */
  view: THREE.Camera | null = null;

  constructor(scene: THREE.Scene) {
    const COUNT = quality.pedCount;
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.8 });
    this.torso = new THREE.InstancedMesh(new THREE.BoxGeometry(0.46, 0.6, 0.26), mat, COUNT);
    this.head = new THREE.InstancedMesh(new THREE.BoxGeometry(0.24, 0.26, 0.24), mat, COUNT);
    this.legs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.18, 0.88, 0.18).translate(0, -0.44, 0), mat, COUNT * 2);
    this.arms = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 0.6, 0.12).translate(0, -0.3, 0), mat, COUNT * 2);
    for (const m of [this.torso, this.head, this.legs, this.arms]) {
      m.castShadow = true;
      m.frustumCulled = false;
      scene.add(m);
    }
    const blocks = allBlocks();
    const c = new THREE.Color();
    for (let i = 0; i < COUNT; i++) {
      const block = blocks[Math.floor(this.rnd() * blocks.length)];
      const ped: Ped = {
        block, s: this.rnd() * LOOP, dir: this.rnd() < 0.5 ? 1 : -1, lane: (this.rnd() - 0.5) * 1.6,
        speed: 1.1 + this.rnd() * 0.5, pause: 0, phase: this.rnd() * 10, pos: new THREE.Vector3(), yaw: 0, model: i,
        down: 0, vel: new THREE.Vector3(), tilt: 0, spin: 0,
        // same random draws, in the same order, as before: the crowd looks as it did
        shirt: new THREE.Color(SHIRTS[Math.floor(this.rnd() * SHIRTS.length)]),
        pants: new THREE.Color(PANTS[Math.floor(this.rnd() * PANTS.length)]),
        skin: new THREE.Color(),
      };
      ped.skin.set(SKIN[Math.floor(this.rnd() * SKIN.length)]);
      this.peds.push(ped);
      this.placeOnPath(ped);
    }
    // the colour buffers exist from the start (setColorAt creates them)
    if (COUNT) for (const m of [this.torso, this.head, this.legs, this.arms]) m.setColorAt(0, c);
  }

  /** Position on the loop; corners are just sharp turns. */
  private placeOnPath(p: Ped): void {
    const inset = SIDEWALK / 2 + p.lane * 0.5;
    const x0 = p.block.x0 + inset, z0 = p.block.z0 + inset;
    const side = SIDE - (inset - SIDEWALK / 2) * 2;
    const s = ((p.s % LOOP) + LOOP) % LOOP;
    const k = Math.floor(s / SIDE), f = (s - k * SIDE) / SIDE;
    let x = 0, z = 0, dx = 0, dz = 0;
    if (k === 0) { x = x0 + f * side; z = z0; dx = 1; }
    else if (k === 1) { x = x0 + side; z = z0 + f * side; dz = 1; }
    else if (k === 2) { x = x0 + side - f * side; z = z0 + side; dx = -1; }
    else { x = x0; z = z0 + side - f * side; dz = -1; }
    p.pos.set(x, CURB_H, z);
    const targetYaw = Math.atan2(dx * p.dir, dz * p.dir);
    let d = targetYaw - p.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    p.yaw += d * 0.25;
  }

  update(dt: number, hitters: Hitter[], playerPos: THREE.Vector3 | null): void {
    for (const p of this.peds) {
      if (p.down > 0) { this.updateDown(p, dt); continue; }

      // vehicle impact check (in the car's local frame)
      for (const h of hitters) {
        const sp = h.velocity.length();
        if (sp < 3.5) continue;
        _d.subVectors(p.pos, h.position);
        if (Math.abs(_d.y) > 2.5) continue;
        const lon = _d.x * h.forward.x + _d.z * h.forward.z;
        const lat = Math.abs(_d.x * h.forward.z - _d.z * h.forward.x);
        if (Math.abs(lon) < CAR.halfLength + 0.35 && lat < CAR.halfWidth + 0.35) {
          p.down = 5;
          p.vel.copy(h.velocity).multiplyScalar(0.9).add(_d.set(0, 3 + sp * 0.15, 0));
          p.vel.x += (Math.random() - 0.5) * 3; p.vel.z += (Math.random() - 0.5) * 3;
          p.spin = (Math.random() - 0.5) * 12;
          p.tilt = 0;
          this.onHit?.();
          break;
        }
      }
      if (p.down > 0) continue;

      // stroll; occasionally stop; make way for the player
      if (p.pause > 0) p.pause -= dt;
      else if (this.rnd() < dt * 0.04) p.pause = 1 + this.rnd() * 3;
      let v = p.pause > 0 ? 0 : p.speed;
      if (playerPos && p.pos.distanceToSquared(playerPos) < 1.2) v *= 0.2;
      p.s += v * p.dir * dt;
      p.phase += dt * v * 3.2;
      this.placeOnPath(p);
    }
  }

  private updateDown(p: Ped, dt: number): void {
    p.down -= dt;
    if (p.vel.lengthSq() > 0) {
      p.vel.y -= 20 * dt;
      p.pos.addScaledVector(p.vel, dt);
      p.yaw += p.spin * dt;
      if (p.pos.y <= 0.16 && p.vel.y < 0) { p.pos.y = 0.16; p.vel.set(0, 0, 0); p.spin = 0; }
    }
    p.tilt = Math.min(p.tilt + dt * 6, Math.PI / 2);
    if (p.down <= 0) {
      // get up and go back to the sidewalk loop
      p.tilt = 0;
      p.pause = 1;
      this.placeOnPath(p);
    }
  }

  /** Lightweight per-ped view for the animated pool. */
  getViews(): PedView[] {
    this.peds.forEach((p, i) => {
      const v = this.views[i] ?? (this.views[i] = { pos: p.pos, yaw: 0, speed: 0, model: p.model, down: false, tilt: 0, airborne: false });
      v.yaw = p.yaw; v.down = p.down > 0; v.speed = p.down > 0 || p.pause > 0 ? 0 : p.speed;
      v.tilt = p.tilt; v.airborne = p.vel.lengthSq() > 0;
    });
    return this.views;
  }

  /** Write the instanced figures: only those in view (or close, for their shadows) and in range get a slot. */
  sync(): void {
    const cam = this.view;
    if (cam) { _vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); _fr.setFromProjectionMatrix(_vp); }
    let n = 0;
    this.peds.forEach((p, i) => {
      if (this.hidden.has(i)) return; // drawn by the animated pool
      if (cam) {
        const d2 = p.pos.distanceToSquared(cam.position);
        if (d2 > DRAW_FAR * DRAW_FAR) return;
        _sph.center.set(p.pos.x, p.pos.y + 0.9, p.pos.z);
        if (d2 > SHADOW_NEAR * SHADOW_NEAR && !_fr.intersectsSphere(_sph)) return;
      }
      const j = n++;
      _q.setFromEuler(_e.set(-p.tilt, p.yaw, 0, 'YXZ'));
      _root.compose(p.pos, _q, _s);
      const walking = p.down <= 0 && p.pause <= 0;
      const swing = walking ? Math.sin(p.phase) * 0.6 : 0;
      const set = (mesh: THREE.InstancedMesh, idx: number, x: number, y: number, z: number, rx: number, color: THREE.Color) => {
        _q.setFromEuler(_e.set(rx, 0, 0));
        _part.compose(_p.set(x, y, z), _q, _s).premultiply(_root);
        mesh.setMatrixAt(idx, _part);
        mesh.setColorAt(idx, color);
      };
      set(this.torso, j, 0, 1.2, 0, 0, p.shirt);
      set(this.head, j, 0, 1.65, 0, 0, p.skin);
      set(this.legs, j * 2, 0.12, 0.9, 0, swing, p.pants);
      set(this.legs, j * 2 + 1, -0.12, 0.9, 0, -swing, p.pants);
      set(this.arms, j * 2, 0.3, 1.48, 0, -swing * 0.8, p.shirt);
      set(this.arms, j * 2 + 1, -0.3, 1.48, 0, swing * 0.8, p.shirt);
    });
    this.torso.count = this.head.count = n;
    this.legs.count = this.arms.count = n * 2;
    for (const m of [this.torso, this.head, this.legs, this.arms]) {
      m.instanceMatrix.needsUpdate = true;
      m.visible = n > 0;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }
}
