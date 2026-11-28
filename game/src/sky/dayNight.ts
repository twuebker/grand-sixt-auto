import * as THREE from 'three';
import { quality } from '../core/config';
import type { Assets } from '../core/assets';
import type { Environment } from '../world/environment';
import { facadeNight } from '../world/materials';

/**
 * Day and night lighting (on with ?time=, see timeOfDay.ts). Everything is keyframed by the hour and blended:
 * sun / moon light, hemisphere ambient, fog, environment reflections, and a sky dome that fades from the HDRI by day
 * to a gradient with stars by night. The look leans "neon city": pink-orange sunsets, a violet blue hour and a dark
 * purple night with a magenta city glow on the horizon. No extra light sources: on a phone it costs one draw call
 * (the dome, which replaces the background) plus the neon in neon.ts.
 */
interface Key {
  h: number;
  sun: number; sunCol: THREE.Color;
  hemi: number; hemiSky: THREE.Color; hemiGround: THREE.Color;
  fog: THREE.Color;
  env: number;      // × the tier's environment intensity
  day: number;      // 0..1 share of the HDRI in the sky
  tint: THREE.Color; // HDRI tint
  top: THREE.Color; hor: THREE.Color; // night gradient
  stars: number;
  /** 0..1 how much the city lights (neon, windows, lamp pools) show */
  night: number;
}

const c = (hex: number) => new THREE.Color(hex);

/**
 * An overcast day (the snowy mountain road): no sun to see, no blue and no sunset; a flat grey sky that only gets
 * darker toward the evening, a soft light from everywhere (the snow throws it back up), and a dark blue-grey night
 * without stars or the neon city's purple. The cars' and street lights still come on (`night`).
 */
function overcastKeys(): Key[] {
  const day = (h: number): Key => ({
    h, sun: 0.9, sunCol: c(0xe6eaef), hemi: 0.8, hemiSky: c(0xc8d0d8), hemiGround: c(0x7a7e84), fog: c(0xcbd3da), env: 0.75, day: 0,
    tint: c(0xffffff), top: c(0xa9b3bd), hor: c(0xcbd3da), stars: 0, night: 0,
  });
  const dim = (h: number, k: number, night: number): Key => {
    const d = day(h);
    const toNight = (a: THREE.Color, b: number) => a.clone().lerp(c(b), k);
    return { ...d, sun: 0.9 + (0.12 - 0.9) * k, sunCol: toNight(d.sunCol, 0x8a96aa), hemi: 0.8 + (0.5 - 0.8) * k, hemiSky: toNight(d.hemiSky, 0x3a4250),
      hemiGround: toNight(d.hemiGround, 0x1c2026), fog: toNight(d.fog, 0x262b33), env: 0.75 + (0.12 - 0.75) * k, top: toNight(d.top, 0x14171d),
      hor: toNight(d.hor, 0x2a3038), night };
  };
  return [dim(0, 1, 1), dim(5.0, 1, 1), dim(6.2, 0.6, 0.8), dim(7.4, 0.2, 0.3), day(8.5), day(16.8), dim(18.2, 0.3, 0.3), dim(19.2, 0.65, 0.8), dim(20.3, 1, 1), { ...dim(24, 1, 1), h: 24 }];
}

function keys(assets: Assets, env: Environment): Key[] {
  const dayHemi = assets.sun.zenith.clone().multiplyScalar(1.1);
  const dayFog = env.fog.color.clone();
  const day = (h: number): Key => ({
    h, sun: 3.2, sunCol: c(0xfff0dd), hemi: 0.35, hemiSky: dayHemi, hemiGround: c(0x4a4540), fog: dayFog, env: 1, day: 1,
    tint: c(0xffffff), top: c(0x3a6ab0), hor: c(0xb0c4dc), stars: 0, night: 0,
  });
  const night = (h: number): Key => ({
    h, sun: 0.28, sunCol: c(0x8c9cff), hemi: 0.7, hemiSky: c(0x4a32a0), hemiGround: c(0x1e0e2a), fog: c(0x1a0e2e), env: 0.12, day: 0,
    tint: c(0xffffff), top: c(0x05030e), hor: c(0x3c1450), stars: 1, night: 1,
  });
  return [
    night(0),
    night(4.8),
    { ...night(5.7), sun: 0.02, hemi: 0.75, hemiSky: c(0x5a3a9a), fog: c(0x2e1a48), hor: c(0x6a2a70), stars: 0.5, night: 0.9 },
    { h: 6.5, sun: 0.9, sunCol: c(0xff8a5c), hemi: 0.55, hemiSky: c(0xb07aa8), hemiGround: c(0x3a2a30), fog: c(0xb07890), env: 0.35, day: 0.35,
      tint: c(0xffb4a4), top: c(0x3a3a8a), hor: c(0xff8a7a), stars: 0, night: 0.5 },
    { ...day(7.8), sun: 2.5, sunCol: c(0xffe0bc), env: 0.8, day: 0.9, tint: c(0xfff0e0), fog: dayFog.clone().lerp(c(0xe8c8b8), 0.3) },
    day(9.5),
    day(16.5),
    { h: 18.0, sun: 2.0, sunCol: c(0xffa060), hemi: 0.42, hemiSky: c(0xe0a0a8), hemiGround: c(0x4a3530), fog: c(0xe0a0a0), env: 0.65, day: 0.75,
      tint: c(0xffc0a0), top: c(0x5a4aa0), hor: c(0xff9a70), stars: 0, night: 0.15 },
    { h: 19.0, sun: 0.8, sunCol: c(0xff5a5a), hemi: 0.6, hemiSky: c(0xc060a8), hemiGround: c(0x3a1a3a), fog: c(0xb0508a), env: 0.35, day: 0.3,
      tint: c(0xff9ab0), top: c(0x2a1a6a), hor: c(0xff4a8a), stars: 0.1, night: 0.8 },
    { h: 19.9, sun: 0.02, sunCol: c(0xa050c0), hemi: 0.8, hemiSky: c(0x5a3aa8), hemiGround: c(0x2a1030), fog: c(0x3c1a5c), env: 0.18, day: 0,
      tint: c(0xffffff), top: c(0x140a3c), hor: c(0x8a2a88), stars: 0.5, night: 1 },
    night(21.3),
    { ...night(24), h: 24 },
  ];
}

const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = p.xyww; // on the far plane: never clipped, behind everything
  }`;
const SKY_FRAG = /* glsl */ `
  uniform sampler2D uSky;
  uniform float uDay, uStars;
  uniform vec3 uTint, uTop, uHor, uFog;
  varying vec3 vDir;
  float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  void main() {
    vec3 d = normalize(vDir);
    vec3 col = vec3(0.0);
    if (uDay > 0.001) {
      vec2 uv = vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5);
      col = texture2D(uSky, uv).rgb * uTint;
    }
    if (uDay < 0.999) {
      float y = max(d.y, 0.0);
      vec3 grad = mix(uHor, uTop, pow(y, 0.45));
      grad = mix(uFog, grad, smoothstep(-0.02, 0.14, d.y)); // the far city fades into the fog, not into a seam
      vec3 cell = floor(d * 220.0);
      float s = hash(cell);
      grad += vec3(0.9, 0.9, 1.0) * step(0.9975, s) * fract(s * 1000.0) * smoothstep(0.04, 0.3, d.y) * uStars;
      col = mix(grad, col, uDay);
    }
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/** The sun's path: up in the east at ~6:00, highest at ~13:00, down at ~19:50; the moon stands high all night. */
function lightDirection(h: number, base: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const az0 = Math.atan2(base.z, base.x);
  if (h > 5.7 && h < 19.9) {
    const t = (h - 5.7) / (19.9 - 5.7);
    const el = 0.12 + Math.sin(t * Math.PI) * 0.95;
    const az = az0 + (t - 0.5) * 2.4;
    return out.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
  }
  const az = az0 + Math.PI * 0.8, el = 0.9;
  return out.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
}

export class DayNight {
  /** 0 by day, 1 at night: read by the neon (neon.ts) */
  night = 0;
  private readonly keys: Key[];
  private readonly dome: THREE.Mesh;
  private readonly uniforms;
  private readonly cur: Key;
  private readonly dir = new THREE.Vector3();
  private readonly baseDir: THREE.Vector3;

  /** `overcast`: a grey sky all day and night (overcastKeys), for a site that asks for it (Site.sky) */
  constructor(private scene: THREE.Scene, private env: Environment, assets: Assets, overcast = false) {
    this.keys = overcast ? overcastKeys() : keys(assets, env);
    this.baseDir = assets.sun.dir.clone();
    this.cur = { ...this.keys[0], sunCol: c(0), hemiSky: c(0), hemiGround: c(0), fog: c(0), tint: c(0), top: c(0), hor: c(0) };
    this.uniforms = {
      uSky: { value: assets.sky }, uDay: { value: 1 }, uStars: { value: 0 },
      uTint: { value: c(0xffffff) }, uTop: { value: c(0) }, uHor: { value: c(0) }, uFog: { value: c(0) },
    };
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(10, 24, 12),
      new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false }),
    );
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -1000;
    this.dome.name = 'SkyDome';
    // the dome sits on the camera: drawn first, everything else on top
    this.dome.onBeforeRender = (_r, _s, camera) => { this.dome.position.copy(camera.position); this.dome.updateMatrixWorld(); };
    scene.background = null;
    scene.add(this.dome);
  }

  /** Light the scene for `hour` (0..24). */
  apply(hour: number): void {
    const ks = this.keys;
    let i = 0;
    while (i < ks.length - 2 && ks[i + 1].h <= hour) i++;
    const a = ks[i], b = ks[i + 1];
    const f = THREE.MathUtils.smoothstep(hour, a.h, b.h);
    const k = this.cur;
    const n = (p: 'sun' | 'hemi' | 'env' | 'day' | 'stars' | 'night') => { k[p] = a[p] + (b[p] - a[p]) * f; };
    const col = (p: 'sunCol' | 'hemiSky' | 'hemiGround' | 'fog' | 'tint' | 'top' | 'hor') => { k[p].copy(a[p]).lerp(b[p], f); };
    n('sun'); n('hemi'); n('env'); n('day'); n('stars'); n('night');
    col('sunCol'); col('hemiSky'); col('hemiGround'); col('fog'); col('tint'); col('top'); col('hor');

    const env = this.env;
    env.sun.intensity = k.sun;
    env.sun.color.copy(k.sunCol);
    env.setSunDirection(lightDirection(hour, this.baseDir, this.dir));
    env.hemi.intensity = k.hemi;
    env.hemi.color.copy(k.hemiSky);
    env.hemi.groundColor.copy(k.hemiGround);
    env.fog.color.copy(k.fog);
    this.scene.environmentIntensity = k.env * quality.envIntensity;
    const u = this.uniforms;
    u.uDay.value = k.day; u.uStars.value = k.stars;
    u.uTint.value.copy(k.tint); u.uTop.value.copy(k.top); u.uHor.value.copy(k.hor); u.uFog.value.copy(k.fog);
    this.night = k.night;
    facadeNight.value = THREE.MathUtils.smoothstep(k.night, 0.45, 1); // windows light up only once it is dusk
  }
}
