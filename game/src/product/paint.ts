import * as THREE from 'three';

/**
 * Repainting a fleet model that brings its own colours (src/product/fleet.ts `paintKey`): the low-poly models colour
 * their body either with a few flat vertex colours or with a texture atlas, so the body is found by its colour.
 *  - vertex colours: the vertices whose colour is the model's body colour (within a few steps of 255, so the black
 *    tyres and dark windows next to a black body stay as they are) take the new colour;
 *  - a texture: a shader change; texels of the body colour's hue (and saturated enough) take the new colour, keeping
 *    their light and shade.
 * Both can be repainted again (the original colours are kept).
 */
const srgb = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

/** Repaints vertices `start` … `start + count` of `geo` whose colour is `keyHex`; `toHex` null puts them back.
 *  `below`: only vertices lower than this (m), and flat ones facing up (a bonnet, a boot lid) lower than `flatBelow`:
 *  for a model whose windows share the body colour (the steep glass and the roof above stay as they are). */
export function repaintVertices(geo: THREE.BufferGeometry, keyHex: string, toHex: string | null, start = 0, count = Infinity, below = Infinity, flatBelow = below): void {
  const col = geo.getAttribute('color') as THREE.BufferAttribute | undefined;
  if (!col) return;
  const n = Math.min(col.count, start + count);
  const orig: Float32Array = geo.userData.paintOrig ??= Float32Array.from({ length: col.count * col.itemSize }, (_, i) => col.array[i] / (col.normalized ? (col.array instanceof Uint8Array ? 255 : col.array instanceof Uint16Array ? 65535 : 1) : 1));
  const key = new THREE.Color(keyHex); // linear, like glTF vertex colours
  const kr = srgb(key.r) * 255, kg = srgb(key.g) * 255, kb = srgb(key.b) * 255;
  const to = toHex ? new THREE.Color(toHex) : null;
  const k = col.itemSize, pos = geo.getAttribute('position'), nrm = geo.getAttribute('normal');
  for (let i = start; i < n; i++) {
    const r = orig[i * k], g = orig[i * k + 1], b = orig[i * k + 2];
    const match = Math.abs(srgb(r) * 255 - kr) < 5 && Math.abs(srgb(g) * 255 - kg) < 5 && Math.abs(srgb(b) * 255 - kb) < 5;
    if (!match) continue;
    if (below < Infinity) { const y = pos.getY(i); if (y >= below && !(y < flatBelow && nrm && nrm.getY(i) > 0.85)) continue; }
    col.setXYZ(i, to ? to.r : r, to ? to.g : g, to ? to.b : b);
  }
  col.needsUpdate = true;
}

/** Makes a textured material repaintable (once), then sets its paint: `toHex` null shows the texture as it is. */
export function repaintTexture(mat: THREE.MeshStandardMaterial, keyHex: string, toHex: string | null): void {
  let u = mat.userData.paint as { key: { value: THREE.Vector3 }; to: { value: THREE.Color }; on: { value: number } } | undefined;
  if (!u) {
    const key = new THREE.Color(keyHex), hsl = { h: 0, s: 0, l: 0 };
    key.getHSL(hsl);
    u = { key: { value: new THREE.Vector3(hsl.h, hsl.s, Math.max(key.r, key.g, key.b)) }, to: { value: new THREE.Color() }, on: { value: 0 } };
    mat.userData.paint = u;
    const uniforms = u;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uPaintKey = uniforms.key;
      shader.uniforms.uPaintTo = uniforms.to;
      shader.uniforms.uPaintOn = uniforms.on;
      shader.fragmentShader = shader.fragmentShader
        .replace('void main() {', `uniform vec3 uPaintKey; uniform vec3 uPaintTo; uniform float uPaintOn;
vec3 paintHsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-10)), d / (q.x + 1e-10), q.x);
}
void main() {`)
        .replace('#include <map_fragment>', `#include <map_fragment>
  if (uPaintOn > 0.5) {
    vec3 hsv = paintHsv(diffuseColor.rgb);
    float dh = abs(hsv.x - uPaintKey.x); dh = min(dh, 1.0 - dh);
    if (dh < 0.06 && hsv.y > 0.45) diffuseColor.rgb = uPaintTo * clamp(hsv.z / max(uPaintKey.z, 1e-3), 0.0, 1.6);
  }`);
    };
    mat.customProgramCacheKey = () => 'repaint';
    mat.needsUpdate = true;
  }
  u.on.value = toHex ? 1 : 0;
  if (toHex) u.to.value.set(toHex);
}

/** Repaints every mesh of `root` that carries a body colour of `keys` (vertex colours or, with `texture`, its map: the
 *  first key's hue). */
export function repaintModel(root: THREE.Object3D, keys: string | string[], texture: boolean, toHex: string | null): void {
  const list = typeof keys === 'string' ? [keys] : keys;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !list.length) return;
    const mat = m.material as THREE.MeshStandardMaterial;
    if (texture && mat.map) repaintTexture(mat, list[0], toHex);
    else if (!texture && m.geometry.getAttribute('color')) for (const key of list) repaintVertices(m.geometry, key, toHex);
  });
}
