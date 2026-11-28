import * as THREE from 'three';

/**
 * Materials for the MegaKit buildings (built by tools/build-buildings.mjs). Two kinds, each one draw call per
 * building type:
 *  - `kitMaterial`: the full 3D buildings. Every vertex has a `_slot` (the kit material it came from); the slot picks
 *    a layer of one texture array (brick, trim, metal, …) plus a tint and a finish. Windows are the kit's fake
 *    interior pictures with a glassy finish.
 *  - `flatMaterial`: the baked ("GTA 3 style") buildings for phones and distance: one quad per kit piece, textured
 *    with a picture of that piece baked from the 3D version (colour + normals; alpha marks glass and empty pixels).
 */

/** How each slot looks. Order = SLOT_NAMES in tools/buildings/recipes.mjs. */
export interface SlotLook { layer: string; tint: [number, number, number]; desat?: number; rough: number; accent?: boolean; glass?: boolean }
export const SLOT_LOOK: Record<string, SlotLook> = {
  brick: { layer: 'brick', tint: [1, 1, 1], rough: 0.9 },
  brickPale: { layer: 'brick', tint: [1.75, 1.55, 1.3], desat: 0.75, rough: 0.9 },
  trim: { layer: 'trim', tint: [1, 1, 1], rough: 0.75 },
  trimDark: { layer: 'trim', tint: [0.22, 0.22, 0.23], desat: 1, rough: 0.55, accent: true },
  trimGreen: { layer: 'trim', tint: [0.2, 0.36, 0.27], desat: 1, rough: 0.55, accent: true },
  metal: { layer: 'metal', tint: [1, 1, 1], rough: 0.7 },
  concrete: { layer: 'concrete', tint: [1, 1, 1], rough: 0.9 },
  asphalt: { layer: 'asphalt', tint: [1, 1, 1], rough: 0.95 },
  slate: { layer: 'slate', tint: [1, 1, 1], rough: 0.7 },
  ornaments: { layer: 'ornaments', tint: [1, 1, 1], rough: 0.6 },
  dirt: { layer: 'dirt', tint: [1, 1, 1], rough: 1 },
  interior1: { layer: 'interior1', tint: [0.55, 0.55, 0.55], rough: 0.08, glass: true },
  interior2: { layer: 'interior2', tint: [0.55, 0.55, 0.55], rough: 0.08, glass: true },
  interiorDark: { layer: 'interiorDark', tint: [0.55, 0.55, 0.55], rough: 0.08, glass: true },
  /** door glass: dark, smooth */
  glass: { layer: 'metal', tint: [0.05, 0.055, 0.06], desat: 1, rough: 0.05, glass: true },
  /** windows without their own picture: one of the three, picked per window by position */
  interior: { layer: 'interior1', tint: [0.55, 0.55, 0.55], rough: 0.08, glass: true },
};

/** Load a vertical strip of square layers (one image, layer 0 at the top) into a texture array. */
export async function loadLayerStrip(url: string, srgb: boolean): Promise<THREE.DataArrayTexture> {
  const img = await createImageBitmap(await (await fetch(url)).blob());
  const size = img.width, layers = Math.round(img.height / size);
  const c = document.createElement('canvas');
  c.width = size; c.height = size * layers;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0);
  img.close();
  const data = new Uint8Array(g.getImageData(0, 0, size, size * layers).data.buffer);
  const t = new THREE.DataArrayTexture(data, size, size, layers);
  t.format = THREE.RGBAFormat;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

// a tangent frame from screen-space derivatives (no tangent attribute needed)
const PERTURB = /* glsl */ `
vec3 kitPerturb(vec3 eye, vec3 n, vec2 uv, vec3 mapN) {
  vec3 q0 = dFdx(eye), q1 = dFdy(eye);
  vec2 st0 = dFdx(uv), st1 = dFdy(uv);
  vec3 q1perp = cross(q1, n), q0perp = cross(n, q0);
  vec3 T = q1perp * st0.x + q0perp * st1.x;
  vec3 B = q1perp * st0.y + q0perp * st1.y;
  float det = max(dot(T, T), dot(B, B));
  float s = det == 0.0 ? 0.0 : inversesqrt(det);
  return normalize(T * (mapN.x * s) + B * (mapN.y * s) + n * mapN.z);
}`;

export interface KitTextures { color: THREE.DataArrayTexture; normal: THREE.DataArrayTexture | null; layers: string[] }

/** The full 3D buildings. `slots`: slot names in vertex order (from buildings.json). With `bake`, the material
 *  outputs flat colour (rgb) with a glass mask in alpha, or (bake = 'normal') the object-space normal: used once
 *  by the bake page to make the flat buildings' textures. */
export function kitMaterial(tex: KitTextures, slots: string[], bake: 'color' | 'normal' | null = null): THREE.MeshStandardMaterial {
  const looks = slots.map((s) => SLOT_LOOK[s]);
  const layerOf = (l: string) => Math.max(0, tex.layers.indexOf(l));
  const interiors = ['interior1', 'interior2', 'interiorDark'].map(layerOf);
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  const uniforms = {
    kitColor: { value: tex.color },
    kitNormal: { value: tex.normal },
    slotLayer: { value: looks.map((l) => layerOf(l.layer)) },
    slotTint: { value: looks.map((l) => new THREE.Vector4(...l.tint, l.desat ?? 0)) },
    slotFinish: { value: looks.map((l) => new THREE.Vector3(l.rough, l.accent ? 1 : 0, l.glass ? 1 : 0)) },
    interiorLayers: { value: new THREE.Vector3(...interiors) },
  };
  const n = slots.length;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float _slot;
        flat varying int vSlot;
        varying vec2 vKitUv;
        varying vec3 vKitPos;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vSlot = int(_slot + 0.5);
        vKitUv = uv;
        vec4 kwp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          kwp = instanceMatrix * kwp;
        #endif
        vKitPos = (modelMatrix * kwp).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        precision highp sampler2DArray;
        uniform sampler2DArray kitColor;
        ${tex.normal ? 'uniform sampler2DArray kitNormal;' : ''}
        uniform int slotLayer[${n}];
        uniform vec4 slotTint[${n}];
        uniform vec3 slotFinish[${n}];
        uniform vec3 interiorLayers;
        flat varying int vSlot;
        varying vec2 vKitUv;
        varying vec3 vKitPos;
        float kitLayer;
        vec3 kitFinish;
        ${PERTURB}`)
      .replace('#include <map_fragment>', `
        kitLayer = float(slotLayer[vSlot]);
        kitFinish = slotFinish[vSlot];
        if (kitFinish.z > 0.5 && vSlot == ${n - 1}) {
          // a window without its own picture: pick one per window from its position (1.5 m cells)
          vec2 cell = floor(vec2(vKitPos.x + vKitPos.z, vKitPos.y) / vec2(1.7, 3.0));
          float h = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
          kitLayer = h < 0.45 ? interiorLayers.x : h < 0.8 ? interiorLayers.y : interiorLayers.z;
        }
        vec4 kitTex = texture(kitColor, vec3(vKitUv, kitLayer));
        vec4 tint = slotTint[vSlot];
        kitTex.rgb = mix(kitTex.rgb, vec3(dot(kitTex.rgb, vec3(0.299, 0.587, 0.114))), tint.w) * tint.rgb;
        diffuseColor.rgb *= kitTex.rgb;`)
      .replace('#include <color_fragment>', `
        #if defined( USE_INSTANCING_COLOR ) || defined( USE_COLOR )
          if (kitFinish.y > 0.5) diffuseColor.rgb *= vColor.rgb;
        #endif`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = kitFinish.x;')
      .replace('#include <normal_fragment_maps>', tex.normal ? `
        vec3 kitN = texture(kitNormal, vec3(vKitUv, kitLayer)).xyz * 2.0 - 1.0;
        if (kitFinish.z < 0.5) normal = kitPerturb(-vViewPosition, normal, vKitUv, kitN);` : '');
    if (bake === 'color') {
      sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `
        gl_FragColor = vec4(diffuseColor.rgb, kitFinish.z > 0.5 ? 1.0 : 0.6);`);
    } else if (bake === 'normal') {
      sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `
        gl_FragColor = vec4(normalize(normal) * 0.5 + 0.5, 1.0);`); // view space = piece space for the bake camera
    }
  };
  m.customProgramCacheKey = () => `kit-${n}-${!!tex.normal}-${bake}`;
  return m;
}

/** The flat buildings: per vertex `_layer` (which baked piece). Alpha of the baked colour: < 0.3 empty (discarded),
 *  ~0.6 wall, 1 glass (smooth and reflective). */
export function flatMaterial(color: THREE.DataArrayTexture, normal: THREE.DataArrayTexture | null): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.flatColor = { value: color };
    sh.uniforms.flatNormal = { value: normal };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float _layer;
        flat varying float vLayer;
        varying vec2 vFlatUv;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vLayer = _layer;
        vFlatUv = uv;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        precision highp sampler2DArray;
        uniform sampler2DArray flatColor;
        ${normal ? 'uniform sampler2DArray flatNormal;' : ''}
        flat varying float vLayer;
        varying vec2 vFlatUv;
        float flatGlass;
        ${PERTURB}`)
      .replace('#include <map_fragment>', `
        vec4 flatTex = texture(flatColor, vec3(vFlatUv, vLayer));
        if (flatTex.a < 0.3) discard;
        flatGlass = smoothstep(0.7, 0.9, flatTex.a);
        diffuseColor.rgb *= flatTex.rgb;`)
      // the per-instance colour is the 3D version's shop-front accent: not applied to the baked pictures
      .replace('#include <color_fragment>', '')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.85, 0.1, flatGlass);')
      .replace('#include <normal_fragment_maps>', normal ? `
        // baked in piece space (x along the facade, y up, z out of the wall); v of the uv runs downward
        vec3 fN = texture(flatNormal, vec3(vFlatUv, vLayer)).xyz * 2.0 - 1.0;
        normal = kitPerturb(-vViewPosition, normal, vFlatUv, vec3(fN.x, -fN.y, fN.z));` : '');
  };
  m.customProgramCacheKey = () => `flat-${!!normal}`;
  return m;
}
