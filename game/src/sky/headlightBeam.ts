import * as THREE from 'three';
import { glowMaterial } from './glow';

/**
 * A cone of light, the car at the bottom edge (v = 0), fading out ahead. No hard edge anywhere: across the beam the
 * light falls off like a bell (no rim), along it it builds up over the first metres and dies away slowly, and the
 * texture is linear (not sRGB), so the faint tails stay faint rather than cut off.
 */
function beamTexture(): THREE.CanvasTexture {
  const w = 64, h = 128, cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d')!;
  const img = g.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = 1 - y / (h - 1), u = Math.abs(x / (w - 1) * 2 - 1);
    const half = 0.12 + 0.6 * v; // the beam widens ahead; the bell is about this wide (of the half-width)
    const side = Math.exp(-((u / half) ** 2) * 1.6);
    const along = THREE.MathUtils.smoothstep(v, 0, 0.22) * Math.pow(1 - v, 3); // long tail: in perspective the far end is squeezed
    const rim = THREE.MathUtils.smoothstep(1 - u, 0, 0.2); // exactly 0 at the quad's sides
    const a = 2 * side * along * rim;
    const i = (y * w + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.round(Math.min(a, 1) * 255);
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(cv);
}

/**
 * The driven car's headlight beam on the road at night (1 draw call): a glow lying on the ground under the car,
 * tilted with the car (up and down hills, onto a viaduct), on every route. It was the city's (neon.ts); off the city
 * the road isn't at kerb height, so the ground under the car comes from a ray down (`ground`, main.ts).
 */
export class HeadlightBeam {
  private readonly mesh: THREE.Mesh;
  constructor(scene: THREE.Scene) {
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), glowMaterial(beamTexture(), 'headlight-beam'));
    this.mesh.name = 'HeadlightBeam';
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** `night` 0..1; `car`: the driven car with its lights on (position, forward with its pitch, the ground's height
   *  under it), or null */
  update(night: number, car: { position: THREE.Vector3; forward: THREE.Vector3; groundY: number } | null): void {
    this.mesh.visible = !!car && night > 0.3;
    if (!car || !this.mesh.visible) return;
    const f = car.forward, len = 40, flat = Math.hypot(f.x, f.z) || 1;
    const yaw = Math.atan2(f.x, f.z), pitch = Math.asin(THREE.MathUtils.clamp(f.y, -1, 1)), ahead = len / 2 + 0.6;
    this.mesh.position.set(car.position.x + (f.x / flat) * ahead * Math.cos(pitch), car.groundY + 0.06 + Math.sin(pitch) * ahead, car.position.z + (f.z / flat) * ahead * Math.cos(pitch));
    this.mesh.rotation.set(pitch, yaw + Math.PI, 0, 'YXZ');
    this.mesh.scale.set(14, 1, len);
    (this.mesh.material as THREE.MeshBasicMaterial).color.setRGB(1, 0.86, 0.62).multiplyScalar(0.42 * night);
  }
}
