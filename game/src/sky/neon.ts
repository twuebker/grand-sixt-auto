import * as THREE from 'three';
import { quality } from '../core/config';
import type { CitySpots } from '../world/city';
import type { InstanceCuller } from '../world/instanceCuller';
import { mulberry32, CURB_H } from '../world/layout';
import { radialTexture, glowMaterial, instanced, type Instance } from './glow';

/**
 * The city's neon, faked so it costs almost nothing on a phone (no light sources):
 *  - neon tubes on the shop fronts, roof lines and sign blades (one instanced, unlit mesh, 1 draw call);
 *  - soft additive glows: halos on the walls behind the tubes and pools of neon colour on the pavement (one instanced
 *    mesh, 1 draw call);
 *  - the driven car's headlight beam on the road (1 draw call, only at night).
 * By day the tubes stay as dim coloured glass and the glows are not drawn. The street lamps: streetLights.ts.
 */
const PALETTE = [0xff2a8a, 0xff2a8a, 0x1ee8ff, 0x1ee8ff, 0xa040ff, 0xff8a1e, 0xff2040, 0x50ff8a];
const TUBE_HDR = 2.4; // over 1: blooms on High, saturated and bright on Low
const SIGN_Y = 4.0; // the shop signs' height over the pavement
const UP = new THREE.Vector3(0, 1, 0);

/** A cone of light, the car at the bottom edge (v = 0), fading out ahead. */
function beamTexture(): THREE.CanvasTexture {
  const w = 64, h = 128, cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d')!;
  const img = g.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = 1 - y / (h - 1), u = Math.abs(x / (w - 1) * 2 - 1);
    const half = 0.22 + 0.78 * v;
    const side = 1 - THREE.MathUtils.smoothstep(u, half * 0.4, half);
    const a = side * Math.pow(1 - v, 0.9) * THREE.MathUtils.smoothstep(v, 0, 0.15);
    const i = (y * w + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.round(a * 255);
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class CityNeon {
  private readonly tubeMat: THREE.MeshBasicMaterial;
  private readonly glowMat: THREE.MeshBasicMaterial;
  private readonly beam: THREE.Mesh;

  constructor(scene: THREE.Scene, spots: CitySpots, culler: InstanceCuller) {
    const rnd = mulberry32(777);
    const pick = () => new THREE.Color(PALETTE[Math.floor(rnd() * PALETTE.length)]);
    const tubes: Instance[] = [];
    const glows: Instance[] = [];
    const q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ');
    // a tube along a wall facing (nx, nz): `len` along the wall, `hgt` up, `t` thick
    const tube = (x: number, y: number, z: number, nx: number, nz: number, len: number, hgt: number, t: number, col: THREE.Color) => {
      q.setFromAxisAngle(UP, Math.atan2(nx, nz));
      tubes.push({ m: new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(len, hgt, t)), c: col.clone().multiplyScalar(TUBE_HDR) });
    };
    // a glow quad facing (nx, nz) (a wall halo) or lying flat (a pool), w along the wall, h up the wall / away from it
    const glow = (x: number, y: number, z: number, nx: number, nz: number, w: number, h: number, flat: boolean, col: THREE.Color, k: number) => {
      e.set(flat ? -Math.PI / 2 : 0, Math.atan2(nx, nz), 0);
      glows.push({ m: new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q.setFromEuler(e), new THREE.Vector3(w, h, 1)), c: col.clone().multiplyScalar(k) });
    };

    for (const f of spots.fronts) {
      if (f.w < 4) continue;
      const tx = -f.nz, tz = f.nx; // along the wall
      const at = (along: number, out: number) => [f.x + tx * along + f.nx * out, f.z + tz * along + f.nz * out] as const;
      const T = 0.13, ground = CURB_H;
      // shop front: a long tube over the windows, its halo on the wall and its colour on the pavement
      if (f.h < 60 && rnd() < 0.62) {
        const len = f.w * (0.35 + rnd() * 0.4), off = (rnd() - 0.5) * (f.w - len);
        const col = pick();
        const [x, z] = at(off, 0.25);
        tube(x, ground + SIGN_Y, z, f.nx, f.nz, len, T, T, col);
        if (rnd() < 0.35) tube(x, ground + SIGN_Y - 0.35, z, f.nx, f.nz, len * 0.8, T * 0.8, T * 0.8, pick());
        const [hx, hz] = at(off, 0.3);
        glow(hx, ground + SIGN_Y - 0.1, hz, f.nx, f.nz, len + 2.5, 3.2, false, col, 0.55);
        const [px, pz] = at(off, 2.3);
        glow(px, CURB_H + 0.03, pz, f.nx, f.nz, len + 4, 5.5, true, col, 0.45);
      }
      // a vertical sign blade
      if (f.h > 9 && rnd() < 0.28) {
        const along = (rnd() < 0.5 ? -1 : 1) * (f.w / 2 - 1.2), col = pick(), hgt = Math.min(3 + rnd() * 3, f.h - 7), y0 = ground + 5 + rnd() * 1.5;
        const [x, z] = at(along, 0.3);
        tube(x, y0 + hgt / 2, z, f.nx, f.nz, 0.22, hgt, T, col);
        const [hx, hz] = at(along, 0.34);
        glow(hx, y0 + hgt / 2, hz, f.nx, f.nz, 2.6, hgt + 2.5, false, col, 0.5);
      }
      // the roof line, on a flat roof edge only (most towers, some lower buildings), on towers sometimes a strip down
      // one corner
      const tall = f.h > 22;
      if (f.top !== undefined && rnd() < (tall ? 0.6 : 0.18)) {
        const col = pick(), top = ground + f.top - 0.35;
        const [x, z] = at(0, 0.12);
        tube(x, top, z, f.nx, f.nz, f.w, T * 1.5, T * 1.5, col);
        const [hx, hz] = at(0, 0.18);
        glow(hx, top - 0.25, hz, f.nx, f.nz, f.w + 3, 3, false, col, 0.4);
        if (tall && rnd() < 0.35) {
          const [vx, vz] = at(f.w / 2 - 0.1, 0.12);
          tube(vx, ground + (f.top + 5) / 2, vz, f.nx, f.nz, T * 1.5, f.top - 5.5, T * 1.5, col);
        }
      }
    }
    const far = quality.fogFar + 20;
    this.tubeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const tubeMesh = instanced(new THREE.BoxGeometry(1, 1, 1), this.tubeMat, tubes);
    tubeMesh.name = 'NeonTubes';
    scene.add(tubeMesh);
    culler.register(tubeMesh, far);
    const radial = radialTexture();
    this.glowMat = glowMaterial(radial, 'neon-glow');
    const glowMesh = instanced(new THREE.PlaneGeometry(1, 1), this.glowMat, glows);
    glowMesh.name = 'NeonGlows';
    glowMesh.renderOrder = 3;
    scene.add(glowMesh);
    culler.register(glowMesh, far * 0.8);

    this.beam = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), glowMaterial(beamTexture(), 'headlight-beam'));
    this.beam.name = 'HeadlightBeam';
    this.beam.renderOrder = 3;
    this.beam.visible = false;
    scene.add(this.beam);
  }

  /** `night` 0..1 (DayNight.night); `car`: the driven car with its lights on, or null */
  update(night: number, car: { position: THREE.Vector3; forward: THREE.Vector3 } | null): void {
    this.tubeMat.color.setScalar(0.12 + 0.88 * night);
    this.glowMat.color.setScalar(night);
    this.glowMat.visible = night > 0.02;
    this.beam.visible = !!car && night > 0.3;
    if (car && this.beam.visible) {
      const f = car.forward, len = 26;
      const yaw = Math.atan2(f.x, f.z);
      this.beam.position.set(car.position.x + f.x * (len / 2 + 1.2), CURB_H + 0.04, car.position.z + f.z * (len / 2 + 1.2));
      this.beam.rotation.set(0, yaw + Math.PI, 0);
      this.beam.scale.set(11, 1, len);
      (this.beam.material as THREE.MeshBasicMaterial).color.setRGB(1, 0.86, 0.62).multiplyScalar(0.7 * night);
    }
  }
}
