import * as THREE from 'three';
import type { EffectComposer } from 'postprocessing';
import type { N8AOPostPass } from 'n8ao';
import { quality } from './config';

/**
 * Post-processing chain per tier:
 *   low    → no composer, renderer does ACES tone mapping directly (cheapest)
 *   medium → FXAA + AgX tone map + light grading + vignette (1 extra fullscreen pass)
 *   high   → N8AO + bloom (emissive lights) + SMAA + AgX + grading + vignette
 * postprocessing (and n8ao, only with AO on) are loaded on demand, so Low never downloads them; until the
 * chain is ready the renderer draws directly with ACES tone mapping.
 */
export class PostFX {
  private composer: EffectComposer | null = null;
  private ao: N8AOPostPass | null = null;

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private camera: THREE.PerspectiveCamera) {
    this.build();
  }

  private generation = 0;

  build(): void {
    const gen = ++this.generation;
    this.composer?.dispose();
    this.composer = null;
    this.ao = null;
    const r = this.renderer;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.95;
    if (quality.postfx === 'none') return;
    const wantAO = quality.ao;
    Promise.all([import('postprocessing'), wantAO ? import('n8ao') : Promise.resolve(null)]).then(([pp, n8]) => {
      if (gen === this.generation) this.assemble(pp, n8, wantAO);
    }).catch((e) => console.warn('post-processing unavailable, rendering without it', e));
  }

  private assemble(pp: typeof import('postprocessing'), n8: typeof import('n8ao') | null, wantAO: boolean): void {
    const {
      EffectComposer, RenderPass, EffectPass, SMAAEffect, FXAAEffect, BloomEffect, ToneMappingEffect, ToneMappingMode,
      VignetteEffect, BrightnessContrastEffect, HueSaturationEffect, SMAAPreset,
    } = pp;
    const r = this.renderer;
    r.toneMapping = THREE.NoToneMapping;
    const composer = new EffectComposer(r, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
    composer.addPass(new RenderPass(this.scene, this.camera));
    const size = r.getSize(new THREE.Vector2());
    if (wantAO && n8) {
      this.ao = new n8.N8AOPostPass(this.scene, this.camera, size.x, size.y);
      this.ao.configuration.aoRadius = 2.5;
      this.ao.configuration.distanceFalloff = 1.0;
      this.ao.configuration.intensity = 2.2;
      this.ao.configuration.halfRes = true;
      this.ao.configuration.gammaCorrection = false;
      this.ao.setQualityMode('Low');
      composer.addPass(this.ao as unknown as InstanceType<typeof RenderPass>);
    }
    const effects = [];
    if (quality.bloom) effects.push(new BloomEffect({ luminanceThreshold: 1.0, luminanceSmoothing: 0.2, intensity: 0.55, mipmapBlur: true, radius: 0.6 }));
    effects.push(new ToneMappingEffect({ mode: ToneMappingMode.AGX }));
    effects.push(new BrightnessContrastEffect({ brightness: 0.0, contrast: 0.07 }));
    effects.push(new HueSaturationEffect({ saturation: 0.12 }));
    effects.push(new VignetteEffect({ offset: 0.3, darkness: 0.45 }));
    composer.addPass(new EffectPass(this.camera, ...effects));
    // anti-aliasing after tone mapping (works on LDR)
    composer.addPass(new EffectPass(this.camera, quality.postfx === 'full' ? new SMAAEffect({ preset: SMAAPreset.MEDIUM }) : new FXAAEffect()));
    composer.setSize(size.x, size.y);
    this.composer = composer;
  }

  setSize(w: number, h: number): void {
    this.composer?.setSize(w, h);
    this.ao?.setSize(w, h);
  }

  render(dt: number): void {
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }
}
