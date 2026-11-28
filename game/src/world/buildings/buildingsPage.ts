import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { quality } from '../../core/config';
import { loadAssets, makeManager } from '../../core/assets';
import { Environment } from '../environment';
import { loadBuildingKit } from './buildingKit';

/**
 * /buildings.html: every MegaKit building type in a row under the game's lighting. Front row: full 3D (desktop
 * High only), back row: the flat baked version used on phones and at a distance. Drag to look around.
 * URL: ?quality=low|medium|high, ?flat (flat row only).
 */
async function start() {
  const params = new URLSearchParams(location.search);
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(quality.pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.info.autoReset = false;
  document.getElementById('app')!.appendChild(renderer.domElement);

  const hi = quality.tier === 'high' && !params.has('flat');
  const [assets, kit] = await Promise.all([
    loadAssets(makeManager(() => {}), renderer),
    loadBuildingKit({ hi, normals: quality.normalMaps }),
  ]);
  const scene = new THREE.Scene();
  const env = new Environment(scene, renderer, assets);
  scene.fog = null;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1000, 1000).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x8a8984, roughness: 0.95 }));
  ground.receiveShadow = true;
  scene.add(ground);

  // one row per version, types side by side with 6 m gaps
  const rows: [string, (t: (typeof kit.types)[number]) => THREE.BufferGeometry | null, THREE.Material | null][] = [
    ['flat', (t) => t.flat, kit.flatMaterial],
    ['3D', (t) => t.hi, kit.hiMaterial],
  ];
  const width = kit.types.reduce((s, t) => s + t.footprint[0] + 6, -6);
  let tris = 0;
  rows.forEach(([, geo, mat], r) => {
    if (!mat) return;
    let x = -width / 2;
    for (const t of kit.types) {
      const g = geo(t);
      if (!g) continue;
      const m = new THREE.Mesh(g, mat);
      m.position.set(x + t.footprint[0] / 2, 0, r * -80);
      m.castShadow = m.receiveShadow = true;
      scene.add(m);
      x += t.footprint[0] + 6;
      tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
    }
  });
  const panel = document.getElementById('bp')!;
  panel.innerHTML = `<b>Building types</b> · ${kit.types.length} types · ${quality.tier}<br>` +
    `Front row: flat (phones, distance)${kit.hiMaterial ? ' · back row: full 3D (desktop High, near)' : ''}<br><span id="bp-stats"></span>`;

  const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.5, 2000);
  camera.position.set(-width / 2 - 10, 14, 45);
  const controls = new MapControls(camera, renderer.domElement);
  controls.target.set(-width / 2 + 30, 10, -10);
  controls.enableDamping = true;
  controls.update();
  env.follow(controls.target);
  env.sun.shadow.camera.left = -width / 2 - 20; env.sun.shadow.camera.right = width / 2 + 20;
  env.sun.shadow.camera.top = 120; env.sun.shadow.camera.bottom = -120; env.sun.shadow.camera.far = 600;
  env.sun.shadow.camera.updateProjectionMatrix();
  env.sun.target.position.set(0, 0, -20); env.sun.position.copy(assets.sun.dir).multiplyScalar(250).add(env.sun.target.position);

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight);
  });
  const stats = document.getElementById('bp-stats')!;
  renderer.setAnimationLoop(() => {
    controls.update();
    renderer.info.reset();
    renderer.render(scene, camera);
    stats.textContent = `${renderer.info.render.calls} draws · ${(renderer.info.render.triangles / 1000).toFixed(0)}k tris on screen · ${(tris / 1000).toFixed(0)}k in scene`;
  });
  /** look at building type i of row r (0 flat, 1 3D) from street level, `dist` m in front */
  const look = (i: number, r = 0, dist = 30, height = 1.7) => {
    let x = -width / 2;
    for (let k = 0; k < i; k++) x += kit.types[k].footprint[0] + 6;
    const t = kit.types[i];
    x += t.footprint[0] / 2;
    const z = r * -80 + t.footprint[1] / 2;
    camera.position.set(x - dist * 0.35, height, z + dist);
    controls.target.set(x, Math.min(t.height * 0.5, 12), z);
    controls.update();
  };
  Object.assign(window, { buildingsDev: { scene, camera, controls, renderer, kit, look, ready: true } });
}
start();
