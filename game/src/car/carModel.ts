import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { quality } from '../core/config';
import { mergeByMaterial, toFloat32 } from './merge';
import { ACTIVE_CAR, CAR, type CarSpec } from './carSpec';
import { buildLivery } from '../product/livery';
import { contactShadows } from './contactShadow';
import { buildLamps, lampMaterial } from './lamps';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

/** The active car's dimensions (+ cockpit eye), kept for existing imports. Per-car values live in `CarSpec`. */
export { CAR };

export interface CarVisual {
  group: THREE.Group;            // attach to the physics body pose
  wheels: THREE.Object3D[];      // FL, FR, RL, RR pivots (body frame). child[0] spins about X
  steering: { node: THREE.Object3D; base: THREE.Quaternion } | null;
  setLights(brake: number, head: boolean, reverse: boolean): void;
  /** the driver's light switch: with it off, the head lamps (and the rear lamps' tail glow) stay dark while driving.
   *  The brake lamps still light up. */
  headlights: boolean;
  dashboard: Dashboard | null;
  dispose(): void;
}

// ---------------- materials ----------------
// Metallic car paint: the scene's PMREM sky gives the reflections on every tier; the clear coat (a second
// specular lobe) is High only. Metalness stays moderate so the base colour survives the reflections
// (at 0.55 a light colour went chalky-grey).
function paintMaterial(color: THREE.ColorRepresentation, _hero: boolean): THREE.MeshStandardMaterial {
  if (quality.tier === 'high') {
    return new THREE.MeshPhysicalMaterial({
      color, metalness: 0.35, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.3,
    });
  }
  return new THREE.MeshStandardMaterial({ color, metalness: 0.4, roughness: 0.27, envMapIntensity: 1.5 });
}

function glassMaterial(): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    // tinted and reflective from outside; FrontSide only, so from the cockpit (back faces) the
    // windscreen is clear and the road stays readable
    color: 0x070b10, metalness: 0.1, roughness: 0.02, transparent: true, opacity: 0.74, envMapIntensity: 1.8,
    depthWrite: false, side: THREE.FrontSide,
  });
}

/** Body paint from a model whose paint is a grey mask texture (colour × mask) plus a roughness/metal map:
 *  the painted panels take the paint colour, the trim baked into the texture stays dark. */
export function withPaintMaps<T extends THREE.MeshStandardMaterial>(paint: T, src: THREE.Material | undefined): T {
  const s = src as THREE.MeshStandardMaterial | undefined;
  if (s?.map) { paint.map = s.map; paint.needsUpdate = true; }
  if (s?.metalnessMap) { paint.metalnessMap = paint.roughnessMap = s.metalnessMap; paint.metalness = 0.9; paint.roughness = 1; }
  return paint;
}

/** Lamp material that shows the model's lamp atlas and glows through it. */
export function withLampMap<T extends THREE.MeshStandardMaterial>(lamp: T, src: THREE.Material | undefined): T {
  const map = (src as THREE.MeshStandardMaterial | undefined)?.map;
  if (map) { lamp.map = lamp.emissiveMap = map; lamp.color.set(0xb0b0b0); lamp.needsUpdate = true; }
  return lamp;
}

/** The light rig of a vehicle visual (also the motorbike's, car/bike.ts). */
export class LightSet {
  // models with lamp materials (the sedan, the luxury car) glow through those; the low-poly fleet gets glow decals
  // where its car file puts the lamps (car/lamps.ts)
  readonly headGlow = lampMaterial(0xfff1d6);
  readonly rearGlow = lampMaterial(0xff1a10);
  readonly decals: THREE.Mesh[] = [];
  switchedOn = true;
  readonly brake = new THREE.MeshStandardMaterial({ color: 0x3a0505, emissive: 0xff1a10, emissiveIntensity: 0.6, roughness: 0.3 });
  readonly head = new THREE.MeshStandardMaterial({ color: 0xdddddd, emissive: 0xfff4e0, emissiveIntensity: 2.0, roughness: 0.1, metalness: 0.2 });
  readonly signal = new THREE.MeshStandardMaterial({ color: 0x553300, emissive: 0xff8a00, emissiveIntensity: 0.15, roughness: 0.3 });
  set(brake: number, head: boolean, reverse: boolean) {
    head &&= this.switchedOn;
    this.brake.emissiveIntensity = 0.8 + brake * 5.5 + (reverse ? 1 : 0);
    this.head.emissiveIntensity = head ? 2.6 : 0.3;
    // decals: head lamps on or off; rear lamps a dim tail glow with the head lamps, bright while braking
    const h = head ? 1.6 : 0, r = Math.max(head ? 0.45 : 0, brake > 0.02 ? 1.4 + brake : 0);
    this.headGlow.color.copy(this.headGlow.userData.base).multiplyScalar(h);
    this.rearGlow.color.copy(this.rearGlow.userData.base).multiplyScalar(r);
    for (const m of this.decals) m.visible = (m.material === this.headGlow ? h : r) > 0;
  }
  add(meshes: THREE.Mesh[], parent: THREE.Object3D) {
    for (const m of meshes) { this.decals.push(m); parent.add(m); }
  }
  /** the CarVisual's light switch */
  bind<T extends object>(v: T): T & { headlights: boolean } {
    const self = this;
    return Object.defineProperty(v, 'headlights', { get: () => self.switchedOn, set: (on: boolean) => { self.switchedOn = on; }, enumerable: true }) as T & { headlights: boolean };
  }
}

/** Live instrument cluster drawn into the model's Dashboard material (emissive canvas). */
export class Dashboard {
  readonly texture: THREE.CanvasTexture;
  private ctx: CanvasRenderingContext2D;
  private last = '';
  constructor() {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 128;
    this.ctx = c.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(c);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.flipY = false; // glTF UV convention
    this.draw(0, 900, 1);
  }
  draw(kmh: number, rpm: number, gear: number | 'R' | 'N'): void {
    const key = `${Math.round(kmh)}|${Math.round(rpm / 100)}|${gear}`;
    if (key === this.last) return;
    this.last = key;
    const g = this.ctx;
    g.fillStyle = '#000'; g.fillRect(0, 0, 512, 128);
    // rpm bar
    const frac = Math.min(rpm / 7000, 1);
    for (let i = 0; i < 28; i++) {
      const on = i / 28 < frac;
      g.fillStyle = on ? (i > 22 ? '#ff3b30' : '#58c8ff') : '#14202a';
      g.fillRect(70 + i * 7, 40 + (27 - i) * 0.9, 5, 50 - (27 - i) * 0.9);
    }
    g.fillStyle = '#7fa6bf'; g.font = '600 13px system-ui, sans-serif';
    g.fillText('RPM x1000', 70, 108);
    g.fillStyle = '#ffffff'; g.font = '700 64px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText(String(Math.round(kmh)), 330, 88);
    g.font = '600 14px system-ui, sans-serif'; g.fillStyle = '#7fa6bf';
    g.fillText('km/h', 330, 110);
    g.font = '700 36px system-ui, sans-serif'; g.fillStyle = '#ffd54a';
    g.fillText(String(gear), 440, 80);
    g.textAlign = 'left';
    this.texture.needsUpdate = true;
  }
}

/** Material slots by original glTF material name. */
type Slot = 'paint' | 'accent' | 'glass' | 'brake' | 'head' | 'signal' | 'mirror' | 'dash' | 'interior' | 'own' | 'keep';
function slotOf(name: string): Slot {
  // the fleet models (tools/build-fleet.mjs) bring their own colours: vertex colours or a texture atlas
  if (name === 'Flat' || name.startsWith('Tex ')) return 'own';
  if (name.startsWith('Paint 1')) return 'paint';
  if (name.startsWith('Paint 2')) return 'accent';
  if (name === 'Glass') return 'glass';
  if (name === 'Brakelight') return 'brake';
  if (name === 'Headlight') return 'head';
  if (name === 'Signallight') return 'signal';
  if (name === 'Mirror') return 'mirror';
  if (name === 'Dashboard') return 'dash';
  if (name.startsWith('Interior')) return 'interior';
  return 'keep';
}

function makeRemap(paint: THREE.Material, lights: LightSet, dash: Dashboard | null) {
  const accent = new THREE.MeshPhysicalMaterial({ color: 0x0b0c0e, metalness: 0.3, roughness: 0.35, clearcoat: quality.tier === 'high' ? 1 : 0, clearcoatRoughness: 0.05 });
  const glass = glassMaterial();
  const mirror = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 1, roughness: 0.02 });
  // rental-car interior: charcoal fabric and plastics instead of the concept's carmine leather
  const interior = new Map<THREE.Material, THREE.Material>();
  const interiorOf = (m: THREE.Material) => {
    if (!interior.has(m)) {
      const c = (m as THREE.MeshStandardMaterial).clone();
      const hsl = { h: 0, s: 0, l: 0 };
      c.color.getHSL(hsl);
      c.color.setRGB(0.035, 0.036, 0.04).multiplyScalar(hsl.l > 0.05 ? 1.6 : 1);
      c.roughness = 0.75; c.metalness = 0;
      interior.set(m, c);
    }
    return interior.get(m)!;
  };
  const dashMat = dash ? new THREE.MeshBasicMaterial({ map: dash.texture, toneMapped: false }) : null;
  const cache = new Map<THREE.Material, THREE.Material>();
  return (m: THREE.Material): THREE.Material => {
    if (cache.has(m)) return cache.get(m)!;
    let out: THREE.Material;
    switch (slotOf(m.name)) {
      case 'paint': out = withPaintMaps(paint as THREE.MeshStandardMaterial, m); break;
      case 'accent': out = accent; break;
      case 'glass': out = glass; break;
      case 'brake': out = withLampMap(lights.brake, m); break;
      case 'head': out = withLampMap(lights.head, m); break;
      case 'signal': out = lights.signal; break;
      case 'mirror': out = mirror; break;
      case 'dash': out = dashMat ?? m; break;
      case 'interior': out = interiorOf(m); break;
      default: out = m;
    }
    cache.set(m, out);
    return out;
  };
}

/** First material in the source scene that is the body paint (key for the remap cache); null for models with their
 *  own colours. */
function paintKey(src: THREE.Object3D): THREE.Material | null {
  let found: THREE.Material | null = null;
  src.traverse((o) => { const m = o as THREE.Mesh; if (!found && m.isMesh && slotOf((m.material as THREE.Material).name) === 'paint') found = m.material as THREE.Material; });
  return found;
}

/** Positions + normals only (non-indexed), for projecting a logo onto several merged parts. */
function shapeOnly(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', g.getAttribute('position'));
  out.setAttribute('normal', g.getAttribute('normal'));
  if (g.index) out.setIndex(g.index);
  return out.index ? out.toNonIndexed() : out;
}

/** What the door logo is projected onto: the paint and the opaque panels around it (accent, trim). A logo taller than
 *  the painted band runs on across them: the luxury car's lower doors are a trim panel that sits just outside the
 *  paint and hid the logo's lower half. Cached per paint geometry, so parked cars of a model share it (and its
 *  logo decal). */
const logoTargets = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
function logoTarget(paint: THREE.BufferGeometry, accent: THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (!accent.length) return paint;
  let t = logoTargets.get(paint);
  if (!t) logoTargets.set(paint, t = mergeGeometries([shapeOnly(paint), ...accent.map(shapeOnly)])!);
  return t;
}

/** Wheel nodes: FL, FR, RL, RR (L = +X), or the older names WheelFrontL … of the default sedan. */
const isWheelNode = (o: THREE.Object3D) => /^(Wheel(Front|Rear)[LR]|[FR][LR])$/.test(o.name);
const WHEEL_ORDER = ['FL', 'FR', 'RL', 'RR'];
const OLD_NAME: Record<string, string> = { FL: 'WheelFrontL', FR: 'WheelFrontR', RL: 'WheelRearL', RR: 'WheelRearR' };
export function wheelNode(root: THREE.Object3D, name: 'FL' | 'FR' | 'RL' | 'RR' | string): THREE.Object3D | undefined {
  return root.getObjectByName(name) ?? root.getObjectByName(OLD_NAME[name]);
}

/**
 * Hero car (player-driven): the full-detail model (body, glass, lamps, cabin). Static parts are merged per material
 * (~10 draw calls on Low/Medium), wheels and steering wheel stay separate so they can move.
 */
export function buildHeroCar(gltf: GLTF, color: THREE.ColorRepresentation, spec: CarSpec = ACTIVE_CAR): CarVisual {
  const D = spec.dims;
  const src = gltf.scene.clone(true);
  const lights = new LightSet();
  const dash = new Dashboard();
  const remap = makeRemap(paintMaterial(color, true), lights, dash);
  const group = new THREE.Group();
  const model = new THREE.Group();
  model.position.y = -D.rideHeight;
  group.add(model);
  src.updateWorldMatrix(true, true);

  const steeringSrc = src.getObjectByName('InteriorSteeringCylinder') ?? null;
  const keep = (o: THREE.Object3D) => isWheelNode(o) || o === steeringSrc;
  const lo = quality.tier !== 'high';
  const smallTrim: THREE.BufferGeometry[] = [];
  const pk = paintKey(src), paintMat = pk ? remap(pk) : null;
  let paintGeo: THREE.BufferGeometry | undefined;
  const own: THREE.BufferGeometry[] = [], accentGeos: THREE.BufferGeometry[] = [];
  for (const [mat, g0] of mergeByMaterial(src, keep, remap)) {
    // the decimated body has faceted normals that read as dents in reflections: smooth below 35° creases
    const geo = mat === paintMat ? (paintGeo = toCreasedNormals(g0, THREE.MathUtils.degToRad(35))) : g0;
    const verts = geo.getAttribute('position').count;
    if ((slotOf(mat.name) === 'accent' || slotOf(mat.name) === 'keep') && !mat.transparent) accentGeos.push(geo);
    // Low/Medium: small untextured-looking bits (floormat, hardware, plate, trim slivers) share one dark draw
    if (lo && verts < 1200 && (slotOf(mat.name) === 'keep' || slotOf(mat.name) === 'interior') && mat.name !== '') { smallTrim.push(stripUV(geo)); continue; }
    const mesh = new THREE.Mesh(geo, mat);
    if (spec.hollowCabin && !mat.transparent) mat.side = THREE.DoubleSide;
    const ownColours = slotOf(mat.name) === 'own';
    if (ownColours) own.push(shapeOnly(geo));
    mesh.castShadow = (verts > (lo ? 10000 : 3000) || ownColours) && !mat.transparent;
    mesh.receiveShadow = true;
    model.add(mesh);
  }
  if (smallTrim.length) model.add(new THREE.Mesh(mergeGeometries(smallTrim)!, new THREE.MeshStandardMaterial({ color: 0x1a1b1d, roughness: 0.7 })));
  // the logo goes on the paint; models with their own colours take it on the whole body
  const shell = paintGeo ?? (own.length ? mergeGeometries(own) ?? undefined : undefined);
  const logo = buildLivery(paintGeo ? logoTarget(paintGeo, accentGeos) : shell, spec.livery);
  if (logo) model.add(logo);
  if (shell && spec.lamps) lights.add(buildLamps(shell, spec.lamps, lights.headGlow, lights.rearGlow), model);

  // steering wheel: keep its node, re-attached to the model so its pose is preserved
  let steering: CarVisual['steering'] = null;
  if (steeringSrc) {
    let node: THREE.Object3D = steeringSrc.clone(true);
    if (lo) {
      // Low/Medium: the 7-part steering wheel becomes one draw in its first material
      let first: THREE.Material | null = null;
      const g = new THREE.Group();
      for (const [mat, geo] of mergeByMaterial(node, () => false, (m) => (first ??= remap(m)))) g.add(new THREE.Mesh(geo, mat));
      node = g;
    } else node.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.material = remap(m.material as THREE.Material); });
    steeringSrc.getWorldPosition(node.position);
    steeringSrc.getWorldQuaternion(node.quaternion);
    model.add(node);
    steering = { node, base: node.quaternion.clone() };
  } else if (spec.driverView !== 'windscreen') {
    // the model's cabin has no steering wheel or instruments: add a wheel and the live cluster in front of the driver
    const c = spec.camera.cockpitEye;
    const node = cockpitWheel();
    node.position.set(c.x, c.y + D.rideHeight - 0.25, c.z + 0.44);
    node.rotation.x = THREE.MathUtils.degToRad(-62); // column (local Y) tilted up toward the driver
    model.add(node);
    steering = { node, base: node.quaternion.clone() };
    const cluster = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.065), new THREE.MeshBasicMaterial({ map: dash.texture, toneMapped: false }));
    cluster.position.set(c.x, c.y + D.rideHeight - 0.13, c.z + 0.66);
    cluster.rotation.set(THREE.MathUtils.degToRad(-12), Math.PI, 0);
    dash.texture.flipY = true; // a three.js plane, not glTF UVs
    model.add(cluster);
  }

  const wheels = WHEEL_ORDER.map((name, i) => {
    const w = wheelNode(src, name);
    const pivot = new THREE.Object3D();
    const spinner = new THREE.Object3D();
    pivot.add(spinner);
    if (!w) {
      // a model whose wheels are part of the body: empty pivots where the wheels are (nothing turns)
      pivot.position.set(i % 2 ? -D.wheelX : D.wheelX, D.wheelCenterY - D.rideHeight, i < 2 ? D.wheelZFront : D.wheelZRear);
      group.add(pivot);
      return pivot;
    }
    w.getWorldPosition(pivot.position);
    pivot.position.y -= D.rideHeight;
    pivot.position.x = Math.sign(pivot.position.x) * D.wheelX; // track from the spec (the model's own sits 16 cm proud)
    let clone: THREE.Object3D = w.clone(true);
    if (quality.tier === 'high') {
      clone.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.material = remap(m.material as THREE.Material); m.castShadow = true; } });
    } else {
      // Low/Medium: bake each wheel into two draws (rim + disc, tyre side + tread), no shadow casting
      const mats = new Map<string, THREE.Material>();
      const group = (m: THREE.Material) => {
        const key = /tire|tyre/i.test(m.name) ? 'tyre' : 'rim';
        if (!mats.has(key)) mats.set(key, remap(m));
        return mats.get(key)!;
      };
      const g = new THREE.Group();
      for (const [mat, geo] of mergeByMaterial(clone, () => false, group)) g.add(new THREE.Mesh(geo, mat));
      // merging bakes relative to the wheel node itself, so keep the node's own (dequantisation) scale. This holds
      // both when the node is the mesh and when it is a group of meshes (a wheel with several materials).
      g.scale.copy(clone.scale);
      clone = g;
    }
    clone.position.set(0, 0, 0);
    w.getWorldQuaternion(clone.quaternion);
    spinner.add(clone);
    group.add(pivot);
    return pivot;
  });

  contactShadows.track(group);
  return lights.bind({
    group, wheels, steering, dashboard: dash,
    setLights: (b: number, h: boolean, r: boolean) => lights.set(b, h, r),
    dispose: () => group.removeFromParent(),
  });
}

/** Steering wheel (rim, three spokes, hub) as one draw; local Y is the column axis. */
function cockpitWheel(): THREE.Mesh {
  const r = 0.185;
  const parts: THREE.BufferGeometry[] = [new THREE.TorusGeometry(r, 0.016, 8, 32).rotateX(Math.PI / 2)];
  for (const a of [0, Math.PI, Math.PI / 2]) { // spokes: left, right, down
    parts.push(new THREE.BoxGeometry(r, 0.012, 0.035).translate(r / 2, 0, 0).rotateY(a));
  }
  parts.push(new THREE.CylinderGeometry(0.055, 0.06, 0.05, 16).translate(0, -0.01, 0));
  const g = mergeGeometries(parts.map((p) => { p.deleteAttribute('uv'); return p.index ? p.toNonIndexed() : p; }))!;
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x18191b, roughness: 0.6 }));
}

// ---------------- low-detail car (parked cars, traffic) ----------------

export interface LoCarParts {
  /** merged body parts per material (model frame shifted to body origin) */
  body: { geometry: THREE.BufferGeometry; slot: Slot; material: THREE.Material }[];
  /** one wheel (tyre + procedural rim), centred, axle along X */
  wheel: THREE.BufferGeometry;
  wheelMaterials: THREE.Material[];
}

const loCache = new WeakMap<GLTF, LoCarParts>();
/** Extract merged geometry of a LOD car once per model; shared by its parked cars (and by instanced traffic). */
export function loCarParts(gltf: GLTF, dims: CarSpec['dims'] = CAR): LoCarParts {
  const cached = loCache.get(gltf);
  if (cached) return cached;
  const src = gltf.scene;
  src.updateWorldMatrix(true, true);
  const byName = new Map<THREE.Material, THREE.Material>();
  const merged = mergeByMaterial(src, isWheelNode, (m) => { byName.set(m, m); return m; });
  const body: LoCarParts['body'] = [];
  // merge everything that is not paint / glass / lights into a single dark trim mesh
  const trim: THREE.BufferGeometry[] = [];
  for (const [mat, geo] of merged) {
    geo.translate(0, -dims.rideHeight, 0);
    const slot = slotOf(mat.name);
    if (slot === 'keep' || slot === 'mirror' || slot === 'dash' || slot === 'signal' || slot === 'interior') trim.push(geo);
    else body.push({ geometry: geo, slot, material: mat });
  }
  if (trim.length) body.push({ geometry: mergeGeometries(trim.map(stripUV))!, slot: 'keep', material: new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.6 }) });
  // wheel: tyre from the model + a simple alloy rim disc (a plain tyre when the model's wheels are part of the body)
  const w = wheelNode(src, 'FL');
  const tyreGeos: THREE.BufferGeometry[] = [];
  if (w) {
    const inv = new THREE.Matrix4().makeTranslation(-w.getWorldPosition(new THREE.Vector3()).x, -dims.wheelCenterY, -w.getWorldPosition(new THREE.Vector3()).z);
    w.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { const g = toFloat32(m.geometry).applyMatrix4(m.matrixWorld).applyMatrix4(inv); tyreGeos.push(stripUV(g.index ? g.toNonIndexed() : g)); } });
  } else tyreGeos.push(stripUV(new THREE.CylinderGeometry(dims.wheelRadius, dims.wheelRadius, 0.22, 16).rotateZ(Math.PI / 2).toNonIndexed()));
  const tyre = mergeGeometries(tyreGeos)!;
  tyre.computeBoundingBox();
  const tb = tyre.boundingBox!, tw = tb.max.x - tb.min.x;
  const rim = new THREE.CylinderGeometry(dims.wheelRadius * 0.62, dims.wheelRadius * 0.62, tw * 0.92, 14).rotateZ(Math.PI / 2).translate((tb.max.x + tb.min.x) / 2, 0, 0).toNonIndexed();
  stripUV(rim);
  const parts: LoCarParts = { body, wheel: tyre, wheelMaterials: [] };
  (parts as LoCarParts & { rim: THREE.BufferGeometry }).rim = rim;
  loCache.set(gltf, parts);
  return parts;
}

/** Reverse triangle winding of a non-indexed geometry (after a mirroring transform). */
function flipWinding(g: THREE.BufferGeometry): void {
  for (const a of Object.values(g.attributes) as THREE.BufferAttribute[]) {
    for (let i = 0; i + 2 < a.count; i += 3) for (let k = 0; k < a.itemSize; k++) {
      const t = a.getComponent(i + 1, k); a.setComponent(i + 1, k, a.getComponent(i + 2, k)); a.setComponent(i + 2, k, t);
    }
  }
}

function stripUV(g: THREE.BufferGeometry): THREE.BufferGeometry {
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  return g;
}

export const loMaterials = {
  tyre: new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.85 }),
  rim: new THREE.MeshStandardMaterial({ color: 0x55595f, roughness: 0.45, metalness: 0.6 }), // bright chrome read as a flat white disc
  glass: new THREE.MeshStandardMaterial({ color: 0x0a0e13, roughness: 0.04, metalness: 0.7, envMapIntensity: 1.6 }),
};

/** Parked / idle drivable car using the LOD model as regular meshes. */
export function buildLoCar(gltf: GLTF, color: THREE.ColorRepresentation, spec: CarSpec = ACTIVE_CAR): CarVisual {
  const D = spec.dims;
  const parts = loCarParts(gltf, D) as LoCarParts & { rim: THREE.BufferGeometry };
  const lights = new LightSet();
  const paint = paintMaterial(color, false);
  const group = new THREE.Group();
  // the black accent panels and the dark trim look the same at parked-car distance: one draw
  const dark = parts.body.filter((p) => p.slot === 'accent' || p.slot === 'keep');
  if (dark.length) group.add(new THREE.Mesh(mergeGeometries(dark.map((p) => stripUV(p.geometry.clone())))!, parts.body.find((p) => p.slot === 'keep')?.material ?? loMaterials.tyre));
  for (const p of parts.body) {
    if (p.slot === 'accent' || p.slot === 'keep') continue;
    const mat = p.slot === 'paint' ? withPaintMaps(paint, p.material) : p.slot === 'glass' ? loMaterials.glass
      : p.slot === 'brake' ? withLampMap(lights.brake, p.material) : p.slot === 'head' ? withLampMap(lights.head, p.material) : p.material;
    const mesh = new THREE.Mesh(p.geometry, mat);
    mesh.castShadow = p.slot === 'paint' || p.slot === 'own';
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  const ownParts = parts.body.filter((p) => p.slot === 'own').map((p) => shapeOnly(p.geometry));
  const paintPart = parts.body.find((p) => p.slot === 'paint')?.geometry;
  const target = paintPart ?? (ownParts.length ? mergeGeometries(ownParts) ?? undefined : undefined);
  const accent = parts.body.filter((p) => p.slot === 'accent' || p.slot === 'keep').map((p) => p.geometry);
  const logo = buildLivery(paintPart ? logoTarget(paintPart, accent) : target, spec.livery, -D.rideHeight);
  if (logo) group.add(logo);
  if (target && spec.lamps) lights.add(buildLamps(target, spec.lamps, lights.headGlow, lights.rearGlow, -D.rideHeight), group);
  // Lo cars are only shown parked (the driven car gets the hero visual), so their wheels are baked into
  // two static meshes (all tyres, all rims) instead of 8 draws; the pivots stay as empty transforms.
  const corners = [[D.wheelX, D.wheelZFront], [-D.wheelX, D.wheelZFront], [D.wheelX, D.wheelZRear], [-D.wheelX, D.wheelZRear]];
  const tyres: THREE.BufferGeometry[] = [], rims: THREE.BufferGeometry[] = [];
  const wheels = corners.map(([x, z]) => {
    const pivot = new THREE.Object3D();
    pivot.add(new THREE.Object3D());
    pivot.position.set(x, D.wheelCenterY - D.rideHeight, z);
    group.add(pivot);
    // mirror the left wheels so the tyre's outer face points outward (negative scale flips winding, so swap it back)
    const m = new THREE.Matrix4().makeTranslation(x, D.wheelCenterY - D.rideHeight, z);
    if (x < 0) m.multiply(new THREE.Matrix4().makeScale(-1, 1, 1));
    for (const [src, out] of [[parts.wheel, tyres], [parts.rim, rims]] as const) {
      const g = src.clone().applyMatrix4(m);
      if (x < 0) flipWinding(g);
      out.push(g);
    }
    return pivot;
  });
  const tyreMesh = new THREE.Mesh(mergeGeometries(tyres)!, loMaterials.tyre);
  tyreMesh.castShadow = true;
  group.add(tyreMesh, new THREE.Mesh(mergeGeometries(rims)!, loMaterials.rim));
  contactShadows.track(group);
  lights.set(0, false, false);
  return lights.bind({ group, wheels, steering: null, dashboard: null, setLights: (b: number, h: boolean, r: boolean) => lights.set(b, h, r), dispose: () => group.removeFromParent() });
}
