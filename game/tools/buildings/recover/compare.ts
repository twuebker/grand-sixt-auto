// The compare page for tools/buildings/recover/render-recovery.mjs: renders an artist-made MegaKit example building and
// its reconstruction from data/buildings/examples/<name>.json side by side from 4 angles, plus a pixel diff.
// Both use the same materials (the example's own, looked up by name), the same lights and the same cameras.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

interface Placement {
  piece: string; position: [number, number, number]; rotationY: number; mirror: boolean;
  scale?: [number, number, number]; stretch?: { from: [number, number]; by: number }; materials?: Record<string, string>;
}
interface Recovered { name: string; placements: Placement[] }
interface Result { image: string; diff: { angle: string; changed: number; building: number; percent: number }[] }
declare global { interface Window { compare(kit: string, json: string, size: number): Promise<Result>; ready: boolean } }

const ANGLES = [
  { name: 'front-left', az: -35 }, { name: 'front-right', az: 35 },
  { name: 'back-right', az: 145 }, { name: 'back-left', az: -145 },
];

window.compare = async (kit, jsonUrl, size) => {
  const rec: Recovered = await (await fetch(jsonUrl)).json();
  const manager = new THREE.LoadingManager();
  // the glTFs reference their textures by bare file name; they live in Textures/
  manager.setURLModifier((url) => (url.endsWith('.png') ? `${kit}/Textures/${url.split('/').pop()}` : url));
  const loader = new GLTFLoader(manager);
  const dir = `${kit}/Exports/glTF (Godot)/`;
  const cache = new Map<string, Promise<THREE.Group>>();
  const load = (name: string) => {
    // COLOR_0/1 are wear and dirt masks for the kit's own shader, not colours: switch vertex colours off everywhere
    if (!cache.has(name)) cache.set(name, loader.loadAsync(encodeURI(`${dir}${name}.gltf`)).then((g) => {
      g.scene.traverse((o) => { if (o instanceof THREE.Mesh) (o.material as THREE.MeshStandardMaterial).vertexColors = false; });
      return g.scene;
    }));
    return cache.get(name)!;
  };

  // original
  const original = await load(rec.name);
  const mats = new Map<string, THREE.Material>();
  original.traverse((o) => { if (o instanceof THREE.Mesh) mats.set((o.material as THREE.Material).name, o.material as THREE.Material); });

  // reconstruction
  const recon = new THREE.Group();
  for (const p of rec.placements) {
    const src = await load(p.piece);
    src.updateMatrixWorld(true);
    const m = new THREE.Matrix4().makeTranslation(...p.position)
      .multiply(new THREE.Matrix4().makeRotationY((p.rotationY * Math.PI) / 180))
      .multiply(new THREE.Matrix4().makeScale(p.mirror ? -1 : 1, 1, 1))
      .multiply(new THREE.Matrix4().makeScale(...(p.scale ?? [1, 1, 1])));
    src.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const g = (o.geometry as THREE.BufferGeometry).clone().applyMatrix4(o.matrixWorld); // piece space (node transform baked)
      if (p.stretch) {
        const [a, b] = p.stretch.from, d = p.stretch.by, pos = g.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          const y = pos.getY(i);
          pos.setY(i, y <= a ? y : y >= b ? y + d : y + ((y - a) / (b - a || 1)) * d);
        }
      }
      g.applyMatrix4(m);
      const own = (o.material as THREE.Material).name;
      const name = p.materials?.[own] ?? own;
      recon.add(new THREE.Mesh(g, mats.get(name) ?? (o.material as THREE.Material)));
    });
  }

  // same lights and cameras for both
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(size, size);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = (obj: THREE.Object3D) => {
    const s = new THREE.Scene();
    s.background = new THREE.Color(0xc9d3dc);
    s.add(new THREE.HemisphereLight(0xdfe9ff, 0x6b5a48, 1.6));
    const sun = new THREE.DirectionalLight(0xfff1dd, 2.4);
    sun.position.set(30, 50, 40);
    s.add(sun, obj);
    return s;
  };
  const sa = scene(original), sb = scene(recon);
  const box = new THREE.Box3().setFromObject(original);
  const c = box.getCenter(new THREE.Vector3()), r = box.getSize(new THREE.Vector3()).length() / 2;
  const cam = new THREE.PerspectiveCamera(35, 1, 0.5, 500);
  const dist = r / Math.sin(THREE.MathUtils.degToRad(17.5)) * 1.02;

  const out = document.createElement('canvas');
  out.width = size * 3; out.height = size * ANGLES.length + 0;
  const ctx = out.getContext('2d')!;
  ctx.font = `${Math.round(size / 22)}px sans-serif`;
  const grab = (s: THREE.Scene) => {
    renderer.render(s, cam);
    const tmp = document.createElement('canvas');
    tmp.width = tmp.height = size;
    const t = tmp.getContext('2d')!;
    t.drawImage(renderer.domElement, 0, 0);
    return t.getImageData(0, 0, size, size);
  };
  const diff: Result['diff'] = [];
  const bg = [0xc9, 0xd3, 0xdc];
  ANGLES.forEach((a, row) => {
    const az = THREE.MathUtils.degToRad(a.az), el = THREE.MathUtils.degToRad(18);
    cam.position.set(c.x + dist * Math.cos(el) * Math.sin(az), c.y + dist * Math.sin(el), c.z + dist * Math.cos(el) * Math.cos(az));
    cam.lookAt(c);
    const A = grab(sa), B = grab(sb);
    const D = new ImageData(size, size);
    let changed = 0, building = 0;
    for (let i = 0; i < A.data.length; i += 4) {
      const isBg = (d: Uint8ClampedArray) => Math.abs(d[i] - bg[0]) < 3 && Math.abs(d[i + 1] - bg[1]) < 3 && Math.abs(d[i + 2] - bg[2]) < 3;
      if (!isBg(A.data) || !isBg(B.data)) building++;
      const dd = Math.max(Math.abs(A.data[i] - B.data[i]), Math.abs(A.data[i + 1] - B.data[i + 1]), Math.abs(A.data[i + 2] - B.data[i + 2]));
      const g = (A.data[i] + A.data[i + 1] + A.data[i + 2]) / 3;
      if (dd > 40) { changed++; D.data.set([255, 0, 40, 255], i); } else D.data.set([g * 0.5 + 90, g * 0.5 + 90, g * 0.5 + 90, 255], i);
    }
    diff.push({ angle: a.name, changed, building, percent: +((100 * changed) / Math.max(1, building)).toFixed(2) });
    ctx.putImageData(A, 0, row * size);
    ctx.putImageData(B, size, row * size);
    ctx.putImageData(D, size * 2, row * size);
    ctx.fillStyle = '#000';
    ctx.fillText(`${a.name}: original`, 10, row * size + size / 18);
    ctx.fillText(`reconstruction (${rec.placements.length} pieces)`, size + 10, row * size + size / 18);
    ctx.fillText(`diff: ${diff[row].percent}% of building pixels`, size * 2 + 10, row * size + size / 18);
  });
  return { image: out.toDataURL('image/png'), diff };
};
window.ready = true;
