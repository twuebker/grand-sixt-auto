import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { quality, isTouch } from '../../core/config';
import { createPhysicsWorld } from '../../core/physics';
import { loadAssets, makeManager } from '../../core/assets';
import { PostFX } from '../../core/postfx';
import { Environment } from '../environment';
import { InstanceCuller } from '../instanceCuller';
import { Vehicle, type DriveInput } from '../../car/vehicle';
import { buildLoCar } from '../../car/carModel';
import { FollowCamera } from '../../camera/followCamera';
import { Input } from '../../input/input';
import { Hud } from '../../ui/hud';
import { buildTileMap } from './buildTileMap';
import { loadBuildingKit } from '../buildings/buildingKit';
import { roadGraphOverlay, GRAPH_COLORS } from './debugOverlay';
import type { RoadLane } from './types';

/**
 * /map.html: the tile map on its own. Fly around (drag / pinch / scroll) or drive the test car
 * from wherever you are. G toggles the road graph, V switches fly ↔ drive, F toggles fog.
 * URL flags: ?graph shows the road graph at start, ?drive starts in the car, plus the usual ?quality=.
 */
const PHYSICS_DT = 1 / 60;
const params = new URLSearchParams(location.search);

function setProgress(f: number, label?: string) {
  const bar = document.getElementById('loading-bar');
  if (bar) bar.style.width = `${Math.round(f * 100)}%`;
  const txt = document.getElementById('loading-text');
  if (txt && label) txt.textContent = label;
}

async function start() {
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false });
  renderer.setPixelRatio(quality.pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = quality.softShadows ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
  renderer.info.autoReset = false;
  document.getElementById('app')!.appendChild(renderer.domElement);

  setProgress(0.02, `Loading (${quality.tier} quality)…`);
  const manager = makeManager((f) => setProgress(0.02 + f * 0.88));
  const [world, assets, kit] = await Promise.all([
    createPhysicsWorld(), loadAssets(manager, renderer),
    loadBuildingKit({ hi: quality.tier === 'high', normals: quality.normalMaps }),
  ]);
  setProgress(0.92, 'Building map…');
  await new Promise((r) => setTimeout(r, 0));

  const scene = new THREE.Scene();
  const env = new Environment(scene, renderer, assets);
  InstanceCuller.attachShadowCamera(env.sun);
  const t0 = performance.now();
  const map = buildTileMap(world, assets, { kit });
  const buildMs = performance.now() - t0;
  scene.add(map.root);
  const graph = roadGraphOverlay(map.roadGraph);
  graph.visible = params.has('graph');
  scene.add(graph);
  console.info(`tile map built in ${buildMs.toFixed(0)} ms: ${map.roadGraph.nodes.length} nodes, ${map.roadGraph.lanes.length} lanes, ${map.colliders.length} colliders`);

  // ---------- camera: one camera, driven either by MapControls (fly) or by the chase cam (drive) ----------
  const follow = new FollowCamera(world, window.innerWidth / window.innerHeight, quality.cameraFar);
  const camera = follow.camera;
  const controls = new MapControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.47;
  controls.minDistance = 4;
  controls.maxDistance = 900;
  const sp = map.spawnPoints.showroom.position;
  controls.target.set(sp.x + 30, 0, sp.z - 20);
  camera.position.set(sp.x - 40, 70, sp.z + 60);
  controls.update();
  const post = new PostFX(renderer, scene, camera);

  // ---------- the test car ----------
  const cp = map.spawnPoints.playerCar;
  const car = new Vehicle(scene, world, cp.position, cp.yaw, buildLoCar(assets.carLo, 0x2a4466));
  car.occupied = true;
  const input = new Input(renderer.domElement);
  const hud = new Hud();
  const drive: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };

  // ---------- UI ----------
  const panel = document.getElementById('map-panel')!;
  panel.innerHTML = `
    <div class="mp-title">Tile map <small>${quality.tier}</small></div>
    <div class="mp-row">
      <button data-a="mode">Drive</button><button data-a="graph">Road graph</button><button data-a="fog">Fog</button><button data-a="top">Top view</button>
    </div>
    <div class="mp-row mp-q">Quality: ${['low', 'medium', 'high'].map((q) => `<a href="?quality=${q}${graph.visible ? '&graph' : ''}"${q === quality.tier ? ' class="on"' : ''}>${q}</a>`).join(' ')}</div>
    <div class="mp-legend" hidden>
      ${[['slow', '≤ 30 km/h'], ['medium', '50 km/h'], ['fast', '80 km/h'], ['straight', 'junction: straight'], ['left', 'left'], ['right', 'right']]
        .map(([k, t]) => `<span><i style="background:#${GRAPH_COLORS[k as keyof typeof GRAPH_COLORS].toString(16).padStart(6, '0')}"></i>${t}</span>`).join('')}
    </div>
    <div class="mp-help">${isTouch ? 'Drag to pan, pinch to zoom, two fingers to rotate.' : '<kbd>V</kbd> fly / drive · <kbd>G</kbd> graph · <kbd>F</kbd> fog · <kbd>C</kbd> camera · <kbd>R</kbd> reset car<br>Fly: drag to pan, right-drag to rotate, scroll to zoom.'}</div>`;
  const btn = (a: string) => panel.querySelector<HTMLButtonElement>(`[data-a="${a}"]`)!;
  const legend = panel.querySelector<HTMLElement>('.mp-legend')!;

  let driving = false;
  const setGraph = (on: boolean) => { graph.visible = on; btn('graph').classList.toggle('on', on); legend.hidden = !on; };
  setGraph(graph.visible);
  const baseFog = scene.fog;
  const setFog = (on: boolean) => {
    scene.fog = on ? baseFog : null;
    camera.far = on ? quality.cameraFar : 3000;
    camera.updateProjectionMatrix();
    btn('fog').classList.toggle('on', on);
  };
  setFog(true);

  const nearestLanePoint = (p: THREE.Vector3): { pos: THREE.Vector3; yaw: number } | null => {
    let best: { pos: THREE.Vector3; yaw: number } | null = null, bestD = Infinity;
    const q = new THREE.Vector3(), ab = new THREE.Vector3();
    for (const l of map.roadGraph.lanes as RoadLane[]) {
      for (let k = 1; k < l.points.length; k++) {
        const a = l.points[k - 1], b = l.points[k];
        ab.subVectors(b, a);
        const t = THREE.MathUtils.clamp(q.subVectors(p, a).dot(ab) / ab.lengthSq(), 0, 1);
        q.copy(a).addScaledVector(ab, t);
        const d = q.distanceToSquared(p);
        if (d < bestD) { bestD = d; best = { pos: q.clone(), yaw: Math.atan2(ab.x, ab.z) }; }
      }
    }
    return best;
  };
  const placeCar = (pos: THREE.Vector3, yaw: number) => {
    const qy = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    car.body.setTranslation({ x: pos.x, y: pos.y + car.spec.dims.rideHeight + 0.3, z: pos.z }, true);
    car.body.setRotation({ x: qy.x, y: qy.y, z: qy.z, w: qy.w }, true);
    car.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    car.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    follow.setYaw(yaw);
  };
  const setDriving = (on: boolean) => {
    driving = on;
    controls.enabled = !on;
    document.body.classList.toggle('fly', !on);
    input.setOnFoot(false);
    hud.setMode(on, follow.modeName);
    btn('mode').textContent = on ? 'Fly' : 'Drive';
    if (on) {
      // drive from where you were looking, if that's far from the car
      const carPos = car.position(new THREE.Vector3());
      if (carPos.distanceTo(controls.target) > 40) {
        const n = nearestLanePoint(controls.target);
        if (n) placeCar(n.pos, n.yaw);
      }
    } else {
      const p = car.position(new THREE.Vector3());
      controls.target.copy(p).setY(0);
      controls.update();
    }
  };
  setDriving(params.has('drive'));

  const topView = () => {
    if (driving) setDriving(false);
    setFog(false);
    controls.target.set(0, 0, 0);
    camera.position.set(0, 760, 1);
    controls.update();
  };
  panel.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest('button')?.dataset.a;
    if (a === 'mode') setDriving(!driving);
    if (a === 'graph') setGraph(!graph.visible);
    if (a === 'fog') setFog(scene.fog === null);
    if (a === 'top') topView();
  });
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.code === 'KeyV') setDriving(!driving);
    if (e.code === 'KeyG') setGraph(!graph.visible);
    if (e.code === 'KeyF') setFog(scene.fog === null);
    if (e.code === 'KeyT') topView();
  });

  const resize = () => {
    renderer.setPixelRatio(quality.pixelRatio);
    renderer.setSize(window.innerWidth, window.innerHeight);
    post.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);

  setProgress(1, 'Ready');
  document.getElementById('loading')?.classList.add('done');
  setTimeout(() => document.getElementById('loading')?.remove(), 450);

  const clock = new THREE.Clock();
  const focus = new THREE.Vector3();
  const stats = { calls: 0, triangles: 0, buildMs };
  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.1);
    input.update();
    const s = input.state;
    if (driving) {
      drive.throttle = s.throttle; drive.brake = s.brake; drive.steer = s.moveX; drive.handbrake = s.handbrake;
      if (s.camera) { follow.cycleMode(); hud.setMode(true, follow.modeName); }
      if (s.reset) car.flipUpright();
    }
    const n = Math.max(1, Math.ceil(dt / PHYSICS_DT - 0.01));
    world.timestep = dt / n;
    for (let k = 0; k < n; k++) {
      car.prePhysics(dt / n, driving ? drive : null);
      world.step();
    }
    car.sync(dt);

    if (driving) {
      follow.update(dt, s, { kind: 'car', vehicle: car });
      car.position(focus);
      hud.setSpeed(car.speed, car.telemetry.gear);
    } else {
      controls.update();
      focus.copy(controls.target);
    }
    env.follow(focus);
    map.update(camera, focus);
    renderer.info.reset();
    post.render(dt);
    stats.calls = renderer.info.render.calls;
    stats.triangles = renderer.info.render.triangles;
    hud.tick(dt, stats.calls, stats.triangles, quality.tier);
    input.endFrame();
  });

  Object.assign(window, { mapDev: { map, scene, world, car, camera, controls, renderer, stats, setDriving, setGraph, setFog, topView, placeCar, nearestLanePoint, THREE } });
}

start().catch((e) => {
  console.error(e);
  const el = document.getElementById('loading-text');
  if (el) el.textContent = `Failed to start: ${e}`;
});
