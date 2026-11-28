import * as THREE from 'three';
import { quality, isTouch } from '../core/config';
import { createPhysicsWorld, RAPIER } from '../core/physics';
import { loadAssets, makeManager, loadPedestrianModels } from '../core/assets';
import { PostFX } from '../core/postfx';
import { events } from '../core/events';
import { Environment } from '../world/environment';
import { InstanceCuller } from '../world/instanceCuller';
import { buildTileMap } from '../world/tilemap/buildTileMap';
import { Vehicle, type DriveInput } from '../car/vehicle';
import { buildLoCar } from '../car/carModel';
import { FollowCamera, type CameraTarget } from '../camera/followCamera';
import { Input } from '../input/input';
import { Hud } from '../ui/hud';
import { createPlayer, type Pose } from '../player/player';
import { Pedestrians, type Hitter } from './pedestrians';
import { testWalkNetwork, roadGraphWalkNetwork, type WalkNetwork } from './walkNetwork';

/**
 * /characters.html: the player, the pedestrians and one car you can get in and out of.
 * Default: a flat test area with a few blocks. `?map=tiles` loads the tile map instead (sidewalk paths
 * derived from its road graph, crossings on). `?peds=N` sets the count, `?paths` shows the walk network.
 * Keys: E enter/exit, H honk, P paths, [ ] fewer/more pedestrians, plus the usual game controls.
 */
const PHYSICS_DT = 1 / 60;
const ENTER_RADIUS = 4.5;
const params = new URLSearchParams(location.search);

function setProgress(f: number, label?: string) {
  const bar = document.getElementById('loading-bar');
  if (bar) bar.style.width = `${Math.round(f * 100)}%`;
  const txt = document.getElementById('loading-text');
  if (txt && label) txt.textContent = label;
}

/** Flat ground and a few solid blocks (to test walking into walls and the camera pull-in). */
function buildTestArea(scene: THREE.Scene, world: RAPIER.World): void {
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x8d8f91, roughness: 0.95 }));
  ground.receiveShadow = true;
  scene.add(ground);
  world.createCollider(RAPIER.ColliderDesc.cuboid(200, 0.5, 200).setTranslation(0, -0.5, 0));
  const grid = new THREE.GridHelper(400, 80, 0x6d7074, 0x7b7e81);
  (grid.material as THREE.Material).opacity = 0.35;
  (grid.material as THREE.Material).transparent = true;
  grid.position.y = 0.01;
  scene.add(grid);
  const mat = new THREE.MeshStandardMaterial({ color: 0xc9c2b6, roughness: 0.9 });
  const box = (x: number, z: number, w: number, d: number, h: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, h / 2, z);
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
    world.createCollider(RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2).setTranslation(x, h / 2, z));
  };
  for (const [cx, cz] of [[-55, -55], [55, -55], [-55, 55], [55, 55]]) box(cx, cz, 20, 20, 14);
  box(0, 0, 12, 12, 6);
  box(-65, 18, 30, 8, 9);
}

async function start() {
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false });
  renderer.setPixelRatio(quality.pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.info.autoReset = false;
  document.getElementById('app')!.appendChild(renderer.domElement);

  setProgress(0.02, `Loading (${quality.tier} quality)…`);
  const manager = makeManager((f) => setProgress(0.02 + f * 0.8));
  const [world, assets, models] = await Promise.all([createPhysicsWorld(), loadAssets(manager, renderer), loadPedestrianModels()]);
  setProgress(0.9, 'Building…');
  await new Promise((r) => setTimeout(r, 0));

  const scene = new THREE.Scene();
  const env = new Environment(scene, renderer, assets);
  InstanceCuller.attachShadowCamera(env.sun);

  // ---------- world: test area or tile map ----------
  const useTiles = params.get('map') === 'tiles';
  let net: WalkNetwork;
  let playerPose: Pose, carPose: Pose;
  let mapUpdate: ((cam: THREE.Camera, focus: THREE.Vector3) => void) | null = null;
  if (useTiles) {
    const map = buildTileMap(world, assets);
    scene.add(map.root);
    net = roadGraphWalkNetwork(map.roadGraph, map.groundAt);
    playerPose = map.spawnPoints.showroom;
    carPose = map.spawnPoints.playerCar;
    mapUpdate = (c, f) => map.update(c, f);
  } else {
    buildTestArea(scene, world);
    net = testWalkNetwork();
    playerPose = { position: new THREE.Vector3(-17, 0, 19.5), yaw: Math.PI / 2 };
    carPose = { position: new THREE.Vector3(-14, 0, 22), yaw: Math.PI / 2 };
  }

  const car = new Vehicle(scene, world, carPose.position, carPose.yaw, buildLoCar(assets.carLo, 0x2a4466));
  const player = createPlayer({ scene, world, spawn: playerPose, model: models[0] });
  const peds = new Pedestrians(scene, net, { count: params.has('peds') ? +params.get('peds')! : quality.pedCount, crossings: useTiles });
  peds.setModels(models);
  peds.showDebug(params.has('paths'));

  const cam = new FollowCamera(world, window.innerWidth / window.innerHeight, quality.cameraFar);
  cam.setYaw(playerPose.yaw);
  const post = new PostFX(renderer, scene, cam.camera);
  const input = new Input(renderer.domElement);
  const hud = new Hud();

  // ---------- events (log what the game would react to) ----------
  const log: string[] = [];
  const logEvent = (s: string) => { log.unshift(`${new Date().toLocaleTimeString()} ${s}`); log.length = Math.min(log.length, 4); renderPanel(); };
  events.on('crash', (e) => { logEvent(`crash ${e.what ?? ''} ${e.speed.toFixed(1)} m/s`); hud.toast('SORRY!'); });
  events.on('playerEnteredCar', (e) => logEvent(`playerEnteredCar ${e.carId}`));
  events.on('playerExitedCar', (e) => logEvent(`playerExitedCar ${e.carId}`));
  peds.onHit = (speed, carId) => events.emit('crash', { carId, speed, what: 'pedestrian' });

  // ---------- panel ----------
  let showPaths = params.has('paths');
  const panel = document.getElementById('dev-panel')!;
  let frameMs = 16;
  function renderPanel() {
    panel.innerHTML = `
      <div class="mp-title">Characters <small>${quality.tier} · ${useTiles ? 'tile map' : 'test area'}</small></div>
      <div class="mp-row">
        <button data-a="paths" class="${showPaths ? 'on' : ''}">Paths</button>
        <button data-a="less">− peds</button><button data-a="more">+ peds</button>
        <button data-a="honk">Honk</button>
      </div>
      <div class="mp-stat">peds <b>${peds.liveCount}</b> / ${peds.count} · <b>${frameMs.toFixed(1)}</b> ms/frame · player: ${player.state}</div>
      <div class="mp-row mp-q">Quality: ${['low', 'medium', 'high'].map((q) => `<a href="?${new URLSearchParams({ ...Object.fromEntries(params), quality: q })}"${q === quality.tier ? ' class="on"' : ''}>${q}</a>`).join(' ')}
        · <a href="?${useTiles ? '' : 'map=tiles'}">${useTiles ? 'test area' : 'tile map'}</a></div>
      <div class="mp-log">${log.join('<br>')}</div>
      <div class="mp-help">${isTouch ? 'Joystick to walk (push fully to run), E to get in.' : '<kbd>WASD</kbd> walk · <kbd>Shift</kbd> run · <kbd>E</kbd> car · <kbd>H</kbd> honk · <kbd>P</kbd> paths · <kbd>[</kbd> <kbd>]</kbd> peds'}</div>`;
  }
  renderPanel();
  const act = (a: string | undefined) => {
    if (a === 'paths') { showPaths = !showPaths; peds.showDebug(showPaths); }
    if (a === 'less') peds.count = Math.max(0, peds.count - 5);
    if (a === 'more') peds.count = peds.count + 5;
    if (a === 'honk') honk = true;
    renderPanel();
  };
  panel.addEventListener('click', (e) => act((e.target as HTMLElement).closest('button')?.dataset.a));
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.code === 'KeyP') act('paths');
    if (e.code === 'BracketLeft') act('less');
    if (e.code === 'BracketRight') act('more');
  });

  const resize = () => {
    renderer.setPixelRatio(quality.pixelRatio);
    renderer.setSize(window.innerWidth, window.innerHeight);
    post.setSize(window.innerWidth, window.innerHeight);
    cam.camera.aspect = window.innerWidth / window.innerHeight;
    cam.camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);

  setProgress(1, 'Ready');
  document.getElementById('loading')?.classList.add('done');
  setTimeout(() => document.getElementById('loading')?.remove(), 450);

  // ---------- loop ----------
  let driving = false;
  let honk = false;
  const setDriving = (on: boolean) => { driving = on; car.occupied = on; input.setOnFoot(!on); hud.setMode(on, cam.modeName); };
  setDriving(false);
  const drive: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  const hitters: Hitter[] = [{ position: new THREE.Vector3(), forward: new THREE.Vector3(), velocity: new THREE.Vector3(), player: true, carId: car.spec.id }];
  const focus = new THREE.Vector3(), tmp = new THREE.Vector3();
  const stats = { calls: 0, triangles: 0 };
  const clock = new THREE.Clock();
  let panelTimer = 0;
  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.1);
    frameMs += (dt * 1000 - frameMs) * 0.05;
    input.update();
    const s = input.state;
    if (s.enter) {
      if (driving) { player.exitVehicle(car); setDriving(false); events.emit('playerExitedCar', { carId: car.spec.id }); }
      else if (player.active && car.position(tmp).distanceTo(player.position(focus)) < ENTER_RADIUS) {
        player.enterVehicle(car, () => { setDriving(true); events.emit('playerEnteredCar', { carId: car.spec.id }); });
      }
    }
    if (s.camera) { cam.cycleMode(); hud.setMode(driving, cam.modeName); }
    if (s.reset && driving) car.flipUpright();
    drive.throttle = s.throttle; drive.brake = s.brake; drive.steer = s.moveX; drive.handbrake = s.handbrake;

    const n = Math.max(1, Math.ceil(dt / PHYSICS_DT - 0.01));
    const h = dt / n;
    world.timestep = h;
    for (let k = 0; k < n; k++) {
      car.prePhysics(h, driving ? drive : null);
      if (!driving) player.update(h, s, cam.viewYaw);
      world.step();
    }
    car.sync(dt);
    if (!driving) player.sync(dt);

    car.position(hitters[0].position); car.forward(hitters[0].forward); car.velocity(hitters[0].velocity);
    if ((s.horn || honk) && driving) peds.scare(hitters[0].position, 18);
    honk = false;
    if (driving) car.position(focus); else player.position(focus);
    peds.update(dt, focus, cam.camera, hitters, driving ? null : player.position(tmp));

    let target: CameraTarget;
    if (driving) { target = { kind: 'car', vehicle: car }; hud.setSpeed(car.speed, car.telemetry.gear); hud.showPrompt(null); }
    else {
      target = { kind: 'foot', position: focus.clone(), facingYaw: player.facingYaw, moving: Math.abs(s.moveX) + Math.abs(s.moveY) > 0.1 };
      const near = player.active && car.position(tmp).distanceTo(focus) < ENTER_RADIUS;
      hud.showPrompt(near ? (isTouch ? 'Tap E to drive' : 'Press E to drive') : null);
    }
    cam.update(dt, s, target);
    env.follow(focus);
    mapUpdate?.(cam.camera, focus);
    renderer.info.reset();
    post.render(dt);
    stats.calls = renderer.info.render.calls;
    stats.triangles = renderer.info.render.triangles;
    hud.tick(dt, stats.calls, stats.triangles, quality.tier);
    input.endFrame();
    panelTimer -= dt;
    if (panelTimer <= 0) { panelTimer = 0.5; renderPanel(); }
  });

  Object.assign(window, {
    game: {
      scene, world, player, peds, cam, renderer, stats, events, THREE, vehicles: [car],
      get driving() { return driving ? car : null; },
      get quality() { return quality.tier; },
    },
  });
}

start().catch((e) => {
  console.error(e);
  const el = document.getElementById('loading-text');
  if (el) el.textContent = `Failed to start: ${e}`;
});
