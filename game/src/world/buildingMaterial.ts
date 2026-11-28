import * as THREE from 'three';

/**
 * MeshStandardMaterial that paints a procedural window grid on vertical faces
 * in world space, so one material + one InstancedMesh covers every building.
 */
export function createBuildingMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.0 });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBWorldPos;\nvarying vec3 vBWorldNormal;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 bwp = vec4(transformed, 1.0);
        vec3 bwn = objectNormal;
        #ifdef USE_INSTANCING
          bwp = instanceMatrix * bwp;
          bwn = mat3(instanceMatrix) * bwn;
        #endif
        vBWorldPos = (modelMatrix * bwp).xyz;
        vBWorldNormal = normalize(mat3(modelMatrix) * bwn);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBWorldPos;\nvarying vec3 vBWorldNormal;\nfloat bWin;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        bWin = 0.0;
        vec3 bn = normalize(vBWorldNormal);
        if (abs(bn.y) < 0.5 && vBWorldPos.y > 1.2) {
          float u = abs(bn.x) > 0.5 ? vBWorldPos.z : vBWorldPos.x;
          float v = vBWorldPos.y;
          vec2 cell = vec2(fract(u / 3.2), fract((v - 0.4) / 3.4));
          float fx = step(0.18, cell.x) * step(cell.x, 0.82);
          float fy = step(0.25, cell.y) * step(cell.y, 0.82);
          bWin = fx * fy;
          // ground floor: shop windows
          if (v < 4.0) bWin = step(0.08, fract(u / 6.0)) * step(fract(u / 6.0), 0.92) * step(1.4, v) * step(v, 3.6);
          float rnd = fract(sin(dot(floor(vec2(u / 3.2, v / 3.4)), vec2(12.9898, 78.233))) * 43758.5453);
          vec3 glass = mix(vec3(0.16, 0.22, 0.3), vec3(0.45, 0.55, 0.65), rnd * 0.6);
          diffuseColor.rgb = mix(diffuseColor.rgb, glass, bWin);
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.12, bWin);`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor, 0.6, bWin);`,
      );
  };
  mat.customProgramCacheKey = () => 'building-windows-v1';
  return mat;
}
