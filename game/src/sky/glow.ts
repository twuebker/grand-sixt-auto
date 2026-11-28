import * as THREE from 'three';

/** Shared pieces of the night lights (neon.ts, streetLights.ts): soft additive glows that cost no light sources. */

/** A soft round spot: white in the middle, fading to nothing at the edge. `falloff` > 1: a tighter core and a long,
 *  faint tail; < 1: a broader one. */
export function radialTexture(falloff = 1): THREE.CanvasTexture {
  const s = 64, cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const g = cv.getContext('2d')!;
  const img = g.createImageData(s, s);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const r = Math.min(Math.hypot((x + 0.5) / s * 2 - 1, (y + 0.5) / s * 2 - 1), 1);
    // bright core, long soft tail, exactly 0 at the rim (no visible edge)
    const a = Math.pow(1 - r, 1.3 * falloff) * (0.4 + 0.6 * Math.exp(-r * r * 4 / falloff));
    const i = (y * s + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.round(a * 255);
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** An additive material whose light fades out in the fog (instead of adding the fog colour, which would add up). */
export function fogFaded<T extends THREE.Material>(m: T, key: string): T {
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <fog_fragment>', `#ifdef USE_FOG
      gl_FragColor.rgb *= 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
    #endif`);
  };
  m.customProgramCacheKey = () => `${key}-v2`;
  return m;
}

/** Additive glow quads: black adds nothing, so a glow is just its colour times its texture. */
export function glowMaterial(map: THREE.Texture, key = 'glow'): THREE.MeshBasicMaterial {
  return fogFaded(new THREE.MeshBasicMaterial({
    map, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  }), key);
}

export interface Instance { m: THREE.Matrix4; c: THREE.Color }

export function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, items: Instance[]): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(items.length, 1));
  items.forEach((it, i) => { mesh.setMatrixAt(i, it.m); mesh.setColorAt(i, it.c); });
  mesh.count = items.length;
  mesh.computeBoundingSphere();
  return mesh;
}
