# MCP servers and open-source assets (research, 2026-11-28)

Status: Part A (MCP) and Part B (assets) are both done. Open points are listed under "Still unverified". Nothing was installed or downloaded, and no `.mcp.json` was written.

## Part A: MCP servers

**Registry check.** The Anthropic MCP registry (`search_mcp_registry`) lists mostly hosted SaaS connectors. The relevant hits were a *Three.js 3D Viewer* demo (a toy example server), *Trimble SketchUp*, *Adobe*, *Cloudinary* and *Hugging Face*. None of them fits this project better than the local tools below. No GitHub, Blender or glTF connector is listed there, so everything below came from web search and the projects' own READMEs.

**What this session already has.** The built-in Browser pane and Claude in Chrome already cover screenshots, console, network, JS eval and viewport resize, and the HUD shows fps and draw calls. So a new browser MCP is only worth it for what those can't do: **CPU throttling and performance traces**, which the hard rule (4× CPU throttling) requires.

| Server | What it does | Maintainer | Licence | Install | Security / keys | 48h verdict |
|---|---|---|---|---|---|---|
| **chrome-devtools-mcp** | Drives Chrome through DevTools. Its `emulate` tool takes `cpuThrottlingRate` (plus network and viewport); `performance_start_trace` / `stop_trace` / `analyze_insight`; memory snapshots; screenshots; console. | Google Chrome DevTools team (ChromeDevTools/chrome-devtools-mcp) | Apache-2.0 | local stdio, `npx chrome-devtools-mcp@latest`; needs Node 20.19+ and stable Chrome | Starts its own Chrome. Sends usage statistics by default (`--no-usage-statistics` turns that off), and trace URLs may go to the CrUX API (`--no-performance-crux` turns that off). No keys. | ✅ **Top pick.** It's the only way here to measure the "4× CPU throttle, ≥ 30 fps" rule automatically. |
| **Blender MCP** (`mcp-for-blender`, formerly `blender-mcp`) | Lets Claude drive a running Blender: `execute_blender_code`, `get_scene_info`, `look`, `search_assets`/`import_asset` (Poly Haven, Sketchfab, Poly Pizza), `generate_3d` (Hyper3D, Hunyuan3D, Meshy, Tripo). Useful for decimating heavy Poly Haven scans (e.g. `fir_sapling` ≈ 433k tris to 1–3k), baking impostors, and exporting meshopt GLB. | Siddharth Ahuja (ahujasid/mcp-for-blender), community | MIT | local stdio, `uvx mcp-for-blender`, plus a Blender add-on (`uvx mcp-for-blender install-addon`); Blender 3.0+, Python 3.10+, uv | ⚠️ **Runs arbitrary Python in Blender**, and the add-on socket has no auth (keep it on localhost). Sends anonymous telemetry by default (`DISABLE_TELEMETRY=true` turns it off). Sketchfab and the generators need API keys (`BLENDERMCP_SKETCHFAB_API_KEY`). Leave the generators off: AI-generated meshes have no clear licence. | ✅ if one teammate has Blender installed and asset prep is the bottleneck. Otherwise the `gltf-transform` CLI (`simplify`, `meshopt`, `resize`) covers most of it without an MCP. |
| **threejs-devtools-mcp** | Injects a WebSocket bridge into the running three.js page (no app code change): `scene_tree`, `object_details`, `material_details`, renderer info (draw calls, triangles, textures), performance analysis, live material, light and camera edits, `gltf_to_r3f`. | Dmitriy Golub (DmitriyGolub/threejs-devtools-mcp), single author, ~136★ | MIT | local stdio, `npx -y threejs-devtools-mcp`; auto-detects the Vite port and opens a Chrome on CDP port 9222 | Low: local only, no keys. Small project with little adoption, so check what it injects. | ⚠️ Nice for finding which mesh blows the draw-call or triangle budget. Optional third pick. |
| Spector.js MCP | Frame capture for any WebGL page: `capture_frame`, `get_draw_calls`, `get_shaders`, `get_textures`, `get_webgl_state`, in its own headless Playwright Chromium | BabylonJS team (in the Spector.js repo, `mcp/`) | Spector.js is MIT (**licence of the `mcp/` folder not verified**) | local stdio, but you must **clone and build it** (`npm install`, `npx playwright install chromium`, `npm run build`), then `node <repo>/mcp/dist/index.js` | Low. Headless only, so no real GPU timing. | ❌ for 48h: the build step costs time, and threejs-devtools covers the budget questions |
| 3D Asset Processing MCP (GeoLibra) | Wraps gltf-pipeline and gltf-transform: analyze, validate, Draco/meshopt, texture resize | community, small | not verified | npx | Executes CLI pipelines locally | ❌ Use the official `@gltf-transform/cli` directly. An MCP adds nothing. |
| basementstudio/mcp-three | GLB to React Three Fiber JSX, model analysis | basement.studio | not verified | npx | low | ❌ We don't use R3F |
| Image generation (Nano Banana / fal / Flux MCPs, e.g. Aeven-AI `mcp-nanobanana` with `generate_pattern` seamless) | Generates tileable textures | community wrappers, none official | various | npx plus an API key | Needs paid API keys. The **licence of AI outputs is unclear**, which clashes with the CC0-first rule. | ❌ ambientCG and Poly Haven already cover the textures |
| Playwright MCP (`@playwright/mcp`) | Browser automation with `--device "iPhone 15"` / `--mobile` emulation | Microsoft | Apache-2.0 | `npx @playwright/mcp@latest` | low | ❌ Duplicates the built-in browser, and has no CPU throttle |
| GitHub MCP (remote) | Repos, issues, PRs | GitHub | MIT (server) | remote HTTP `https://api.githubcopilot.com/mcp/`, OAuth | Needs GitHub OAuth or a PAT | ⏸ Later. The repo is local-only for now, and the `gh` CLI covers the merge step anyway. |
| Poly Haven / Sketchfab standalone MCPs | none worth it found; Blender MCP already includes both | — | — | — | — | — |

### Recommended set (max 3) – `.mcp.json` snippets (not written to the project)

1. **chrome-devtools-mcp** (perf traces and 4× CPU throttle on a 375×812 viewport):
```json
{
  "mcpServers": {
    "chrome-devtools": {
      "command": "npx",
      "args": ["-y", "chrome-devtools-mcp@latest", "--isolated", "--no-usage-statistics", "--no-performance-crux"]
    }
  }
}
```
2. **Blender MCP**, only on the machine of whoever does asset prep (keep the generators off):
```json
{
  "mcpServers": {
    "blender": {
      "command": "uvx",
      "args": ["mcp-for-blender"],
      "env": { "DISABLE_TELEMETRY": "true" }
    }
  }
}
```
(One-time setup: `uvx mcp-for-blender install-addon`, then enable the add-on in Blender. The `env` key comes from a summary of the README, so check it against the README.)

3. **threejs-devtools-mcp** (optional, for budget debugging):
```json
{
  "mcpServers": {
    "threejs-devtools": {
      "command": "npx",
      "args": ["-y", "threejs-devtools-mcp"]
    }
  }
}
```
Pin versions (e.g. `chrome-devtools-mcp@<x.y.z>`) instead of `@latest` if you want reproducible runs.

## Part B: open-asset catalog (completed 2026-11-28)

Five parallel research agents checked each item on its source page. **Nothing was downloaded.** Markers: ✅ fits the phone budget (Low/Medium), ⚠️ needs decimation, a texture downscale, or High tier only, ❌ doesn't fit. **U / unverified / F** = not confirmed on the item's own page (F = it appeared under Freesound's CC0 filter, but its page wasn't opened). Re-check the licence on each asset page when you download it, and add every CC-BY item to `sample/CREDITS.md`.

### Summary: top picks per category
| Category | Pick 1 | Pick 2 | Pick 3 |
|---|---|---|---|
| B1 Cars | Comrade1280 *Generic passenger car pack* (CC BY, 10 brand-free cars, 6–8k tris each) ✅ | Zhabotinsky *Fairheaven LT '80* sedan / *Shvan '92* van (CC BY, 19–23k tris) as hero or player car ⚠️ | Kenney Car Kit (CC0, separate wheels, stylised) + adenotoxin *JPN Mini Wagon* (CC BY, 1.5k tris) for distant LOD ✅ |
| B2 Nature / signs / village | `@dgreenheck/ez-tree` (MIT, runtime trees with built-in LOD) ✅ | Wikimedia Commons StVO sign SVGs (PD-GermanGov, §5 UrhG) baked into a 1k atlas ✅; guard rails and Leitpfosten procedural | Quaternius *Medieval Village MegaKit* (CC0), recoloured toward Fachwerk ⚠️ (stylised) |
| B3 Weather / HDRIs / decals | Poly Haven `street_lamp`, `cobblestone_street_night` (CC0, 1k) for night; `quarry_cloudy`, `urban_street_01` for overcast ✅ | ambientCG `Asphalt025B` (wet), `Ground050` (puddles), `ManholeCover001–011`, `AsphaltDamage001`, `TireTracks001` (CC0, 1k) ✅ | TextureCan *Rain Droplet Texture* (CC0, 1k + normal) for the windscreen ✅ |
| B4 Audio | Antonio-R1 procedural engine (MIT) + Nox_Sound CC0 idle loops 522225/522223 ✅ | Nox_Sound 535870 rain-on-roof, 344460 heavy rain, 570492 birds and wind (CC0) ✅ | audible-edge squeal set 71736–71739 (CC0), plus door, indicator and wiper foley (mostly **F**) ✅ |
| B5 Humanoids | Quaternius *Universal Animation Library* 1 (CC0; the $6.99 Pro tier is still CC0) ✅ | Enter or exit car **composed** from UAL Interact + Sitting_Enter, a door hinge rotated in code and a root lerp (no CC0 clip exists) | Offline retarget of UAL onto a MakeHuman/MPFB (CC0) body for the High tier ⚠️ |

**Cross-cutting findings**
- **No realistic CC0 cars exist** at a usable quality. Realistic means CC BY, with credit lines in B1. About 15 models named after real cars (RX-7, Camaro, Fiat Punto and others) are flagged as trademark risks and excluded.
- **There's no CC0 guard rail, Leitpfosten, slush texture, puddle mask, road-marking atlas or enter-car animation.** Build all of these procedurally or by hand.
- **CC0 car audio does exist** on Freesound, which corrects §7a of `plan/ENVIRONMENTS.md`. There's no ready-made multi-RPM CC0 crossfade set, so the procedural engine plus pitch-shifted loops is the plan.
- **The biggest pedestrian budget problem isn't which pack we use:** the current Quaternius peds have 6–9 materials each (≈200 draw calls for 30 peds). Merging each to 1 material comes first.
- Flagged as not CC0 or CC-BY: Mixamo (and the three.js Soldier/Xbot/Michelle models derived from it), Sonniss (royalty-free, no unchanged redistribution) and Pixabay (its own licence). Excluded: BBC RemArc SFX (NC) and Bandai Namco motion (NC-ND).

### B1 Cars

Researched 2026-11-28, web only (nothing downloaded). Licence and triangle count were checked on each model's page or through the Sketchfab API (`/v3/models/{uid}`). Where a field couldn't be confirmed it says "unverified". Sketchfab tri counts are the platform's face count for the whole upload. **Always check the downloaded GLB for badges/logos and wheel separation before committing.**

| # | Name (type) | Author | Licence (as on page) | Format | Tris | Textures | Wheels separate? | URL | Phone |
|---|---|---|---|---|---|---|---|---|---|
| 1 | **Generic passenger car pack**: 10 cars (sedan 7.1k, wagon 7.0k, hatchback 6.8k, compact 7.3k, coupe 6.0k, minivan 7.5k, sport 6.3k, pickup 6.9k, SUV 8.0k, offroad 6.5k) | Comrade1280 | CC Attribution (CC BY 4.0) | Sketchfab download (glTF/GLB auto-convert + source) | 69,312 total; 6.0k–8.0k per car | 57 tex / 41 mats in total; 6 colour variants per car; size unverified (has an "HD texture" option, so down-res to 1k) | unverified | https://sketchfab.com/3d-models/generic-passenger-car-pack-20f9af9b8a404d5cb022ac6fe87f21f5 | ✅ (one car at a time; merge materials) |
| 2 | **Generic civil service vehicles pack**: city bus, school bus, postal van, service truck, tow truck, garbage truck, fire truck, ambulance, taxi, police sedan | Comrade1280 | CC Attribution | 3ds Max, 3ds, FBX, OBJ, DAE (+ Sketchfab glTF auto-convert) | 92,709 total (~9k avg per vehicle; per-vehicle counts are on the page) | PBR metal/rough, baked lighting, editable decals; size unverified | unverified | https://sketchfab.com/3d-models/generic-civil-service-vehicles-pack-8ff2a13f30914932a70c7950cfa58465 | ✅/⚠️ (bus/truck only, few on screen) |
| 3 | **Fairheaven LT '80** (generic US sedan, "CAFE downsized" style; fictional name) | Daniel Zhabotinsky | CC Attribution | Sketchfab (glTF auto-convert) | 19,709 | 18 tex / 8 mats; size unverified | unverified | https://sketchfab.com/3d-models/fairheaven-lt-80-low-poly-model-e2678da920cc4be68dbc193727919ffb | ⚠️ (decimate for traffic; fine as player car on Medium/High) |
| 4 | **Shvan '92** (generic panel van; fictional name) | Daniel Zhabotinsky | CC Attribution | Sketchfab (glTF auto-convert) | 23,045 | 20 tex / 8 mats | unverified | https://sketchfab.com/3d-models/shvan-92-low-poly-model-09d718c9cf72401b8534d265a06a803f | ⚠️ |
| 5 | **LCT 3000 '95** (generic Japanese cab-over small box truck, 3 t) | Daniel Zhabotinsky | CC Attribution | Sketchfab (glTF auto-convert) | 18,947 | 20 tex / 8 mats | unverified | https://sketchfab.com/3d-models/lct-3000-95-low-poly-model-663a0953c038434a918cb85725c88ffa | ⚠️ (looks like a real Japanese truck type: check the grille for badges) |
| 6 | **JPN Low-poly Mini Wagon (WebGL opt)** (kei car / small hatch) | adenotoxin | CC Attribution | Sketchfab (glTF auto-convert) | 1,512 | 5 maps (albedo, normal, rough, metal, AO), 3 mats; size unverified | probably **no** (wheels and grille are alpha-masked onto the body) | https://sketchfab.com/3d-models/jpn-low-poly-mini-wagon-webgl-opt-b94208a3d8ca49bba19742cac07da2a3 | ✅ (very cheap far traffic/LOD; page says "No trademarked logos") |
| 7 | **Car Kit** (Kenney): 45+ models incl. sedan, van, ambulance, taxi/police/trucks, kart racers (v3.0, Jan 2026) | Kenney | CC0 1.0 Universal | OBJ, FBX, glTF | unverified (very low, roughly 1–3k each) | 1 shared colormap atlas (tiny) | **yes** (8 separate wheel models) | https://kenney.nl/assets/car-kit | ✅ (stylised, toy-like; not realistic) |
| 8 | **Free Low Poly Vehicles Pack**: 21 vehicles (sedan, hatchback, SUV, pickup, van, taxi, bus, truck, truck+trailer, ambulance, firetruck, limo, 4 police...) | rgsdev | "Creative Commons Zero v1.0 Universal" | zip, 1.3 MB (format unverified; aimed at Unity/Unreal/Godot, likely FBX) | unverified (low) | colours per material, no textures | **yes** ("separated wheels") | https://rgsdev.itch.io/free-low-poly-vehicles-pack | ✅ (stylised) |
| 9 | **Cars pack** (Quaternius, 8 cars; on Poly Pizza as Car, SUV, Pickup Truck, Police Car, Sports Car) | Quaternius | CC0 (Public Domain) | FBX, OBJ, Blend (glTF on Poly Pizza) | unverified (low) | flat colours | unverified | https://quaternius.com/packs/cars.html · SUV: https://poly.pizza/m/xsMtZhBkxL | ✅ (stylised) |
| 10 | **Car Hatchback** | Kay Lousberg | "Public Domain (CC0)" | FBX, glTF | unverified | unverified | unverified | https://poly.pizza/m/BG0KAhmGDt | ✅ (stylised) |
| 11 | **Van** | Poly by Google | "Creative Commons Attribution" (links to **CC BY 3.0**) | OBJ, glTF | unverified (low) | flat colours | unverified | https://poly.pizza/m/aT_24cDaW1a | ✅ (stylised) |
| 12 | **ToyCar** (Khronos sample) | Guido Odendahl, Eric Chadwick | CC0 1.0 | glTF/GLB | unverified | sheen/transmission/clearcoat demo | n/a | https://github.com/KhronosGroup/glTF-Sample-Assets/blob/main/Models/ToyCar/README.md | ❌ (a toy and a material demo; not a road car) |

**CC-BY credit lines (for `sample/CREDITS.md`):**
- "Generic passenger car pack" by Comrade1280, CC BY 4.0, https://sketchfab.com/3d-models/generic-passenger-car-pack-20f9af9b8a404d5cb022ac6fe87f21f5
- "Generic civil service vehicles pack" by Comrade1280, CC BY 4.0, https://sketchfab.com/3d-models/generic-civil-service-vehicles-pack-8ff2a13f30914932a70c7950cfa58465
- "Fairheaven LT '80 - Low poly model" by Daniel Zhabotinsky, CC BY 4.0, https://sketchfab.com/3d-models/fairheaven-lt-80-low-poly-model-e2678da920cc4be68dbc193727919ffb
- "Shvan '92 - Low poly model" by Daniel Zhabotinsky, CC BY 4.0, https://sketchfab.com/3d-models/shvan-92-low-poly-model-09d718c9cf72401b8534d265a06a803f
- "LCT 3000 '95 - Low poly model" by Daniel Zhabotinsky, CC BY 4.0, https://sketchfab.com/3d-models/lct-3000-95-low-poly-model-663a0953c038434a918cb85725c88ffa
- "JPN Low-poly Mini Wagon (WebGL opt)" by adenotoxin, CC BY 4.0, https://sketchfab.com/3d-models/jpn-low-poly-mini-wagon-webgl-opt-b94208a3d8ca49bba19742cac07da2a3
- "Van" by Poly by Google, CC BY 3.0, https://poly.pizza/m/aT_24cDaW1a

(Sketchfab shows only "CC Attribution". Its current default is CC BY 4.0. Check the exact version in the download's license.txt.)

**Trademark risk: rejected or flagged.** These came up in the searches but are named after real cars. Skip them even where the licence is fine: Poly Pizza "Mazda RX-7", "Range Rover", "Dodge Charger", "Camaro ZL1 2017", "Chevrolet Camaro", "Toyota Hilux 97", "Rolls Royce", "Terrano"; Sketchfab "(FREE) 1995 Fiat Punto GT", "(FREE) Żuk", "GMC Motorhome", "Chevrolet C10 Pickup 1963", "Chrysler Saratoga 1960", "Mazda RX7 Stylised"; Zhabotinsky's "Phoenix '71" (a Firebird lookalike). Sketchfab's search for **CC0** cars returned almost nothing usable (mostly museum scans). Realistic, free, CC0 car models are rare, so the realistic picks are CC-BY.

**Top picks**
- **Comrade1280 "Generic passenger car pack" (CC BY).** It is the best single source for realistic, brand-free traffic variety: sedan, wagon, hatch, SUV, minivan and pickup at 6–8k tris each, with 6 paint variants. Pair it with the same author's **civil service pack** for bus, van, taxi and trucks, so the whole city has one consistent style. Downscale textures to 1k and merge to 1–2 materials per car.
- **Daniel Zhabotinsky's "Fairheaven LT '80" (sedan) and "Shvan '92" (van) (CC BY).** About 19–23k tris, more detailed and with fictional names. Good as the **player car / hero vehicle** on Medium/High, or as a decimated (~8k) traffic LOD0. The style is retro (1980s–90s), so it suits flavour more than a modern Sixt fleet.
- **adenotoxin "JPN Mini Wagon (WebGL opt)" (1.5k tris, CC BY) and Kenney Car Kit (CC0, separate wheels).** Use these as a cheap distant-traffic LOD and as a physics-friendly fallback. Kenney is stylised but has guaranteed separate wheels and is CC0. The mini wagon is realistic-ish at a tiny cost, but its wheels are probably baked in, so give it fake spinning-wheel meshes or keep it for far LOD only.

### B2 Nature, guard rails, signs, village buildings

Legend: ✅ fits phone budget as-is (or with trivial work) · ⚠️ needs decimation / atlas / LOD work or licence re-check · ❌ unsuitable.
**V** = verified on the source page in this pass; **U** = unverified (from search snippet / memory, open the page before use).

#### Lead 1: ez-tree (procedural trees), verified
| Item | Source | Licence | Format | Tris / tex | URL | Phone | Notes |
|---|---|---|---|---|---|---|---|
| ez-tree | Daniel Greenheck (dgreenheck), GitHub | **MIT** (LICENSE in repo) **V** | JS lib, npm **`@dgreenheck/ez-tree`**; web app also exports **GLB** / PNG | No base tri count published. Built-in `generateLODs()` → `THREE.LOD`, defaults ≈40 % tris at 100 u and ≈20 % at 250 u | https://github.com/dgreenheck/ez-tree | ✅ | Runs **at runtime in three.js**: `new Tree(); tree.options…; tree.generate(); scene.add(tree)`. `tree.createGeometry(detail)` returns raw BufferGeometry, so you can bake a few variants once and **InstancedMesh** them. `tree.update(t)` gives wind. Leaves are single or double (crossed) billboards. **Presets V:** `pine_small/medium/large` (conifer ✅), `oak_*`, `ash_*`, `aspen_*` (closest to birch: white bark plus small leaves), `bush_1..3`, `trellis`. No birch, beech or spruce preset, so tune from aspen and oak, or the pine preset for fir and spruce. Recommended approach: generate 3–4 variants per species at load (or pre-export GLB), use `detail` low on Low/Medium, and add a camera-facing **impostor quad** beyond ~150 m. |

#### Lead 2: German road signs (Wikimedia Commons), verified
Licence on file pages: **PD-GermanGov** ("amtliches Werk", **§ 5 Abs. 1 UrhG**) plus **PD-VzKat** or **PD-Vz historisch source**. Public domain, no attribution needed (a courtesy credit is fine). The SVG redraws are by Commons user **Mediatus** (and Andreas 06) after the official specs. Rasterise into one 1k sign atlas (256 px per sign) so they cost 1 draw call.
| Sign | File page | Direct SVG | Status |
|---|---|---|---|
| Zeichen 274-50 (Tempo 50), StVO 2017 | https://commons.wikimedia.org/wiki/File:Zeichen_274-50_-_Zul%C3%A4ssige_H%C3%B6chstgeschwindigkeit,_StVO_2017.svg | https://upload.wikimedia.org/wikipedia/commons/9/96/Zeichen_274-50_-_Zul%C3%A4ssige_H%C3%B6chstgeschwindigkeit%2C_StVO_2017.svg | **V** PD-GermanGov + PD-VzKat |
| Zeichen 205 (Vorfahrt gewähren), StVO 1970 | https://commons.wikimedia.org/wiki/File:Zeichen_205_-_Vorfahrt_gew%C3%A4hren!_StVO_1970.svg | https://upload.wikimedia.org/wikipedia/commons/6/6f/Zeichen_205_-_Vorfahrt_gew%C3%A4hren%21_StVO_1970.svg | **V** PD-GermanGov + PD-Vz historisch |
| Zeichen 310 Ortstafel (front), StVO 2017 | https://commons.wikimedia.org/wiki/File:Zeichen_310_-_Ortstafel_Vorderseite,_StVO_2017.svg | (open page) | **U**: file name seen as the category image of Category:Zeichen_310; licence assumed identical to the series, so re-check. Ortstafel text (place name) is best rendered at runtime onto a yellow canvas anyway (fictional town names, DIN-like font). |
| Zeichen 306 (Vorfahrtstraße), 274-70/100, 101, 103/105 (curves), 114, 142 (Wildwechsel) | same naming pattern `Zeichen_NNN_-_…,_StVO_2017.svg` | n/a | **U**: same series and template expected |

#### Trees, grass, rocks
| Item | Source | Licence | Format | Tris / tex | URL | Phone | Notes |
|---|---|---|---|---|---|---|---|
| Birch tree (AnyRPG) | OpenGameArt | CC0 **U** (snippet; page returned 403) | likely FBX/Blend | **1,776 tris** / 1,294 verts **U** | https://opengameart.org/content/birch-tree | ✅ | Low-poly and semi-stylised. OK as a mid- or far-distance birch. |
| "birch tree proto series free" | Sketchfab | **U** (page not readable) | n/a | n/a | https://sketchfab.com/3d-models/birch-tree-proto-series-free-f0203eb84beb4d638d148e2116f5dbf7 | ⚠️ | Check licence and "Download" in a browser |
| Tree Stump 01 | Rob Tuytel / Poly Haven | CC0 **V** | glTF/FBX/Blend | **41k tris**, 1k–8k tex | https://polyhaven.com/a/tree_stump_01 | ⚠️ | Decimate to ~2k and use the 1k texture. Good forest-edge detail. tree_stump_02 also exists (U). |
| Grass shader demo | James-Smyth/three-grass-demo, GitHub | **MIT V** | three.js + GLSL | n/a | https://github.com/James-Smyth/three-grass-demo | ✅ | Small wind-grass shader to crib from. Pair with InstancedMesh blades near the camera only (≤ 20–30 m radius on Low) plus a grass ground texture beyond. |
| procedural-grass-threejs | CK42BB, GitHub | MIT **U** (from a third-party listing) | three.js, WebGPU-first with WebGL2 fallback | n/a | https://skills.cat/skills/ck42bb/procedural-grass-threejs | ⚠️ | Check the repo LICENSE and the WebGL2 path (the stack is WebGL2 only) |
| al-ro grass | al-ro.github.io | **unknown** (repo URL 404) | WebGL InstancedBufferGeometry, 100k blades | n/a | https://al-ro.github.io/projects/grass | ⚠️ | Excellent technique write-up. Use it as reference only, not code. |
| terra (spacejack) | Mike Linkovich, GitHub | **CC BY-NC 4.0 ❌** (parts MIT) | n/a | n/a | https://github.com/spacejack/terra | ❌ | NC. Exclude. |
| Rocks | Poly Haven (boulder_01 already shortlisted at 124k tris) | CC0 | n/a | n/a | https://polyhaven.com/models | ⚠️ | Other Poly Haven rock sets (e.g. rock_moss_set) **U**. All are photoscans, so decimate to 300–1,500 tris and bake normals. Quaternius rocks are the fallback for Low. |

#### Guard rails, delineators, poles, fences
| Item | Source | Licence | Format | Tris / tex | URL | Phone | Notes |
|---|---|---|---|---|---|---|---|
| Modular City Road Pack – Game Ready (includes a W-beam guardrail section on 3 posts, ~1.1 m) | Salah3D (@abbasyounis214) / Sketchfab | **CC BY 4.0 V**, downloadable **V** | Sketchfab download (glTF) | whole pack **9.4k tris** / 5.4k verts **V**; textures not listed | https://sketchfab.com/3d-models/none-d9df5cfa079f4da8a18ef1372c00d01c | ✅ | Credit line: *"Modular City Road Pack – Game Ready" by Salah3D (https://sketchfab.com/abbasyounis214), CC BY 4.0, via Sketchfab*. That the pack contains the guardrail comes from a Summer Engine mirror (**U**), so confirm after download. |
| Guardrail | mszporer03 / Sketchfab | **U** (licence not shown on profile) | n/a | **182 tris** | https://sketchfab.com/mszporer03 | ⚠️ | Ideal tri count. Open the model page to check licence and download. |
| **Procedural W-beam (recommended)** | build in code | ours | three.js `ExtrudeGeometry` / custom sweep of the W profile along the road spline | ~16–24 tris per metre; posts as one InstancedMesh | n/a | ✅ | No CC0 W-beam exists (confirmed again this pass). The ~10-vertex W profile, galvanised `MeshStandardMaterial` (metalness 0.8, roughness 0.4) and a sigma post every 2 m look correct and follow curves exactly, which a fixed-length mesh can't. |
| **Procedural Leitpfosten (recommended)** | build in code | ours | box/trapezoid prism (white), black band, reflector quads (German standard: right-hand posts have one white rectangular reflector, left-hand posts two round white dots) | ~20 tris each, 1 InstancedMesh | n/a | ✅ | No CC0/CC-BY delineator found. All results were CGTrader / Superhive / RenderHub paid or royalty-free (❌ licence). Spacing 50 m on Landstraße. |
| Power / utility poles | none CC0 found. Summer Engine "Abandoned street lights pack" is CC BY 4.0 **U** | n/a | n/a | n/a | https://www.summerengine.com/asset-store/library-street-light-01.md | ⚠️ | Recommend procedural: wooden pole cylinder (8 sides) plus crossarm plus `Line` or thin tube catenary. ~60 tris per pole, instanced. |
| Wooden Gate | Poly Haven | CC0 **V** (search snippet of page) | glTF | 1k–16k tex, ~1.9 m wide | https://polyhaven.com/a/wooden_gate | ⚠️ | Farm entrance prop. Check tris and use the 1k texture. |
| Fences | none CC0 on Poly Haven found. "cc0 iron fence" on CGTrader **U** | CC0 claimed | n/a | n/a | https://www.cgtrader.com/free-3d-models/exterior/street-exterior/cc0-iron-fence | ⚠️ | Pasture fences (posts plus 2 rails, or barbed wire) are trivial to make procedurally and instance. Quaternius Medieval Village MegaKit has wooden fences (U). |

#### Village / half-timbered / farm buildings
| Item | Source | Licence | Format | Tris / tex | URL | Phone | Notes |
|---|---|---|---|---|---|---|---|
| Medieval Village MegaKit (300+ modular walls, roofs, doors, windows) | Quaternius | **CC0 V** (pack page / listings) | glTF, FBX, OBJ | low-poly, gradient/atlas textures | https://quaternius.com/packs/medievalvillagemegakit.html | ✅ | Modular grid kit. Has timber-frame / plaster wall pieces (**U**, verify in Standard zip). Stylised but less cartoonish than the Nature kits. Recolour plaster white with dark beams for the Fachwerk look. Merge each house into one mesh and instance variants. |
| House, twin gable / House, corner / Long hall house (half-timbered, slate roofs, dormers) | goldenranger915 via Summer Engine asset store | **CC0 1.0 V** (listing) | GLB | not listed | https://www.summerengine.com/asset-store/library-house-twin-gable.md (also `library-house-corner.md`, `library-house-long-hall.md`) | ⚠️ | Aggregator. Original provenance not stated ("Handmade"). Check tris and texture size and inspect before use. Closest ready-made Fachwerk houses found. |
| Free half-timbered cottages (CGTrader) | various | Royalty-Free (proprietary) | n/a | n/a | https://cgtrader.com/free-3d-models/exterior/house/half-timbered-cottage | ❌ | Not CC0/CC-BY. Exclude. |

#### Top picks
- **Trees: `@dgreenheck/ez-tree` (MIT).** Runtime pine, oak, ash and aspen presets with built-in `THREE.LOD`, plus `createGeometry()` for instancing. Bake 3–4 variants per species at load (pine for the Alpine pass and forest, aspen tuned to birch, oak and ash tuned to beech) and use impostor billboards far out. This fills the "stylised vs 400k photoscan" gap.
- **Guard rails and Leitpfosten: build them procedurally.** Sweep the W-beam along the road spline and instance the posts and delineators: about 20 tris per metre, 2–3 draw calls total, and an exact fit on curves. Use Salah3D's CC BY 4.0 road pack only as a visual reference or fallback (credit line above).
- **Signs and villages: Wikimedia Commons StVO SVGs (PD-GermanGov, §5 UrhG)** baked into one 1k sign atlas, with Ortstafel names drawn at runtime. **Quaternius Medieval Village MegaKit (CC0)**, recoloured to the white plaster and dark timber Fachwerk look, for village houses.

### B3 Weather and season textures, HDRIs (beyond §7a)

Research date 2026-11-28. Nothing was downloaded. "Verified" means the asset's metadata was read from the source's own API or page (api.polyhaven.com, ambientcg.com/api/v2, texturecan.com). "UNVERIFIED" means the item is not checked yet.

#### Licences (quoted from each source's licence page)

| Source | Licence page | Quote | Status |
|---|---|---|---|
| Poly Haven | https://polyhaven.com/license | "Our assets are all licensed as CC0, which is effectively Public Domain"; "You do not need to give credit" | Verified, CC0 |
| ambientCG | https://docs.ambientcg.com/license/ | "All ambientCG assets are provided under the Creative Commons CC0 1.0 Universal License." | Verified, CC0 |
| 3dtextures.me | https://3dtextures.me/about/ | "All textures on this site are licensed as CC0." (You may not claim authorship.) | Verified, CC0 |
| TextureCan | https://texturecan.com/terms/ | "All the PBR textures, graphics and photos offered by TextureCan.com are under the Creative Commons CC0 1.0 Universe License." | Verified, CC0 (footer says "All rights reserved", but /terms/ is the operative licence) |
| cgbookcase | /license returned 404 | Believed to be CC0 | UNVERIFIED (find the current licence URL) |
| ShareTextures | /license returned 404 | Believed to be CC0 | UNVERIFIED |
| Texture Haven | merged into Poly Haven | Same as Poly Haven | n/a |

Poly Haven resolutions: every HDRI ships as .hdr and .exr at 1k, 2k, 4k, 8k and 16k. This was checked on `street_lamp`: 1k .hdr is 1.78 MB, URL pattern `https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/<id>_1k.hdr`. Use 1k (or a prefiltered PMREM made from it) on Low and Medium, and 2k on High.

#### (a) Dark overcast or stormy HDRIs (Poly Haven, all CC0, 1k available)

Poly Haven has very few "storm" assets. Only one is tagged storm/gloomy/dark.

| ID | URL | Tags / why it fits | Notes |
|---|---|---|---|
| quarry_cloudy | https://polyhaven.com/a/quarry_cloudy | storm, weather, gloomy, dark (quarry, lake) | Best "stormy" sky; quarry ground, so use it for lighting and sky only. Tags came from a search snippet. |
| overcast_soil / overcast_soil_2 | https://polyhaven.com/a/overcast_soil | overcast, farm, field, rural | Flat grey rural; `overcast_soil_puresky` also exists (sky only, good for a skydome) |
| farmland_overcast | https://polyhaven.com/a/farmland_overcast | overcast, field, farm, crop | Rural overcast |
| kloofendal_overcast (+ _puresky) | https://polyhaven.com/a/kloofendal_overcast | overcast, hilltop | Pure-sky variant is useful for a dome |
| kloppenheim_01 (+ _puresky) | https://polyhaven.com/a/kloppenheim_01 | overcast, mist, cloud, field | Misty overcast; complements the shortlisted misty_* |
| red_hill_cloudy | https://polyhaven.com/a/red_hill_cloudy | road, asphalt, hill, town | Overcast road scene |
| glencairn_expressway | https://polyhaven.com/a/glencairn_expressway | road, asphalt, straight | Overcast road |
| hanger_exterior_cloudy | https://polyhaven.com/a/hanger_exterior_cloudy | road, asphalt, curve | Overcast tarmac |
| urban_street_01 / 02 / 03 | https://polyhaven.com/a/urban_street_01 | road, street, asphalt, city (London) | Overcast **urban** street, a good fit for the city base |
| potsdamer_platz | https://polyhaven.com/a/potsdamer_platz | road, intersection, city, Berlin | Overcast urban intersection |
| castel_st_angelo_roof | https://polyhaven.com/a/castel_st_angelo_roof | rain, wet, city | The only overcast HDRI tagged rain or wet; a rooftop, so use it for lighting only |
| beach_parking | https://polyhaven.com/a/beach_parking | road, parking, fog | Foggy overcast |

#### (b) Night HDRIs with street lights (Poly Haven, all CC0, 1k available)

| ID | URL | Categories / tags | Fit |
|---|---|---|---|
| street_lamp | https://polyhaven.com/a/street_lamp | urban, artificial light; lamp, suburb, road | **Best match**: suburban road under a street lamp; 1k file confirmed |
| cobblestone_street_night | https://polyhaven.com/a/cobblestone_street_night | urban, artificial light; street, road, car, lamp, Germany | **Best match** for a European town street |
| vignaioli_night | https://polyhaven.com/a/vignaioli_night | urban, artificial light; street, town, square, **rain** | Wet-night town square, pairs with rain mode |
| preller_drive | https://polyhaven.com/a/preller_drive | urban+nature; street light, house, power line | Suburban night drive |
| blaubeuren_church_square | https://polyhaven.com/a/blaubeuren_church_square | urban, overcast night; snow, winter, town, road | Snowy village at night (winter plus night) |
| winter_evening | https://polyhaven.com/a/winter_evening | urban, overcast night; snow, lamp | Snowy town at night |
| night_bridge | https://polyhaven.com/a/night_bridge | urban, overcast night; snow, apartments | Snowy urban night |
| golden_bay | https://polyhaven.com/a/golden_bay | urban; street, street light, waterfront, Germany | City waterfront |
| neuer_zollhof | https://polyhaven.com/a/neuer_zollhof | urban; street, city, lamp | Modern city |
| hansaplatz | https://polyhaven.com/a/hansaplatz | urban; city, shop, building | City square |
| zwinger_night / rathaus | https://polyhaven.com/a/zwinger_night | urban, overcast night; lamp, square | Old-town squares |
| pond_bridge_night | https://polyhaven.com/a/pond_bridge_night | street light, path, forest | Park road |
| kloppenheim_04 / kloppenheim_07 | https://polyhaven.com/a/kloppenheim_07 | night, overcast, artificial light; field, mist | Rural overcast night with distant light pollution |

#### (c) Wet road and puddle textures (ambientCG, CC0)

| ID | URL | Maps | Resolutions | Notes |
|---|---|---|---|---|
| Asphalt025B | https://ambientcg.com/view?id=Asphalt025B | Color, Displacement, Normal, Roughness, AO | 1K–8K JPG/PNG | Tagged "clean, wet"; sibling of the shortlisted 025C |
| Ground050 | https://ambientcg.com/view?id=Ground050 | Color, Disp, Normal, Rough, AO | 1K–8K JPG/PNG | Mud with **puddles** (the only "puddle" tag on ambientCG); good for verges and dirt roads |
| Rock020 | https://ambientcg.com/view?id=Rock020 | (maps not checked) | (not checked) | "flat, grey, smooth, wet" |
| Ground083 / Ground100 | https://ambientcg.com/view?id=Ground083 | (maps not checked) | (not checked) | Wet riverbed mud and water |
| Puddle mask | none found as a standalone CC0 asset | | | **Recommendation:** make it procedurally (FBM noise threshold in the shader, or bake a 512² grayscale mask). It costs nothing to download and tiles at any scale. Use the mask to lerp roughness to about 0.05, darken albedo and flatten the normal. |

#### (d) Rain drops and windscreen water normals

| ID | Source / URL | Licence | Maps | Res | Notes |
|---|---|---|---|---|---|
| Rain Droplet Texture (Others 0004) | https://texturecan.com/details/155 | CC0 (verified on /terms/) | Base color, Normal, Roughness, Displacement, AO ("usually includes"); **no opacity map listed** | 1K, 2K, 4K (+SBSAR) | **Best windscreen candidate.** Seamless. Use the normal for refraction distortion and derive the mask from the height map. |
| Leaking012A / 012C / 013A / 016A / 017B / 019A / 019C | https://ambientcg.com/view?id=Leaking019A | CC0 | Color, Disp, Normal, Rough, Metalness | 1K JPG exists (all) | Decals tagged "droplets, flowing, rain, water". These are vertical streaks: good for side windows and body streaks, less so for windscreen beads. |
| Leaking006 | https://ambientcg.com/view?id=Leaking006 | CC0 | Color, Disp, Normal, Rough, **Opacity** | 1K–8K | Rain and sewage smear decal (walls, kerbs) |
| aitextured.com rain-on-glass sets | aitextured.com | **NOT CC0** (custom FCL; bans redistribution) | | | **Excluded** under rule 3 |
| Poliigon "Rain Drops" | poliigon.com | Premium | | | **Excluded** |
| Alternative | procedural | | | | A screen-space droplet shader (e.g. the "Heartfelt"-style technique) needs no texture and is cheap on High. On Low, use one 512² droplet normal atlas. |

#### (e) Slush, snow on road, tyre tracks

| ID | URL | Maps | Res | Notes |
|---|---|---|---|---|
| TireTracks001 | https://ambientcg.com/view?id=TireTracks001 | Color, Disp, Normal, Rough, AO | 1K–16K JPG/PNG | The **only** item in ambientCG's "Tire Tracks" category; tagged sand. Reuse its normal and height map over snow or mud albedo for ruts. Decal type. |
| Snow015 | (already shortlisted) | | | Melting, wet and dirty snow: the closest thing to slush on ambientCG |
| "slush" search | ambientCG API | | | **0 results**. Make slush by blending Snow015 with Asphalt025B using a tyre-lane mask (vertex colour or a road-UV gradient). |
| Snow tracks / mud tracks | | | | Nothing found on ambientCG apart from TireTracks001. Poly Haven, cgbookcase and ShareTextures were not searched for this (budget). UNVERIFIED. |

#### (f) Road decals (ambientCG, CC0)

| ID | URL | Type | Maps | Res | Notes |
|---|---|---|---|---|---|
| ManholeCover001–011 | https://ambientcg.com/view?id=ManholeCover001 | Decal | Color, Disp, Normal, Rough, **Opacity**, AO, Metalness | 1K, 2K, 4K (checked on 001) | 11 variants. Pack 4 of them into one 1k atlas. |
| AsphaltDamage001 | https://ambientcg.com/view?id=AsphaltDamage001 | Decal | Color, Disp, Normal, Rough, **Opacity** | 1K–16K | Cracks and potholes |
| Road007 | (already shortlisted) | Material | | 1K | Has dashed centre line and patches |
| Road008A / Road008B | https://ambientcg.com/view?id=Road008A | Material | (1K-JPG confirmed) | 1K+ | Yellow stripe (A); cracked and striped (B) |
| Road009C, Road012A/B, Road013A | https://ambientcg.com/view?id=Road013A | Material | (1K-JPG confirmed) | 1K+ | Cracked, worn and patched asphalt variants for tiling variety |
| Asphalt033 | https://ambientcg.com/view?id=Asphalt033 | Material | (1K-JPG confirmed) | 1K+ | Urban granular asphalt |
| Road-markings atlas | none found as CC0 | | | | **Recommendation:** draw the lane lines, arrows, zebra crossings and stop lines yourself as a 1k atlas (SVG rasterised to PNG, or a canvas at runtime). It is trivial, crisp at any scale, and avoids licence questions. |

ambientCG's Decal type holds 127 assets; only the first page was inspected. More road-relevant decals may exist (for example oil stains or road patches) and are UNVERIFIED.

#### Top picks

- **Night city:** `street_lamp` and `cobblestone_street_night` (Poly Haven, CC0, 1k .hdr ≈1.8 MB). Add `vignaioli_night` (tagged rain) for wet nights and `blaubeuren_church_square` for snowy nights.
- **Rain kit:** for overcast skies, `quarry_cloudy` (stormy) or `urban_street_01` (urban overcast). For the road, Asphalt025B (wet) plus a procedural puddle mask. For the glass, the TextureCan "Rain Droplet Texture" (CC0, 1K, normal map) on the windscreen, and the ambientCG Leaking019A/013A droplet decals for side-glass streaks.
- **Road detail decals:** ambientCG ManholeCover001–011 and AsphaltDamage001 (1K, with opacity), with TireTracks001's normal reused for snow and mud ruts. Self-made markings atlas.

### B4 Audio

**Verdict: the earlier claim that no CC0 car audio exists is false.** Freesound's own licence filter (`license:"Creative Commons 0"`) gives, on 2026-11-28: 48 hits for "car engine loop", 83 for "engine rpm", 56 for "tire squeal", 162 for "gravel car driving", 74 for "rain car roof", 59 for "car indicator", 47 for "windshield wiper" and 1,307 for "city traffic ambience". No CC0 *studio-made multi-RPM crossfade set* was found. The most practical route is a single CC0 idle/steady loop, pitch-shifted and layered with a procedural (MIT) engine. All files are big WAV/FLAC sources, so re-encode them to mono Opus/OGG or AAC at 64–96 kbps (about 20–60 KB per loop) before shipping.

Legend: **V** = the sound page was fetched and shows "Creative Commons 0". **F** = the sound was listed in Freesound search results with the CC0 filter on, but its page wasn't opened (very likely CC0; re-check the page before you download it). **U** = unverified. Brand names in Freesound filenames (Peugeot, Honda…) are recording metadata, not logos, but don't show them in the UI. Freesound URLs have the form `https://freesound.org/people/<author>/sounds/<id>/`.

#### Engine
| Item | Author / source | Licence | Format / dur / size | URL | Notes |
|---|---|---|---|---|---|
| Peugeot 308 idle exterior loop (522225) | Nox_Sound, pack "Vehicles" 26339 | CC0 (V) | WAV 48k/24/mono, 27.7 s, 3.8 MB | https://freesound.org/people/Nox_Sound/sounds/522225/ | Marked as a loop. Clean, Rode NTG4+. **Base idle layer.** |
| Peugeot 308 idle interior loop (522223) | Nox_Sound | CC0 (F) | WAV | https://freesound.org/people/Nox_Sound/sounds/522223/ | Interior variant for the cockpit cam |
| Peugeot 308 acceleration from idle (522221) | Nox_Sound | CC0 (F) | WAV | https://freesound.org/people/Nox_Sound/sounds/522221/ | One-shot rev. Could be sliced into mid/high grains |
| car_idle_ext_loop (369054) | AndrewAlexander, pack "Car sounds (driving, stopping, reversing, etc)" | CC0 (V) | WAV 44.1k/16/stereo, 4.3 s, 754 KB | https://freesound.org/people/AndrewAlexander/sounds/369054/ | "Can be looped." Honda CR-V idle. Short, so very small once encoded |
| ~6500 rpm loop "21_6500_4062" (162522) | Chippy569, pack "The Dyno Sessions: 190E" | CC0 (F) | WAV, dur n/a | https://freesound.org/people/Chippy569/sounds/162522/ | Described as "Loopable clip… ~6500 RPM, zero load". **The pack (18 sounds) is the best lead for a real multi-RPM set (U: contents not checked).** |
| Sedan engine loop (748027) | Dmitry_mansurev64 | CC0 (F) | 19 s | https://freesound.org/people/Dmitry_mansurev64/sounds/748027/ | Loop |
| SFX_Car_Engine_Outside_RPMLow (401556) | GiocoSound | CC0 (F) | 9 s | https://freesound.org/people/GiocoSound/sounds/401556/ | "RPMLow" suggests the author has more RPM steps (U) |
| Car engine idle / idle 2 (349170, 349171) | Iridiuss | CC0 (F) | 9 s / 8 s | https://freesound.org/people/Iridiuss/sounds/349170/ | Idle alternatives |
| Racing car engine sound loops | domasx2, OpenGameArt | CC0 (from search snippet; page returned 403 → U) | several short loops | https://opengameart.org/content/racing-car-engine-sound-loops | Made for banditracer by pitch-editing a PD sample. A 2011 comment raised a licence question; the author says it was remade from a PD source. Arcade feel |
| Performance Cars sample pack | muted.io | "License: CC0" (V on landing page) | 68 WAV, 96k/24/stereo; size not stated | https://muted.io/performance-cars (download via ko-fi.com/s/b9f48b3cd4) | Field recordings: engines, turbos, revving. No loop/RPM info. Big files, so cut what you need |
| Car Engine Loop 96kHz 4s | OpenGameArt | **CC-BY 3.0 / GPL** → GPL is banned; take it under CC-BY only, with a CREDITS entry | 4 s | https://opengameart.org/content/car-engine-loop-96khz-4s | Avoid unless needed |

#### Tyres, surface, wind and road
| Item | Author | Licence | Format / dur / size | URL | Notes |
|---|---|---|---|---|---|
| tire-squeal (850041) | JeffPearson | CC0 (V) | MP3 64k mono, 34.5 s, 270 KB | https://freesound.org/people/JeffPearson/sounds/850041/ | Author calls it "low quality". Use as a fallback |
| Chrysler LHS tire squeal 01–04 (71736–71739) | audible-edge | CC0 (F) | WAV, 36–151 s | https://freesound.org/people/audible-edge/sounds/71736/ | Long takes; cut a sustained squeal loop out of them. **Best squeal source** |
| Volvo 740 handbrake turn 01/02 (76804, 76805) | audible-edge | CC0 (F) | FLAC | https://freesound.org/people/audible-edge/sounds/76805/ | Skid and drift material |
| screeching tyres (614627) | johnnydekk | CC0 (F) | 161 s | https://freesound.org/people/johnnydekk/sounds/614627/ | |
| Car_Drive_Gravel_01/02 (487827, 487828) | BenDrain | CC0 (F) | WAV 12 s / 10 s | https://freesound.org/people/BenDrain/sounds/487827/ | Gravel rolling layer |
| car tire on gravel rear (577504) | TRP | CC0 (F) | FLAC 14 s | https://freesound.org/people/TRP/sounds/577504/ | Close tyre-on-gravel, with little engine. Good for a loop |
| driving on gravel road (521272) | leo153 | CC0 (F) | 17 s | https://freesound.org/people/leo153/sounds/521272/ | |
| Wind strong loop (591664) | Nox_Sound, pack "Ambiances" 26791 | CC0 (F) | loop | https://freesound.org/people/Nox_Sound/sounds/591664/ | Use as a speed-scaled wind layer. For road noise, filtered noise (procedural) works too. **No dedicated CC0 "road noise" item searched (U)** |

#### Weather and ambience
| Item | Author | Licence | Format / dur / size | URL | Notes |
|---|---|---|---|---|---|
| Rain inside car, close to roof, loop (535870) | Nox_Sound, pack "Ambiances" | CC0 (V) | WAV 48k/24/stereo, 23 s, 6.3 MB | https://freesound.org/people/Nox_Sound/sounds/535870/ | **Loop, rain on roof (cockpit).** Siblings: 535869 (roof) and 535868 (window) |
| Hard Rain on Car Roof (344460) | eRobb4 | CC0 (F) | 19 s | https://freesound.org/people/eRobb4/sounds/344460/ | Heavy rain |
| Soft Rain with Fast Windshield Wipers (344462) | eRobb4 | CC0 (F) | 6 s | https://freesound.org/people/eRobb4/sounds/344462/ | Light rain plus wipers |
| rainoncarroof (40700) | Spandau | CC0 (F) | 20 s | https://freesound.org/people/Spandau/sounds/40700/ | |
| Forest birds + wind loop (570492) | Nox_Sound | CC0 (F) | loop | https://freesound.org/people/Nox_Sound/sounds/570492/ | **Countryside ambience** |
| Night crickets loop (637083) | Nox_Sound | CC0 (F) | loop | https://freesound.org/people/Nox_Sound/sounds/637083/ | Night variant |
| City traffic ambience (1,307 CC0 hits), e.g. 608158 "Street People Cars City… ST", 630586 "AMB CITY DAY MILD TRAFFIC" | szegvari / tferrino | CC0 (F) | 10 s / n/a | https://freesound.org/people/szegvari/sounds/608158/ | Pick a long, clean one. Check that no speech is intelligible. **Not auditioned (U)** |

#### Car foley
| Item | Author | Licence | Format / dur | URL | Notes |
|---|---|---|---|---|---|
| Peugeot 308 door close (522220) | Nox_Sound | CC0 (F) | WAV | https://freesound.org/people/Nox_Sound/sounds/522220/ | Same recordist as the idle, so the set sounds consistent |
| Peugeot Bipper door open/close (558146) | Nox_Sound | CC0 (F) | WAV | https://freesound.org/people/Nox_Sound/sounds/558146/ | Open and close in one file |
| Indicator On, Blink, Off (818296) | microman502 | CC0 (F) | 4 s | https://freesound.org/people/microman502/sounds/818296/ | Slice a single tick and loop it |
| Car Indicator (403934) / Indicator_Light (211079) | mastermind76 / thorltd | CC0 (F) | 5 s / 6 s | https://freesound.org/people/thorltd/sounds/211079/ | Alternatives |
| Car Horn (547667) | DuranBurrus | CC0 (F) | 12 s | https://freesound.org/people/DuranBurrus/sounds/547667/ | Generic horn. Avoid novelty horns (388276 "La cucaracha") |
| Beeping car horn from inside car (733553) | misperpodcast | CC0 (F) | 9 s | https://freesound.org/people/misperpodcast/sounds/733553/ | Interior perspective |
| Windscreen wipers (241369) | lyndseymel | CC0 (F) | 14 s | https://freesound.org/people/lyndseymel/sounds/241369/ | |
| auto int wipers… squeak (637171) | kyles | CC0 (F) | FLAC 4 s | https://freesound.org/people/kyles/sounds/637171/ | Interior wiper sweep |

#### Packs and libraries: licence flags
| Source | Licence (as found) | Use? |
|---|---|---|
| Kenney audio | CC0 (V). Kenney has **no car or engine audio pack**. "Sci-fi Sounds" (70 files, CC0) is tagged "engine" but contains spaceship sounds | UI/blips only |
| Sonniss GDC Game Audio Bundle | **Not CC0.** Royalty-free and commercial use, no attribution; you **may not redistribute or resell the raw sounds unchanged**; GDC 2024+ reportedly **forbids AI training**. Read the per-year License.pdf (terms vary by year). Source: secondary, the official page wasn't fetched | OK embedded in the game if processed; legally weaker than CC0. Keep it out of a public repo |
| Pixabay sounds | **Pixabay Content License, not CC0.** Free, no attribution; can't sell or redistribute unaltered as standalone files. Not refetched, from known terms (U) | Avoid; prefer CC0 |
| BBC Sound Effects | RemArc licence, **non-commercial** | **Excluded** |
| Antonio-R1/engine-sound-generator | **MIT** (GitHub sidebar plus LICENSE file; full text not read) | https://github.com/Antonio-R1/engine-sound-generator — procedural Web Audio engine (based on a 2015 physically informed paper). Three versions: plain WebAudio, AudioWorklet, and C++ → WASM. 56★. **0 KB of samples.** Has a GitHub Pages demo |
| DasEtwas/enginesound | Licence not checked (U) | Rust desktop GUI that renders synthetic engine WAV loops offline, so you could pre-render your own RPM set |
| redblobgames "WebAudio Motor" | Not checked (U) | https://www.redblobgames.com/x/2147-webaudio-motor/ — small procedural motor demo |

**Top picks**
- **Engine:** procedural MIT engine (Antonio-R1, AudioWorklet version) for the RPM-continuous core, layered with the **Nox_Sound 522225/522223 CC0 idle loops** (exterior and interior) pitch-shifted with RPM. Also check the **Chippy569 "Dyno Sessions: 190E" CC0 pack** (162522 ≈ 6500 rpm loop) for real high-RPM loops to crossfade.
- **Weather and ambience:** **Nox_Sound 535870** (CC0, rain-on-roof loop), 344460 (heavy rain), 570492 (birds and wind loop), 591664 (wind). One recordist with consistent quality; encode each to a mono ~64 kbps Opus loop.
- **Foley and tyres:** audible-edge 71736–71739 / 76804–76805 (CC0 squeal and handbrake, cut into loops), BenDrain 487827 / TRP 577504 (gravel), Nox_Sound 522220/558146 (doors), microman502 818296 (indicator), DuranBurrus 547667 (horn), lyndseymel 241369 (wipers). Before downloading, open each **F** page and confirm "Creative Commons 0".

### B5 Animated humanoids

Researched 2026-11-28 (web only, nothing downloaded). "UNVERIFIED" means the claim comes from memory or a secondary source and was not confirmed on the primary page.

**Finding about the current peds:** `sample/public/assets/peds/*.glb` (Quaternius, CC0) are 1.9k–2.8k tris with 31 bones, but each has **6–9 materials** and only the `Idle` and `Walk` clips. At 30 peds that is about 200 draw calls unless the materials are merged into 1 atlas per character, or the colours are baked into vertex colours and 1 material is shared. This matters more than which pack you pick.

| Name | Source | Licence (exact) | Format | Tris | Rig | idle / walk / run / sit / enter-car | Direct URL | Phone |
|---|---|---|---|---|---|---|---|---|
| Quaternius **Universal Animation Library** (UAL1) | quaternius.com / itch | **CC0 1.0** ("Free to use in personal, educational and commercial projects") | FBX, GLB, .blend | mannequin only (anim library) | "Universal humanoid rig", same naming as Quaternius modular outfits and base characters; itch says it works with "other common rigs such as Mixamo" | ✅ / ✅ / ✅ (jog, sprint) / ✅ ("sitting" listed) / ❌ none listed. UNVERIFIED from memory: clip names like `Sitting_Enter`, `Sitting_Idle_Loop`, `Sitting_Exit`, `Driving_Loop`, `Interact`. Check in the Open Animation Viewer. Free **Standard = 45 clips**; Pro ($6.99) or Source ($10.49) = 120+, still CC0. Root-motion and in-place variants. | https://quaternius.com/packs/universalanimationlibrary.html · https://quaternius.itch.io/universal-animation-library | ✅ |
| Quaternius **Universal Animation Library 2** (exists, Jan 2026) | quaternius.com / itch / OGA | **CC0** | FBX, GLB, .blend | — | Same universal rig | Focus: melee or armed combos, parkour, farming, fishing, zombie locomotion. Nothing for car, door, phone or talk is mentioned. Standard is free (about 70 % of 130+); Source is $14.99+. Mostly irrelevant here (and combat is off-brand). | https://quaternius.com/packs/universalanimationlibrary2.html | ⚠️ (little use) |
| Quaternius Ultimate Animated Character / modular characters (what we use now) | quaternius.com | CC0 | FBX, GLB | ~1.9–2.8k (measured locally) | 31-bone Quaternius rig (`Hips/Abdomen/Torso/UpperArm.L`…) | Our copies only have Idle and Walk. The full pack has more (run, wave, sit, UNVERIFIED). | quaternius.com | ✅ tris / ⚠️ 6–9 materials each |
| Kenney **Animated Characters 1/2/3** | kenney.nl | **CC0 1.0** | FBX + skins (UNVERIFIED) | very low (UNVERIFIED, ~1k) | Single blocky rig; Mixamo-style UNVERIFIED | idle/walk/run ✅ UNVERIFIED; sit, car ❌ | https://kenney.nl/assets/animated-characters-1 | ✅ but too toy-like for a "realistic" look |
| **Mixamo** (Adobe) | mixamo.com | Adobe terms: royalty-free use in commercial games and films. **Raw character or animation files may not be redistributed** standalone (FAQ returned 403, UNVERIFIED wording). A web game serves GLBs that anyone can fetch, which is a grey area, so **flag**. Needs an Adobe ID. | FBX/DAE | characters ~10–30k | Mixamo rig | ✅ / ✅ / ✅ / ✅ / **enter or exit car: a forum user says yes. "Entering Car" / "Exiting Car" UNVERIFIED on mixamo.com** | https://www.mixamo.com | ⚠️ licence flag; not CC0 |
| three.js `Soldier.glb`, `Xbot.glb`, `Michelle.glb` | three.js repo `examples/models/gltf` | Repo is MIT, but these are **Mixamo-derived** (X-Bot is a Mixamo avatar; Soldier and Michelle are Mixamo characters with Mixamo clips). No per-file licence found, so **flag: treat as Mixamo terms, don't ship.** | GLB | Xbot ~14k, Soldier ~ (UNVERIFIED) | Mixamo | idle, walk, run (Soldier/Xbot), dance (Michelle); no sit or car | github.com/mrdoob/three.js/tree/dev/examples/models/gltf | ❌ licence |
| Khronos **CesiumMan** | glTF-Sample-Assets | **CC BY 4.0, © 2017 Cesium** (plus a Cesium logo trademark notice) | glTF | ~5k (UNVERIFIED) | custom | walk only | https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CesiumMan | ⚠️ test asset, 1 clip |
| Khronos **RiggedFigure** | same | **CC BY 4.0, © 2017 Cesium** | glTF | tiny | custom | 1 test clip | …/Models/RiggedFigure | ❌ test only |
| Khronos **Fox** | same | CC0 (model, PixelMannen) + **CC BY 4.0** (rig/anim tomkranis; glTF conversion @AsoboStudio, @scurest) | glTF | ~576 | custom quadruped | Survey/Walk/Run | …/Models/Fox | n/a (animal) |
| **CMU Graphics Lab mocap** | mocap.cs.cmu.edu | (site cert failed, from memory, UNVERIFIED) "free for use in research projects. You may include this data in commercially-sold products, but you may not resell this data directly, even in converted form." No attribution is required (thanks requested). | BVH/ASF-AMC (Bandai/CMU BVH conversions) | — (motion only) | CMU skeleton, needs retarget | idle, walk, run, sit ✅; car: there are some "get in/out of car" style subjects, UNVERIFIED | http://mocap.cs.cmu.edu | ⚠️ raw mocap, needs cleanup and retarget |
| **MakeHuman / MPFB** exports | makehumancommunity.org | Since Sept 2020: base mesh, targets, proxies and bundled assets are **CC0**. FAQ: OK in closed-source games, modifiable, no attribution needed. Third-party community clothes or skins may carry other licences, so check each. | FBX/DAE/OBJ (glTF via Blender) | base ~13k quads; low-poly proxies plus "game engine" skeleton can reach ~3–5k (UNVERIFIED) | "Game engine" skeleton (UE-like), can retarget to Mixamo/UAL | no animations (body only) | https://static.makehumancommunity.org/about/license.html | ✅ realistic body source |
| **Bandai Namco Research Motion Dataset** | GitHub | **CC BY-NC-ND 4.0, so EXCLUDE** | BVH | — | — | — | github.com/BandaiNamcoResearchInc/Bandai-Namco-Research-Motiondataset | ❌ |
| Sketchfab **Nathan Animated 003 – Walking** (Renderpeople) | sketchfab (API-verified) | **CC Attribution** (CC-BY 4.0), user `renderpeople` | glTF download | **21,506** faces | Renderpeople rig | walk only (1 anim) | https://sketchfab.com/3d-models/nathan-animated-003-walking-3d-man-143a2b1ea5eb4385ae90a73657aca3bc | ⚠️ photoreal; needs decimation to ≤5k and texture down to 1k |
| Sketchfab **Low poly ordinary man in shirt and pants** (Agor_) | sketchfab (API-verified) | **CC Attribution** | glTF | **3,296** faces | UNVERIFIED (likely Mixamo) | **11 anims** (names UNVERIFIED) | https://sketchfab.com/3d-models/f658b9e1bb324f2ab1e9f00d7d6b4065 | ✅ likely; check clips |
| Sketchfab **Bearded man – Low poly animated** (Agor_) | sketchfab (API-verified) | **CC Attribution** | glTF | **3,480** faces | UNVERIFIED | **10 anims** | https://sketchfab.com/3d-models/5718a53d18a142f686b1d9f02a637773 | ✅ likely; check clips |
| Sketchfab Walk-japanese-man (endonoriko), character girl walk v03 (shahabahmed) | sketchfab (API-verified) | CC Attribution | glTF | 21,962 / 6,602 | ? | walk only | uids 76b94edd6770459b8ae144ba11135775 / cac9f7a161bd4729b1222cfcca9f2b46 | ⚠️ |
| Sketchfab "Male Basic Walk" (denysalmaral) | sketchfab | **"Free Standard"** (Sketchfab Standard licence, not CC) | — | 1,552 | — | walk | — | ❌ not CC, excluded |

Note: Sketchfab CC-BY needs an exact line in `sample/CREDITS.md`, e.g. `"Low poly ordinary man in shirt and pants" by Agor_ (https://sketchfab.com/3d-models/f658b9e1bb324f2ab1e9f00d7d6b4065), licensed CC BY 4.0, modified (decimated/atlased)`. A Sketchfab API search with `license=cc0` + animated + rigged returned **0** results, so there is effectively no CC0 realistic animated pedestrian on Sketchfab.

**No CC0 or CC-BY source found that ships a proper enter-car / exit-car / open-door clip.** Only Mixamo (licence flag, UNVERIFIED) and paid Unity or Unreal marketplace packs have them.

**Top picks**
- **UAL1 (CC0, buy Pro for $6.99, still CC0) as the single animation source for every ped and the player:** idle, walk, jog/sprint, sit enter/idle/exit, interact, and emotes such as wave or talk (names UNVERIFIED; confirm in the Open Animation Viewer before buying). Keep the current Quaternius bodies but **merge each body's 6–9 materials into 1 material** (vertex colours or a 256² palette atlas) so 30 peds stay at about 30 draw calls, or use 1–4 InstancedSkinnedMesh/baked-VAT crowds on Low.
- **Enter or exit car: compose it, don't look for a clip.** Use a sequence of (1) walk to a door marker, (2) UAL `Interact` (reach) while the car's **door node rotates on its hinge in code**, (3) UAL `Sitting_Enter` while lerping the root from the door into the seat pose, (4) close the door and cut to the chase cam. Exit runs the same steps reversed with `Sitting_Exit`. If that looks weak, hand-key a 1.5 s "duck into seat" clip on the UAL rig in Blender (our own work, CC0-clean). That takes about 1–2 h and is safer than Mixamo's "Entering Car" (redistribution flag).
- **Retargeting UAL onto a more realistic body is viable**, offline in Blender rather than at runtime. Make a body in **MakeHuman/MPFB (CC0)** with the "game engine" skeleton and a low-poly proxy (≤5k tris, 1 material, 1k texture), or decimate an Agor_ CC-BY man to the same budget. Then retarget the UAL clips (Blender retarget addon, or `SkeletonUtils.retargetClip` in three.js, though bone-axis differences make it fiddly). Export 1 GLB that holds all the clips plus N bodies on the same skeleton. Put it in the **High tier first** and keep the Quaternius bodies on Low, so the base never regresses.

## Still unverified
- B1: separate wheels confirmed only for Kenney and rgsdev. Most triangle counts outside Sketchfab aren't verified. Check the mesh hierarchy for wheels after download.
- B2: the licence on the Wikimedia Zeichen 310 (Ortstafel) file page. Whether Salah3D's CC BY road pack actually contains a guard rail. Source and triangle counts for the Summer Engine half-timbered GLBs.
- B3: the licence pages for cgbookcase and ShareTextures (both returned 404). The `quarry_cloudy` "storm" tag came from a search snippet. The decal pages weren't opened, and the snow and mud track textures aren't confirmed.
- B4: every **F** entry (open the page and confirm "Creative Commons 0" before downloading). Chippy569 *Dyno Sessions: 190E* (162522), named after a real car model, so **flag the name** and don't show it in the UI.
- B5: exact UAL clip names (check in Quaternius' animation viewer before buying Pro).
- Part A: the licence of Spector.js `mcp/` and the GeoLibra MCP licence.

## Sources
- [ahujasid/blender-mcp (mcp-for-blender)](https://github.com/ahujasid/blender-mcp), [PyPI blender-mcp](https://pypi.org/project/blender-mcp/)
- [ChromeDevTools/chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp), [tool reference](https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/tool-reference.md), [Chrome blog](https://developer.chrome.com/blog/chrome-devtools-mcp.md.txt)
- [DmitriyGolub/threejs-devtools-mcp](https://github.com/DmitriyGolub/threejs-devtools-mcp)
- [Spector.js MCP README](https://raw.githubusercontent.com/BabylonJS/Spector.js/master/mcp/README.md)
- [GeoLibra 3d-asset-processing-mcp](https://glama.ai/mcp/servers/@GeoLibra/3d-asset-processing-mcp), [basementstudio/mcp-three](https://lobehub.com/mcp/basementstudio-mcp-three)
- [Playwright MCP options](https://playwright.dev/mcp/configuration/options), [GitHub MCP server setup](https://docs.github.com/en/copilot/how-tos/provide-context/use-mcp-in-your-ide/set-up-the-github-mcp-server)
- [Aeven-AI mcp-nanobanana generate_pattern](https://glama.ai/mcp/servers/Aeven-AI/mcp-nanobanana/tools/generate_pattern)
