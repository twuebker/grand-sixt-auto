import * as THREE from 'three';
import { quality } from '../core/config';
import type { Assets } from '../core/assets';

/**
 * Image-based sky + lighting from the Poly Haven HDRI (pre-baked to an LDR equirect + sun direction
 * at build time, see tools/README): background, PMREM environment, matching sun + fog.
 */
export class Environment {
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly fog: THREE.Fog;
  private readonly sunOffset: THREE.Vector3;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer, assets: Assets) {
    scene.background = assets.sky;
    scene.backgroundIntensity = 1.0;
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromEquirectangular(assets.sky).texture;
    scene.environmentIntensity = quality.envIntensity;
    pmrem.dispose();

    // fog matched to the HDRI horizon, slightly hazier
    const fogCol = assets.sun.horizon.clone().lerp(new THREE.Color(0.85, 0.86, 0.88), 0.25);
    this.fog = new THREE.Fog(fogCol, quality.fogNear, quality.fogFar);
    scene.fog = this.fog;

    this.hemi = new THREE.HemisphereLight(assets.sun.zenith.clone().multiplyScalar(1.1), 0x4a4540, 0.35);
    scene.add(this.hemi);

    this.sunOffset = assets.sun.dir.clone().multiplyScalar(120);
    this.sun = new THREE.DirectionalLight(0xfff0dd, 3.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
    this.applyShadowRange();
    this.sun.shadow.bias = -0.0003;
    this.sun.shadow.normalBias = 0.035;
    this.sun.shadow.radius = 3;
    scene.add(this.sun, this.sun.target);
  }

  /** Move the sun (or the moon) to shine from `dir` (towards the light, normalised). Used by the time of day (sky/). */
  setSunDirection(dir: THREE.Vector3): void {
    this.sunOffset.copy(dir).normalize().multiplyScalar(120);
  }

  applyShadowRange(): void {
    const r = quality.shadowRange, cam = this.sun.shadow.camera;
    cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r; cam.near = 10; cam.far = 320;
    cam.updateProjectionMatrix();
  }

  /** Keep the single shadow cascade centred ahead of the action, snapped to texels to avoid shimmer. */
  follow(target: THREE.Vector3): void {
    const texel = (quality.shadowRange * 2) / quality.shadowMapSize;
    const x = Math.round(target.x / texel) * texel;
    const z = Math.round(target.z / texel) * texel;
    this.sun.target.position.set(x, 0, z);
    this.sun.position.set(x + this.sunOffset.x, this.sunOffset.y, z + this.sunOffset.z);
  }
}
