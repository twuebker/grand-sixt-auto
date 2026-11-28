# OSS landscape: car sim, crash sim, choices and maps (hackaTUM 2026 / Sixt)

Research date: **2026-11-27** (hackaTUM runs 27–29 Nov 2026). Licenses, stars and "last push" dates come from the public GitHub API, npm and PyPI on that day. Other claims come from the web sources linked at the end.

Rating for a 48-hour build: ✅ good fit · ⚠️ possible but risky · ❌ avoid.

> Context: I could not find Sixt's 2026 challenge brief online. The 2025 brief was "Digital Rent", about checkout and upselling. Check the live brief before you commit to a pure-sim idea. A browser stack is also the easiest to fold into a rental-app style demo.

---

## 1. Car models and vehicle physics

| Name | Repo | License | Stack | Activity | Setup | 48h |
|---|---|---|---|---|---|---|
| **Rapier** (JS/WASM) | github.com/dimforge/rapier (JS lives in `typescript/`; the old `dimforge/rapier.js` repo is **archived and merged**) | Apache-2.0 | Rust→WASM, npm `@dimforge/rapier3d-compat` | npm 0.21.0 on 2026-09-25; repo pushed 2026-11-01 | `npm i`, a few lines of code | ✅ Has a built-in `DynamicRayCastVehicleController` (raycast wheels, suspension, friction). Its docs are thin, so learn from the A-Frame demo or the Rust `vehicle_controller3.rs`. |
| **@react-three/rapier** | github.com/pmndrs/react-three-rapier | MIT | React + R3F wrapper around Rapier | v2.2.0 (2025-11); pushed 2026-10-12 | trivial if you use React | ✅ Declarative colliders, collision events |
| **cannon-es** | github.com/pmndrs/cannon-es | MIT | pure JS | last release 0.20.0 on **2022-08-12**; last push 2024-01 | trivial | ⚠️ Has `RaycastVehicle` and many tutorials, but it is **unmaintained**. Use it only if you copy an existing demo. |
| **Jolt Physics** (JS build) | github.com/jrouwe/JoltPhysics.js | MIT | C++→WASM | npm 1.1.2 on 2026-11-21 | moderate (low-level API) | ⚠️ The best physics of the JS options: wheeled vehicle constraints **and soft bodies**. The API is verbose. |
| Godot `VehicleBody3D` | (in Godot, see §2) | MIT | GDScript/C# | Godot 4.7.2 stable; Jolt has been the default 3D engine since 4.6 | low | ✅ if you choose Godot |

**Car 3D models:** take a CC0 or CC-BY glTF from Kenney "Car Kit" (CC0), Quaternius or Poly Pizza, or from Sketchfab (check each model's license). For a Sixt look, recolor one model orange. Don't use OEM trademarks or logos.

## 2. Driving simulation (all-in-one engines and simulators)

| Name | Repo | License | Stack | Activity | Setup | 48h |
|---|---|---|---|---|---|---|
| **three.js** (+ Rapier) | github.com/mrdoob/three.js | MIT | JS/WebGL/WebGPU | r187 on 2026-10-30, pushed daily | `npm create vite` | ✅ The most flexible option, and the demo runs from a URL with no install. |
| **React Three Fiber** + drei | github.com/pmndrs/react-three-fiber | MIT | React | v9.8.2 on 2026-10-14 | trivial | ✅ Fast UI and 3D in one tree, good for choice overlays |
| ↳ reference: **pmndrs/racing-game** | github.com/pmndrs/racing-game | MIT | R3F + use-cannon | last push 2023-02 | clone & run | ⚠️ A good example to read (car, camera, HUD), but its deps are stale, so copy ideas rather than fork it. |
| ↳ reference: **Bruno Simon folio-2025** | github.com/brunosimon/folio-2025 | MIT (code) | three.js | pushed 2026-11-04 | clone | ⚠️ A polished drivable-car world to learn from. It is a personal site, so don't reuse its assets or look. |
| **Babylon.js** + Havok | github.com/BabylonJS/Babylon.js | Apache-2.0 (Havok WASM plugin MIT) | TS | 9.38 on 2026-11-26 | easy, with a playground | ✅ An alternative to three.js with physics built in |
| **Godot 4** | github.com/godotengine/godot | MIT | C++ engine, GDScript | 4.7.2 stable (2026-08-18), 4.8 in beta | about a 100 MB editor download | ✅ Has a VehicleBody3D demo and exports to web, but a team new to Godot pays a learning cost. |
| **CARLA 1.0** | github.com/carla-simulator/carla | MIT (code; some assets CC-BY) | UE 5.8 + Python client | **1.0 released 2026-11-17** | **heavy**: about 130 GB disk, RTX 3000+ with about 16 GB VRAM recommended, Ubuntu 22.04/24.04 or Win 11, Docker image `carlasim/carla:1.0` | ⚠️ Realistic towns, traffic, sensors and collision sensors, plus `scenario_runner` (OpenSCENARIO). Only worth it if someone has the GPU and has already run CARLA. Brand-new 1.0 means fresh bugs. |
| **BeamNG.tech** + BeamNGpy | github.com/BeamNG/BeamNGpy (MIT client only) | **Proprietary**. A free academic license needs a university email and a project description, for non-commercial use only. | Windows engine + Python API | BeamNGpy pushed 2026-11-23 | needs a license request (manual approval, so **not instant**) | ❌ for 48h unless a team member already has a license. It has the best soft-body crash physics available. |
| MetaDrive / highway-env | github.com/metadriverse/metadrive, github.com/Farama-Foundation/HighwayEnv | Apache-2.0 / MIT | Python (Panda3D / pygame) | MetaDrive 0.4.3 (2024-12); highway-env 1.12.1, pushed 2026-11 | `pip install` | ⚠️ Lightweight RL driving sims. They look basic, but highway-env makes a 2D top-down "decision at an intersection" scenario very fast to build. |
| esmini | github.com/esmini/esmini | MPL-2.0 | C++ OpenSCENARIO player | v3.12.1 on 2026-11-25 | prebuilt binaries | ⚠️ Plays scripted OpenSCENARIO crash scenarios. It is niche and looks plain. |

## 3. Accident and crash simulation

No open-source browser engine gives BeamNG-style deformation. The realistic 48h approach is **rigid-body collisions plus faked damage**:

| Approach / lib | Notes | 48h |
|---|---|---|
| **Rapier collision events** (`EventQueue`, contact force events) | Read the impact impulse and relative speed, and map them to damage zones (front, rear, side) and severity. Use that to drive visuals (mesh vertex dents, swapping to a "damaged" glTF, particles, glass decals) and the cost and insurance logic. | ✅ Recommended |
| **Vertex-dent shader / CPU mesh deform** in three.js | Push vertices near the contact point inward by an amount scaled with the impulse. About 50 lines of code, and convincing for a demo. | ✅ |
| **Jolt soft bodies** (JoltPhysics.js) | Real soft-body physics in WASM. A full soft-body car is too much work, but a soft bumper or panel could be done. | ⚠️ |
| **Project Chrono** | github.com/projectchrono/chrono, BSD-3, C++/Python (PyChrono), pushed 2026-11-25. High-fidelity vehicle dynamics and FEA. | ❌ too heavy |
| **CARLA collision sensor** | Gives impulse and the other actor, but no visual deformation. | ⚠️ (CARLA stack only) |
| **BeamNG.tech** | Real soft-body crashes, with damage readable via the API. | ❌ (license, see above) |
| Rigs of Rods | The soft-body truck sim (GPL). The GitHub org moved or renamed, so I couldn't verify its activity. Its C++/Ogre code is hard to embed. | ❌ |

**Option:** precompute a crash outcome table (speed × angle → damage and cost) and use physics only to trigger and show it. That keeps the "choices" part in your control.

## 4. Choices: branching decisions and interactive story

| Name | Repo | License | Stack | Activity | Setup | 48h |
|---|---|---|---|---|---|---|
| **ink + inkjs** | github.com/inkle/ink, github.com/y-lohse/inkjs | MIT | ink scripting language; inkjs is the JS runtime (with a compiler) | ink pushed 2026-11-16; inkjs 2.4.0 (2026-02) | `npm i inkjs`; write in the Inky editor | ✅ Proven, has variables and conditions, and can call JS functions from story (e.g. `~ spawnCrash()`). Non-coders can write scenarios. |
| **Yarn Spinner** | github.com/YarnSpinnerTool/YarnSpinner | MIT | C#; official Unity and Godot integrations | pushed 2026-11-27 | easy in Unity or Godot | ✅ if Godot or Unity. The JS ports (`yarn-bound`, last release 2024-11) are weaker. |
| **Godot Dialogue Manager** | github.com/nathanhoad/godot_dialogue_manager | MIT | GDScript addon | pushed 2026-11-25 | AssetLib install | ✅ if Godot |
| **Twine** | github.com/klembot/twinejs | GPL-3.0 | web editor for HTML stories | pushed 2026-10-07 | none | ⚠️ Fine for prototyping a decision graph. Embedding it in your own app is awkward, and it's GPL. |
| Hand-rolled JSON state machine (or XState) | — | — | any | — | trivial | ✅ For 10–20 nodes this is often simplest, and an LLM can generate or score nodes on the fly. |

## 5. Map rendering (OSM, 2D and 3D)

| Name | Repo | License | Stack | Activity | Setup | 48h |
|---|---|---|---|---|---|---|
| **MapLibre GL JS** | github.com/maplibre/maplibre-gl-js | BSD-3-Clause | TS/WebGL vector tiles | v6.20.0 on 2026-11-27 | `npm i maplibre-gl` plus a free tile source (OpenFreeMap, MapTiler free tier, or Protomaps PMTiles) | ✅ 2D/2.5D map with fill-extrusion 3D buildings from OSM. A **custom layer** can render three.js inside the map. |
| **deck.gl** | github.com/visgl/deck.gl | MIT | TS/WebGL2/WebGPU | 9.4.2 on 2026-11-24 | easy, works on top of MapLibre | ✅ Great for data overlays (routes, heatmaps, fleets, trips animation). It isn't meant for driving. |
| **CesiumJS** | github.com/CesiumGS/cesium | Apache-2.0 | JS globe, 3D Tiles | 1.147 on 2026-11-02 | easy, needs a free Cesium ion token for terrain and OSM Buildings | ⚠️ A real 3D globe. Mixing your own physics car into it is awkward. |
| **3DTilesRendererJS** | github.com/NASA-AMMOS/3DTilesRendererJS | Apache-2.0 | three.js 3D Tiles loader | 0.5.4 on 2026-11-03 | moderate | ⚠️ Puts **Google Photorealistic 3D Tiles** (a real Munich) into three.js, so you could drive a Rapier car over it. Google needs a billing-enabled key (Enterprise SKU, small free quota), and collision against photogrammetry is rough. |
| **OSM2World** | github.com/tordanik/OSM2World | MIT per repo `LICENSE.txt` (older wiki pages say LGPL) | Java CLI | pushed 2026-11-23; 0.5.0 CLI overhaul announced at FOSDEM 2026 | Java + `.osm` extract | ✅ **Offline:** convert an OSM extract (e.g. Garching or the TUM campus) to **glTF/GLB**, then load it in three.js or Godot as a static drivable level. Do this before or early in the hackathon. |
| **streets-gl** | github.com/StrandedKitty/streets-gl | MIT | TS/WebGL2 OSM 3D renderer | pushed 2025-08 | clone | ⚠️ A beautiful 3D OSM city, but it is a standalone app, not a library. |
| Mapbox GL JS | github.com/mapbox/mapbox-gl-js | **Not OSS since v2** (Mapbox ToS) | TS | active | needs a token | ❌ Use MapLibre instead. |

**CARLA + OSM:** CARLA can import OSM → OpenDRIVE (`carla.Osm2Odr`) to build a road-only map of a real area. The result has no buildings and needs tuning.

---

## Recommended stacks

### A. Browser: Vite + three.js (or R3F) + Rapier + MapLibre + inkjs ⭐ *top pick*
- **Drive:** three.js scene with a Rapier `DynamicRayCastVehicleController` car on a ground plane. The level is either an OSM2World GLB of a real Munich block or a simple procedural road.
- **Crash:** Rapier contact-force events drive a damage model (zone × severity). Show it with vertex dents and particles, then feed it into a cost and insurance screen.
- **Choices:** an inkjs story drives the scenario: pick a car or insurance option, the route, then "rain ahead: brake or swerve?". Ink calls into the game to spawn hazards.
- **Map:** a MapLibre 2D/3D overview (route picking, crash location, a deck.gl replay of the trip). Switch between the map view and the drive view, or embed three.js as a MapLibre custom layer.
- **Pros:** all MIT/BSD/Apache; zero install for judges (a URL on the phone); fits the web front ends a rental company already has; hot reload; one language (TS).
- **Cons:** crash damage is faked, not soft-body; the Rapier vehicle docs are thin; matching OSM to physics coordinates takes some care.
- **Effort:** a drivable car in about 4 h, crash plus damage in about 6 h, ink choices in about 4 h, MapLibre view in about 3 h, OSM2World level in about 4 h, plus polish. **About 30–40 person-hours. Comfortable for 3–4 people.**

### B. Godot 4.7 (Jolt) + VehicleBody3D + Dialogue Manager or Yarn Spinner + OSM2World GLB
- **Pros:** a real engine (editor, scene tree, particles, audio); a working vehicle node out of the box; Jolt collisions; branching-dialogue addons; a web export is possible.
- **Cons:** learning curve if nobody knows Godot; web export is heavier (threads/COOP headers) and harder to wire into web services or maps; no live slippy map, so the map would have to be a baked GLB or a 2D texture.
- **Effort:** **About 35–45 person-hours** with one Godot-experienced member; add about 10 h per person new to Godot.

### C. CARLA 1.0 (Python) + scenario_runner + simple choice UI (pygame/Streamlit) + `Osm2Odr`
- **Pros:** realistic cars, towns, traffic and weather; collision sensors; OpenSCENARIO scenarios; looks like serious "AV and safety tech"; Python only.
- **Cons:** about 130 GB download and a 16 GB-VRAM GPU recommended; Linux/Win11 only; 1.0 is 10 days old; can't be demoed in a browser; crash *visual* damage is minimal; the Python–UE round-trip is slow to iterate on.
- **Effort:** **4–8 h just to get running** if the hardware exists, then about 25–30 person-hours. **Pick it only if someone already runs CARLA on a strong GPU machine.**

(Not recommended: BeamNG.tech. Its crash physics are unmatched, but the academic license needs manual approval and it is non-commercial only, so it's unlikely to arrive in time.)

---

## Evaluated: "GTA-like Game" by DELTation (itch.io)

Page: https://deltation.itch.io/gta-like-game · Source: https://github.com/Delt06/gta-like-public. Checked 2026-11-28. I read the page and the repo contents; nothing was downloaded or run.

- **What it is:** a small third-person sandbox demo. You walk, sprint, punch, shoot a pistol, and enter or exit a car. NPCs idle, run away or attack (state AI on a NavMesh). itch.io status is **"On hold"**; the comments are 2–4 years old.
- **Engine and stack:** **Unity**, written in C# on the **LeoECS Lite** ECS framework plus the author's `DELTation.LeoEcsExtensions`, with Cinemachine, the Animation Rigging package, NavMesh, and **Odin Inspector** (a paid Asset Store plugin).
- **Platform:** an HTML5 (Unity WebGL) build that plays in the browser on itch.io.
- **Source and license:** the repo holds **only ~200 `.cs` scripts (61 KB)**. There are no scenes, prefabs, models, `Packages/manifest.json` or ProjectSettings, so it **cannot be opened or built as-is**. There is **no LICENSE file**, which by default means all rights reserved. **We can't legally fork it or reuse its assets**; we can only read it for ideas.
- **Activity:** one commit, "Add code from private repo", on 2022-06-06. 1 star, 1 fork. Dead.
- **Driving physics:** an arcade model in `Vehicles/CarMovementSystem.cs`. One Rigidbody, with a downward raycast per wheel for grounding and visual-only suspension. Throttle is a forward `AddForce` scaled by the share of wheels on the ground. Steering is a direct `MoveRotation` scaled by forward speed. Braking swaps in a high-friction PhysicMaterial. There are no tire, slip or drivetrain models.
- **Crashes and damage:** none for vehicles. Health and damage exist only for characters (punches, bullets, ragdoll death pose). There is a "SimpleDestructible" tag that destroys props hit by weapons.
- **Map or city:** a hand-built Unity scene that isn't in the repo. Nothing OSM or real-world.
- **Fit against the five needs:** car ⚠️ (arcade only) · driving ⚠️ · accident ❌ · choices ❌ · map ❌. The weapons and violence theme also clashes with a Sixt brand demo.

**Verdict: don't fork it; stack A wins.** The one idea worth borrowing is the very simple arcade car: raycast-grounded wheels, force scaled by grounded wheels, speed-scaled steering, and a brake that raises friction. That is about 100 lines and would port to Rapier/three.js if Rapier's built-in vehicle controller feels too floaty. Its pattern of a state per actor (Idle, RunAway, Attack) is also a reasonable model for NPC traffic reactions.

---

## Forkable GTA-like projects (open-world city driving) and open asset sources

Checked 2026-11-28 against GitHub metadata, READMEs and LICENSE files. Nothing was downloaded or run.

### Candidates

Key: C = car · D = driving · X = crash · Ch = choices · M = map/city. "Buildable" means the repo contains everything needed to build and run it.

| Project | Repo | Code license | Asset license | Engine | Buildable? | Activity | What it gives us (C/D/X/Ch/M) |
|---|---|---|---|---|---|---|---|
| **Sketchbook** | github.com/swift502/Sketchbook | MIT | Same repo, MIT (the author's own Blender scene and models) | three.js **r113 (2020)** + cannon.js (the old original), TypeScript 3.9, webpack 4, Node 16 | ✅ Complete, with a live demo at jblaha.art/sketchbook | **Archived Feb 2023** ("no more interest") | The closest thing to "GTA in the browser": a third-person character, **enter/exit cars**, cars plus planes and helicopters, simple character AI, and a world loaded from a Blender `.glb`. C ✅ D ✅ X ❌ Ch ❌ M ❌ (one small hand-made island). The deps are 6 years old; upgrading three.js and cannon to cannon-es or Rapier is a day's work in itself. |
| **Bruno Simon folio-2025** | github.com/brunosimon/folio-2025 | MIT (the license covers the whole repo, assets included) | MIT, but it's his personal brand | three.js (WebGPU/TSL) + a physics vehicle, Vite | ✅ (`npm install --force`, needs `.env`) | Pushed 2026-11-04 | Excellent drivable-car feel, weather and day cycle, trails, interactive points. C ✅ D ✅ X ⚠️ (pushable props) Ch ❌ M ❌ (a stylised portfolio island, not a city). Legal to fork, but the look is his signature, so borrow the techniques only. |
| pmndrs/racing-game | github.com/pmndrs/racing-game | MIT | MIT (in repo) | R3F + use-cannon | ⚠️ Stale deps | Last push 2023-02 | A track racer, not open-world. C ✅ D ✅ X ❌ Ch ❌ M ❌ |
| TNTGame / three-car / OpenWorldJS / kars | github.com/yomboprime/TNTGame (MIT) · github.com/elonehoo/three-car (MIT) · github.com/obecerra3/OpenWorldJS (**no license**) · github.com/alvinwan/kars (Apache-2.0) | as listed | in repo | three.js | Small experiments | 4–23 ★ each | Toy vehicle sandboxes. Nothing beyond what stack A gets in a few hours. |
| **Kenney Starter Kit Racing** | github.com/KenneyNL/Starter-Kit-Racing | MIT | **CC0** (models, sprites, sounds) | Godot 4.6 | ✅ A complete template | Pushed 2026-08-21 | An arcade car on a GridMap track, smoke, sounds. C ✅ D ✅ X ❌ Ch ❌ M ⚠️ (tile track). It isn't open-world, but it's the cleanest licensed Godot starting point. |
| Godot demo "Truck Town" | github.com/godotengine/godot-demo-projects (`3d/truck_town`) | MIT | MIT (whole repo) | Godot 4 | ✅ | Pushed 2026-11-25 | A `VehicleBody3D` car, trailer and tow-chain joints, cameras, a small town. C ✅ D ✅ X ⚠️ (rigid only) Ch ❌ M ⚠️ |
| Kenney Starter Kit City Builder | github.com/KenneyNL/Starter-Kit-City-Builder | MIT | CC0 | Godot 4 | ✅ | Pushed 2026-03 | A city-tile builder with no driving. Useful as a quick city layout tool. |
| godot-road-generator | github.com/TheDuckCow/godot-road-generator | MIT | — | Godot plugin | ✅ | Pushed 2026-11-22 | Roads plus **lane-following AI traffic**, a strong add-on if we go with Godot. |
| 32kda/vehicle_sample | github.com/32kda/vehicle_sample | MIT | in repo | Godot 4 | ✅ | 2024-09 | A VehicleBody3D sandbox with terrain. Small. |
| Unity open-source city samples | — | — | — | Unity | — | — | I found **no permissive, complete Unity city-driving sample**. The good ones are paid Asset Store packages (Standard Asset Store EULA, not forkable to a public repo) or tiny tutorials. |
| Unreal **City Sample** (Matrix Awakens) | Epic Fab listing | Unreal EULA | **Only usable inside Unreal Engine products**; about 93 GB download in 2022 (updated for UE 5.8) | UE5 | ✅ but huge | Updated 2026 | A stunning city and traffic. Not OSS, too heavy for 48h, and the same GPU problem as CARLA. ❌ |
| **OpenRW** | github.com/rwengine/openrw | GPL-3.0 | **Needs a legitimate copy of GTA III**; it ships no assets | C++, Bullet | Builds, but it can't run without Rockstar's files | — | ❌ Rockstar's copyrighted assets and trademark, plus GPL. We can't demo or ship it. |
| **re3 / reVC** | (taken down) | No valid license: reverse-engineered Rockstar code | Needs the GTA III/VC data | C++ | — | DMCA'd by Take-Two in Feb 2021, sued in Sept 2021; the suit was dismissed **without prejudice** in 2022, so it can be refiled | ❌ Legally toxic. Do not touch. |
| **Carnage3D** (GTA 1 remake) | github.com/codenamecpp/carnage3d | MIT (code) | **Needs the original GTA1 game data** (full or demo) | C++, Box2D, OpenGL/WASM | Builds; "very early stage" | — | ❌ for Sixt: the assets are Rockstar's. The Box2D top-down car handling is the only idea worth borrowing. |
| OpenGTA2 / GTAViewer | sourceforge.net/projects/opengta · github.com/GitExl/GTAViewer | GPL-2.0 / — | Need GTA1/2 data | C++ | Partial | Old | ❌ for the same reasons |
| OSM-driving games (Roadarium, Race & Chase, Hop.Earth, OSM go) | forum or Devpost posts; **no public repo or license found** for the first three. OSM go is on GitLab (a viewer) | — | — | three.js | — | 2025–26 | Proof that "drive real OSM streets in three.js" works, but nothing to fork. We'd use stack A's OSM2World or Overpass route. |

**Verdict: nothing is clearly better than stack A.** The only true GTA-style, MIT-licensed, complete project is **Sketchbook**. It is archived, and it sits on three.js r113 and the original cannon.js, so forking it means a dependency upgrade before any Sixt work. It also gives no crash, choices or map. Read its enter/exit-car and camera code instead of forking it. If the team prefers Godot, start from **Kenney Starter Kit Racing (MIT/CC0) + godot-road-generator (traffic) + Truck Town's VehicleBody3D setup**.

### Open assets and libraries for starting from scratch (stack A)

| Need | Source | License | Attribution required? |
|---|---|---|---|
| Cars (low-poly, glTF) | **Kenney Car Kit** (kenney.nl/assets/car-kit) and the Starter Kit Racing vehicles | CC0 | No (credit appreciated) |
| Cars, city, characters | **Quaternius** (quaternius.com: Ultimate Cars, Modular City/Town, animated characters) | CC0 | No |
| City blocks, roads | **Kenney City Kit (Roads / Commercial / Suburban)** | CC0 | No |
| Mixed models | **Poly Pizza** (poly.pizza) | **Per model**: CC0 or CC-BY 3.0/4.0 | Yes for CC-BY models: credit the creator and link the license. Check each model. |
| Higher-fidelity cars | **Sketchfab**, filtered "Downloadable" + license. Prefer CC0 and CC-BY; avoid NC/ND for anything beyond a demo. | Per model | CC-BY: creator name, link, and the license. Avoid real OEM logos and trademarks (Sixt's own brand is fine with their OK). |
| Characters + animation | **Quaternius / Kenney** characters (CC0); **Mixamo** (Adobe) rigs and animations | CC0 / Mixamo: royalty-free use inside a game, **no redistribution of raw FBX files** | Mixamo: not required. Don't commit raw Mixamo FBX files to a public repo; ship them baked into the build or keep them in a private assets folder. |
| Sounds | **Kenney audio packs** (Impact, Interface, Sci-fi, etc.); **Freesound.org** (engine loops, crash, skid) | Kenney: CC0. Freesound: **per sound** CC0, CC-BY 4.0 or CC-BY-NC | Kenney: no. Freesound CC-BY: credit the author and sound name. Filter to CC0 to skip this. |
| Mixed 2D/3D/audio | **OpenGameArt.org** | Per asset (CC0, CC-BY, CC-BY-SA, GPL) | Per asset. Avoid GPL and CC-BY-SA art unless we accept share-alike. |
| Player controller | **ecctrl** (pmndrs, npm 2.0.2, 2026-09) | MIT | No (keep the MIT notice) |
| R3F helpers | **@react-three/drei** 10.7.9 | MIT | No |
| OSM → 3D city (offline) | **OSM2World** → glTF/GLB | MIT per repo (older docs say LGPL) | **OSM data is ODbL**: show "© OpenStreetMap contributors" in the app and credits. |
| OSM → 3D city in Blender | **Blosm (blender-osm)** | GPL code (free base version, paid premium); default textures CC0 | ODbL attribution for OSM data. The exported meshes aren't GPL-encumbered, only the add-on code is. |
| Terrain + map tiles in three.js | **three-geo** (MIT, last release 2022) · **geo-three** (MIT, 2024-10) · **three-tile** (MIT, 2026-08) | MIT | Plus the tile provider's terms (e.g. MapTiler or Mapbox attribution) |
| Raw OSM to GeoJSON (live roads and buildings via Overpass) | **osmtogeojson** (MIT) | MIT | ODbL attribution |

**Starter list for stack A:** Vite + three.js + Rapier (`@dimforge/rapier3d-compat`) + inkjs + MapLibre GL. Assets: Kenney Car Kit and City Kit, plus Quaternius characters (all CC0). An OSM2World GLB of the Garching/TUM area (ODbL credit). Kenney audio plus CC0 Freesound engine and crash sounds. Optionally R3F + drei + ecctrl if the team prefers React. Borrow car-feel and enter/exit-car ideas from Sketchbook and folio-2025 without forking either.

---

## Sources
- GitHub API, npm registry and PyPI metadata queried 2026-11-27 (stars, licenses, push and release dates)
- [CARLA 1.0 release notes](https://newreleases.io/project/github/carla-simulator/carla/release/1.0) · [CARLA UE5 quick start (requirements)](https://carla-ue5.readthedocs.io/en/latest/start_quickstart/) · [TIER IV / Autoware in CARLA 1.0](https://technode.global/?p=998042)
- [rapier.js README (merged notice)](https://github.com/dimforge/rapier.js) · [Rapier DynamicRayCastVehicleController docs](https://rapier.rs/javascript3d/classes/DynamicRayCastVehicleController.html) · [A-Frame Rapier vehicle demo](https://elettrotecnica.github.io/aframe-rapier-physics/examples/vehicle.html)
- [BeamNG.tech for academia](https://beamng.tech/blog/beamng-tech-for-academia) · [BeamNG.tech registration](https://register.beamng.tech) · [BeamNGpy](https://github.com/BeamNG/BeamNGpy)
- [Godot 4.6 release (Jolt default)](https://godotengine.org/releases/4.6/) · [Godot Jolt docs](https://docs.godotengine.org/en/stable/tutorials/physics/using_jolt_physics.html) · [Godot 4.7.2](https://gamedev.net/news/5172-godot-engine-472-stable-released/)
- [OSM2World wiki](https://wiki.openstreetmap.org/wiki/OSM2World) · [OSM2World FOSDEM 2026 slides](https://fosdem.org/2026/events/attachments/BMMGNT-osm2world_3d_rendering_openstreetmap_data/slides/266053/osm2world_49jn01v.pdf)
- [Google Map Tiles API billing](https://developers.google.com/maps/documentation/tile/usage-and-billing)
- [hackaTUM 2026](https://www.hack.tum.de/) · [Sixt hackaTUM 2025 brief](https://hack.tum.de/wp-content/uploads/2025/11/hackaTUM2025_sixt_challenge.pdf)
- [Sketchbook](https://github.com/swift502/Sketchbook) · [folio-2025](https://github.com/brunosimon/folio-2025) · [Kenney Starter Kit Racing](https://github.com/KenneyNL/Starter-Kit-Racing) · [Godot Truck Town](https://github.com/godotengine/godot-demo-projects/tree/master/3d/truck_town) · [OpenRW](https://github.com/rwengine/openrw) · [Carnage3D](https://github.com/codenamecpp/carnage3d)
- [Take-Two sues re3/reVC devs (TorrentFreak)](https://torrentfreak.com/take-two-sues-enthusiasts-behind-gta-fan-projects-re3-revc-210903/) · [Take-Two dismisses suit (PC Gamer)](https://www.pcgamer.com/take-two-dismisses-lawsuit-against-grand-theft-auto-modders)
- [Unreal City Sample license (Epic forum)](https://forums.unrealengine.com/t/license-question-city-sample/1185301) · [City Sample size (CG Channel)](https://www.cgchannel.com/2022/04/download-epic-games-free-city-sample-assets-for-ue5)
- [Mixamo licensing FAQ (Adobe community)](https://community.adobe.com/t5/mixamo-discussions/mixamo-faq-licensing-royalties-ownership-eula-and-tos/td-p/13234775) · [Game asset licenses guide](https://app.cinevva.com/guides/game-asset-licenses) · [Blosm](https://github.com/vvoovv/blosm) · [Roadarium thread](https://discourse.threejs.org/t/roadarium-drive-the-real-streets-of-119-cities-in-your-browser/95169)
