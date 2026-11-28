# City Drive – browser GTA-style prototype

Quick proof that **three.js + Rapier (TypeScript, Vite)** gives a fun third-person driving feel in the browser, on desktop and phones.

![chase cam](docs/chase-cam.jpg)

## Run

```bash
cd sample
npm install
npm run dev        # http://localhost:5173 (also on your LAN IP → open on a phone)
```

Other scripts: `npm run typecheck`, `npm run build` (→ `dist/`), `npm run preview`.

### URL flags

| Flag | Effect |
|---|---|
| `?quality=low\|medium\|high` | lock the quality tier (otherwise: desktop → high, phones → medium or low, and an fps governor may step down) |
| `?ao=1` | turn on the N8AO ambient-occlusion pass on High (off by default: it blanks the frame on ANGLE/GL, see Known rough edges) |

### Screenshots and perf (headless)

`node tools/shots.mjs <url> <outdir> <prefix> shots|perf` runs headless Chromium (Playwright) on the real GPU (`--use-angle=gl`): `shots` saves on-foot, chase and cockpit images, `perf` drives a fixed route on desktop and on a 375×812 viewport with 4× CPU throttle and prints fps, draw calls and triangles. `HEADED=1` shows the window.

## Controls

| | Keyboard / mouse | Touch (auto-detected) |
|---|---|---|
| Walk / steer | WASD or arrows | left joystick (floating) |
| Gas / brake·reverse | W / S | GAS / BRAKE |
| Handbrake (drift) | Space | DRIFT |
| Jump (on foot) | Space | JUMP |
| Run | Shift | push joystick fully |
| Enter / exit car | E (or F / Enter) | E |
| Camera: Chase → Far chase → Hood → Cockpit | C | CAM |
| Mute engine sound | M | |
| Reset flipped car | R | (auto after 2 s) |
| Look around | click for pointer-lock or drag | drag right side of screen |

`window.game` exposes scene, world, vehicles, traffic, … in the console for debugging.

## What's in it

- **Chase camera** (`src/camera/followCamera.ts`): follows the car heading with damping, looks ahead along the velocity, pulls back + widens FOV with speed, temporary mouse orbit that springs back, ray-cast so it never goes into buildings, wider FOV in portrait.
- **Car** (`src/car/`): Rapier `DynamicRayCastVehicleController`, 4 wheels, AWD (35 % front), 6-speed automatic, speed-sensitive steering, handbrake drift (rear grip drop), downforce, yaw assist, anti-roll stabiliser, auto-flip. Everything that defines a car (model URLs, dimensions, mass, torque curve, gears, grip, suspension, driver aids, headlights, camera offsets) is one `CarSpec` in `carSpec.ts`; `DEFAULT_CAR` is tuned like a rental (0→100 km/h ≈ 9 s). The model is the Khronos CarConcept (CC-BY 4.0, see CREDITS) with a full-detail hero version for the driven car and a light LOD for parked cars.
- **Player** (`src/player/`): Rapier kinematic character controller (autostep for curbs, snap to ground, pushes props), blocky animated figure, camera-relative movement.
- **City** (`src/world/`): 5×5 block grid with a park, roads with lane lines and crosswalks, curbs, buildings with a procedural window shader (one material), setback towers, street lights, trees, skyline ring, boundary wall, knock-over cones/crates/barrels. Almost everything is an `InstancedMesh`; draw calls per tier are in the perf table under `docs/v2/`.
- **Traffic** (`src/traffic/`): 14 AI cars driving the lane graph (straight legs + Bézier turns at intersections, right-hand traffic, random turns). Kinematic Rapier bodies, so they're solid. They brake for cars and for the player and have a deadlock breaker. Rendered with 4 InstancedMeshes.
- **Pedestrians** (`src/people/`): 28 instanced walkers looping the sidewalks, with pauses and limb swing. They step aside for the player on foot and get knocked flying by the player's car, then get back up.
- **Lighting** (`src/world/lighting.ts`): gradient sky dome + sun disc, PMREM environment from the sky, hemisphere + shadowed sun that follows the player (texel-snapped), fog, ACES tone mapping.
- **Quality tiers** (`src/core/config.ts`): Low / Medium / High. Low and Medium stay within the phone budget (≤ 100 draw calls, ≤ 300k triangles, pixel ratio ≤ 1.5, 1k textures). `world/instanceCuller.ts` culls static instanced meshes per instance and renders shadows only for instances near the player (shadow-only proxies on layer 1).
- **Mobile**: touch detection, on-screen controls (`src/input/touch.ts`).

## Layout for parallel work

```
src/
  main.ts            game loop, enter/exit, wiring
  core/              config (quality), physics helpers
  world/             layout constants (grid/lanes), city builder, props, lighting, building shader
  car/               car model (shared geometry), Vehicle (player-drivable)
  player/            character controller + figure
  traffic/           lane graph + AI traffic
  people/            pedestrians
  camera/            follow camera
  input/             keyboard/mouse + touch
  ui/                HUD
```

`world/layout.ts` is the shared contract: road coordinates, lane offset and block rectangles. Traffic and pedestrians derive their paths from it.

## Known rough edges

- Traffic ignores priority at intersections. Cars only brake for what's in front of them, so they sometimes clip through each other mid-turn. There are no traffic lights.
- AI cars are kinematic, so ramming them is like hitting a wall: they don't get shunted or spin.
- Pedestrians never cross roads, and AI cars don't react to them.
- The player can't be run over (the capsule is solid against cars). There's no damage model. Engine sound is basic (M mutes it).
- N8AO (High only) renders a blank frame under ANGLE/GL in headless Chromium, so it is off by default (`?ao=1`). Not checked on a real browser or phone.
- When the fps governor steps a tier down at runtime, the city and car keep the geometry built for the starting tier, so a downgraded Medium draws more than a locked `?quality=medium`.
- The bundle is ~5 MB (1.8 MB gzipped) because rapier3d-compat inlines its WASM as base64. Switching to `@dimforge/rapier3d` with the vite wasm plugin would save ~30 %.
