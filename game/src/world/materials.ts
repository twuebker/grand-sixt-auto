import * as THREE from 'three';
import { quality } from '../core/config';
import type { Assets } from '../core/assets';

/** Shared GLSL: world position/normal of the vertex, honouring instancing. */
const WORLD_VERT = /* glsl */ `
  vec4 wsP = vec4(transformed, 1.0);
  vec3 wsN = objectNormal;
  #ifdef USE_INSTANCING
    wsP = instanceMatrix * wsP;
    wsN = mat3(instanceMatrix) * wsN;
  #endif
  wsP = modelMatrix * wsP;
  wsN = normalize(mat3(modelMatrix) * wsN);
`;

const NOISE = /* glsl */ `
  float wsHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float wsNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(wsHash(i), wsHash(i + vec2(1, 0)), f.x), mix(wsHash(i + vec2(0, 1)), wsHash(i + vec2(1, 1)), f.x), f.y);
  }
`;

/**
 * PBR material whose UVs come from world position (planar per face direction), so any box / plane
 * of any size tiles correctly without UV work. `metersPerTile` = world size of one texture repeat.
 * A low-frequency noise breaks up visible tiling.
 */
export function worldUVMaterial(
  maps: { c: THREE.Texture; n: THREE.Texture; orm: THREE.Texture },
  metersPerTile: number,
  opts: { color?: THREE.ColorRepresentation; macro?: number; normalScale?: number; roughness?: number } = {},
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    map: maps.c,
    normalMap: quality.normalMaps ? maps.n : null,
    normalScale: new THREE.Vector2(opts.normalScale ?? 1, opts.normalScale ?? 1),
    roughnessMap: maps.orm,
    aoMap: maps.orm,
    aoMapIntensity: 0.8,
    roughness: opts.roughness ?? 1,
    metalness: 0,
    color: opts.color ?? 0xffffff,
  });
  const scale = 1 / metersPerTile;
  const macro = opts.macro ?? 0.25;
  mat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      ${WORLD_VERT}
      vec2 wuv = abs(wsN.y) > 0.5 ? wsP.xz : (abs(wsN.x) > 0.5 ? wsP.zy : wsP.xy);
      wuv *= ${scale.toFixed(5)};
      #ifdef USE_MAP
        vMapUv = wuv;
      #endif
      #ifdef USE_NORMALMAP
        vNormalMapUv = wuv;
      #endif
      #ifdef USE_ROUGHNESSMAP
        vRoughnessMapUv = wuv;
      #endif
      #ifdef USE_AOMAP
        vAoMapUv = wuv;
      #endif`,
    );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${NOISE}`)
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float wsMacro = wsNoise(vMapUv * 0.11) * 0.6 + wsNoise(vMapUv * 0.37) * 0.4;
        diffuseColor.rgb *= 1.0 + (wsMacro - 0.5) * ${(macro * 2).toFixed(3)};`,
      );
  };
  mat.customProgramCacheKey = () => `worlduv-${scale}-${macro}`;
  return mat;
}

/** 0 by day, 1 at night: lit windows on the building facades. Only the time of day (?time=, sky/) changes it. */
export const facadeNight = { value: 0 };

/** World size (m) of each facade-atlas tile: office bands, glass tower, brick, plaster. */
export const FACADE_TILE_SIZE = [26, 30, 13.6, 13.6];
/** How much the per-building instance colour tints each tile. */
const FACADE_TINT = [0.25, 0.2, 0.35, 0.85];

/**
 * Building facade material: samples a 2×2 atlas (colour / normal / ORM) in world space, per-instance
 * tile index (attribute `aFacade`) and tint (instanceColor). Roofs get a flat concrete look.
 * One material + one InstancedMesh draws every building in the city.
 */
export function facadeMaterial(assets: Assets): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    map: assets.tex.facade_c,
    normalMap: quality.normalMaps ? assets.tex.facade_n : null,
    roughnessMap: assets.tex.facade_orm,
    metalnessMap: assets.tex.facade_orm,
    roughness: 1,
    metalness: 1,
  });
  mat.onBeforeCompile = (s) => {
    s.uniforms.uNight = facadeNight;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aFacade;\nvarying float vFacIdx;\nvarying vec3 vFac;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        ${WORLD_VERT}
        vFacIdx = aFacade;
        // u runs to the right when looking at the wall from outside
        float fu = wsP.x * wsN.z - wsP.z * wsN.x;
        vFac = vec3(fu, wsP.y, wsN.y);
        #ifdef USE_NORMALMAP
          vNormalMapUv = vec2(fu, wsP.y); // unwrapped: gives a seam-free tangent frame
        #endif`,
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vFacIdx;
        varying vec3 vFac;
        uniform float uNight;
        const float TILE[4] = float[4](${FACADE_TILE_SIZE.map((v) => v.toFixed(2)).join(',')});
        const float TINT[4] = float[4](${FACADE_TINT.map((v) => v.toFixed(2)).join(',')});`)
      .replace(
        '#include <map_fragment>',
        `int fIdx = int(vFacIdx + 0.5);
        bool isRoof = vFac.z > 0.5;
        vec2 fuv = vFac.xy / TILE[fIdx];
        vec2 fcell = clamp(fract(fuv), 0.002, 0.998);
        vec2 ftile = vec2(float(fIdx % 2), 0.5 - float(fIdx / 2) * 0.5);
        vec2 auv = ftile + fcell * 0.5;
        vec2 fdx = dFdx(fuv) * 0.5, fdy = dFdy(fuv) * 0.5;
        vec4 facC = textureGrad(map, auv, fdx, fdy);
        vec3 tint = mix(vec3(1.0), vColor.rgb, TINT[fIdx]);
        if (isRoof) facC.rgb = vec3(0.36, 0.355, 0.35) * mix(vec3(1.0), vColor.rgb, 0.3);
        diffuseColor.rgb *= facC.rgb * (isRoof ? vec3(1.0) : tint);
        // darker plinth at street level
        if (!isRoof && vFac.y < 0.7) diffuseColor.rgb *= 0.55;`,
      )
      .replace('#include <color_fragment>', '')
      .replace(
        '#include <roughnessmap_fragment>',
        `vec4 facORM = textureGrad(roughnessMap, auv, fdx, fdy);
        float roughnessFactor = isRoof ? 0.92 : max(facORM.g, 0.06);`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `float metalnessFactor = isRoof ? 0.0 : facORM.b;`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#ifdef USE_NORMALMAP_TANGENTSPACE
          if (!isRoof) {
            vec3 mapN = textureGrad(normalMap, auv, fdx, fdy).xyz * 2.0 - 1.0;
            mapN.xy *= normalScale;
            normal = normalize(tbn * mapN);
          }
        #endif`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // at night: some windows lit (warm or cool), ground-floor shops glowing. Glass = metallic parts of the atlas
        if (uNight > 0.001 && !isRoof) {
          vec2 wcell = floor(vec2(vFac.x / 1.7, vFac.y / 3.4));
          float wr = fract(sin(dot(wcell, vec2(12.9898, 78.233)) + vFacIdx * 7.13) * 43758.5453);
          float glass = smoothstep(0.35, 0.75, metalnessFactor);
          float lit = step(0.7, wr) * glass;
          vec3 wcol = mix(vec3(1.0, 0.66, 0.36), vec3(0.6, 0.72, 1.0), step(0.9, wr));
          vec3 em = wcol * lit * (0.45 + wr * 0.5);
          // shops: every other shop window lit, in a warm or a neon tint
          if (vFac.y > 0.8 && vFac.y < 3.8) {
            float sr = fract(sin(floor(vFac.x / 5.0) * 91.7 + vFacIdx * 3.1) * 43758.5453);
            vec3 scol = sr < 0.8 ? vec3(1.0, 0.72, 0.45) : (sr < 0.9 ? vec3(1.0, 0.45, 0.75) : vec3(0.45, 0.8, 1.0));
            em = scol * glass * step(0.3, sr) * (0.12 + 0.3 * smoothstep(0.8, 3.6, vFac.y));
          }
          totalEmissiveRadiance += em * uNight;
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'facade-atlas-v3';
  return mat;
}
