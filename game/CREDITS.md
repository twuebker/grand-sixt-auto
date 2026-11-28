# Credits

## Art assets (`public/assets/`)

| Asset | Source | Author | Licence | Changes |
|---|---|---|---|---|
| `car/car_hi.glb`, `car/car_lo.glb` | [Generic passenger car pack](https://sketchfab.com/3d-models/generic-passenger-car-pack-20f9af9b8a404d5cb022ac6fe87f21f5) (Sedan), Sketchfab | Comrade1280 | **CC-BY 4.0** | only the Sedan kept; maker mark on one tail-lamp lens painted out; paint texture turned into a recolourable mask, generated roughness/metal map, cabin faces split into a dark interior material, lamps split front/rear; recentred, wheels as separate nodes; lo decimated; meshopt + WebP (≤ 1k). Built by `tools/build-car.mjs` |
| `car_luxury/car_hi.glb`, `car_luxury/car_lo.glb` | [Luxury concept car](https://sketchfab.com/3d-models/luxury-concept-car-0fb25698ba834ffa833c1049c50b7c24), Sketchfab | LagzDesign | **CC-BY 4.0** | scaled to the length in `cars/luxury.json`, recentred, materials renamed, rim and tyre joined per wheel node (FL, FR, RL, RR), tyres decimated, lo without rims; meshopt. No maker badges in the source. Built by `tools/build-luxury-car.mjs`. The display copy `fleet/concept_black.glb` is built from the same source by `tools/build-fleet.mjs` |
| `fleet/box_truck.glb`, `fleet/panel_van.glb` | [Low Poly Vehicle Mini Pack 7](https://sketchfab.com/3d-models/low-poly-vehicle-mini-pack-7-c8fce59e51874a4182dc20a66cbc6c74), Sketchfab | Vladek | **CC-BY 4.0** | two vehicles of the pack kept; scaled to their car file, recentred, wheels as separate nodes; meshopt + WebP (≤ 1k). Built by `tools/build-fleet.mjs` |
| `fleet/gt_white.glb`, `fleet/pickup_steel.glb`, `fleet/suv_blue.glb`, `fleet/sports_orange.glb` | [LowPoly Car Pack (Free)](https://sketchfab.com/3d-models/lowpoly-car-pack-free-f431bdea263d4481b52336a68ebd7671), Sketchfab | ehabjundi5 | **CC-BY 4.0** | the pack split into its four cars; colours baked into vertex colours; scaled to their car files, recentred, wheels as separate nodes; meshopt. Built by `tools/build-fleet.mjs` |
| `fleet/supercar_red.glb` | [Low Poly Car - De Tomaso P72 2020](https://sketchfab.com/3d-models/low-poly-car-de-tomaso-p72-2020-ab85c302e652492196b600ee1eb7106a), Sketchfab | ROH3D | **CC-BY 4.0** | scaled to its car file, recentred, wheels split out of the body mesh as separate nodes; texture 4k → 1k WebP; meshopt. No maker badge in the texture. Built by `tools/build-fleet.mjs` |
| `fleet/hyper_gt.glb`, `fleet/hyper_gt_lo.glb` | [Lykan Hypersport free low poly](https://sketchfab.com/3d-models/lykan-hypersport-free-low-poly-89a829dbdc4e4240803e368c26b91ddf), Sketchfab | Eyasu Biyaylgn | **CC-BY 4.0** | only the car kept (the showroom stand, ground plane and name lettering dropped); the maker's badges and lettering removed (bonnet, rear, wing, sides, steering wheel, brake calipers) and painted out of the interior texture; turned to +Z, scaled to `cars/hyper-gt.json`, wheels as separate nodes (the front ones straightened: modelled steered); decimated to 27k / 11k triangles; meshopt + WebP. In the game it is the generic "Hyper GT". Built by `tools/build-fleet.mjs --only hyper_gt` |
| `fleet/pickup_green.glb` | [VEHICLE - GMC Syclone](https://sketchfab.com/3d-models/vehicle-gmc-syclone-12813b7007604b69ab12d2fbce0b4eba), Sketchfab | Thcyrax | **CC-BY 4.0** | scaled to its car file, recentred, wheels as separate nodes; meshopt. The texture is a plain colour palette (no badges). Built by `tools/build-fleet.mjs` |
| `fleet/motorbike.glb` | "Motor for seal" (glTF), supplied by the team | unknown (not stated in the download) | **unknown: check the source's licence before any public release** | the front fairing repainted deep red; colours baked into vertex colours; turned to +Z, scaled to `cars/motorbike.json`, ground at y = 0; wheels as nodes WheelF / WheelR; meshopt. Built by `tools/build-motorbike.mjs` |
| `livery/sixt_white.webp`, `livery/sixt_black.webp`, `livery/sixt_shape.json` | Sixt logo (white or black letters, orange arc), supplied by the team | Sixt SE | trademark of Sixt SE, used for this Sixt hackathon demo | background made transparent, cropped, upscaled (`tools/build-livery.mjs`); traced into outlines for the 3D sign (`tools/build-logo-shape.mjs`) |
| `tex/asphalt_*` | ambientCG Asphalt025C | ambientCG | CC0 | resized, ORM packed, WebP |
| `tex/sidewalk_*` | ambientCG Concrete034 + slab joints | ambientCG | CC0 | resized, ORM packed, joints added, WebP |
| `tex/facade_*` | ambientCG Facade006, Facade001, Bricks101, PaintedPlaster017 | ambientCG | CC0 | 2×2 atlas, windows added, WebP |
| `sky/sky_*.jpg`, `sky/sky.json` | Poly Haven `kloofendal_48d_partly_cloudy_puresky` | Poly Haven | CC0 | baked to LDR, sun direction and colours extracted |
| `peds/*.glb` | Quaternius Animated Men / Women (via poly.pizza) | Quaternius | CC0 | only the Walk and Idle clips kept |
| `characters/*.glb` | [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox) avatars: Male_Adult_04, 08, 12, 13, 17; Female_Adult_05, 08, 12, 14; Business_Male_02, Business_Female_01, Construction_Male_07. Animations: m/f_idle_neutral_01, m/f_idle_look_around_01, m/f_walk_neutral_01, m/f_run_neutral_01 | Microsoft | **MIT** (licence text below) | converted to GLB, textures resized (1024 / 512 px), decimated low-poly variant, root motion removed from walk/run; built by `tools/convert_characters.py` |
| `props/bench.glb`, `trash_can.glb`, `hydrant.glb` | Poly Haven painted_wooden_bench, metal_trash_can, fire_hydrant | Poly Haven | CC0 | decimated |
| `citykit/kit.glb`, `citykit/layers_512.webp`, `citykit/layers_1024.webp` | Downtown City Kit: 9 buildings, street light, traffic light, tree, bench, bin, hydrant, bus stop, parking meter and signs | Greanapple Games ("Assets by Greanapple Games"); its PBR textures (red_brick_03, yellow_brick, white_sandstone_blocks_02, concrete_wall_008, concrete_floor_02, metal_plate, fine_grained_wood, bark_brown_02) from Poly Haven | **Royalty-free kit licence**: use and modify in games, but the asset files themselves (modified or not) may **not** be resold, redistributed or sublicensed as assets, or put in asset packs, templates or AI training sets. Keep this repository private, or leave `public/assets/citykit/` out of any public copy. Poly Haven textures: CC0 | collision primitives dropped; each model's parts merged into one mesh with per-vertex colour, texture layer and roughness/metal; textures stacked into one strip (512 / 1024 px) plus four wall layers with painted windows for far-away buildings and four tower facades drawn by the tool; traffic light turned to face +Z with its lamps marked; meshopt. Built by `tools/build-city-kit.mjs` |
| `citykit/kit.glb` (`tree_basic_1` … `10`), bark and leaves layers in `citykit/layers_*.webp` | "Basic trees" pack (Tree1–Tree10), free download | YooGameArt (yoogameart.com) | free asset; the pack's README states no licence terms: **check the download page before any public release** | scaled to metres, trunk at the origin, bark texture transform baked into the UVs, leaves made two-sided; merged into the city kit by `tools/build-city-kit.mjs` |

Car attribution, as required by CC-BY 4.0 (credit line exactly as the licence asks):

This work is based on "Generic passenger car pack" (https://sketchfab.com/3d-models/generic-passenger-car-pack-20f9af9b8a404d5cb022ac6fe87f21f5) by Comrade1280 (https://sketchfab.com/comrade1280) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)

This work is based on "Lykan Hypersport free low poly" (https://sketchfab.com/3d-models/lykan-hypersport-free-low-poly-89a829dbdc4e4240803e368c26b91ddf) by Eyasu Biyaylgn (https://sketchfab.com/matikassa2) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)

This work is based on "Luxury concept car" (https://sketchfab.com/3d-models/luxury-concept-car-0fb25698ba834ffa833c1049c50b7c24) by LagzDesign (https://sketchfab.com/LagzDesign) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)

This work is based on "Low Poly Vehicle Mini Pack 7" (https://sketchfab.com/3d-models/low-poly-vehicle-mini-pack-7-c8fce59e51874a4182dc20a66cbc6c74) by Vladek (https://sketchfab.com/vladek27) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)

This work is based on "LowPoly Car Pack (Free)" (https://sketchfab.com/3d-models/lowpoly-car-pack-free-f431bdea263d4481b52336a68ebd7671) by ehabjundi5 (https://sketchfab.com/ehabjundi5) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)

This work is based on "Low Poly Car - De Tomaso P72 2020" (https://sketchfab.com/3d-models/low-poly-car-de-tomaso-p72-2020-ab85c302e652492196b600ee1eb7106a) by ROH3D (https://sketchfab.com/roh3d) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)

This work is based on "VEHICLE - GMC Syclone" (https://sketchfab.com/3d-models/vehicle-gmc-syclone-12813b7007604b69ab12d2fbce0b4eba) by Thcyrax (https://sketchfab.com/thcyrax) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)

Modified as listed above. No manufacturer logos or badges are shown. (The earlier Khronos CarConcept model is no longer shipped.)

Rocketbox licence (required by MIT, applies to `characters/*.glb`):

```
MIT License

Copyright (c) 2020 Microsoft

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

Everything else (buildings, roads, trees, street lights, cones, the on-foot figure) is generated in code.

The titles in these credit lines are the authors' own and are kept as the licence asks; the game shows only generic
names and no manufacturer logos or badges.

Everything else (buildings, roads, trees, street lights, cones, the on-foot figure, the Sixt lot and its 3D sign) is generated in code.

## Libraries

[three.js](https://threejs.org) (MIT), [Rapier](https://rapier.rs) `@dimforge/rapier3d-compat` (Apache-2.0), [postprocessing](https://github.com/pmndrs/postprocessing) (Zlib), [n8ao](https://github.com/N8python/n8ao) (CC0), [Vite](https://vite.dev) (MIT).

Design ideas (no code) from Sketchbook (swift502) for car entry and the chase cam, and from the three.js example `physics_rapier_vehicle_controller`.
