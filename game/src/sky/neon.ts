import * as THREE from 'three';
import { quality } from '../core/config';
import type { CitySpots } from '../world/city';
import type { InstanceCuller } from '../world/instanceCuller';
import { blockRect, mulberry32, HALF, PITCH, SIDEWALK, CURB_H } from '../world/layout';

/**
 * The city's night lights, faked so they cost almost nothing on a phone (no light sources):
 *  - neon tubes on the shop fronts, roof lines and sign blades (one instanced, unlit mesh, 1 draw call);
 *  - soft additive glows: halos on the walls behind the tubes, pools of neon colour on the sidewalks and of sodium
 *    orange under the street lamps (one instanced mesh, 1 draw call);
 *  - the driven car's headlight beam on the road (1 draw call, only at night).
 * By day the tubes stay as dim coloured glass and the glows are not drawn.
 */
const PALETTE = [0xff2a8a, 0xff2a8a, 0x1ee8ff, 0x1ee8ff, 0xa040ff, 0xff8a1e, 0xff2040, 0x50ff8a];
const SODIUM = 0xff9440;
const TUBE_HDR = 2.4; // over 1: blooms on High, saturated and bright on Low

function radialTexture(): THREE.CanvasTexture {
  const s = 64, cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const g = cv.getContext('2d')!;
  const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.45)');
  grad.addColorStop(0.7, 'rgba(255,255,255,0.12)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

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

/** Additive glow: black adds nothing. Fog fades it to nothing (instead of to the fog colour, which would add up). */
function glowMaterial(map: THREE.Texture): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({
    map, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  });
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <fog_fragment>', `#ifdef USE_FOG
      gl_FragColor.rgb *= 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
    #endif`);
  };
  m.customProgramCacheKey = () => 'neon-glow-v1';
  return m;
}

interface Wall { cx: number; cz: number; nx: number; nz: number; w: number; alongX: boolean }

export class CityNeon {
  private readonly tubeMat: THREE.MeshBasicMaterial;
  private readonly glowMat: THREE.MeshBasicMaterial;
  private readonly beam: THREE.Mesh;

  constructor(scene: THREE.Scene, spots: CitySpots, culler: InstanceCuller) {
    const rnd = mulberry32(777);
    const pick = () => new THREE.Color(PALETTE[Math.floor(rnd() * PALETTE.length)]);
    const tubes: { m: THREE.Matrix4; c: THREE.Color }[] = [];
    const glows: { m: THREE.Matrix4; c: THREE.Color }[] = [];
    const q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ');
    const tube = (x: number, y: number, z: number, sx: number, sy: number, sz: number, col: THREE.Color) =>
      tubes.push({ m: new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q.identity(), new THREE.Vector3(sx, sy, sz)), c: col.clone().multiplyScalar(TUBE_HDR) });
    // a glow quad facing (nx, nz) (a wall halo) or lying flat (a pool), w along the wall, h up the wall / away from it
    const glow = (x: number, y: number, z: number, nx: number, nz: number, w: number, h: number, flat: boolean, col: THREE.Color, k: number) => {
      e.set(flat ? -Math.PI / 2 : 0, Math.atan2(nx, nz), 0);
      glows.push({ m: new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q.setFromEuler(e), new THREE.Vector3(w, h, 1)), c: col.clone().multiplyScalar(k) });
    };

    for (const b of spots.buildings) {
      const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
      const r = blockRect(Math.floor((cx + HALF) / PITCH), Math.floor((cz + HALF) / PITCH));
      const near = SIDEWALK + 1.2;
      const walls: Wall[] = [];
      if (b.x0 - r.x0 < near) walls.push({ cx: b.x0, cz, nx: -1, nz: 0, w: b.z1 - b.z0, alongX: false });
      if (r.x1 - b.x1 < near) walls.push({ cx: b.x1, cz, nx: 1, nz: 0, w: b.z1 - b.z0, alongX: false });
      if (b.z0 - r.z0 < near) walls.push({ cx, cz: b.z0, nx: 0, nz: -1, w: b.x1 - b.x0, alongX: true });
      if (r.z1 - b.z1 < near) walls.push({ cx, cz: b.z1, nx: 0, nz: 1, w: b.x1 - b.x0, alongX: true });
      const tall = b.h > 22;
      const roofCol = pick();
      for (const wl of walls) {
        const tx = wl.alongX ? 1 : 0, tz = wl.alongX ? 0 : 1;
        const at = (along: number, out: number) => [wl.cx + tx * along + wl.nx * out, wl.cz + tz * along + wl.nz * out] as const;
        const T = 0.13;
        // shop front: a long tube over the windows, its halo on the wall and its colour on the sidewalk
        if (rnd() < 0.62) {
          const len = wl.w * (0.35 + rnd() * 0.4), off = (rnd() - 0.5) * (wl.w - len);
          const col = pick();
          const [x, z] = at(off, 0.12);
          tube(x, 4.0, z, tx ? len : T, T, tz ? len : T, col);
          if (rnd() < 0.35) { const c2 = pick(); tube(x, 3.65, z, tx ? len * 0.8 : T, T * 0.8, tz ? len * 0.8 : T, c2); }
          const [hx, hz] = at(off, 0.16);
          glow(hx, 3.9, hz, wl.nx, wl.nz, len + 2.5, 3.2, false, col, 0.55);
          const [px, pz] = at(off, 2.3);
          glow(px, CURB_H + 0.03, pz, wl.nx, wl.nz, len + 4, 5.5, true, col, 0.45);
        }
        // a vertical sign blade
        if (rnd() < 0.28) {
          const along = (rnd() < 0.5 ? -1 : 1) * (wl.w / 2 - 1.2), col = pick(), hgt = 3 + rnd() * 3, y0 = 5 + rnd() * 2;
          const [x, z] = at(along, 0.14);
          tube(x, y0 + hgt / 2, z, tx ? 0.22 : T, hgt, tz ? 0.22 : T, col);
          const [hx, hz] = at(along, 0.18);
          glow(hx, y0 + hgt / 2, hz, wl.nx, wl.nz, 2.6, hgt + 2.5, false, col, 0.5);
        }
        // towers: the roof line, sometimes a corner strip all the way down
        if (tall && rnd() < 0.6) {
          const [x, z] = at(0, 0.1);
          tube(x, b.h - 0.35, z, tx ? wl.w : T * 1.5, T * 1.5, tz ? wl.w : T * 1.5, roofCol);
          const [hx, hz] = at(0, 0.16);
          glow(hx, b.h - 0.6, hz, wl.nx, wl.nz, wl.w + 3, 3, false, roofCol, 0.4);
          if (rnd() < 0.35) {
            const [vx, vz] = at(wl.w / 2 - 0.1, 0.1);
            tube(vx, (b.h + 5) / 2, vz, T * 1.5, b.h - 5.5, T * 1.5, roofCol);
          }
        }
      }
    }
    for (const p of spots.lamps) glow(p.x, CURB_H + 0.02, p.z, 0, 1, 12, 12, true, new THREE.Color(SODIUM), 0.5);

    const far = quality.fogFar + 20;
    this.tubeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const tubeMesh = instanced(new THREE.BoxGeometry(1, 1, 1), this.tubeMat, tubes);
    tubeMesh.name = 'NeonTubes';
    scene.add(tubeMesh);
    culler.register(tubeMesh, far);
    const radial = radialTexture();
    this.glowMat = glowMaterial(radial);
    const glowMesh = instanced(new THREE.PlaneGeometry(1, 1), this.glowMat, glows);
    glowMesh.name = 'NeonGlows';
    glowMesh.renderOrder = 3;
    scene.add(glowMesh);
    culler.register(glowMesh, far * 0.8);

    this.beam = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), glowMaterial(beamTexture()));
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

function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, items: { m: THREE.Matrix4; c: THREE.Color }[]): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(items.length, 1));
  items.forEach((it, i) => { mesh.setMatrixAt(i, it.m); mesh.setColorAt(i, it.c); });
  mesh.count = items.length;
  mesh.computeBoundingSphere();
  return mesh;
}
