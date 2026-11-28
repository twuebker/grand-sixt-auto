import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';

/**
 * Head and rear lamps of a model that has no lamp materials of its own (the low-poly fleet paints its lamps into the
 * body colours). The car file says where the lamps are (`model.lamps`); each lamp becomes a glow decal on the body
 * surface, found by casting a ray at the lamp from in front (head lamps) or from behind (rear lamps). All head lamps
 * of a car are one draw, all rear lamps another, and both are hidden while they are off.
 */
export interface Lamp {
  /** lamp centre, model frame (metres, ground y = 0): distance from the centre line (the lamp is mirrored to the
   *  other side; x = 0 is one lamp across the middle, e.g. a light bar) and height above the ground */
  x: number;
  y: number;
  /** size of the lit face, m */
  w: number;
  h: number;
  /** a round lamp (default: a rounded rectangle) */
  round?: boolean;
}
export interface LampSpec { front: Lamp[]; rear: Lamp[] }
/** one lamp inside a merged lamp geometry (geometry.userData.lamps): its vertices and its centre on the body */
export interface LampRange { start: number; count: number; center: [number, number, number] }

/** Glow mask, two shapes side by side: rounded rectangle (left half), ellipse (right half). Soft edge, bright core. */
let glowTexture: THREE.CanvasTexture | null = null;
function glow(): THREE.CanvasTexture {
  if (glowTexture) return glowTexture;
  const c = document.createElement('canvas');
  c.width = 256; c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000'; g.fillRect(0, 0, 256, 128);
  g.fillStyle = '#fff'; g.shadowColor = '#fff'; g.shadowBlur = 14;
  g.beginPath(); g.roundRect(16, 16, 96, 96, 18); g.fill();
  g.beginPath(); g.ellipse(192, 64, 48, 48, 0, 0, Math.PI * 2); g.fill();
  glowTexture = new THREE.CanvasTexture(c);
  glowTexture.colorSpace = THREE.SRGBColorSpace;
  return glowTexture;
}

/** Additive glow: black is no light, so a lamp that is off draws nothing (and is hidden anyway). */
export function lampMaterial(color: THREE.ColorRepresentation): THREE.MeshBasicMaterial & { userData: { base: THREE.Color } } {
  const m = new THREE.MeshBasicMaterial({
    map: glow(), color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  });
  m.userData.base = new THREE.Color(color);
  return m as THREE.MeshBasicMaterial & { userData: { base: THREE.Color } };
}

const cache = new WeakMap<THREE.BufferGeometry, Map<string, { front: THREE.BufferGeometry | null; rear: THREE.BufferGeometry | null }>>();

/** Lamp decal geometry of one body (positions + normals, model frame shifted by `offsetY`), front and rear. Cached per
 *  body geometry, so the parked cars of a model share it. */
export function lampGeometry(body: THREE.BufferGeometry, spec: LampSpec, offsetY = 0) {
  const key = JSON.stringify(spec) + offsetY;
  const hit = cache.get(body)?.get(key);
  if (hit) return hit;
  const target = new THREE.Mesh(body, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  target.updateMatrixWorld(true);
  const ray = new THREE.Raycaster();
  const end = (lamps: Lamp[], s: 1 | -1) => {
    const geos: THREE.BufferGeometry[] = [], centers: number[][] = [];
    for (const l of lamps) {
      for (const side of l.x > 0.001 ? [1, -1] : [0]) {
        // the body surface at the lamp, seen from in front of (s = 1) or behind (s = -1) the vehicle
        ray.set(new THREE.Vector3(side * l.x, l.y + offsetY, s * 50), new THREE.Vector3(0, 0, -s));
        const p = ray.intersectObject(target, false)[0]?.point;
        if (!p) { console.warn('lamps: no body surface at', l); continue; }
        const g = new DecalGeometry(target, p, new THREE.Euler(0, s > 0 ? 0 : Math.PI, 0), new THREE.Vector3(l.w, l.h, 0.3));
        if (!g.getAttribute('position')?.count) continue;
        // the decal's 0..1 UVs pick one half of the glow mask
        const uv = g.getAttribute('uv') as THREE.BufferAttribute;
        for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * 0.5 + (l.round ? 0.5 : 0));
        geos.push(g);
        centers.push(p.toArray());
      }
    }
    if (!geos.length) return null;
    const out = mergeGeometries(geos)!;
    // each lamp's vertex range and centre, so one lamp can break (src/damage/)
    let start = 0;
    out.userData.lamps = geos.map((g, i): LampRange => { const count = g.getAttribute('position').count; const r = { start, count, center: centers[i] as [number, number, number] }; start += count; return r; });
    return out;
  };
  const out = { front: end(spec.front, 1), rear: end(spec.rear, -1) };
  if (!cache.has(body)) cache.set(body, new Map());
  cache.get(body)!.set(key, out);
  return out;
}

/** Head and rear lamp meshes of a body; null where the spec has no lamps or none hit the body. */
export function buildLamps(body: THREE.BufferGeometry, spec: LampSpec, head: THREE.Material, rear: THREE.Material, offsetY = 0): THREE.Mesh[] {
  const g = lampGeometry(body, spec, offsetY);
  const out: THREE.Mesh[] = [];
  for (const [geo, mat, name] of [[g.front, head, 'HeadLamps'], [g.rear, rear, 'RearLamps']] as const) {
    if (!geo) continue;
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.visible = false;
    m.renderOrder = 2; // after the body
    out.push(m);
  }
  return out;
}
