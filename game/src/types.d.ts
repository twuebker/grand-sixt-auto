declare module 'n8ao' {
  import type { Camera, Scene } from 'three';
  export class N8AOPostPass {
    constructor(scene: Scene, camera: Camera, width?: number, height?: number);
    configuration: { aoRadius: number; distanceFalloff: number; intensity: number; halfRes: boolean; aoSamples: number; denoiseSamples: number; denoiseRadius: number; gammaCorrection: boolean; screenSpaceRadius: boolean };
    setQualityMode(mode: 'Performance' | 'Low' | 'Medium' | 'High' | 'Ultra'): void;
    setSize(w: number, h: number): void;
  }
}
