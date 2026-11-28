import * as THREE from 'three';
import { quality, isTouch, settingsFor, qualityLocked, type Tier } from './core/config';
import { createPhysicsWorld, castStatic, RAPIER } from './core/physics';
import { loadAssets, makeManager, loadPedestrianModels, loadHeroModel, loadFurniture } from './core/assets';
import { PostFX } from './core/postfx';
import { Environment } from './world/environment';
import { buildCity } from './world/city';
import { InstanceCuller } from './world/instanceCuller';
import { DynamicProps } from './world/props';
import { contactShadows } from './car/contactShadow';
import { DEFAULT_CAR } from './car/carSpec';
import { readHandlingFlags } from './car/handlingFlags';
import { roadCoord, ROAD_W, LANE_OFFSET } from './world/layout';
import { Vehicle, type DriveInput } from './car/vehicle';
import { buildHeroCar, buildLoCar, type CarVisual } from './car/carModel';
import { Player } from './player/player';
import { Traffic, type Obstacle } from './traffic/traffic';
import { TrafficSignals } from './traffic/signals';
import { Pedestrians, type Hitter } from './people/pedestrians';
import { AnimatedPedPool } from './people/animatedPeds';
import { FollowCamera, type CameraTarget } from './camera/followCamera';
import { Input } from './input/input';
import { Hud } from './ui/hud';
import { CarAudio } from './audio/carAudio';

const ENTER_RADIUS = 4.5;
const PHYSICS_DT = 1 / 60;

function setProgress(f: number, label?: string) {
  const bar = document.getElementById('loading-bar');
  if (bar) bar.style.width = `${Math.round(f * 100)}%`;
  const txt = document.getElementById('loading-text');
  if (txt && label) txt.textContent = label;
}

async function main() {
  // ---------- renderer ----------
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false });
  renderer.setPixelRatio(quality.pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = quality.softShadows ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
  renderer.info.autoReset = false;
  document.getElementById('app')!.appendChild(renderer.domElement);

  // physics wasm and assets download in parallel
  setProgress(0.02, `Loading (${quality.tier} quality)…`);
  const manager = makeManager((f) => setProgress(0.02 + f * 0.88));
  // ?car= / ?esc= / ?tyre= (car/handlingFlags.ts); a catalog car's JSON is fetched alongside
  const [world, assets, handling] = await Promise.all([createPhysicsWorld(), loadAssets(manager, renderer), readHandlingFlags()]);
  performance.mark('critical-assets-loaded'); // tools/load-profile.mjs splits the waterfall here
  setProgress(0.92, 'Building city…');
  await new Promise((r) => setTimeout(r, 0));

  const scene = new THREE.Scene();
  const env = new Environment(scene, renderer, assets);
  const { culler, addFurniture } = buildCity(scene, world, assets);
  let cullerDirty = false;
  InstanceCuller.attachShadowCamera(env.sun);
  const props = new DynamicProps(scene, world);
  contactShadows.attach(scene, DEFAULT_CAR.dims);

  // spawn: player on the sidewalk next to the test-drive car on the main street (road 2, heading +X)
  const laneZ = roadCoord(2) + LANE_OFFSET;
  const carSpawn = new THREE.Vector3(roadCoord(1) + ROAD_W / 2 + 4, 0, laneZ);
  const playerSpawn = new THREE.Vector3(carSpawn.x - 1.5, 0.15, roadCoord(2) + ROAD_W / 2 + 1.2);

  // one hero (full detail) visual follows whichever car the player drives; others use the LOD model
  // only the test-drive car takes the selected spec
  const vopts = { esc: handling.esc, legacyTyres: handling.legacy };
  const colors = [handling.spec.paint ?? 0x2a4466, 0xa7acb2, 0x7a1418]; // hero: dark blue metallic; parked: silver, deep red
  // the full-detail hero model streams in after the first frame; until then every car shows the LOD model
  let hero: CarVisual | null = null;
  let heroHolder: Vehicle | null = null;
  const loVisuals: CarVisual[] = colors.map((c) => buildLoCar(assets.carLo, c));
  const heroColors = new Map<CarVisual, number>();
  const vehicles: Vehicle[] = [
    new Vehicle(scene, world, carSpawn, Math.PI / 2, loVisuals[0], handling.spec, vopts),
    new Vehicle(scene, world, new THREE.Vector3(roadCoord(1) - LANE_OFFSET, 0, roadCoord(2) + 20), Math.PI, loVisuals[1], undefined, vopts),
    new Vehicle(scene, world, new THREE.Vector3(roadCoord(3) + 16, 0, roadCoord(3) - LANE_OFFSET), -Math.PI / 2, loVisuals[2], undefined, vopts),
  ];
  vehicles.forEach((v, i) => heroColors.set(v.visual, colors[i]));
  const vehicleLo = new Map<Vehicle, CarVisual>(vehicles.map((v) => [v, v.visual]));
  let heroPaint: THREE.MeshPhysicalMaterial | null = null;
  const giveHero = (v: Vehicle | null) => {
    heroHolder = v;
    if (!hero) return;
    for (const veh of vehicles) if (veh.visual === hero && veh !== v) veh.setVisual(vehicleLo.get(veh)!);
    if (v && v.visual !== hero) {
      heroPaint?.color.setHex(heroColors.get(vehicleLo.get(v)!) ?? colors[0]);
      v.setVisual(hero);
    }
  };
  // the parked test-drive car shows full detail from the start
  giveHero(vehicles[0]);

  const player = new Player(scene, world, playerSpawn);
  const signals = new TrafficSignals(world);
  scene.add(signals.mesh);
  culler.register(signals.mesh, quality.cameraFar * 0.5);
  const traffic = new Traffic(scene, world, carSpawn, assets.carLo, signals);
  const peds = new Pedestrians(scene);

  const cam = new FollowCamera(world, window.innerWidth / window.innerHeight, quality.cameraFar);
  cam.setYaw(2.55);
  const post = new PostFX(renderer, scene, cam.camera);

  // streamed after the first frame; shaders are compiled before the models appear, so there is no hitch
  loadHeroModel().then(async (gltf) => {
    const h = buildHeroCar(gltf, colors[0]);
    await renderer.compileAsync(h.group, cam.camera, scene);
    h.group.traverse((o) => { const mm = (o as THREE.Mesh).material as THREE.MeshPhysicalMaterial; if (!heroPaint && mm && mm.clearcoat === 1 && mm.metalness > 0.5) heroPaint = mm; });
    hero = h;
    giveHero(heroHolder);
  }).catch((e) => console.warn('hero car model failed to load; keeping the LOD model', e));
  loadFurniture().then((f) => { addFurniture(f); cullerDirty = true; })
    .catch((e) => console.warn('street furniture failed to load', e));
  const input = new Input(renderer.domElement);
  const hud = new Hud();
  const audio = new CarAudio();
  peds.onHit = () => hud.toast(['OUCH!', 'SORRY!', 'WATCH IT!'][Math.floor(Math.random() * 3)]);

  let pedPool: AnimatedPedPool | null = null;
  // animated characters are fetched after the game is already playable
  loadPedestrianModels().then((models) => {
    player.setModel(models[0]);
    pedPool = new AnimatedPedPool(scene, models, quality.animatedPeds);
  }).catch((e) => console.warn('pedestrian models failed to load', e));

  let driving: Vehicle | null = null;
  const setDriving = (v: Vehicle | null) => {
    driving = v;
    input.setOnFoot(!v);
    hud.setMode(!!v, cam.modeName);
  };
  setDriving(null);

  const resize = () => {
    renderer.setPixelRatio(quality.pixelRatio);
    renderer.setSize(window.innerWidth, window.innerHeight);
    post.setSize(window.innerWidth, window.innerHeight);
    cam.camera.aspect = window.innerWidth / window.innerHeight;
    cam.camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);

  // ---------- fps governor: step down a tier if the device can't keep up ----------
  let govTime = 0, govFrames = 0, govStrikes = 0;
  const applyTier = (tier: Tier) => {
    Object.assign(quality, { ...settingsFor(tier), textureRes: quality.textureRes, trafficCount: quality.trafficCount, pedCount: quality.pedCount, treeDetail: quality.treeDetail, normalMaps: quality.normalMaps });
    renderer.shadowMap.type = quality.softShadows ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    env.sun.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
    env.sun.shadow.map?.dispose();
    (env.sun.shadow as { map: THREE.WebGLRenderTarget | null }).map = null;
    env.applyShadowRange();
    culler.shadowRadius = quality.shadowRange;
    post.build();
    resize();
    hud.toast(`Quality → ${tier.toUpperCase()}`);
  };
  const governor = (dt: number) => {
    if (qualityLocked || quality.tier === 'low') return;
    govTime += dt; govFrames++;
    if (govTime < 2.5) return;
    const fps = govFrames / govTime;
    govTime = 0; govFrames = 0;
    const floor = quality.tier === 'high' ? 45 : 28;
    govStrikes = fps < floor ? govStrikes + 1 : 0;
    if (govStrikes >= 2) { govStrikes = 0; applyTier(quality.tier === 'high' ? 'medium' : 'low'); }
  };

  // ---------- enter / exit ----------
  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
  const nearestVehicle = (): Vehicle | null => {
    const pp = player.position(tmp);
    let best: Vehicle | null = null, bestD = ENTER_RADIUS;
    for (const v of vehicles) {
      const d = v.position(tmp2).setY(pp.y).distanceTo(pp);
      if (d < bestD) { bestD = d; best = v; }
    }
    return best;
  };
  const exitVehicle = (v: Vehicle) => {
    const c = v.position(new THREE.Vector3());
    const spots = [v.exitPoint(new THREE.Vector3())];
    const fwd = v.forward(new THREE.Vector3()).setY(0).normalize();
    spots.push(c.clone().addScaledVector(new THREE.Vector3(fwd.z, 0, -fwd.x), -2.0), c.clone().addScaledVector(fwd, -3.6));
    let spot = spots[spots.length - 1];
    for (const s of spots) {
      const d = s.clone().sub(c).setY(0);
      const len = d.length();
      if (castStatic(world, c.x, c.y + 0.3, c.z, d.x / len, 0, d.z / len, len + 0.5) === null) { spot = s; break; }
    }
    spot.y = Math.max(c.y - 0.5, 0.2);
    player.setActive(true, spot, Math.atan2(fwd.x, fwd.z));
    v.occupied = false;
    setDriving(null);
  };

  // ---------- loop ----------
  const drive: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  const obstacles: Obstacle[] = [];
  const hitters: Hitter[] = [{ position: new THREE.Vector3(), forward: new THREE.Vector3(), velocity: new THREE.Vector3() }];
  const focus = new THREE.Vector3();
  const clock = new THREE.Clock();
  const playerObstacle: Obstacle = { position: new THREE.Vector3(), radius: 0.5 };
  const vehicleObstacles: Obstacle[] = vehicles.map(() => ({ position: new THREE.Vector3(), radius: 1.1 }));
  const stats = { calls: 0, triangles: 0 };

  setProgress(1, 'Ready');
  document.getElementById('loading')?.classList.add('done');
  setTimeout(() => document.getElementById('loading')?.remove(), 450);

  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.1);
    input.update();
    const s = input.state;

    if (s.enter) {
      if (driving) exitVehicle(driving);
      else {
        const v = nearestVehicle();
        if (v) {
          player.setActive(false);
          v.occupied = true;
          giveHero(v);
          setDriving(v);
        }
      }
    }
    if (s.camera) { cam.cycleMode(); hud.setMode(!!driving, cam.modeName); }
    if (s.reset && driving) driving.flipUpright();

    drive.throttle = s.throttle;
    drive.brake = s.brake;
    drive.steer = s.moveX;
    drive.handbrake = s.handbrake;

    obstacles.length = 0;
    vehicles.forEach((v, i) => { v.position(vehicleObstacles[i].position); obstacles.push(vehicleObstacles[i]); });
    if (!driving) { player.position(playerObstacle.position); obstacles.push(playerObstacle); }

    const n = Math.max(1, Math.ceil(dt / PHYSICS_DT - 0.01));
    const h = dt / n;
    world.timestep = h;
    for (let k = 0; k < n; k++) {
      for (const v of vehicles) v.prePhysics(h, v === driving ? drive : null);
      if (!driving) player.update(h, s, cam.viewYaw);
      signals.update(h);
      traffic.update(h, obstacles);
      world.step();
    }

    for (const v of vehicles) v.sync(dt);
    if (!driving) player.sync(dt);
    traffic.sync();
    props.sync();

    if (driving) {
      const d: Vehicle = driving;
      d.position(hitters[0].position); d.forward(hitters[0].forward); d.velocity(hitters[0].velocity);
    } else hitters[0].velocity.set(0, 0, 0);
    peds.update(dt, hitters, driving ? null : player.position(tmp));
    if (pedPool) {
      pedPool.update(dt, peds.getViews(), cam.camera.position);
      peds.hidden = pedPool.assigned;
    }
    peds.sync();

    let target: CameraTarget;
    if (driving) {
      const d: Vehicle = driving;
      target = { kind: 'car', vehicle: d };
      d.position(focus);
      hud.setSpeed(d.speed, d.telemetry.gear);
      hud.showPrompt(null);
    } else {
      player.position(focus);
      target = { kind: 'foot', position: focus.clone(), facingYaw: player.facingYaw, moving: Math.abs(s.moveX) + Math.abs(s.moveY) > 0.1 };
      hud.showPrompt(nearestVehicle() ? (isTouch ? 'Tap E to drive' : 'Press E to drive') : null);
    }
    cam.update(dt, s, target);
    env.follow(focus);
    audio.update(driving ? (driving as Vehicle).telemetry : null);

    culler.update(cam.camera, focus, cullerDirty);
    cullerDirty = false;
    contactShadows.update();
    renderer.info.reset();
    post.render(dt);
    stats.calls = renderer.info.render.calls;
    stats.triangles = renderer.info.render.triangles;
    hud.tick(dt, stats.calls, stats.triangles, quality.tier);
    governor(dt);
    input.endFrame();
  });

  Object.assign(window, {
    game: {
      scene, world, vehicles, player, traffic, signals, peds, cam, renderer, stats, culler, props, THREE, RAPIER,
      get hero() { return hero; },
      get quality() { return quality.tier; },
      get driving() { return driving; },
      get pedPool() { return pedPool; },
    },
  });
}

main().catch((e) => {
  console.error(e);
  const el = document.getElementById('loading-text');
  if (el) el.textContent = `Failed to start: ${e}`;
});
