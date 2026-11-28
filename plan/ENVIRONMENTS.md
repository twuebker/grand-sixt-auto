# Selectable environments: route, weather, season, time of day

Design for letting the customer pick the environment of their virtual test drive. **Design only.** Nothing here is built yet. It's written against `sample/src` as of 2026-11-28, while another session was still polishing the base, so it names modules rather than line numbers. Re-check the interface points against the committed base before building.

Rules this design follows (from `CLAUDE.md` → "Protect the base"): the feature is off by default, it plugs in through interfaces, the default config reproduces today's base exactly, it passes `verify-sample` in default mode after every step, and it's built on its own branch or worktree.

---

## 0. Purpose: show how *the chosen car* handles

The product flow is: **pick a car, then test-drive it** (see `research/standout.md`). Environments exist to show how *that* car feels in conditions the customer worries about. So every feature is ranked by **how much it reveals about handling**. Scenery only counts when it creates a driving situation.

| Environment | What it reveals about the car | Priority |
|---|---|---|
| Rain (wet road) | longer braking distance, ABS, aquaplaning feel, wipers and visibility | ★★★ |
| Night | headlight reach and beam pattern, visibility, judging speed | ★★★ |
| Snow / winter | traction, ESC and ASR at work, starting on a slope | ★★★ |
| Alpine pass | power on a 10 % climb, hairpin steering lock and turning circle, engine braking downhill, guard-rail confidence | ★★★ |
| Landstraße | highway-speed stability, overtaking power, oncoming traffic | ★★ |
| Fog | visibility only; little handling insight | ★ |
| Tunnel / bridge | the light change and the narrow-lane feel | ★ (wow factor, not insight) |
| Autumn / spring | look only | ☆ |
| Coast / lake | look only (water only exists because of this route) | ☆ |

Consequences for the design:
- **Car-relative, data-driven.** Everything that touches physics composes the **car definition** (the planned car data config: mass, engine, gearbox, tyre grip, ABS/ESC presence, headlight spec, camera offsets) with the **environment**. It never hard-codes one car: `effective grip = car.tyreGrip × surface(env)`, aids are on only if `car.aids` has them, and headlights come from `car.headlights`. Swapping the car in the future car picker then changes the env experience automatically (§5.3).
- **Make the handling visible** with a cheap **"Drive insight" HUD**, behind the same flag as the environment:
  - the last braking distance from ≥ 50 km/h, e.g. "Stopped from 80 km/h in 38 m (dry: 27 m)", with the dry value computed for the same car
  - an ABS/ESC/ASR lamp whenever an aid is working
  - a slope % on the pass

  This turns "it feels slippery" into something the customer can read and compare. It's about 1 step of work and has the highest insight per hour.
- **The cut order follows the priority column:** scenery-only items go first.

## 1. Decisions in one paragraph

**One generated map per route type, picked before the drive. Changing the selection reloads the page with new URL params.** There's no seamless multi-biome world and no chunk streaming. The city route *is* today's `buildCity`, unchanged. Each new route (Landstraße, mountain; later Autobahn and coast) is its own `WorldBuilder` that produces a closed-loop road on a single heightfield of about 1.2 × 1.2 km. Weather, season and time of day are a separate, orthogonal `Atmosphere` layer: sky preset, fog, grading, shared shader uniforms for wetness and snow, particles near the camera, and a grip multiplier. That layer works on every route, the city included. Selection happens in a phone-sized HTML menu shown only with `?menu` (decided: it stays behind the flag), and the menu just writes URL params and reloads. The decisions on scope, look, handling and tunnels are in §10.

### Why separate maps (I agree with the brief, and the code supports it)
- The base is a single **static, built-once scene**: `buildCity(scene, world, assets)` builds everything plus its colliders at boot, and nothing is ever unloaded. Separate maps keep that model. Streaming would mean adding load and unload, collider pools and worker generation everywhere (that's `PLAN.md` §4, B5/B6), which is weeks of work and the main source of hitches on phones.
- A test drive is a **route**, not open-world exploration. A closed loop of about 3–5 km is 3–6 minutes of driving, which is right for a demo.
- Each map has a hard, predictable budget, so phone performance can be verified per route.
- **Why reload instead of hot-swapping:** the base never disposes of a Rapier world, GPU resources or listeners. A reload means each config gets a clean boot through the *same* code path the base already uses, so no teardown bugs can leak into the base. Assets are HTTP-cached, so a reload is about 1–2 s. Revisit this only if the product layer needs instant switching.
- **What I'd challenge:** don't try to reuse `traffic/laneGraph.ts` or `people/pedestrians.ts` for the routes. Both are hard-wired to the grid (`Node{i,j}`, `allBlocks()`, `y = 0` or `CURB_H`). Routes get their own small `RouteTraffic` and `PathPedestrians` classes with the same public shape (see §3.5), and the base classes stay untouched.

---

## 2. `EnvironmentConfig`

New file `sample/src/env/config.ts`. It's the new `env/` folder that this feature owns, and it imports nothing from the base.

```ts
export type RouteId    = 'city' | 'landstrasse' | 'mountain' | 'autobahn' | 'coast';
export type WeatherId  = 'clear' | 'rain' | 'fog' | 'snow';
export type SeasonId   = 'summer' | 'spring' | 'autumn' | 'winter';
export type TimeId     = 'day' | 'dusk' | 'night';

export interface EnvironmentConfig {
  route: RouteId;
  weather: WeatherId;
  season: SeasonId;
  time: TimeId;
  seed: number;              // terrain or village variation; fixed per route by default
}

/** MUST reproduce today's base exactly. */
export const DEFAULT_ENV: EnvironmentConfig = { route: 'city', weather: 'clear', season: 'summer', time: 'day', seed: 1 };

export const isDefaultEnv = (e: EnvironmentConfig) =>
  e.route === 'city' && e.weather === 'clear' && e.season === 'summer' && e.time === 'day';

/** ?route=mountain&weather=rain&season=winter&time=night&seed=3, plus ?env=<preset> shorthand. Unknown values → default + console.warn. */
export function parseEnv(search: string): EnvironmentConfig;
export function envToSearch(e: EnvironmentConfig): string;   // used by the menu
```

The user-facing config is resolved into internal **presets**, which are pure data in `env/presets.ts`. These are what the systems read:

```ts
export interface AtmospherePreset {      // weather × time × season → one resolved object
  sky: string;                           // folder under public/assets/sky/, 'default' = today's files
  fog: { color?: number; near: number; far: number } | null;   // null = keep quality.fogNear/Far (base)
  sunIntensity: number; hemiIntensity: number; exposure: number;
  grade: { contrast: number; saturation: number; tint?: number };
  wetness: number;                       // 0..1 → road roughness/darkening + grip
  snowCover: number;                     // 0..1 → upward-facing surfaces turn white
  foliage: { tint: number; density: number; bare: boolean };   // season
  precipitation: 'none' | 'rain' | 'snow';
  headlights: boolean; streetLights: boolean;                  // night or dusk
  grip: number;                          // multiplier on wheel friction slip (1 = base)
}

export interface RouteSpec {
  id: RouteId;
  builder: () => Promise<WorldBuilder>;  // dynamic import → route code only in its own chunk
  trafficDensity: number; pedDensity: number;  // scaled by quality.trafficCount/pedCount
  speedLimit: number;                     // AI cruise and HUD hint
}
```

**Default invariant:** `resolveAtmosphere(DEFAULT_ENV)` returns `sky:'default', fog:null, wetness:0, snowCover:0, grip:1, precipitation:'none'`, with sun, hemi and exposure equal to today's constants. A unit-style assertion at boot in dev mode checks this, so a later tweak can't silently change the base.

---

## 3. Interface points in the base (the only base edits)

Each one is small, has a default that equals today's behaviour, and is done in its own step (§7).

| # | Base file | Change | Default (= today) |
|---|---|---|---|
| B1 | `main.ts` | `const env = parseEnv(location.search)`. **If `isDefaultEnv(env)`, run the exact current code path.** Otherwise `await routeSpec.builder()` and use its `BuiltWorld`. Keep the branch at the top of `main()`, not scattered. | the city path untouched |
| B2 | `core/assets.ts` | `loadAssets(manager, renderer, skyId = 'default')`: the sky path becomes `sky/${skyId === 'default' ? '' : skyId + '/'}sky_${r}.jpg` and the same for `sky.json`. Route-specific textures are **not** added here; routes load their own (§3.3). | same files |
| B3 | `world/environment.ts` | Optional constructor arg `atmo?: AtmosphereOverrides` (fog, sun, hemi, intensity). Absent → current constants. Expose `sun` and `hemi` (already readable). | unchanged |
| B4 | `world/materials.ts` | `worldUVMaterial` and the tree, roof and grass materials call `applyAtmosphereChunk(mat)` from `env/`. That's an `onBeforeCompile` hook adding two **shared** uniforms, `uWetness` and `uSnow`. With both at 0 the shader output is bit-identical (the branch is `if (uSnow > 0.0)`, or the chunk isn't injected at all when `isDefaultEnv`). | not injected |
| B5 | `car/vehicle.ts` | `surfaceGrip = 1` public field, the environment's surface multiplier. Multiply it into every `setWheelFrictionSlip` (on top of the car's own tyre values from the car definition), and scale `yawAssist` and the engine and brake caps by it (see §5.3). | 1 → identical |
| B6 | `camera/followCamera.ts` | Optional `groundAt?: (x, z) => number`. It replaces the hard `camera.position.y < 0.3` floor with `groundAt(x,z) + 0.3`. Camera collision already ray-casts static colliders, so it works against a heightfield for free. | `() => 0` |
| B7 | `core/postfx.ts` | Optional grade overrides (contrast and saturation from the preset). Low has no composer, so on Low grading = `toneMappingExposure` plus fog and sky only. | today's values |
| B8 | `audio/carAudio.ts` | Optional `setAmbience({ rain, wind })`: more procedural noise beds (the module is already procedural WebAudio, so no downloads are needed). | not called |

Everything else lives in **new folders the feature owns**: `env/` (config, presets, parse, menu, atmosphere, particles) and `routes/` (terrain, road spline, builders, route traffic, path pedestrians). This matches the "one owner per folder" rule.

### 3.1 `WorldBuilder` / `BuiltWorld` (new, in `routes/types.ts`)
```ts
export interface BuiltWorld {
  spawn: { car: Vector3; carYaw: number; player: Vector3; cameraYaw: number; extraCars: { pos: Vector3; yaw: number; color: number }[] };
  groundAt(x: number, z: number): number;           // CPU height, the same function the collider was built from
  traffic: { update(h: number, obstacles: Obstacle[]): void; sync(): void };
  peds:    { update(dt: number, hitters: Hitter[], playerPos: Vector3 | null): void; sync(): void; onHit?: () => void };
  minimapPath?: Vector3[];                           // for a later HUD route hint
}
export interface WorldBuilder { build(scene: Scene, world: RAPIER.World, assets: Assets, env: EnvironmentConfig): Promise<BuiltWorld> }
```
`Traffic` and `Pedestrians` already match the `traffic` and `peds` shapes structurally, so main's loop doesn't change. Only *where they come from* changes.

**Optional later step:** wrap today's city setup (spawn positions, `new Traffic`, `new Pedestrians`) as `routes/city.ts` implementing `WorldBuilder`, so that main.ts has one path. Do this only after the routes work, and only with a pixel-diff check (screenshot at the same camera pose, before and after) proving that default mode didn't change. Until then, B1's "if default, run old code" branch is the safety net.

### 3.2 Flat-ground assumptions found in the base (things routes must not rely on)
- `Traffic`: kinematic bodies at `y = CAR.rideHeight`, `Leg.point()` returns `y = 0`. → `RouteTraffic` writes `y = groundAt(x,z) + rideHeight` and pitches cars along the road tangent.
- `Pedestrians`: `y = CURB_H`, landing at `y = 0.16`. → `PathPedestrians` uses `groundAt`.
- `main.ts` exit spot: `Math.max(c.y - 0.6, 0.2)`. → It's harmless as long as **route terrain stays ≥ 0 m everywhere** (a rule for every route generator: offset the heightfield so min = 0).
- Camera floor at 0.3 → B6.
- The player on foot is a Rapier `KinematicCharacterController`, which handles slopes already. Set the max slope climb to ~40° so people can't climb cliffs.
- `buildCity` adds a 1400 m flat grass plane plus a box collider at y = −1. Routes build their own ground and must **not** call `buildCity`.

### 3.3 Route assets
**Fast-load budget** (standout #1: the judge scans a QR code and it just works):
- The default city download is unchanged.
- A route adds **≤ 1.5 MB**: terrain, road, tunnel, bridge, rails and water are **procedural (0 bytes)**; only a 1k sky (~250 KB) and 2–3 KTX2 1k ground sets are downloaded.
- A weather or time preset adds **≤ 300 KB**, one sky.
- Generation (carve + meshes + colliders) must take **< 500 ms on a 4× throttled CPU**. The loading screen already shows the sky and the car while the terrain builds.

Each route has `public/assets/routes/<id>/manifest.json`, listing textures and models, which the route builder loads itself, after the base `loadAssets`. The city never loads them, so the base download size doesn't change. Route code is behind `await import('./routes/mountain')`, so the base JS bundle doesn't grow either. Check this in `dist/` after each step.

---

## 4. Routes

All routes share one toolkit (`routes/kit/`):
- **`RoadSpline`**: a closed centripetal Catmull-Rom curve in 3D from **hand-authored control points** (about 20–40 per route, in a `.ts` data file). Hand-authoring is far more robust than procedural route search for a hackathon. It exposes `sample(s) → {pos, tangent, right, bank}`, `nearest(x,z) → {s, dist, side}` (via a coarse grid lookup), and `length`.
- **`Heightfield`**: N×N `Float32Array`, with one `heightAt(x,z)` function (bilinear) used by the terrain mesh, the Rapier collider, traffic, pedestrians, spawn and the camera, **so visuals and physics always match** (as in `PLAN.md` §4.2).
- **`roadRibbon`**: one merged mesh for the asphalt (width 7.0 m Landstraße, 6.5 m mountain), with markings baked into a 1k road-strip texture (centre dashes and edge lines along U, so 0 extra draw calls) and 1.5 m gravel or grass shoulders. Also a **trimesh collider** of the same ribbon.
- **`edgeDressing`**: instanced guard rails, delineator posts (the white posts with reflectors used on German roads), signs, and trees placed along the spline with `nearest()` clearance.

### 4.1 Landstraße (country road), the MVP route
- About 4 km closed loop: rolling hills (amplitude ~15 m, fbm), fields as a splat-texture patchwork (wheat, meadow, ploughed), tree lines along the road, two small villages (6–10 houses each: instanced box bodies + gabled roof geometry reusing the facade atlas or a plaster texture), and one crossroads with a give-way sign (visual only in the MVP).
- Speed limit 100 (70 in villages, 50 inside them). AI traffic: 6–8 cars on the 2-lane loop, both directions.
- Grade ≤ 6 %. Gentle banking 0–2°.

### 4.2 Mountain (Alpine pass), the MVP route
**How elevation works:** road first, terrain conforms.
1. Author the spline's xz control points as a loop climbing one valley flank with **4–6 hairpins** (a hairpin is 3 control points at radius ~12–15 m), along a ridge, and back down the other flank. y comes from an authored elevation profile along `s`, then gets smoothed. Clamp the grade to ≤ 10 % (12 % in hairpins), which is realistic for German and Austrian pass roads. Total climb about 250–350 m.
2. Base terrain: `h0 = ridged fbm` with amplitude about 400 m, plus a valley mask so the loop sits on a plausible slope.
3. **Carve:** for each heightfield vertex, `d = dist to spline`, `ry = road height at nearest s`:
   - `d < halfWidth + shoulder (≈ 5 m)` → `h = ry - 0.08` (just under the road trimesh, so the wheel rays hit the ribbon, not the coarse heightfield)
   - `5 m < d < 5 m + blend` → `h = mix(ry, h0, smoothstep)`, where `blend = clamp(|h0 - ry| * 1.2, 8, 60)`. That gives natural cut slopes (uphill, textured rock by slope in the splat shader) and fill embankments (downhill).
   - Re-offset so min h ≥ 0.
4. **Guard rails** on the outer side wherever the fill drop within 6 m of the edge is > 1.5 m, and always on hairpin outsides. Visual: instanced W-beam segments of 4 m + posts (2 draw calls). Collider: **one trimesh strip per contiguous rail run** (a low wall 0.75 m high), not hundreds of cuboids.
5. **Rapier heightfield collider:** `ColliderDesc.heightfield(nrows, ncols, heights, {x: size, y: 1, z: size})`, centred on the map. Rapier heights are **column-major**, and the scale is the *total* extent. This is a classic orientation bug, so add a dev-mode self-test at boot: 50 random `castRay` down vs `heightAt` must agree within 2 cm, else `console.error`.
6. **One tunnel and one bridge, at authored spots** (decided: they're a big demo moment and cheap). Each is marked on the spline as a span `[s0, s1]`, not detected automatically. Elsewhere, author the spline so cuts and fills stay < 25 m.
   - **Tunnel** (~120–180 m, through a ridge spur): skip carving over the span and keep the terrain above the road. A tube mesh is extruded along the spline (one merged mesh with an inner wall texture). The portals are rock-faced concrete arches that hide the terrain seam. One trimesh collider covers the walls and ceiling. The lighting is **emissive strip lamps only, no real lights** (bloom on High). Because the scene is darker inside, the exposure dips briefly via the existing grading. Audio: more reverb or wet gain on the engine bed (B8). It's **cheaper** than open road, since the tube hides almost everything: frustum and fog cull the rest.
   - **Bridge** (~80–120 m, over a gorge): the road ribbon continues at the spline height, the terrain is carved *down* under it (`h = min(h0, ry − 15)`), and the bridge adds a deck with railings, 3–4 instanced concrete pillars down to the terrain, and one cuboid or trimesh collider for the railings.
   - Fallback: if either one fights the budget or the schedule, drop its span and re-author those control points. The rest of the route doesn't depend on it.
7. Backdrop: one low-poly "far peaks" ring mesh beyond the play area (no collider, fogged) plus an Alpine HDRI. That sells scale without triangles near the car.
8. Snow line: rock and snow blend by height and slope in the terrain shader. In winter `uSnow` pushes the snow line down to the road.

**Road and traffic following the terrain:** the ribbon vertices take y from the spline (not the heightfield), with the `right` vector rotated by the bank. `RouteTraffic` moves kinematic cars along lane offsets of the same spline, sets `y = spline y + rideHeight`, and sets rotation from the full 3D tangent (yaw + pitch + bank). AI speed is `min(cruise, sqrt(aLat * radius))` from the spline curvature (aLat ≈ 3 m/s², halved when wet or snowy), so they slow for hairpins.

### 4.3 Later routes (not MVP)
- **Autobahn:** a 2+2-lane wide loop with a central barrier, gentle curves, high speeds (no limit sections). Reuses the kit with a different cross-section and denser traffic. Cheap once the kit exists.
- **Coast or lake:** Landstraße kit plus water. **Water exists only for this route**, as a **procedural Gerstner-wave shader of a few KB with no texture assets**: 3–4 summed Gerstner waves in the vertex shader on a camera-following grid, Fresnel against the existing env map, and depth-tinted colour. On Low, one wave and no vertex displacement beyond 80 m. Plus beach and cliff texturing. Lowest priority (look only).

### 4.4 Budgets per route (Low and Medium must fit)
| Item | Draw calls | Triangles (Low) |
|---|---|---|
| Terrain (129² Low, 257² High; one mesh, splat shader with 3–4 texture sets via `onBeforeCompile`) | 1 | 33k |
| Road ribbon + shoulders | 1–2 | 15k |
| Guard rails, posts, signs (instanced) | 3 | 20k |
| Vegetation: trunks, broadleaf crowns, conifers, bushes (instanced **per 256 m cell** so frustum culling works) | ≤ 12 visible | ≤ 90k (density by tier, cut off at fog far) |
| Village houses + roofs | 2–4 | 10k |
| Far peaks / backdrop | 1 | 3k |
| Traffic (existing 4 instanced meshes) | 4 | ~25k |
| Player car + other parked cars | ~10 | ~40k |
| Precipitation | 1 | 2–6k |
| **Total (+ shadow pass)** | **~40 + ~25 shadow** | **~240k** |

The cell-based instancing matters. The base city uses `frustumCulled = false` on its global instanced meshes, which is fine for a 340 m city but not for a 1.2 km map of trees. Trees beyond `quality.fogFar` aren't instanced at all on Low.

---

## 5. Atmosphere: weather, season, time of day

### 5.1 What's cheap (all tiers) and what's High only
| Effect | Technique | Cost | Tiers |
|---|---|---|---|
| Sky + IBL per weather and time | swap the pre-baked LDR equirect + `sky.json` (sun dir, horizon, zenith), same pipeline as today, one folder per preset | 0 runtime | all |
| Fog | `scene.fog` near and far + colour from the preset (rain 25–140 m, fog 8–70 m, snow 20–110 m) | 0 | all |
| Colour grading | `toneMappingExposure` (Low); contrast, saturation and tint in the existing EffectPass (Medium/High) | 0 | all |
| Wet road | `uWetness` in road and sidewalk materials: albedo × (1 − 0.35w), roughness × (1 − 0.7w), normalScale × (1 − 0.5w). The existing env map makes it look reflective. | ~0 | all |
| Puddles | the same chunk plus a world-space noise mask → roughness 0.04, flat normal (still env-map reflection, no SSR) | +1 tex lookup | Medium/High |
| Rain | **one** `InstancedMesh` of thin streak quads (or `LineSegments`) in a 40 m box around the camera. Positions wrap in the vertex shader with `mod(pos - uTime*vel, box)`, so 0 CPU per frame. Streaks tilt with car velocity. Count: Low 1.2k, Medium 3k, High 6k. | 1 call | all |
| Snow | same system, slower, with a sin sway, round soft sprite | 1 call | all |
| Spray behind wheels | small pooled sprite instances spawned at rear wheels ∝ speed × wetness | 1 call | Medium/High |
| Season foliage | tree crowns already use vertex colours, so multiply via material `color` (autumn orange and red mix per instance colour, spring light green + some blossom-white crowns). Grass and terrain base colour tint. | 0 | all |
| Winter bare trees | swap the broadleaf crown instance mesh for a sparse "bare branches" geometry; conifers stay | 0 | all |
| Snow cover | `uSnow` chunk: `mix(albedo, snowAlbedo, smoothstep(0.55, 0.85, worldNormal.y) * uSnow)` on terrain, roofs, crowns, rocks and kerbs; road centre kept clear (road mask), snowy shoulders | ~0 | all |
| Night | dark HDRI preset, low sun intensity (moon), street-lamp emissive already in the city, headlights (§5.2) | +2 lights | all |
| Wipers (Hood cam) | a 2D overlay (canvas or CSS) with drops + a wiper arm sweep, only in Hood mode when raining | ~0 GPU | all |
| Screen raindrops shader, lens wetness | fullscreen pass | 1 pass | High |
| Volumetric fog or light shafts, height fog shader | fullscreen pass | 1–2 passes | High |
| Wet-road SSR or planar reflections | expensive | – | **not planned** (env-map wetness is enough for the demo) |

Ambient audio (B8): rain = band-passed noise bed, wind on the mountain = low-passed noise rising with altitude, all procedural in the existing `CarAudio` graph. No sample files, no licences.

### 5.2 Headlights and night
- The player car gets 2 `SpotLight`s (no shadows on Low/Medium; 1 shadowed spot on High) plus emissive head and tail lamps (bloom on High). AI cars: emissive `lights` instanced material only, no real lights.
- **Light count must be fixed at boot.** three.js recompiles every material when the number of lights changes. In night or dusk presets the spots are created at load and toggled via `intensity`, never added or removed at runtime, so there's no shader-compile hitch mid-drive.

### 5.3 Grip (physics)
The Rapier `DynamicRayCastVehicleController` is a Bullet-style raycast vehicle: the per-wheel friction impulse is capped by `suspension force × frictionSlip`, longitudinal and lateral. So lowering friction slip gives *both* longer braking and earlier understeer and oversteer, which is what we want.
- `Vehicle.surfaceGrip` (B5, the env side) multiplies the car definition's own tyre friction (car side). It comes from the preset, with **realistic ratios** (decided). Dry asphalt μ ≈ 0.9, wet ≈ 0.6–0.7, packed snow on winter tyres ≈ 0.3–0.4. So: dry 1.0 · wet 0.72 · fog 1.0 · snow on the road 0.42. (Black ice: not planned.)
- **Driver aids are modelled per car, from the car definition** (`aids: { abs, asr, esc }`, so an older or sporty car could have fewer). **They are the car's real systems, not as arcade forgiveness.** Every Sixt rental has ABS, traction control (ASR) and ESC, so realism means including them. This is also a product story: "feel what ESC does on snow". Show a small HUD lamp when one is active (the amber ESC light). `?aids=off` exists for testing only.
  - **ABS:** brake pressure is modulated when the wheel slip estimate exceeds ~15 %, so the car keeps steering while braking.
  - **ASR:** engine force is capped to `surfaceGrip × wheel load × k`.
  - **ESC:** compares the actual yaw rate with the yaw rate the steering asks for. If the car oversteers or understeers beyond a threshold, it brakes a single wheel (Rapier per-wheel brake) and cuts the throttle. This is about 40 lines and works on every surface.
- It must scale **every** place grip is assumed:
  - `frictionFront`, `frictionRear`, `frictionRearDrift` → × `surfaceGrip`
  - `yawAssist` → × `surfaceGrip²`. This one is critical: it's an artificial torque that ignores tyres, so without scaling it the car would still carve hairpins on snow.
  - `downforce` → unchanged (it's aero)
  - engine force: soft traction control `min(engine, k × surfaceGrip × wheel load)` so snow starts don't just spin
  - brake: keep the force, since friction slip already caps it. Optionally ease the brake ramp-in under 0.6 grip (pseudo ABS), so phone players don't lock and slide into the rail.
- **Per-surface grip (later step):** `controller.wheelGroundObject(i)` (verify the exact name in rapier 0.21) returns the contact collider. Map collider handles to a surface (`asphalt 1.0, gravel shoulder 0.7, grass 0.55, snow shoulder 0.4`) and multiply per wheel.
- AI cars are kinematic and don't use grip. They just slow down on curves via `aLat × surfaceGrip`.
- The HUD gets a small condition chip (☀ / 🌧 / ❄, "Road wet") plus the **Drive insight** readouts from §0 (braking distance vs dry for the same car, aid lamps, slope %).
- **Headlights** (§5.2) read beam range, cone angle and colour temperature from `car.headlights`, so two cars really look different at night.

---

## 6. Selection flow

- **`?menu`** (or `?menu=1`) shows a full-screen HTML overlay *before* `main()` builds anything (`env/menu.ts`, plain DOM + CSS, no framework). **With no `?menu` and no env params, nothing changes**, so the base boots straight into today's city.
- Layout for a 375 px phone: four rows of big tap targets (≥ 48 px) with icons and labels.
  - **Route:** City · Landstraße · Alpine pass (· Autobahn, Coast when they exist), each with a 16:9 thumbnail (pre-rendered screenshots from `docs/`)
  - **Weather:** Clear · Rain · Fog · Snow
  - **Season:** Spring · Summer · Autumn · Winter
  - **Time:** Day · Dusk · Night
  - a big orange **"Start test drive"** button (Sixt orange `#ff5f00`, already the player car colour), plus "Surprise me"
- Constraints shown, not hidden: weather = snow forces season = winter (the season row greys out). Night + fog shows a "Low visibility" hint.
- **Start** → `location.assign('?' + envToSearch(cfg))`. The page reloads and boots with that config. The last choice is kept in `localStorage` so the menu pre-selects it.
- **URL flags** (for testing and deep links): `?route=mountain&weather=rain&season=winter&time=night&seed=2`, plus presets `?env=alpine-winter`, `?env=landstrasse-rain`, `?env=autumn-dusk`. They combine with the existing `?quality=low|medium|high`.
- An in-game "Change route" button in the HUD (only when an env param is present) goes back to `?menu`.

---

## 7. CC0 assets per environment

General rules: CC0 only (CC-BY only with a `sample/CREDITS.md` entry), download to a temp folder, convert with the existing pipeline (LDR equirect + `sky.json` for HDRIs, 1k JPG or KTX2 for textures, meshopt GLB for models), and nothing above 1k on Low and Medium.

### 7a. Shortlist (licences checked on the source sites on 2026-11-28; nothing downloaded yet)
Licence basis: Poly Haven's /license page says every asset is CC0, and ambientCG's licence page states CC0 1.0. Kenney and Quaternius state CC0 on each pack page. Re-check each asset page when you download it.

**HDRIs (Poly Haven, `polyhaven.com/a/<id>`, bake to 1k/2k LDR + `sky.json`).** `_puresky` variants have no ground, which is cleaner as a skybox on terrain maps.
| Preset | Candidates |
|---|---|
| Clear summer, rural | `hausdorf_clear_sky`, `rural_crossroads`, `lonely_road_afternoon`, `sunny_country_road`, `meadow_2` |
| Overcast / rain | `mud_road` (closest to rainy), `farm_road`, `belfast_open_field`, `blaubeuren_outskirts`, `cloudy_cliffside_road` (good for mountain) |
| Fog | `misty_farm_road`, `misty_pines`, `misty_dawn`, `kloofendal_misty_morning(_puresky)` |
| Winter / snow | `rural_winter_roadside` (best road fit), `snowy_field`, `snow_field(_puresky)`, `passendorf_snow`, `winter_river` |
| Autumn | `autumn_road`, `autumn_crossing`, `autumn_forest_02/03/04` |
| Dusk | `belfast_sunset(_puresky)`, `rural_evening_road`, `camdeboo_road` (mountain valley) |
| Night | `narrow_moonlit_road`, `kloppenheim_02(_puresky)`, `qwantani_night(_puresky)`, `rogland_clear_night` |

**Textures (ambientCG `ambientcg.com/a/<ID>`, and Poly Haven), 1k on Low/Medium.**
| Need | IDs |
|---|---|
| Wet asphalt (reference, or a High-tier swap) | `Asphalt025C` (tagged wet/rain). Default is the `uWetness` shader on the existing asphalt. |
| Country road asphalt / markings | `Asphalt026C`, `Asphalt031`; `Road007` (dashed centre line) as a reference for the baked road strip |
| Snow | `Snow005` (fresh), `Snow006` (packed), `Snow015` (melting, with grass), `Snow012` (dirty, for road edges) |
| Gravel shoulder | `Gravel022`, `Gravel040` |
| Rock / cliff (mountain cuts) | `Rock051` (cliff), `Rock030`, `Rock035`; Poly Haven `rock_face`, `cliff_side` |
| Grass / meadow | `Grass004`, `Grass005` |
| Fields / dirt | `Ground048` (soil, for ploughed fields), `Ground054` |
| Forest floor / autumn | `Ground037` (moss), `Ground077`, `ScatteredLeaves008/009` (autumn verge) |

**Models**
| Need | Source | Note |
|---|---|---|
| Conifers, rocks | Poly Haven `pine_tree_01`, `fir_tree_01`, `boulder_01`, `namaqualand_boulder_0x` | Photoreal but **very heavy** (`fir_sapling` ~433k triangles). These need decimating to ~1–3k triangles plus a cross-quad impostor, or the High tier only. |
| Concrete barriers | Poly Haven `concrete_road_barrier(_02)` | for the Autobahn median |
| Metal guard rail | **none found in CC0 sources** | model procedurally (W-beam profile extruded along the spline, which is better anyway) |
| Bulk trees, bushes | Quaternius *Stylized Nature MegaKit* (glTF, 40 trees with swappable leaves), *Ultimate Nature Pack*; Kenney *Nature Kit* | **Stylized low-poly, a mismatch with the realistic look.** Use only as distant LOD or placeholders. Recommendation: keep the base's procedural noise-displaced crowns (already realistic enough and 0 download) and add a procedural conifer and a bare-branch variant. |
| Signs, traffic lights | Kenney *City Kit (Roads)* v2.1 | stylized; procedural sign plates with our own textures are probably better (German sign shapes are public domain designs) |

**Particles, audio, things to avoid**
- Rain streaks, snowflakes, windscreen drops: **generate procedurally** (shader or canvas). None of the sources has raindrop normals.
- Audio: none of the CC0 sources has rain, wind, wiper or tyre sounds. → **Procedural WebAudio** in `carAudio.ts` (B8). Freesound CC0 is possible but needs a per-file licence check.
- **Do not use** these three.js example assets: the `lensflare` sprites are **CC BY-NC-SA** (forbidden), and `waternormals.jpg` and `textures/water/*` have no licence file (unknown provenance). Make flare and water normals procedurally or from ambientCG.
- Not verified: the zip contents of the Kenney and Quaternius packs, the map sets of each ambientCG asset, 1k availability of every HDRI (only `snowy_field` was confirmed).

---

## 8. Implementation plan (each step on its own branch, behind a flag, `verify-sample` in default mode + with the flag)

**MVP = steps 1–11:** Landstraße and the Alpine pass (with one tunnel and one bridge), clear and rain, summer and winter, day and night, ABS/ASR/ESC, plus the menu. Steps 12+ are extras. If time runs short, cut in this order (lowest handling insight first, §0): bridge → tunnel → Landstraße villages → winter. **Never cut** rain and night together; on a wet night road they are the demo's best shot.

| Step | What | Base files touched | Done when |
|---|---|---|---|
| 1 | `env/config.ts` (types, `parseEnv`, `envToSearch`, `DEFAULT_ENV`, presets), main.ts reads it and logs it; dev assertion that defaults resolve to base values | `main.ts` (2 lines) | default boot is identical; `?route=x` logs the parsed config |
| 2 | Atmosphere on the **city**: sky preset loading (B2), fog, sun and grade overrides (B3, B7). Ship one extra sky: overcast. `?weather=fog` works in the city. | assets, environment, postfx | city default identical (screenshot diff); city + fog looks right; fps unchanged |
| 3 | Rain: precipitation system (`env/precipitation.ts`) + `uWetness` chunk (B4) + `surfaceGrip` (B5) + rain ambience (B8). `?weather=rain` in the city. | materials, vehicle, carAudio | rain at ≥ 30 fps on Low 375×812 with 4× throttle; braking distance noticeably longer |
| 4 | Night: night sky preset, headlights with a fixed light count, emissive street lamps and AI car lights, tuned for wet roads. `?time=night` in the city. | vehicle (light hook) | night and night + rain at budget on Low (2 spots, no shadows); screenshot of the wet night street |
| 5 | **Drive insight HUD** (braking distance vs dry, aid lamps, slope %) + driver aids: ABS, ASR and ESC in a new `car/assists.ts`, read from the car definition, called from `Vehicle.prePhysics` (no-op when `surfaceGrip = 1` and no slip, so the base handling is unchanged); HUD lamp | vehicle, hud | default handling identical (same braking distance from 100 km/h); on rain you can steer while braking hard |
| 6 | Route kit: `Heightfield`, `RoadSpline`, `roadRibbon`, terrain splat material, heightfield collider + self-test; `BuiltWorld` branch in main (B1) and camera `groundAt` (B6) | main, followCamera | `?route=landstrasse` (empty: terrain + road only) drives a full loop; default identical |
| 7 | Landstraße dressing (Bavarian look: delineator posts, German sign shapes, onion-dome church in one village), fields, tree lines in cells, 2 villages, spawn lot; `RouteTraffic` + village `PathPedestrians` | – | draw calls < 60, triangles < 250k on Low; AI completes laps without leaving the road |
| 8 | Alpine pass: authored hairpin spline, carving, rock and snow-line splat, guard rails + trimesh colliders, backdrop peaks, Alpine sky | – | full lap up and down with no clipping into the terrain; camera never inside the mountain; budget met |
| 9 | Tunnel + bridge on the pass (§4.2 item 6) | – | drive through both at budget; no seams; camera stays inside the tunnel tube |
| 10 | Winter: `uSnow` chunk, bare-tree swap, winter sky, snowfall (reuses the precipitation system), snow grip | materials | `?route=mountain&season=winter&weather=snow` at budget, ESC visibly working |
| 11 | Pre-drive menu (`?menu`), localStorage, HUD condition chip + "Change route" | hud (chip slot) | usable on 375×812 touch; every combination boots |
| 12 | Fog preset on routes; autumn and spring foliage; dusk | – | – |
| 13 | Per-surface grip (shoulders, grass); spray; Hood-cam wipers overlay | vehicle | – |
| 14 | High-tier extras: puddle mask, screen drops, height fog | postfx | High at 60 fps desktop |
| 15 | Autobahn route; Coast or lake route with a procedural Gerstner water shader (no assets) | – | – |
| 16 | (Optional) refactor the city into `routes/city.ts` as a `WorldBuilder` with a pixel-diff proof | main | identical screenshots |

Order rationale: steps 2–5 prove the atmosphere layer on the existing, known-good city first. That's the cheapest way to show "weather" in a demo, and it shakes out the interface points before any terrain work. Step 4 is the big risky one (heightfield + collider + camera) and stays deliberately empty of dressing.

---

## 9. Risks and mitigations

| Risk | Hits | Mitigation |
|---|---|---|
| The car data config doesn't exist yet when env work starts | handling design | env code only ever multiplies onto whatever the vehicle uses (`surfaceGrip`, `car.aids ?? {abs:true,asr:true,esc:true}`, `car.headlights ?? defaults`), so it works with today's `TUNING` and picks up the config when it lands |
| A route's download or generation time breaks the fast-load goal | first impression | the budget in §3.3 is checked per step (network panel transfer size + boot timing at 4× throttle) |
| Base regression via shared materials (onBeforeCompile changing shaders for the city) | base look | Don't inject the chunk at all when `isDefaultEnv`; pixel-diff screenshot of default mode in every step's verify |
| main.ts merge conflicts with the base-polish session | base | B1 is one branch at the top of `main()`; build after the base pass is committed; the route path lives in `routes/` |
| Heightfield orientation or scale bug (Rapier column-major) → car falls through or floats | routes | single `heightAt` source + boot self-test (ray vs CPU); road trimesh above the carved terrain |
| Wheel rays snag on heightfield cell edges or ribbon seams | handling | road surface is its own smooth trimesh; terrain carved 8 cm below it; ribbon sampled every ≤ 2 m in curves |
| Triangles and draw calls blow up with vegetation on a big map | phone budget | per-256 m-cell instancing (frustum culled), tier density, nothing past fog far on Low, HUD counters checked per route |
| Long boot on phones (terrain carve + mesh + collider generation) | UX | 129² grid on Low; carve uses the spline grid lookup (O(N²) with a small constant); measure, and move to a worker only if > 500 ms |
| Download size grows with skies and textures | phone | per-route manifests, lazy; 1k skies on Low (~300 KB each); KTX2 for terrain sets; the base download stays unchanged |
| Shader recompile hitch when toggling lights or effects | fps spikes | fixed light count per boot; all materials compiled at load (`renderer.compile(scene, camera)` behind the loading screen) |
| Snow and rain grip makes the car undriveable for phone players | demo UX | realistic grip, but with ABS, ASR and ESC modelled (§5.3), and `yawAssist` scaled with grip; AI speeds and the HUD speed-limit hint adapt to conditions; tune with touch controls, not keyboard |
| Tunnel or bridge seams (terrain poking through, car snagging at the deck joint) | routes | portals overlap the tube by 1 m; the ribbon is continuous across the bridge, and the deck is visual only on top of the same road trimesh; boot self-test casts rays along the span |
| Night with headlights costs too much on Low | fps | 2 non-shadowed spots, fixed light count; AI lights emissive only; street lamps emissive, no lights; fog hides the dark distance, so the far plane can shrink at night |
| Rain particles fill-rate heavy on phones (overdraw) | fps | thin streaks (few px wide), counts by tier, no blending sort (additive or alpha-tested), box size 40 m |
| AI traffic on a 2-lane loop: head-on collisions in hairpins | realism | lane offset from the spline `right` vector, AI hard-limited to its lane, curvature speed; spawn spacing ≥ 60 m |
| Reload-based selection feels slow | UX | assets are HTTP-cached; the menu prefetches the chosen route manifest; revisit hot-swap only if the product needs it |
| HDRI/LDR pipeline (`tools/`) might not exist in the repo yet | assets | confirm with the base session where the sky bake script lives before step 2 |

---

## 10. Decisions (answered by the user on 2026-11-28)
1. **The menu stays behind `?menu`.** With no flags, the game boots straight into today's city.
2. **The MVP includes night as well as winter** (steps 1–11). Night with headlights on a wet road is the most impressive shot and cheap (2 spot lights + emissives), so it moves forward to step 4. Winter stays in. The cut order is in §8.
3. **Generic generated landscapes with a Bavarian/Alpine flavour.** The roads, villages and signs look German (delineator posts, sign shapes, an onion-dome church, Alpine peaks), but there's no real OSM or DEM data, so there's no attribution work and no download size. It feels local to a Munich-based brand without the cost.
4. **Realistic handling and performance:** realistic grip ratios plus modelled ABS, ASR and ESC (§5.3), which every rental car really has. Performance budgets are unchanged (§4.4).
5. **One authored tunnel and one bridge on the Alpine pass** (§4.2 item 6, step 9). They're cheap and the tunnel even reduces what's on screen. They're first in the cut order if time runs short.
