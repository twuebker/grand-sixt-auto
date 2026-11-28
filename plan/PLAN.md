# Build plan: the base world (hackaTUM 2026 × Sixt)

Status: planning only. Rewritten 2026-11-28 after a scope change: **build the base world first**. Product concept, crash and insurance flow, Ink choices and the team split are out of scope for now (see §9 for where they plug in later).
Sources: `research/oss-landscape.md` (stack A decision, licenses, assets), plus npm registry versions, licenses and peer-dependency ranges checked on 2026-11-28.

## 0. What "the base" is

| # | Requirement | Done when |
|---|---|---|
| 1 | Drivable car in a city | Third-person car with chase cam, on a keyboard, gamepad or touch, drives through streets with collisions |
| 2 | Street traffic | ≥ 30 AI cars near the player follow lanes, keep their distance, stop at red lights and stop lines, and turn at intersections |
| 3 | Pedestrians | ≥ 60 people walk sidewalks and use crosswalks on the pedestrian signal, with walk animation |
| 4 | Landscapes / biomes | City centre → suburb → countryside with hills and forest → coast, all reachable by road in one seamless world, streamed in chunks |
| 5 | "Somewhat realistic" look | HDRI sky and lighting, PBR materials, shadows, fog, post-processing (tone mapping, AO, bloom, AA) |
| 6 | Runs on phones | Touch controls, adaptive quality tiers, ≥ 30 fps on a mid-range 2023+ phone at the Low tier, ≥ 60 fps on a laptop at High |

---

## 1. Key decisions

### 1.1 Landscapes: **procedural world** (recommended) rather than real OSM areas
Recommendation: a **seeded procedural island of about 4 × 4 km** laid out in rings, with **city centre** (dense grid, tall blocks) → **suburb** (curvy streets, houses, gardens) → **countryside** (rolling hills, fields, forest, two-lane country roads) → **coast** (beach, cliffs, a coastal road). An optional **OSM import** can later replace the city-centre district, going through the same `RoadGraph` interface (§3.1).

| | Procedural (recommended) | Real OSM (e.g. Garching → Munich) |
|---|---|---|
| Biome variety | Every biome by design, coast included | No coast near Munich, and hills and forest are far from the city, so you'd need several disconnected maps |
| Road graph quality | Clean by construction: known lanes, clean intersections, stop lines and crosswalks generated alongside | OSM lanes, turn restrictions and junction geometry are messy. Cleaning dual carriageways, slip roads and roundabouts is a project in itself. |
| Chunk streaming | Generate any chunk on demand from `(seed, cx, cz)` | You have to pre-bake and tile the data |
| Terrain height | Noise, which we control | You need a DEM (e.g. Copernicus GLO-30, 30 m), which is extra pipeline work |
| "Real place" wow factor | Lower | Higher, especially for a Munich audience |
| Licence | Ours | ODbL attribution (fine) |

The real-place appeal is the only thing OSM wins on, and it can be added later just for the city district. I found **no maintained JS library that turns OSM into a drivable lane graph**. The research's OSM2World route produces visuals only, with no lane graph, so it doesn't solve traffic.

### 1.2 Renderer: **WebGL2 `WebGLRenderer` everywhere, no WebGPU in the base**
- WebGL2 runs on effectively every phone browser, including iOS Safari ≥ 15. WebGPU on phones is still patchy (on iOS only in recent Safari, and many Android GPUs are blocklisted).
- The best post-processing stack (`postprocessing` + `n8ao`) is **WebGL-only**. three's `WebGPURenderer` has its own TSL node post-processing, which would mean writing two pipelines.
- three's `WebGPURenderer` does fall back to a WebGL2 backend by itself. Keep that as a **post-base experiment** behind `?renderer=webgpu`, and only if it profiles faster. Don't fork the material code for it.

### 1.3 Physics budget: Rapier only for what the player can touch
- **Player car:** a Rapier `DynamicRayCastVehicleController` (`world.createVehicleController`), with a fallback to a ~120-line raycast arcade car behind `?car=arcade`. Decide by the end of milestone B2.
- **AI cars and pedestrians:** move **kinematically along their paths** in our own code, not through physics. Only those **within 60 m of the player** get a Rapier `kinematicPositionBased` body, so the player can hit them. If the player hits a car, it becomes dynamic. If the player hits a pedestrian, the pedestrian steps or ragdolls away (stylised; later features decide what happens next).
- **Static world:** per-chunk colliders created only for the chunks within 1 ring of the player: a terrain `heightfield`, building cuboids, and road-edge or guard-rail segments.

---

## 2. Architecture

### 2.1 Folder layout
```
HackaTUM2026/
├─ research/                     # existing
├─ plan/PLAN.md
├─ tools/                        # offline asset pipeline (Node scripts, run by hand)
│  ├─ optimize-assets.sh         # gltf-transform: dedupe, weld, simplify, meshopt, KTX2/WebP
│  ├─ bake-vat.mjs               # skinned walk/idle clips → vertex-animation texture (crowd)
│  └─ osm-import/ (later)        # OSM → RoadGraph JSON for an optional real district
└─ app/                          # Vite project
   ├─ index.html
   ├─ public/
   │  ├─ hdri/                   # Poly Haven 1k/2k .hdr (+ prefiltered env)
   │  ├─ textures/               # ambientCG / Poly Haven PBR sets, 1k KTX2 + 512 mobile
   │  ├─ models/                 # cars, buildings, props, trees, characters (optimized GLB)
   │  ├─ vat/                    # baked crowd animation textures
   │  └─ basis/                  # KTX2 transcoder (copied from three/examples/jsm/libs/basis)
   └─ src/
      ├─ main.ts                 # boot: detect tier → init renderer, physics, world, player
      ├─ core/
      │  ├─ loop.ts              # fixed 60 Hz physics step, variable render, timeScale
      │  ├─ events.ts            # typed mitt bus (the plug-in point for later features)
      │  ├─ rng.ts               # seeded PRNG (alea) + simplex noise per (seed, chunk)
      │  ├─ quality.ts           # tiers, detect-gpu boot guess, dynamic resolution governor
      │  └─ config.ts            # tunables + URL flags (?debug ?tier= ?car=arcade ?seed=)
      ├─ render/
      │  ├─ renderer.ts          # WebGLRenderer setup, colour space, tone mapping
      │  ├─ environment.ts       # HDRI env + background, sun direction matched to HDRI
      │  ├─ shadows.ts           # sun shadow (CSM on high, single follow-cam map on low)
      │  ├─ post.ts              # postprocessing EffectComposer chain per tier
      │  └─ materials.ts         # shared PBR library (asphalt, concrete, grass, …), triplanar terrain shader
      ├─ world/
      │  ├─ layout.ts            # macro plan: biome rings, coastline, city centre, highway loop
      │  ├─ biomes.ts            # biome rules: density, building kit, vegetation, road style
      │  ├─ roads/
      │  │  ├─ RoadGraph.ts      # nodes, edges, lanes, intersections (shared data model)
      │  │  ├─ generate.ts       # procedural: grid (centre), L-system-ish (suburb), splines (country)
      │  │  ├─ roadMesh.ts       # lane ribbons, kerbs, markings, crosswalks, stop lines
      │  │  └─ signals.ts        # traffic-light phase controllers per intersection
      │  ├─ terrain/
      │  │  ├─ heightfield.ts    # noise × biome mask, flattened under roads & lots
      │  │  ├─ chunkMesh.ts      # LOD grids with skirts
      │  │  └─ terrain.worker.ts # off-main-thread chunk generation (comlink)
      │  ├─ buildings.ts         # lot subdivision → instanced modular / extruded blocks
      │  ├─ vegetation.ts        # scattered trees, bushes, grass (instanced, LOD)
      │  ├─ water.ts             # sea plane with simple normal-mapped water shader
      │  └─ chunks.ts            # ChunkManager: streaming ring, load/unload, collider pool
      ├─ vehicle/
      │  ├─ IVehicle.ts
      │  ├─ rapierCar.ts
      │  ├─ arcadeCar.ts
      │  ├─ carVisual.ts         # GLB, wheel spin/steer, car-paint MeshPhysicalMaterial
      │  └─ camera.ts            # spring-arm chase cam
      ├─ traffic/
      │  ├─ TrafficManager.ts    # spawn/despawn ring around player, budgets
      │  ├─ driver.ts            # IDM car-following + stop-line logic + route choice
      │  └─ trafficVisuals.ts    # InstancedMesh2 per car model, colour per instance
      ├─ people/
      │  ├─ PedGraph.ts          # sidewalk + crosswalk graph derived from RoadGraph
      │  ├─ CrowdManager.ts      # spawn ring, walking, crossing rules, separation
      │  └─ crowdVisuals.ts      # near: SkinnedMesh pool; mid: VAT instanced; far: none
      ├─ input/
      │  ├─ input.ts             # unified {steer, throttle, brake, handbrake, camera}
      │  ├─ keyboard.ts  gamepad.ts
      │  └─ touch.ts             # nipplejs joystick + pedals + optional tilt
      ├─ ui/
      │  ├─ hud.ts               # speedo, fps (debug), quality tier picker
      │  ├─ loading.ts           # loading screen + "tap to start" (audio/tilt permission gesture)
      │  └─ credits.ts           # CC0 sources list, Poly Haven / ambientCG credit
      └─ debug/
         └─ gui.ts               # lil-gui folders + stats-gl, behind ?debug
```

### 2.2 Frame flow
```
input → playerVehicle.update → TrafficManager.update (driver logic, kinematic targets)
      → CrowdManager.update → world.step(eventQueue)  [fixed 60 Hz, ≤ 2 substeps/frame]
      → sync visuals (instance matrices) → ChunkManager.update (streaming, budgeted)
      → camera → post.render
```
`ChunkManager` does at most one chunk build or one collider build per frame. Heavy generation runs in a worker. Every system reads `quality.current` for its budgets.

---

## 3. Roads, traffic and pedestrians

### 3.1 Road graph (`world/roads/RoadGraph.ts`)
```ts
interface RoadNode { id: number; pos: Vec2; kind: 'intersection' | 'shape' | 'dead_end'; signal?: number }
interface RoadEdge { id: number; a: number; b: number; polyline: Vec2[];     // centreline, a→b
  lanesAB: number; lanesBA: number; laneWidth: number; speedLimit: number;  // m/s
  style: 'city' | 'suburb' | 'country' | 'coast' | 'highway'; sidewalk: boolean }
interface Lane { id: number; edge: number; dir: 1 | -1; index: number; path: Float32Array /* sampled xz every 1 m */;
  length: number; next: number[] /* lane ids reachable via connectors */ }
interface Connector { id: number; from: number; to: number; node: number; path: Float32Array; // curve through junction
  conflicts: number[] /* connectors that cross it */ }
interface Intersection { node: number; incoming: number[]; stopLine: Record<number /*lane*/, number /*s along lane*/>;
  control: 'signal' | 'stop' | 'priority'; phases?: number[][] /* connector groups */ }
```
- **Procedural generator (`generate.ts`).**
  - City centre: a jittered grid with 2+2 lanes on the arterials, 1+1 elsewhere, and traffic lights.
  - Suburb: a few curvy collector roads, with cul-de-sacs branching off at random (a "grow from collectors" walk over a noise-driven direction field). Junctions are `priority` or `stop`.
  - Countryside and coast: Catmull-Rom splines between village nodes that follow terrain contours (the cost function penalises slope), plus one coastal road and an optional ring highway connecting the biomes.
- Lanes are centreline offsets of `(index + 0.5) · laneWidth`. Connectors are cubic Béziers from the end of one lane to the start of the next, and conflicts come from a segment-intersection test (precomputed per intersection).
- **Meshes (`roadMesh.ts`):** a ribbon per edge, draped on the terrain, which has already been flattened along the road. Kerbs and sidewalks are extruded profiles. Markings and crosswalks use a decal texture (an atlas) on a second UV set. Each **chunk is merged into a single mesh**, so roads cost about one draw call per chunk.
- **Ready-made options checked:** I found no maintained, permissively licensed JS library for lane-level traffic or road generation. The planning helpers we *do* use are `@turf/turf` (polyline offset and length), `flatbush` (spatial index over lanes and nodes) and `earcut` (lot and footprint triangulation). SUMO and CARLA traffic are desktop-only (see the research file).

### 3.2 Traffic AI (`traffic/driver.ts`)
Each AI car is `{laneId, s (distance along lane), v, route: laneId[], model, colour}`. That's pure data, and the visual is one instance in an `InstancedMesh2`.
1. **Car-following: Intelligent Driver Model (IDM),** about 20 lines.
   `a = aMax · [1 − (v/v0)^4 − (s*(v,Δv)/gap)^2]`, with `s* = s0 + v·T + v·Δv / (2√(aMax·b))`.
   Typical values are `aMax ≈ 1.5 m/s²`, `b ≈ 2 m/s²`, `T ≈ 1.4 s`, `s0 ≈ 2 m`, and `v0 = speedLimit × driver factor (0.9–1.1)`. The leader is the nearest car ahead on the same lane or on the next connector (looked up in a per-lane sorted list). **The player car is inserted into these lists too**, so AI cars brake for the player.
2. **Stop lines:** when approaching an intersection, if the connector is not allowed (red light, a `stop` sign not yet served, or a conflicting connector occupied or reserved), insert a **virtual stopped leader** at the stop line. IDM then produces a smooth stop for free.
3. **Intersection reservation:** before entering, a car reserves its connector. A car may enter only if none of the `conflicts` is reserved by a car that is already inside. This prevents gridlock and collisions inside the junction. For a `stop` junction, the rule is first-come-first-served after a full stop of ≥ 1 s.
4. **Signals (`signals.ts`):** a fixed-time phase cycle per intersection (e.g. green 12 s, amber 3 s, all-red 2 s), with phases built from connector groups (straight and right, then left turns). Pedestrian phases are run alongside.
5. **Routing:** at each lane end, pick a random allowed `next` lane, weighted toward straight on. No pathfinding is needed for ambient traffic.
6. **Motion and visuals:** position and heading come from `lane.path` sampled at `s`, with a slight lateral wobble and look-ahead yaw smoothing. Wheels spin with `v` (a shader uniform or a per-instance attribute). Brake lights glow when decelerating (emissive per instance).
7. **Lane changes** are not part of the base. Multi-lane arterials just have independent lanes.
8. **Spawn ring:** keep `N_cars(tier)` cars on lanes between 60 and 350 m from the player. Despawn beyond 400 m or when behind the camera and further than 150 m. Spawn on lanes outside the view frustum so cars never pop into view.

### 3.3 Pedestrians (`people/`)
- **PedGraph** is derived from the RoadGraph. It has sidewalk polylines (an offset of the outer lane edge plus the kerb width) on both sides of each `sidewalk:true` edge, **crosswalk edges** at intersections (linked to signal phases or zebra rules), and corner nodes joining them. In suburbs pedestrians use the sidewalks only. In the countryside and on the coast there are a few pedestrians at villages and beach paths only.
- **Walker logic:** each walker is `{edge, s, dir, speed 1.1–1.5 m/s, lateral offset}` and does a random walk on the graph. At a crosswalk it waits for the pedestrian green light (or, at a zebra crossing, for a gap with no car within 30 m). While it is on a crosswalk, the crosswalk counts as an **occupied conflict** for traffic, so cars stop. Separation steering (a small lateral push from neighbours within 1 m, found through a grid hash) keeps them from overlapping.
- **Ready-made option:** `recast-navigation` (MIT, v0.44, a WASM port of Recast/Detour, with `DetourCrowd` and three.js helpers) gives real navmesh crowd steering. We **don't need it for sidewalk walkers**, because graph-following is simpler and cheaper. Keep it in mind for open plazas or the beach promenade later. `yuka` (MIT) has steering behaviours, but its last release was in 2022, so read it for ideas only.
- **Rendering animated crowds on a budget (`crowdVisuals.ts`):**

| Distance | Technique | Count (High / Low tier) |
|---|---|---|
| < 25 m | Real `SkinnedMesh` clones (`SkeletonUtils.clone`) sharing one `AnimationClip`, mixers updated every frame, with walk/idle crossfade | 16 / 6 |
| 25–90 m | **Vertex Animation Texture (VAT):** walk and idle cycles baked offline by `tools/bake-vat.mjs` into a float16 RGBA texture (vertex × frame). One `InstancedMesh` per character model, a per-instance phase offset and tint, and the animation done in the vertex shader | 120 / 40 |
| > 90 m | Not drawn (fog hides them) | — |

  Characters: **Quaternius "Ultimate Modular Men/Women" or "Universal Animation Library"** (CC0, rigged, walk and idle clips included) and Kenney "Animated Characters" (CC0). Simplify to ≤ 3k triangles for the VAT tier.

---

## 4. Landscapes and chunk streaming

### 4.1 Macro layout (`world/layout.ts`), generated once at boot from the seed
- The island mask is radial distance plus low-frequency noise, giving a coastline at about r = 1.8–2 km.
- The biome field comes from distance to the city centre plus a noise warp: **centre** (r < 500 m), **suburb** (500–1,100 m), **countryside / hills / forest** (1,100–1,700 m, with forest wherever a forest-noise value is above a threshold and the slope is steep), **coast** (within 150 m of the shoreline, with beach where the slope is low and cliffs where it is high).
- The RoadGraph for the **whole island** is generated at boot. It is small, a few thousand edges, and traffic needs it globally. Only its *meshes* are streamed.

### 4.2 Heightfield (`terrain/heightfield.ts`)
`h(x,z) = biomeAmplitude(x,z) · fbm(simplex, 5 octaves) + hills ridge noise − coastFalloff`, where the amplitude is about 2 m in the city, 6 m in the suburbs, 40–80 m in the hills and goes negative toward the sea. Then **flatten**: under road corridors, blend toward the road's own smoothed height profile (roads get grades of 8% or less), and under building lots, blend toward the lot's mean height. A single function shared by the worker, the mesh and the collider means the visuals and the physics always match.

### 4.3 Chunks (`world/chunks.ts`)
- **Chunk size is 256 m.** The view ring is radius 3 (High) or 2 (Low) chunks around the player, with an **LOD by ring**: ring 0–1 uses a 129² grid (2 m), ring 2 uses 65² (4 m), and ring 3 uses 33² (8 m). Each chunk mesh gets **skirts** (a vertical strip of about 2 m around the edge) to hide LOD cracks without stitching.
- **Per-chunk contents, built in the worker:**
  - terrain height and normal arrays
  - the road ribbon mesh clipped to the chunk
  - building instances (transforms + kit IDs)
  - vegetation instances (scatter points from a Poisson-disk sampler, filtered by biome, slope and distance to the road)
  - a collider spec: a heightfield, building cuboids, guard rails
- **Main thread:** turns the arrays into a `BufferGeometry`, adds the instances to global `InstancedMesh2` pools (one per asset with **built-in per-instance frustum culling and LOD** from `@three.ez/instanced-mesh`), and creates Rapier colliders **only for ring ≤ 1**, from a pool.
- **Budgets:** one chunk is uploaded per frame, and a hysteresis of half a chunk stops the ring from thrashing at boundaries. Chunks are generated deterministically from `(seed, cx, cz)`, so unloading costs nothing (we regenerate them when needed). A small LRU cache keeps 12 recent chunks.
- **Ready-made options:** none worth depending on. Chunked terrain in three.js is about 300 lines with the approach above. `three-mesh-bvh` (MIT) is used for fast raycasts against chunk meshes (the camera collision, and the arcade car's wheel rays when not using Rapier).

### 4.4 Buildings, vegetation, water
- **Buildings:**
  - City centre: extruded footprints of 4–12 storeys with **PBR facade materials** (ambientCG or Poly Haven facade, concrete and plaster sets, world-space UVs, a window emissive mask) plus roof-edge trims. Merged per chunk, so one or two draw calls.
  - Suburb: a handful of instanced house models (Quaternius "Modular City / Town" or Kenney "City Kit Suburban", retextured with PBR materials).
  - Countryside: farmhouses, barns, fences.
- **Vegetation:** Poly Haven tree and bush models (CC0) decimated to 3 LODs plus a billboard impostor, or Quaternius "Stylized Nature" if Poly Haven is too heavy (§5.2). Grass is a vertex-coloured terrain detail texture on Low and instanced grass cards near the camera on High only.
- **Water:** a large plane following the camera, with a scrolling normal map (Poly Haven / three's `Water` addon normal map), fresnel against the HDRI, and depth-based foam on High.

---

## 5. "Somewhat realistic" on a budget

### 5.1 Render recipe
| Piece | How |
|---|---|
| Lighting | **Poly Haven HDRI** (CC0, e.g. an overcast or late-afternoon sky): `PMREMGenerator` → `scene.environment` for image-based lighting, plus a `DirectionalLight` sun aligned to the sun in the HDRI. A 2k HDRI on desktop, a 1k one on phones. |
| Sky | The same HDRI as `scene.background` (blurred slightly, `backgroundBlurriness` 0–0.05), or three's `Sky` addon on Low to save the texture. |
| Tone mapping | `AgXToneMapping` (or ACES), `outputColorSpace = SRGBColorSpace`, exposure tuned per HDRI. |
| Materials | `MeshStandardMaterial` with full albedo, normal and ORM (AO/roughness/metal) maps from **ambientCG / Poly Haven** for asphalt, sidewalk, kerb, grass, dirt, rock, sand, concrete, plaster and brick. The terrain uses a **triplanar or slope-blended splat shader** (grass, rock, sand, asphalt by biome and slope) via `onBeforeCompile` (4 texture sets in two arrays). Cars use `MeshPhysicalMaterial` with **clearcoat** for the paint, and a glass material with high env reflection. |
| Shadows | High: three's **CSM** addon (3 cascades, 2048). Medium: one 2048 sun shadow map that follows the camera (~120 m). Low: one 1024 map at ~60 m, with dynamic objects casting but **only the player car and near buildings** in the caster list. Small props and vegetation instances don't cast on Low and Medium. |
| Fog | `FogExp2` coloured from the HDRI horizon. It also hides the streaming edge and the far LOD rings. |
| Post (`postprocessing` + `n8ao`) | High: **N8AO** (ambient occlusion), **SMAA**, **Bloom** (lamps, sun glints), subtle **vignette** and a **LUT** colour grade. Medium: SMAA + bloom (half-res) + LUT. Low: no composer at all; the renderer's built-in MSAA (`antialias: true`) and tone mapping only. |
| Small touches with a big effect | Road wetness via a roughness map variation; lamp posts with emissive heads; car brake-light bloom; wheel motion blur faked with a blurred wheel texture at speed; a camera FOV kick with speed. |

### 5.2 Where Kenney and Quaternius fall short, and what to use instead
- **Kenney and Quaternius are flat-shaded low-poly with vertex or solid colours**: no normal or roughness maps and no texture detail. Under HDRI image-based lighting and AO they read as **toys in a real-looking world**, and the mismatch is worse than either style alone. Their silhouettes are also too blocky at close range (car interiors, building edges).
- **Keep them where it doesn't hurt:** as **traffic cars** (repainted with `MeshPhysicalMaterial` clearcoat, they look surprisingly convincing at 20 m or more), **pedestrians** (stylised humans are acceptable and cheap, and realistic humans fall into the uncanny valley on a budget), and **modular building shells** that we *retexture* with PBR facades.
- **Use realistic CC0 sources for everything the camera sees up close or in large areas:**

| Source | What we take | Licence |
|---|---|---|
| **Poly Haven** (polyhaven.com) | HDRIs (sky and lighting), PBR textures (asphalt, sidewalk, rock, sand, bark), models (trees, rocks, street furniture, barrels, benches) | CC0 |
| **ambientCG** (ambientcg.com) | PBR material sets: facades, concrete, tiles, ground, road markings, decals | CC0 |
| Quaternius | Animated characters, extra cars, nature kits as the low-cost fallback | CC0 |
| Kenney | Car Kit (traffic), City Kit Roads, Suburban and Commercial (house shells), Animated Characters, audio | CC0 |
| Poly Pizza / Sketchfab (per model) | Only if a hero player-car model is needed: CC0 or CC-BY, credited, no OEM logos | per model |

- **Budget handling of realistic assets:** Poly Haven models are often 50k–500k triangles with 4k textures. Run everything through `tools/optimize-assets.sh` (gltf-transform `simplify` → `meshopt`, textures resized to 1k, or 512 for the mobile set, then encoded to **KTX2** (ETC1S for albedo, UASTC for normal maps) when the `toktx` binary from KTX-Software is installed, otherwise **WebP**). The target is ≤ 5k triangles for a tree at LOD0 and ≤ 15k for the player car.

### 5.3 Quality tiers (`core/quality.ts`)
The boot tier is a guess from `detect-gpu` (`getGPUTier()`), plus `navigator.hardwareConcurrency` and `deviceMemory`, then it adapts at runtime. A **frame-time governor** lowers the render scale (pixel ratio) in steps of 0.1 if the p90 frame time is above budget for 2 s, raises it after 5 s of headroom, and drops a whole tier if it is already at the minimum scale. The user can override it with the HUD picker or `?tier=`.

| Setting | Low (phones) | Medium (tablets / iGPU) | High (desktop GPU) |
|---|---|---|---|
| Target | 30 fps | 60 fps | 60 fps |
| Pixel ratio | 0.75–1.0 (dynamic) | 1.0–1.5 | min(devicePixelRatio, 2) |
| Draw calls (budget) | ≤ 120 | ≤ 250 | ≤ 600 |
| Visible triangles | ≤ 300 k | ≤ 1 M | ≤ 3 M |
| Chunk ring / far LOD | 2 / 33² | 3 / 33² | 3 / 65² |
| Shadows | 1024, 60 m, car + near buildings | 2048, 120 m | CSM 3 × 2048 |
| Post | none (renderer MSAA + tone mapping) | SMAA + half-res bloom | N8AO + SMAA + bloom + LUT |
| HDRI / textures | 1k / 512 KTX2 | 2k / 1k | 2k / 1k (2k for hero) |
| Traffic cars / Rapier bodies | 20 / 6 | 35 / 12 | 60 / 20 |
| Pedestrians near / VAT | 6 / 40 | 10 / 80 | 16 / 120 |
| Vegetation density / grass cards | 0.4 / off | 0.7 / off | 1.0 / on |
| Fog density | higher (hides the short ring) | medium | low |

**Draw-call discipline:** one merged mesh per chunk for terrain and for roads, one `InstancedMesh2` per asset type *globally* (not per chunk), shared materials (no per-object clones, using per-instance colour instead), texture atlases or arrays for facades and markings, and `renderer.info.render.calls` shown in the debug HUD.

**Memory:** on iOS Safari, keep GPU textures under about 256 MB on Low. Dispose chunk geometries on unload, and keep the KTX2 transcoder in a worker.

---

## 6. Mobile controls (`input/touch.ts`)
- **Layout (landscape):** the **left thumb** has a `nipplejs` joystick, where x is steering and y is unused (or a reverse "pull down"). The **right thumb** has two big buttons, **Gas** (bottom right) and **Brake/Reverse** (left of Gas), with a smaller **Handbrake** above them. A camera-orbit drag works on the empty right half of the screen. Every button uses `pointerdown`/`pointerup` with `setPointerCapture` and `touch-action: none`.
- **Tilt option:** steering from `DeviceOrientationEvent` (gamma in landscape, with a dead-zone of ±3° and a clamp of ±30°, calibrated on start). iOS needs `DeviceOrientationEvent.requestPermission()` from a user gesture, so call it on the **"Tap to start"** screen, which also unlocks audio and asks for fullscreen and `screen.orientation.lock('landscape')` where supported (not on iOS, where we show a "rotate your phone" overlay instead).
- **Assists on touch:** steering smoothing and speed-sensitive steering, optional auto-throttle ("cruise" toggle), and a stronger stability assist (yaw damping) because touch input is coarse.
- **Unified input:** `input.ts` merges keyboard (WASD/arrows, Space handbrake), gamepad (Gamepad API: left stick, triggers) and touch into one `{steer, throttle, brake, handbrake}` per frame, so vehicles never see the device.
- **Mobile web extras:** `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`, safe-area insets for the buttons, prevent pinch-zoom and pull-to-refresh, and pause on `visibilitychange`.

---

## 7. Milestones to a playable base (in order)

Each milestone ends with a deploy to the public URL and a check on one real phone.

| # | Milestone | Done when |
|---|---|---|
| B0 | **Skeleton** | Vite + TS app, `loop.ts`, Rapier init, `WebGLRenderer` + HDRI + sun + tone mapping, debug GUI and stats; deployed to a URL and opened on a phone |
| B1 | **Car on a test track** | `rapierCar` and `arcadeCar` on a flat plane with a few boxes, chase cam, keyboard + touch joystick and pedals; **pick the default car** |
| B2 | **Road graph + one city district** | Procedural centre grid generated, road and sidewalk meshes with markings, building blocks with PBR facades, static colliders; drive around the block |
| B3 | **Traffic v1** | Lanes + connectors + IDM + signals + reservation; 20 cars circulating with no collisions in 10 minutes of soak; AI brakes for the player car |
| B4 | **Pedestrians v1** | PedGraph, walkers on sidewalks, crossing on the pedestrian green light; traffic yields to occupied crosswalks; near-range SkinnedMesh pool |
| B5 | **Terrain + chunk streaming** | Island layout, heightfield with road and lot flattening, worker-generated LOD chunks with skirts, collider ring; drive from the centre to the edge with no hitches over 50 ms |
| B6 | **Biomes** | Suburb houses, country roads over hills, forest scatter, coast with beach, cliffs and water; biome-specific traffic and pedestrian density |
| B7 | **Look pass** | Terrain splat shader, PBR library, car clearcoat, CSM or follow shadows, fog from the HDRI, post chain per tier, LUT grade |
| B8 | **Mobile pass** | Quality tiers + detect-gpu + governor, VAT crowd tier, tilt steering, "tap to start" flow, draw-call and triangle budgets met on the test phone |
| B9 | **Hardening** | Soak test of 15 minutes with no memory growth, spawn-pop fixes, credits screen (CC0 sources), loading screen, URL flags documented |

**Minimum playable base** is B0–B4 plus the B5 streaming with *one* extra biome. B6–B9 make it look and run well. If time is short, cut in this order: grass cards → N8AO → VAT tier (keep near skinned walkers only) → tilt steering → cliffs and water foam → CSM (use the follow shadow).

---

## 8. Risks and mitigations
| Risk | Mitigation |
|---|---|
| Rapier vehicle feels floaty or flips | Lower the centre of mass and add yaw and roll damping. Keep the `arcadeCar` fallback behind `?car=arcade` and decide in B1. |
| Traffic deadlocks or AI cars clip into each other at junctions | Connector reservation plus conflicts and a deadlock watchdog: if a car has waited more than 20 s, despawn it when it is off-screen. A debug overlay draws the lanes, reservations and signal states. |
| Procedural roads look "gamey" | Jitter the grid, vary lot sizes and setbacks, place street furniture (lamps, signs, bins, benches from Poly Haven) and use decals for road wear. |
| Streaming hitches | Worker generation, one upload per frame, pooled colliders, pre-warmed shaders (`renderer.compile` at boot for all materials). |
| Phone too slow even on Low | The governor lowers the pixel ratio to 0.6, drops post, shrinks the ring to 1 + fog, and halves the traffic and pedestrian counts. Test on a phone from B0, not at the end. |
| Realistic assets too heavy (download size) | The optimize script, KTX2/WebP, lazy-loaded biome asset packs (the coast pack loads when the player nears it), a total transfer target of about 40 MB or less on Low |
| iOS quirks (tilt permission, no orientation lock, memory kills) | The tap-to-start gesture, a rotate overlay, a conservative texture budget |
| TypeScript 7 (native compiler) tooling surprises | Pin `typescript@5.9.3` if needed. Vite doesn't need tsc to build. |
| `postprocessing` peer range is `three <0.188` | We pin three 0.187.0. Don't bump three without bumping `postprocessing`. |

---

## 9. Where later features plug in (short)
- **Crash and damage:** enable `ActiveEvents.CONTACT_FORCE_EVENTS` on the player chassis collider and drain `eventQueue` in `loop.ts` into a `collision` bus event. AI cars are already kinematic within 60 m and turn dynamic on impact.
- **Choices and scenarios (Ink or similar):** subscribe to bus events and drive the world through a small façade, such as `traffic.spawnAt`, `crowd.spawnCrossing`, `weather.set` and `loop.timeScale`.
- **Real map or OSM district:** `osm-import` produces a `RoadGraph` JSON for one district, and a `geo/projection.ts` (lng/lat ↔ world) lets a MapLibre view follow the player.

---

## 10. Packages and setup commands

Each package is pinned to its newest release that was **at least two weeks old on 2026-11-28**. Licences and three peer ranges were verified on the npm registry. Node v25.2.1 and OpenJDK 21 are already installed. Java is not needed for the base.

| Package | Version | Licence | Why |
|---|---|---|---|
| three | 0.187.0 | MIT | renderer, loaders, CSM, Sky, Water, SkeletonUtils addons |
| @dimforge/rapier3d-compat | 0.21.0 | Apache-2.0 | physics + vehicle controller (WASM inlined, no Vite plugin) |
| postprocessing | 6.39.6 | Zlib | effect composer, SMAA, bloom, LUT (peer: three ≥0.168 <0.188) |
| n8ao | 2.0.2 | ISC | ambient occlusion for postprocessing |
| @three.ez/instanced-mesh | 0.3.16 | MIT | InstancedMesh2: per-instance culling, LOD, sorting |
| three-mesh-bvh | 0.9.18 | MIT | fast raycasts (camera, arcade wheels) |
| simplex-noise | 4.0.3 | MIT | terrain, biome and scatter noise |
| alea | 1.0.1 | MIT | seeded PRNG for deterministic chunks |
| @turf/turf | 7.4.0 | MIT | polyline offset and length, polygon ops for road and lot generation |
| flatbush | 4.7.0 | ISC | static spatial index (lanes, lots) |
| earcut | 3.2.4 | ISC | polygon triangulation (lots, footprints, plazas) |
| comlink | 4.4.2 | Apache-2.0 | worker RPC for chunk generation |
| nipplejs | 1.0.4 | MIT | virtual joystick |
| detect-gpu | 5.0.70 | MIT | boot quality-tier guess |
| mitt | 3.0.1 | MIT | typed event bus |
| *(optional, later)* recast-navigation | 0.44.0 | MIT | navmesh crowds for plazas or the beach |
| **dev:** vite 8.3.8 · typescript 7.0.2 · @types/three 0.187.0 · @types/node 26.6.6 · vitest 5.1.0 · lil-gui 0.21.0 · stats-gl 4.2.3 · @gltf-transform/cli 4.5.1 | | MIT / Apache-2.0 | |

```bash
cd <repo>
git init
```
```bash
npm create vite@9.3.4 app -- --template vanilla-ts
```
(If create-vite asks "install and start now?", answer **No**.)
```bash
cd app
```
```bash
npm install --save-exact three@0.187.0 @dimforge/rapier3d-compat@0.21.0 postprocessing@6.39.6 n8ao@2.0.2 @three.ez/instanced-mesh@0.3.16 three-mesh-bvh@0.9.18 simplex-noise@4.0.3 alea@1.0.1 @turf/turf@7.4.0 flatbush@4.7.0 earcut@3.2.4 comlink@4.4.2 nipplejs@1.0.4 detect-gpu@5.0.70 mitt@3.0.1
```
```bash
npm install --save-exact --save-dev vite@8.3.8 typescript@7.0.2 @types/three@0.187.0 @types/node@26.6.6 vitest@5.1.0 lil-gui@0.21.0 stats-gl@4.2.3 @gltf-transform/cli@4.5.1
```
```bash
mkdir -p public/basis && cp node_modules/three/examples/jsm/libs/basis/* public/basis/
```
`app/vite.config.ts`: set `base: './'` (static hosting on any subpath), `server.host: true` (phone testing on the LAN), and `worker.format: 'es'`. Add `"preview": "vite preview --host"` and `"test": "vitest run"` to the scripts.

**Phone testing on the LAN:** run `npm run dev`, then open `http://<laptop-ip>:5173` on the phone. Tilt (DeviceOrientation) needs **HTTPS** on iOS, so test tilt on the deployed URL, or add `@vitejs/plugin-basic-ssl` later if needed.

**Assets (manual downloads, confirm with the user first):**
- Poly Haven: 1–2 HDRIs at 1k/2k, about 10 texture sets at 1k, and trees, rocks and street props.
- ambientCG: facade, concrete, asphalt and sand sets at 1k.
- Quaternius: animated characters and Stylized Nature (as a fallback).
- Kenney: Car Kit, City Kit Roads and Suburban, Animated Characters.

Put them in `app/public/…` and run `tools/optimize-assets.sh`. Optional: install `toktx` (KTX-Software) for KTX2, otherwise use WebP.

Deploy: GitHub Pages (Actions: `npm ci && npm run build` in `app/`, upload `app/dist`) or Netlify drag-and-drop.

---

## 11. Browser-playable references

### 11.1 Driving demos (hard filter, test-driven)

**Filter:** to qualify, a demo must:
- have a drivable car in 3D
- use a **third-person chase camera or a cockpit view**
- be playable directly in the browser
- have **open-source code** (a licence file in the repo)

**How each demo was checked (2026-11-28):**
- I opened every candidate in the in-app browser, started it, held the throttle and steering keys, and took screenshots before and after.
- A demo passes only if the car visibly moved or turned under my input with the camera behind it or in the cabin.
- READMEs were not used as evidence.
- The pane was hidden during testing, so pages ran at a reduced frame rate. That is enough to confirm control and perspective, but not performance.
- Mobile was not re-tested here. The mobile notes come from the on-screen instructions shown by each demo.

**6 demos passed.** The top 5 favour a city with traffic:

| # | Name | Demo URL | Repo URL | Licence | What I saw when I drove it |
|---|---|---|---|---|---|
| 1 | **Overdrive City** | https://appleweiping.github.io/overdrive-city/ | https://github.com/appleweiping/overdrive-city | MIT | I walked up to a parked green car, pressed F to get in and drove down a city avenue at 38 km/h with a chase cam. Moving AI traffic (a taxi) and pedestrians were on the sidewalks, with a minimap. Plain three.js, no build step, no physics engine. ⚠️ GTA-style theme (guns, wanted stars), so borrow only systems such as the city layout, traffic lanes and the enter-car flow. Touch is "not yet" supported according to its README. |
| 2 | **Grand Theft Car** | https://dhanushnehru.github.io/grand-theft-car/ | https://github.com/DhanushNehru/grand-theft-car | MIT | I pressed "Hit the coast road" and was driving straight away in a chase cam at 113 km/h along a beach road at sunset, with a minimap and a delivery-job prompt. The start screen says touch controls work on mobile. I did not reach downtown or see its traffic during the short drive. |
| 3 | **Sketchbook** | https://jblaha.art/sketchbook/latest/ | https://github.com/swift502/Sketchbook | MIT (archived 2023; three r113 + cannon.js) | From the "Oval race" scenario I drove a white hatchback with a third-person orbit/chase camera, and it accelerated and steered on a test track with opponent cars. The best reference for entering and exiting cars and for camera feel. Keyboard only. |
| 4 | **pmndrs racing-game** | https://racing.pmnd.rs/ | https://github.com/pmndrs/racing-game | MIT (deps from 2023) | After "Click to start" I was driving a yellow muscle car in a classic chase cam at 33 mph on a desert circuit, with a speedometer, a minimap and a lap timer. No city or traffic. Keyboard only, according to its key-binding screen. |
| 5 | **three.js Rapier vehicle controller** | https://threejs.org/examples/physics_rapier_vehicle_controller.html | https://github.com/mrdoob/three.js (`examples/physics_rapier_vehicle_controller.html`) | MIT | A red box car on an empty grid plane, with a chase cam that lags and swings as the car turns. It's ugly, but it is **exactly our physics stack** in one short file. Keyboard only. |

Also passed, but not in the top 5:

| Name | Demo URL | Repo URL | Licence | What I saw |
|---|---|---|---|---|
| Drivey.js | https://rezmason.github.io/drivey/ | https://github.com/Rezmason/drivey | **GPL-3.0** (ideas only) | **Cockpit view** (steering wheel and gauges) on silhouette-style roads under an overpass. Arrow keys took over from autopilot and steered the car off the lane. It has an NPC-cars option. Copying code is impossible under GPL, but it's a good mood and cockpit reference. |

**Tried but failed the filter (or couldn't be verified):**

| Name | Demo URL | Repo URL | Licence | Result |
|---|---|---|---|---|
| Port Calloway | https://novaimario.github.io/port-calloway/ | https://github.com/NovaIMario/port-calloway | **No licence file** (source-visible, not open source) | It loaded a harbour city in third person on foot. I didn't manage to reach a car in the time box. Excluded anyway, because it has no licence. Its README claims lane-graph traffic that stops at red lights, which makes it worth a look as an idea. GTA-style theme. |
| Metro City | https://heshamzegoo.github.io/Gta/ | https://github.com/HeshamZegoo/Gta | **No licence file** | Not driven, because it has no licence. Its README claims touch controls, chase and cockpit cameras, traffic and pedestrians. |
| SynthCity | https://jeff-beene.com/synthcity/ | https://github.com/jeffbeene/synthcity | MIT | The boot screen loaded, but "LAUNCH" didn't start in the test browser. It's a flying hover-car cruise rather than road driving, so it fails the filter anyway. |
| Bruno Simon folio-2025 | https://bruno-simon.com/ | https://github.com/brunosimon/folio-2025 | MIT | It stayed on its loading ring for over 20 s in the test browser (desktop and phone emulation), so it could not be driven or verified. Retry it in a normal browser. Its camera is a high follow camera, so it would likely fail the "behind the car" rule. |
| Luxembourg GTA (donmutti/gta) | — (no live demo found) | https://github.com/donmutti/gta | No licence file | No demo, so it was not tested. Its README describes OSM-based streets, traffic and pedestrians at zebra crossings. Idea reference only. |
| Duo-Driving | — (no live demo found) | https://github.com/01xharshu/Duo-Driving | No licence file | No demo, so it was not tested. |

### 11.2 Technique references (not driving demos)
Useful for single systems, but they are **not** "drive a car from behind" experiences: 2D traffic charts, terrain-only demos, top-down views, or physics sandboxes without a chase cam. None of these were drive-tested.

| Area | Name | Demo URL | Repo URL | Licence | What to borrow |
|---|---|---|---|---|---|
| Traffic (2D chart) | traffic-simulation.de | https://traffic-simulation.de/intersection.html | https://github.com/movsim/traffic-simulation-de | GPL-3.0 (ideas only) | IDM and MOBIL parameters, signal phases, yielding at junctions |
| Traffic (2D) | RoadTrafficSimulator | https://volkhin.github.io/RoadTrafficSimulator/ | https://github.com/volkhin/RoadTrafficSimulator | MIT | Grid of intersections + IDM in a small codebase |
| Traffic (2D) | traffic-intersection | https://traffic-intersection.vercel.app/ | https://github.com/cdonohue/traffic-intersection | No licence (ideas only) | A four-way junction phase machine |
| Traffic + pedestrians (2D, OSM) | A/B Street | https://a-b-street.github.io/docs/ | https://github.com/a-b-street/abstreet | Apache-2.0 | OSM → lane graph, turns, signals, crosswalks |
| Crowd | recast-navigation-js | https://recast-navigation-js.isaacmason.com/ | https://github.com/isaac-mason/recast-navigation-js | MIT | DetourCrowd agents on a navmesh |
| Crowd | Yuka examples | https://mugen87.github.io/yuka/examples/ | https://github.com/Mugen87/yuka | MIT | Steering behaviours |
| Crowd | three-pathfinding | https://three-pathfinding.donmccurdy.com/ | https://github.com/donmccurdy/three-pathfinding | MIT | Navmesh pathfinding for walkers |
| Crowd rendering | three.js `webgpu_skinning_instancing_individual` | https://threejs.org/examples/webgpu_skinning_instancing_individual.html | https://github.com/mrdoob/three.js | MIT | Many animated characters through instancing |
| Instancing / LOD | @three.ez/instanced-mesh | https://agargaro.github.io/instanced-mesh/ | https://github.com/agargaro/instanced-mesh | MIT | Per-instance culling, LOD, BVH |
| Instancing / LOD | three.js `webgl_batch_lod_bvh`, `webgl_instancing_scatter` | https://threejs.org/examples/webgl_batch_lod_bvh.html | https://github.com/mrdoob/three.js | MIT | BatchedMesh LOD; scattering vegetation |
| City generator | three.js `webgpu_generator_city` | https://threejs.org/examples/webgpu_generator_city.html | https://github.com/mrdoob/three.js | MIT | Procedural blocks and buildings |
| City generator (2D) | citygen | http://tmwhere.com/city_generation.html | https://github.com/t-mw/citygen | MIT | Parish & Müller road growth |
| City generator (2D) | MapGenerator | https://maps.probabletrain.com/ | https://github.com/probabletrain/MapGenerator | GPL-3.0 (ideas only) | Tensor-field street networks |
| City generator (auto camera) | City Tour | https://www.joelstrait.com/citytour/ | https://github.com/jstrait/city-tour | MIT | Procedural city and terrain; scripted drive-through camera, not player driving |
| Street design | 3DStreet | https://3dstreet.app/ | https://github.com/3dstreet/3dstreet | AGPL-3.0 (ideas only) | Street cross-sections (lanes, kerbs, crosswalks) |
| OSM 3D viewer | Streets GL | https://streets.gl/ | https://github.com/StrandedKitty/streets-gl | MIT | A realistic OSM city: roads, buildings, atmosphere |
| OSM 3D viewer | OSM Buildings | https://osmbuildings.org/ | https://github.com/OSMBuildings/OSMBuildings | BSD-2-Clause | Footprint extrusion, roofs |
| OSM 3D viewer | F4map | https://demo.f4map.com/ | — | Proprietary (not OSS) | Look reference only |
| Terrain (walking character) | Infinite World | https://infinite-world.vercel.app/ | https://github.com/brunosimon/infinite-world | No LICENSE file (package.json says ISC) | Streamed terrain chunks, worker generation |
| Terrain | THREE.Terrain | https://icecreamyou.github.io/THREE.Terrain/ | https://github.com/IceCreamYou/THREE.Terrain | MIT | Heightmap algorithms, island falloff |
| Terrain | three.js `physics_rapier_terrain`, `webgl_geometry_terrain`, `webgpu_tsl_procedural_terrain` | https://threejs.org/examples/physics_rapier_terrain.html | https://github.com/mrdoob/three.js | MIT | Rapier heightfield; noise terrain |
| Vegetation | ez-tree | https://www.eztree.dev/ | https://github.com/dgreenheck/ez-tree | MIT | Procedural trees → glTF |
| Look | three.js `webgl_materials_car`, `webgl_shadowmap_csm`, `webgl_shaders_ocean` | https://threejs.org/examples/webgl_materials_car.html | https://github.com/mrdoob/three.js | MIT | Clearcoat car paint + HDRI; cascaded shadows; water and sky |
| Physics sandbox (orbit cam) | cannon-es raycast vehicle | https://pmndrs.github.io/cannon-es/examples/raycast_vehicle | https://github.com/pmndrs/cannon-es | MIT | Raycast-vehicle parameters |
| Physics sandbox | Jolt wheeled vehicle | https://jrouwe.github.io/JoltPhysics.js/vehicle_wheeled.html | https://github.com/jrouwe/JoltPhysics.js | MIT | Realistic vehicle tuning values |
| Physics sandbox | Babylon Havok raycast vehicle playgrounds | https://playground.babylonjs.com/#0GNRK9 · https://playground.babylonjs.com/#8WQIA8 | https://forum.babylonjs.com/t/havok-raycastvehicle/40314 | Babylon Apache-2.0; snippets have no licence | Arcade raycast-vehicle algorithm |
| Touch controls | nipplejs | https://yoannmoinet.github.io/nipplejs/ | https://github.com/yoannmoinet/nipplejs | MIT | Virtual joystick |
| Touch controls | ecctrl | https://ecctrl.app/ | https://github.com/pmndrs/ecctrl | MIT (R3F) | Touch layout for character and car controllers |
| Cookbook | Isaac Mason sketches | https://sketches.isaacmason.com/ | https://github.com/isaac-mason/sketches | MIT | Small Rapier, three.js and crowd sketches |
| Look and mobile benchmark | Slow Roads | slowroads.io | — | Proprietary | Procedural road landscapes that run on phones (look only) |

---

## 12. Open questions
1. **Procedural island or real OSM?** The recommendation is procedural with all four biomes. Is a real Munich or Garching district needed for the city centre (it can be added after B9)?
2. **Target phones.** Which devices must reach 30 fps (an iPhone 12-class device? a mid-range Android?), and is landscape-only OK?
3. **Look direction.** Is "clean semi-realistic" (PBR world, stylised low-poly people and traffic cars) acceptable, or should the player car get a realistic hero model (a CC-BY Sketchfab model, credited)?
4. **Time box for the base.** How many hours until it must be "done", so the cut order in §7 can be applied?
