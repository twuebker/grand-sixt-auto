import * as THREE from 'three';
import { quality, isTouch, settingsFor, qualityLocked, type Tier } from './core/config';
import { createPhysicsWorld, castStatic, RAPIER } from './core/physics';
import { loadAssets, makeManager, loadPedestrianModels, loadHeroModel, loadFurniture } from './core/assets';
import { PostFX } from './core/postfx';
import { Environment } from './world/environment';
import { activeSite, type SiteControls } from './world/site';
import { InstanceCuller } from './world/instanceCuller';
import { createSky, timeMenuItem } from './sky';
import { DynamicProps } from './world/props';
import { contactShadows } from './car/contactShadow';
import { ACTIVE_CAR, DEFAULT_CAR, setActiveCar, withGrip } from './car/carSpec';
import { fetchCarFile, carSpecFromFile } from './car/carFile';
import { readHandlingFlags } from './car/handlingFlags';
import { carExtras, defaultPaint, paintKeysOf } from './product/fleet';
import { startVisit, visitBusy } from './product/visit';
import { cityKit, kitAlleys, kitCityEnabled, kitPlaced, loadCityKit } from './world/kitCity';
import { booking } from './product/booking';
import { lookOf } from './product/fleet';
import { repaintModel } from './product/paint';
import { Vehicle, type DriveInput } from './car/vehicle';
import { Bike, buildBikeVisual } from './car/bike';
import { buildHeroCar, buildLoCar, type CarVisual } from './car/carModel';
import { Player } from './player/player';
import { Traffic, type Obstacle } from './traffic/traffic';
import { TrafficSignals } from './traffic/signals';
import { trafficVariants } from './traffic/variants';
import { Pedestrians, type Hitter } from './people/pedestrians';
import { AnimatedPedPool } from './people/animatedPeds';
import { RocketboxCrowd, loadRocketboxCrowd, loadRocketboxPlayer, rocketboxEnabled } from './people/rocketboxCrowd';
import { FollowCamera, type CameraTarget } from './camera/followCamera';
import { Input, type InputState } from './input/input';
import { Hud } from './ui/hud';
import { CarAudio } from './audio/carAudio';
import { DamageSystem, damageEnabled } from './damage/damage';
import { CrashSystem, crashEnabled } from './crash';
import { protectionOffer } from './product/protectionOffer';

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
  setProgress(0.02, 'Loading…');
  const manager = makeManager((f) => setProgress(0.02 + f * 0.88));
  // ?car= / ?esc= / ?tyre= (car/handlingFlags.ts): the car's physics from its car file (car/carCatalog.ts). A car file
  // with its own 3D model (the Sixt fleet) also brings its geometry, measured from that model (car/carFile.ts).
  const carId = new URLSearchParams(location.search).get('car');
  const carFile = carId && carId !== DEFAULT_CAR.id ? await fetchCarFile(carId).catch((e) => { console.warn(e); return null; }) : null;
  const ownModel = carFile?.model && carFile.model.hi !== DEFAULT_CAR.models.hi ? carFile : null;
  // a car with its own model gets its spec from carFile.ts below: the catalog only reads the other flags (?esc, ?tyre)
  const flagSearch = new URLSearchParams(location.search);
  if (ownModel) flagSearch.delete('car');
  const [, world, assets, handling, carVariants] = await Promise.all([
    // the city's buildings and street furniture from the Downtown City Kit (world/kitCity.ts; ?city=classic: the old city)
    activeSite().streetLife && kitCityEnabled ? loadCityKit().catch((e) => { console.warn('city kit failed to load; the classic city instead', e); return null; }) : null,
    createPhysicsWorld(), loadAssets(manager, renderer, ownModel?.model?.lo ?? DEFAULT_CAR.models.lo), readHandlingFlags(`?${flagSearch}`),
    // traffic cars in their own sizes and shapes (the city, and the scenic sites with traffic of their own)
    trafficVariants(activeSite().streetLife || activeSite().ambient ? quality.trafficShapes : 0),
  ]);
  // the paint picked on the lot (if not the model's own) also picks the logo's colour (black on light, white on dark)
  const pickedPaint = ownModel ? booking().paint?.[ownModel.id] ?? defaultPaint(ownModel.id) ?? undefined : undefined;
  if (ownModel) setActiveCar(carSpecFromFile(ownModel, assets.carLo.scene, carExtras(ownModel.id, pickedPaint && pickedPaint !== ownModel.paints?.[0] ? pickedPaint : null)));
  else if (handling.spec !== DEFAULT_CAR) setActiveCar(handling.spec);
  // a test drive of a car from the Sixt lot: a way back to pick another one
  // the menu (pick another car, the SIXT advisor, checkout) on the lot and on test drives (product/visit.ts)
  startVisit(activeSite().id, ownModel?.id ?? null, [timeMenuItem()]);
  performance.mark('critical-assets-loaded'); // tools/load-profile.mjs splits the waterfall here
  setProgress(0.92, 'Building city…');
  await new Promise((r) => setTimeout(r, 0));

  const scene = new THREE.Scene();
  const env = new Environment(scene, renderer, assets);
  // where we are: the Sixt lot by default, the city or the mountain road on a test drive (?car=), see world/site.ts
  const site = activeSite();
  // the road surface of the site (e.g. snow) changes the driven car's grip
  if (site.grip) setActiveCar(withGrip(ACTIVE_CAR, site.grip));
  // no road network off the city: no traffic, pedestrians, traffic lights or road props
  if (!site.streetLife) Object.assign(quality, { trafficCount: 0, pedCount: 0 });
  const { culler, addFurniture, spots } = site.build(scene, world, assets);
  // the day and night cycle with neon city lights (sky/): on for test drives, picked in the menu, ?time= to test
  // its headlight beam lies on the ground under the driven car: a ray straight down, past the car's own body
  const down = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  const groundUnder = (car: { position(out: THREE.Vector3): THREE.Vector3 }) => {
    const p = car.position(new THREE.Vector3()), body = (car as { body?: RAPIER.RigidBody }).body;
    down.origin = { x: p.x, y: p.y + 1, z: p.z };
    const hit = world.castRay(down, 8, true, undefined, undefined, undefined, body);
    return hit ? p.y + 1 - hit.timeOfImpact : null;
  };
  const sky = createSky(scene, env, assets, culler, site.id, spots, groundUnder);
  let cullerDirty = false;
  InstanceCuller.attachShadowCamera(env.sun);
  const props = site.streetLife ? new DynamicProps(scene, world) : null;
  contactShadows.attach(scene, ACTIVE_CAR.dims);

  // spawn: the site's test-drive car (first) and parked cars, the player on foot next to it
  const carSpawn = site.cars[0]?.pos ?? site.player;
  const playerSpawn = site.player;

  // one hero (full detail) visual follows whichever car the player drives; others use the LOD model
  const vopts = { esc: handling.esc, legacyTyres: handling.legacy };
  // hero: the car's own colour (default dark blue metallic); parked: silver, deep red
  const colors = ACTIVE_CAR.paints ?? [ACTIVE_CAR.paint ?? 0x2a4466, 0xa7acb2, 0x7a1418];
  // the colour picked on the lot (product/booking.ts): the test-drive car's paint
  const picked = ownModel ? booking().paint?.[ownModel.id] ?? defaultPaint(ownModel.id) ?? undefined : undefined;
  const ownPaint = picked && picked !== ownModel?.paints?.[0] ? picked : null;
  if (ownPaint) colors[0] = parseInt(ownPaint.slice(1), 16);
  // the full-detail hero model streams in after the first frame; until then every car shows the LOD model
  let hero: CarVisual | null = null;
  let heroHolder: Vehicle | null = null;
  const loVisuals: CarVisual[] = site.cars.map((_, i) => ACTIVE_CAR.bike ? buildBikeVisual(assets.carLo, ACTIVE_CAR) : buildLoCar(assets.carLo, colors[i % colors.length]));
  const heroColors = new Map<CarVisual, number>();
  // the test-drive car takes the selected spec; parked cars too when they show its model, else they stay sedans
  const parkedSpec = ACTIVE_CAR.models.lo === DEFAULT_CAR.models.lo ? DEFAULT_CAR : ACTIVE_CAR;
  const vehicles: Vehicle[] = site.cars.map((c, i) => {
    const spec = i === 0 ? ACTIVE_CAR : parkedSpec; // a motorbike (car/bike.ts) has its own riding physics
    return spec.bike ? new Bike(scene, world, c.pos, c.yaw, loVisuals[i], spec, vopts) : new Vehicle(scene, world, c.pos, c.yaw, loVisuals[i], spec, vopts);
  });
  vehicles.forEach((v, i) => heroColors.set(v.visual, colors[i % colors.length]));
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
  giveHero(vehicles[0] ?? null);

  const player = new Player(scene, world, playerSpawn);
  const signals = site.streetLife ? new TrafficSignals(world, cityKit()?.signal) : null;
  if (signals) {
    scene.add(signals.mesh);
    culler.register(signals.mesh, quality.cameraFar * 0.5);
  }
  const traffic = new Traffic(scene, world, carSpawn, assets.trafficLo, signals, carVariants);
  // a scenic site's own cars and people, on its curved roads (scenic/ambient.ts)
  const ambient = site.ambient?.({ scene, world, trafficLo: assets.trafficLo, variants: carVariants, avoid: carSpawn }) ?? null;
  const mover = { pos: new THREE.Vector3(), vel: new THREE.Vector3() };
  const peds = new Pedestrians(scene);

  const cam = new FollowCamera(world, window.innerWidth / window.innerHeight, quality.cameraFar);
  cam.setYaw(site.cameraYaw);
  traffic.view = cam.camera;
  peds.view = cam.camera;
  const post = new PostFX(renderer, scene, cam.camera);

  // streamed after the first frame; shaders are compiled before the models appear, so there is no hitch. The loading
  // screen stays up until these are in (see `streamed` below), so nothing pops in and no placeholder shows
  const streamed: Promise<unknown>[] = [];
  streamed.push(loadHeroModel().then(async (gltf) => {
    const h = ACTIVE_CAR.bike ? buildBikeVisual(gltf, ACTIVE_CAR) : buildHeroCar(gltf, colors[0]);
    // a model with its own colours takes the picked paint on its body colour (product/paint.ts)
    const look = ownModel ? lookOf(ownModel.id) : undefined;
    // (a vehicle shown on the lot by a model of its own, `display`, drives another one: its paint material takes the colour)
    if (ownPaint && look?.paintKey && !look.display) repaintModel(h.group, paintKeysOf(look), !!look.paintTexture, ownPaint);
    await renderer.compileAsync(h.group, cam.camera, scene);
    h.group.traverse((o) => { const mm = (o as THREE.Mesh).material as THREE.MeshPhysicalMaterial; if (!heroPaint && mm && mm.clearcoat === 1 && mm.metalness > 0.5) heroPaint = mm; });
    hero = h;
    giveHero(heroHolder);
  }).catch((e) => console.warn('hero car model failed to load; keeping the LOD model', e)));
  if (site.streetLife && !cityKit()) streamed.push(loadFurniture().then((f) => { addFurniture(f); cullerDirty = true; })
    .catch((e) => console.warn('street furniture failed to load', e)));
  const siteStream = site.stream?.(scene, world, renderer, cam.camera).catch((e) => console.warn(`${site.id}: streamed content failed to load`, e));
  if (siteStream) streamed.push(siteStream);
  const input = new Input(renderer.domElement);
  const hud = new Hud();
  const audio = new CarAudio();
  input.onMute = () => audio.toggleMute();
  // ?crash=1: slow motion, screen effects, vibration, crash sounds and the §4 crash event (crash/), on top of the
  // damage system, which detects the hits; off by default
  const crash = crashEnabled() ? new CrashSystem(world, () => audio.output) : null;
  // crash damage, ?damage=1 (damage/damage.ts); also on with ?crash=1
  const damage = damageEnabled || crash ? new DamageSystem(scene, world, { toast: (t) => hud.toast(t), sound: (k) => audio.impact(k), offer: protectionOffer(carFile), audio: () => audio.output, onHit: crash ? (h) => crash.onHit(h) : undefined, eject: (b, vel) => ejectRider(b, vel) }) : null;
  // running into a traffic car dents the player's car too (the traffic car gives way, traffic/knock.ts)
  if (damage) traffic.knock.onKnock = (_body, speed, point, other) => damage.knock(other, speed, point);
  peds.onHit = () => hud.toast(['OUCH!', 'SORRY!', 'WATCH IT!'][Math.floor(Math.random() * 3)]);

  let pedPool: AnimatedPedPool | null = null;
  // animated characters are fetched after the game is already playable
  let crowd: RocketboxCrowd | null = null;
  if (rocketboxEnabled) {
    // player first (small), then the pedestrians
    const aniso = renderer.capabilities.getMaxAnisotropy();
    const look = loadRocketboxPlayer(aniso).then(({ manifest, player: tpl }) => {
      player.setCharacter(tpl.instantiate(), manifest.clips.m_walk.speed, manifest.clips.m_sprint.speed);
      // the player's own avatar rides the motorbikes (shown while riding)
      for (const v of vehicles) if (v instanceof Bike) v.setRider(tpl.instantiate().root);
      return manifest;
    });
    streamed.push(look.catch(() => player.usePlaceholder())); // the player's look is in before the game shows
    look.then(() => loadRocketboxCrowd(scene, aniso)).then((c) => { crowd = c; }).catch((e) => console.warn('Rocketbox characters failed to load', e));
  } else streamed.push(loadPedestrianModels().then((models) => {
    player.setModel(models[0]);
    pedPool = new AnimatedPedPool(scene, models, quality.animatedPeds);
  }).catch((e) => { console.warn('pedestrian models failed to load', e); player.usePlaceholder(); }));

  let driving: Vehicle | null = null;
  const setDriving = (v: Vehicle | null) => {
    driving = v;
    crash?.setCar(v);
    input.setOnFoot(!v);
    hud.setMode(!!v);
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
  // the picture's middle moved up (the lot's car card on a phone): a taller view, of which the screen shows the
  // lower part, so the point the camera looks at lands `frameTop` from the top
  let frameTop = 0.5;
  const frame = () => {
    const h = window.innerHeight, w = window.innerWidth;
    if (frameTop >= 0.5 || frameTop <= 0) { cam.camera.clearViewOffset(); return; }
    const k = 2 * (1 - frameTop); // the full view is k times the screen, both ways (no stretching)
    cam.camera.setViewOffset(w * k, h * k, (w * k - w) / 2, h * (1 - 2 * frameTop), w, h);
  };
  window.addEventListener('resize', frame);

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

  // a motorbike down in a crash (damage/): the rider flies off ahead and gets up there, the camera following
  let landing = 0;
  const UP = new THREE.Vector3(0, 1, 0);
  const ejectRider = (bike: Bike, vel: THREE.Vector3) => {
    if (driving !== bike) return;
    const c = bike.position(new THREE.Vector3());
    const speed = Math.hypot(vel.x, vel.z);
    const fwd = speed > 1 ? new THREE.Vector3(vel.x / speed, 0, vel.z / speed) : bike.forward(new THREE.Vector3()).setY(0).normalize();
    const want = THREE.MathUtils.clamp(speed * 0.35, 2.5, 8);
    // ahead if there is room (what the bike hit is usually there), else off to a side
    let to: THREE.Vector3 | null = null;
    for (const turnBy of [0, 0.7, -0.7, 1.5, -1.5, Math.PI]) {
      const d = fwd.clone().applyAxisAngle(UP, turnBy);
      const hit = castStatic(world, c.x, c.y + 0.3, c.z, d.x, 0, d.z, want + 0.6);
      const dist = hit === null ? want : hit - 0.6;
      if (dist >= 1.8) { to = c.clone().addScaledVector(d, dist); break; }
    }
    to ??= bike.exitPoint(new THREE.Vector3());
    to.y = Math.max(c.y - 0.5, 0.2);
    const T = 0.8, yaw = Math.atan2(to.x - c.x, to.z - c.z);
    bike.throwRider(to, T);
    bike.occupied = false;
    setDriving(null);
    // the player, hidden, glides along under the thrown rider (so the camera follows) and shows on landing
    player.setActive(true, c.clone().lerp(to, 0.25).setY(to.y), yaw);
    player.setHidden(true);
    siteControls.movePlayer(to, yaw, 0, T);
    landing = T;
  };

  // ---------- loop ----------
  const drive: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  const obstacles: Obstacle[] = [];
  const hitters: Hitter[] = [{ position: new THREE.Vector3(), forward: new THREE.Vector3(), velocity: new THREE.Vector3() }];
  const focus = new THREE.Vector3();
  const clock = new THREE.Clock();
  const playerObstacle: Obstacle = { position: new THREE.Vector3(), radius: 0.5 };
  // traffic brakes for these: as long as the vehicle (from its centre to its bumper), or a truck's tail is rear-ended
  const vehicleObstacles: Obstacle[] = vehicles.map((v) => ({ position: new THREE.Vector3(), radius: Math.max(1.1, v.spec.dims.halfLength + 0.4) }));
  const stats = { calls: 0, triangles: 0 };

  // the loading screen goes when the streamed parts are in (or after 25 s, whatever is still missing)
  setProgress(0.96, site.id === 'lot' ? 'Parking the cars…' : 'Almost there…');
  Promise.race([Promise.allSettled(streamed), new Promise((r) => setTimeout(r, 25000))]).then(() => {
    setProgress(1, 'Ready');
    document.getElementById('loading')?.classList.add('done');
    setTimeout(() => document.getElementById('loading')?.remove(), 450);
  });

  // a site can move the player and the camera, as a cut or as an eased glide (the lot's car browsing)
  let glide: { t: number; dur: number; from: THREE.Vector3; to: THREE.Vector3; yaw0: number; yaw1: number; cam0: number; cam1: number } | null = null;
  const turn = (a: number, b: number, k: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;
  const siteControls: SiteControls = {
    movePlayer: (p, yaw, lookOffset = 0, seconds = 0) => {
      if (seconds <= 0) { glide = null; player.setActive(true, p, yaw); cam.setYaw(yaw + lookOffset); return; }
      const from = player.position(new THREE.Vector3()).setY(p.y);
      glide = { t: 0, dur: seconds, from, to: p.clone(), yaw0: player.facingYaw, yaw1: yaw, cam0: cam.viewYaw, cam1: yaw + lookOffset };
    },
    setPlayerHidden: (hidden) => player.setHidden(hidden),
    frameAbove: (top) => { frameTop = top; frame(); },
  };
  site.start?.(siteControls);
  const glideStep = (dt: number) => {
    cam.snap = !!glide;
    if (!glide) return;
    glide.t += dt;
    const x = Math.min(glide.t / glide.dur, 1), k = x * x * x * (x * (x * 6 - 15) + 10); // smootherstep: soft start and stop
    player.setActive(true, tmp2.lerpVectors(glide.from, glide.to, k), turn(glide.yaw0, glide.yaw1, k));
    cam.setYaw(turn(glide.cam0, glide.cam1, k));
    if (x >= 1) glide = null;
  };
  // while a menu of the site is open (the car card on the lot) the player stands still
  const idle: InputState = { ...input.state, moveX: 0, moveY: 0, throttle: 0, brake: 0, handbrake: false, sprint: false, jump: false, enter: false, reset: false, lights: false, lookX: 0, lookY: 0 };

  renderer.setAnimationLoop(() => {
    const realDt = Math.min(clock.getDelta(), 0.1);
    // the crash slow motion scales the game's time step here, and only here (?crash=1)
    const dt = Math.min(crash ? crash.frame(realDt) : realDt, realDt * (damage?.timeScale ?? 1)); // and a total loss (damage/)
    input.setDriveContext(driving as Vehicle | null, !driving && !!nearestVehicle());
    input.update();
    const busy = (site.busy?.() ?? false) || !!damage?.busy || visitBusy(); // a dialog, or the crash close-up
    const s = busy ? idle : input.state;
    glideStep(dt);
    if (landing > 0 && (landing -= dt) <= 0) player.setHidden(false);

    if (s.enter) {
      if (driving) exitVehicle(driving);
      else {
        const v = nearestVehicle();
        if (v) {
          player.setActive(false);
          v.occupied = true;
          giveHero(v);
          setDriving(v);
        } else site.nearby?.(player.position(tmp))?.run(siteControls);
      }
    }
    if (s.reset && driving) driving.flipUpright();
    if (s.lights && driving) {
      const v = driving.visual;
      v.headlights = !v.headlights;
      hud.toast(v.headlights ? 'Lights on' : 'Lights off');
    }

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
    if (driving) { driving.position(mover.pos); driving.velocity(mover.vel); } else { player.position(mover.pos); mover.vel.set(0, 0, 0); }
    for (let k = 0; k < n; k++) {
      for (const v of vehicles) v.prePhysics(h, v === driving ? drive : null);
      if (!driving) player.update(h, s, cam.viewYaw);
      signals?.update(h);
      traffic.update(h, obstacles);
      ambient?.step(h, mover);
      world.step();
    }

    for (const v of vehicles) v.sync(dt);
    if (!driving) player.sync(dt);
    traffic.sync();
    ambient?.sync();
    props?.sync();

    if (driving) {
      const d: Vehicle = driving;
      d.position(hitters[0].position); d.forward(hitters[0].forward); d.velocity(hitters[0].velocity);
    } else hitters[0].velocity.set(0, 0, 0);
    peds.update(dt, hitters, driving ? null : player.position(tmp));
    ambient?.walk(dt, driving ? mover : null, () => peds.onHit?.());
    const pedViews = ambient ? ambient.peds() : peds.getViews();
    if (pedPool) {
      pedPool.update(dt, pedViews, cam.camera.position);
      peds.hidden = pedPool.assigned;
    }
    if (crowd) {
      crowd.update(dt, pedViews, cam.camera);
      peds.hidden = crowd.assigned;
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
      hud.showPrompt(nearestVehicle() ? (isTouch ? 'Tap Enter to drive' : 'Press E to drive') : busy ? null : site.nearby?.(focus)?.label ?? null);
    }
    cam.update(dt, s, target);
    site.update?.(dt, cam.camera);
    damage?.update(dt, driving, cam.camera);
    sky?.update(realDt, driving, cam.camera.position);
    env.follow(focus);
    audio.update(driving ? (driving as Vehicle).telemetry : null);
    crash?.update();

    culler.update(cam.camera, focus, cullerDirty);
    cullerDirty = false;
    contactShadows.update();
    renderer.info.reset();
    crash?.applyCamera(cam.camera);
    post.render(dt);
    crash?.restoreCamera(cam.camera);
    stats.calls = renderer.info.render.calls;
    stats.triangles = renderer.info.render.triangles;
    hud.tick(realDt, stats.calls, stats.triangles, quality.tier);
    governor(realDt);
    input.endFrame();
  });

  Object.assign(window, {
    game: {
      scene, world, vehicles, player, traffic, signals, peds, cam, renderer, stats, culler, props, THREE, RAPIER, damage, crash,
      site: site.id, ambient, sky, kitPlaced, kitAlleys,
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
