# Tools

Node scripts for checks and for building assets. Run them from the `game/` folder.
Test output goes to `test-results/`, which is not committed.

## Checks

| Script | What it does |
|---|---|
| `check-cars.mjs` | `npm run check:cars`: checks every car file in `public/cars/` against the schema. |
| `check-models.mjs` | `npm run check:models`: checks every car model against what the driving physics needs: wheel nodes FL, FR, RL, RR at the wheel centres, realistic wheel radius, size matching the car file, +Z forward. Prints wheelbase, track and wheel radius per model. |
| `perf.mjs` | `npm run perf`: phone budget. Drives a fixed route headless on desktop and on a 375×812 phone viewport with 4× CPU throttling, and fails if Low or Medium exceed 100 draw calls or 300k triangles. |
| `functest.mjs` | `node tools/functest.mjs <url>`: presses every control (keyboard, mouse, touch) and checks the physics cases, pass or fail. |
| `handling.mjs` | `node tools/handling.mjs "<url>?quality=low[&car=<id>][&esc=off]" [accel,brake,skidpad,junction,exit] [shotsDir]`: headless handling measurements in simulated time on open ground: 0–100 and top speed, braking 100–0, skidpad grip and understeer, the 90° junction and the power-on exit. Prints JSON, including the car's spec-sheet targets. |
| `load-profile.mjs` | `npm run load-profile` (after a build): time to first frame per quality tier on a simulated 4G connection. |
| `audit.mjs` | `node tools/audit.mjs <url>`: screenshots of the car from fixed angles and of every camera, for visual review. |
| `chrome.mjs` | Shared helper: finds the Chromium the checks use. |
| `shots.mjs` | `node tools/shots.mjs <url> <outdir> <prefix>`: screenshots along a scripted drive. |

The browser checks use Playwright's Chromium (`npx playwright install chromium`; set `PERF_CHROME` to use another Chrome) and never open a window.

## Asset builds

These turn downloaded source assets into the small files in `public/assets/`. You only need them
when you add or replace an asset. Put downloads in a temporary folder, never in the repo.

| Script | Builds |
|---|---|
| `build-car.mjs` | The test car (`car_hi.glb` and `car_lo.glb`) from the source model pack |
| `build-ped.mjs` | Pedestrian and character models |
| `build-prop.mjs` | Street props (simplified to a triangle budget) |
| `build-textures.mjs` | City texture atlases |
| `build-sky.mjs` | Sky background and sun direction from an HDR image |
| `build-luxury-car.mjs` | The luxury coupé (`car_luxury/`), scaled to `cars/luxury.json` |
| `build-fleet.mjs` | The rental fleet (`fleet/*.glb`) from the downloaded Sketchfab packs: one model per car file, scaled to its length, wheels as nodes FL/FR/RL/RR. `--only <id>` builds one vehicle (e.g. `--only hyper_gt`) |
| `build-livery.mjs` | The Sixt logo decals (`livery/sixt_white.webp`, `sixt_black.webp`) from a logo picture |
| `build-motorbike.mjs` | The motorbike on the lot (`fleet/motorbike.glb`, nodes Body, WheelF, WheelR) from the "Motor for seal" folder: `node tools/build-motorbike.mjs <folder>` |
| `build-logo-shape.mjs` | The outlines of the 3D Sixt sign on the lot (`livery/sixt_shape.json`) |
| `build-city-kit.mjs` | The city's buildings, street furniture and trees (`citykit/`) from the Downtown City Kit and basic trees folders: `node tools/build-city-kit.mjs <downtown_city_kit folder> <basic_trees folder>` |
