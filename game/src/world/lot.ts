import * as THREE from 'three';
import { RAPIER } from '../core/physics';
import { quality } from '../core/config';
import type { Assets } from '../core/assets';
import type { Site } from './site';
import { InstanceCuller } from './instanceCuller';
import { makeInstanced, trs, type InstanceSpec } from './instancing';
import { worldUVMaterial } from './materials';
import { streetLightPole, streetLightHead } from './city';
import { buildShowroom, SHOWROOM_BAYS, type Showroom, type ShowroomRow } from '../product/showroom';
import { CarCard, testDriveIn } from '../product/carCard';
import { LINEUP } from '../product/fleet';
import { fetchCarFile } from '../car/carFile';
import { MockAdvisor, type TestEnv } from '../advisor/advisor';
import { LlmAdvisor } from '../advisor/llmAdvisor';
import { AdvisorChat } from '../advisor/chat';
import type { DisplayCar } from '../product/showroom';
import type { SiteControls } from './site';
import { isTouch } from '../core/config';
import { registerLotChat } from '../product/visit';

/**
 * The Sixt lot (where the game opens; also `?scene=lot`): a clean, open parking lot. The rental fleet stands in a row of marked bays at the
 * back, with the big Sixt sign behind it (both from src/product/showroom.ts); the test-drive car waits next to the
 * player. No traffic or pedestrians.
 */
const X0 = -56, X1 = 56, Z0 = -46, Z1 = 32;   // asphalt
const BAY_W = 4.4, BAY_D = 8.5;
/** the display row: fanned out by 30° toward the player (+Z), so every vehicle shows a logo side */
const ROW: ShowroomRow = { front: -14, spacing: 5.4, depth: BAY_D, angle: Math.PI / 6 };
const ROW_FRONT = ROW.front;
const KERB_H = 0.15;

function buildLot(scene: THREE.Scene, world: RAPIER.World, assets: Assets) {
  const culler = new InstanceCuller();
  culler.shadowRadius = quality.shadowRange;
  const fixed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const box = (cx: number, cy: number, cz: number, hx: number, hy: number, hz: number) =>
    world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(cx, cy, cz).setFriction(0.8), fixed);
  const unitBox = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);

  // ---------- ground: grass all around, the asphalt lot, a kerb around it ----------
  const grass = new THREE.Mesh(new THREE.PlaneGeometry(900, 900).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x5f7a45, roughness: 1 }));
  grass.receiveShadow = true;
  scene.add(grass);
  // 100 m collider tiles (one huge box makes the walking capsule's shape casts imprecise, see city.ts)
  for (let x = -250; x <= 250; x += 100) for (let z = -250; z <= 250; z += 100) box(x, -1, z, 50, 1, 50);
  const asphalt = new THREE.Mesh(new THREE.PlaneGeometry(X1 - X0, Z1 - Z0).rotateX(-Math.PI / 2),
    worldUVMaterial({ c: assets.tex.asphalt_c, n: assets.tex.asphalt_n, orm: assets.tex.asphalt_orm }, 4.5, { macro: 0.25, normalScale: 0.6 }));
  asphalt.position.set((X0 + X1) / 2, 0.02, (Z0 + Z1) / 2);
  asphalt.receiveShadow = true;
  scene.add(asphalt);
  const kerbs: InstanceSpec[] = [];
  const K = 0.35;
  const kerb = (cx: number, cz: number, sx: number, sz: number) => {
    kerbs.push({ matrix: trs(cx, 0, cz, sx, KERB_H, sz), color: 0xc9c6c0 });
    box(cx, KERB_H / 2, cz, sx / 2, KERB_H / 2, sz / 2);
  };
  kerb((X0 + X1) / 2, Z0 - K / 2, X1 - X0 + 2 * K, K); kerb((X0 + X1) / 2, Z1 + K / 2, X1 - X0 + 2 * K, K);
  kerb(X0 - K / 2, (Z0 + Z1) / 2, K, Z1 - Z0); kerb(X1 + K / 2, (Z0 + Z1) / 2, K, Z1 - Z0);
  scene.add(makeInstanced(unitBox, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), kerbs));

  // ---------- markings: bay lines (one draw) ----------
  const lines: InstanceSpec[] = [];
  const LW = 0.12, LY = 0.025;
  /** a row of `n` bays centred on x = cx; `front` is the open side, the bays reach `BAY_D` toward `dir` (−1 = −Z) */
  const bayRow = (cx: number, n: number, front: number, dir: 1 | -1) => {
    const zc = front + (dir * BAY_D) / 2;
    for (let i = 0; i <= n; i++) lines.push({ matrix: trs(cx + (i - n / 2) * BAY_W, LY, zc, LW, 0.01, BAY_D) });
    lines.push({ matrix: trs(cx, LY, front + dir * BAY_D, n * BAY_W + LW, 0.01, LW) }); // back line
  };
  bayRow(-44, 4, ROW_FRONT, -1); bayRow(44, 4, ROW_FRONT, -1);   // empty bays beside the display
  bayRow(-26, 9, 14, 1); bayRow(26, 9, 14, 1);          // empty bays along the front
  // the display: a pale concrete apron under the fleet, edged in Sixt orange at the front
  const padW = SHOWROOM_BAYS * ROW.spacing + 6, padD = ROW.depth + 3, padZ = ROW_FRONT + 1 - padD / 2;
  const pad = new THREE.Mesh(new THREE.PlaneGeometry(padW, padD).rotateX(-Math.PI / 2),
    worldUVMaterial({ c: assets.tex.sidewalk_c, n: assets.tex.sidewalk_n, orm: assets.tex.sidewalk_orm }, 3.0, { macro: 0.15 }));
  pad.position.set(0, 0.022, padZ);
  pad.receiveShadow = true;
  scene.add(pad);
  lines.push({ matrix: trs(0, LY, ROW_FRONT + 1.0, padW, 0.01, 0.4), color: 0xff5f00 });
  scene.add(makeInstanced(unitBox, new THREE.MeshStandardMaterial({ color: 0xf4f4f0, roughness: 0.7 }), lines.map((l) => ({ color: 0xf4f4f0, ...l }))));

  // ---------- light poles around the lot (3 draws) ----------
  const poles: InstanceSpec[] = [];
  const addLight = (x: number, z: number, dirX: number, dirZ: number) => {
    poles.push({ matrix: trs(x, 0, z, 1, 1, 1, Math.atan2(dirX, dirZ)) });
    world.createCollider(RAPIER.ColliderDesc.cylinder(3.5, 0.13).setTranslation(x, 3.5, z), fixed);
  };
  for (let z = Z0 + 8; z < Z1; z += 19) { addLight(X0 + 1.2, z, 1, 0); addLight(X1 - 1.2, z, -1, 0); }
  for (const x of [-34, 34]) { addLight(x, Z0 + 1.2, 0, 1); addLight(x, Z1 - 1.2, 0, -1); }
  const metal = new THREE.MeshStandardMaterial({ color: 0x3c4046, roughness: 0.45, metalness: 0.7 });
  const far = quality.fogFar + 20;
  const addCulled = (m: THREE.InstancedMesh, dist: number) => { scene.add(m); culler.register(m, dist); };
  addCulled(makeInstanced(streetLightPole(), metal, poles, { castShadow: true }), far);
  addCulled(makeInstanced(streetLightHead(), metal, poles, { castShadow: quality.tier === 'high' }), far);
  addCulled(makeInstanced(new THREE.BoxGeometry(0.3, 0.04, 0.55).translate(0, 7.05, 1.75), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff1d0, emissiveIntensity: 1.6 }), poles), far);

  return { culler, addFurniture: () => { /* no street furniture on the lot */ } };
}

let showroom: Showroom | null = null;
let card: CarCard | null = null;
let chat: AdvisorChat | null = null;

/** The advisor chat (src/advisor/): recommends cars of the lineup; "Show me" walks to the car on the lot. */
function startAdvisor(game: SiteControls): void {
  const cars = () => (showroom ? Promise.resolve(showroom.cars.map((c) => c.file)) : Promise.all(LINEUP.map((l) => fetchCarFile(l.car))));
  // Claude through the game's server; the simulated advisor without AI (?advisor=mock, or when the AI is offline)
  const mock = new MockAdvisor(cars);
  const advisor = new URLSearchParams(location.search).get('advisor') === 'mock' ? mock : new LlmAdvisor(cars, mock);
  chat = new AdvisorChat(advisor, {
    show: (carId, env) => {
      const i = showroom?.cars.findIndex((c) => c.file.id === carId) ?? -1;
      if (i < 0) return;
      if (isTouch) chat?.close(); // on a phone both are bottom sheets: the car card takes over
      showCar(i, game, env); // the card then offers the test drive the advisor suggested
    },
    testDrive: (carId, env) => testDriveIn(carId, env),
  });
  registerLotChat(() => chat?.open());
  controls = game;
  openPicked();
}

/** `?pick=<car>` ("Show me" in the advisor chat during a test drive): that car's card, once the cars are there */
let controls: SiteControls | null = null;
function openPicked(): void {
  const id = new URLSearchParams(location.search).get('pick');
  const i = showroom?.cars.findIndex((c) => c.file.id === id) ?? -1;
  if (!id || i < 0 || !controls) return;
  history.replaceState(null, '', location.pathname + location.search.replace(/[?&]pick=[^&]*/, '').replace(/^&/, '?'));
  showCar(i, controls);
}

/** Where to stand to look at a display car: three-quarters from the front, on its logo side (the side facing the
 *  aisle), and the heading that faces the car. */
function viewpoint(car: DisplayCar): { position: THREE.Vector3; yaw: number } {
  const side = car.position.x > 0 ? -1 : 1; // left half of the row shows its left (+X) sides, the right half its right
  const fwd = new THREE.Vector3(Math.sin(car.yaw), 0, Math.cos(car.yaw));
  const sideways = new THREE.Vector3(Math.cos(car.yaw), 0, -Math.sin(car.yaw)).multiplyScalar(side);
  const dir = fwd.multiplyScalar(Math.cos(0.6)).add(sideways.multiplyScalar(Math.sin(0.6))).normalize();
  const position = car.position.clone().addScaledVector(dir, car.half.z + 2.2).setY(0.2);
  return { position, yaw: Math.atan2(-dir.x, -dir.z) };
}

/** Show car i of the row: walk the player there and open (or update) its card, with ← / → to the neighbours. The
 *  card's test drive goes to `env` (the city unless the advisor suggested the mountain road). */
function showCar(i: number, game: SiteControls, env: TestEnv = 'city'): void {
  if (!showroom) return;
  const cars = showroom.cars, car = cars[i];
  const v = viewpoint(car);
  // desktop: the card covers the right of the screen, so look a little to the right and the car shows on the left.
  // Glide there (eased, 0.7 s) rather than cut: a cut made the chase camera swing and felt dizzy. The figure hides
  // while the card is open, so it neither slides across the picture nor stands in front of the car.
  game.movePlayer(v.position, v.yaw, isTouch ? 0 : -0.32, 0.7);
  game.setPlayerHidden(true);
  (card ??= new CarCard()).open(car.file, (f) => testDriveIn(f.id, env), {
    prev: i > 0 ? () => showCar(i - 1, game, env) : undefined,
    next: i < cars.length - 1 ? () => showCar(i + 1, game, env) : undefined,
    driveLabel: { city: 'Test drive in the city', mountain: 'Test drive on the mountain road', 'snowy-mountain': 'Test drive on the snowy mountain road', coast: 'Test drive on the coast road' }[env],
    label: `${i + 1} / ${cars.length}`,
    onClose: () => game.setPlayerHidden(false),
  });
}

export const LOT_SITE: Site = {
  id: 'lot',
  build: buildLot,
  // no loose car: every car stands in the display row; pick one there and test-drive it in the city
  cars: [],
  player: new THREE.Vector3(0, 0.1, 4),
  cameraYaw: Math.PI, // looking toward the display row and the sign
  streetLife: false,
  stream: async (scene, world, renderer, camera) => { showroom = await buildShowroom(scene, world, renderer, camera, ROW); openPicked(); },
  nearby: (p) => {
    const car = showroom?.nearest(p);
    if (!car) return null;
    return {
      label: `${isTouch ? 'Tap E' : 'Press E'} · ${car.file.name}`,
      run: (game) => showCar(showroom!.cars.indexOf(car), game),
    };
  },
  busy: () => (card?.blocking ?? false) || (chat?.blocking ?? false),
  start: (game) => startAdvisor(game),
};
