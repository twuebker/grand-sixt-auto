# Credits

## Art assets (`public/assets/`)

| Asset | Source | Author | Licence | Changes |
|---|---|---|---|---|
| `car/car_hi.glb`, `car/car_lo.glb` | [Generic passenger car pack](https://sketchfab.com/3d-models/generic-passenger-car-pack-20f9af9b8a404d5cb022ac6fe87f21f5) (Sedan), Sketchfab | Comrade1280 | **CC-BY 4.0** | only the Sedan kept; maker mark on one tail-lamp lens painted out; paint texture turned into a recolourable mask, generated roughness/metal map, cabin faces split into a dark interior material, lamps split front/rear; recentred, wheels as separate nodes; lo decimated; meshopt + WebP (≤ 1k). Built by `tools/build-car.mjs` |
| `tex/asphalt_*` | ambientCG Asphalt025C | ambientCG | CC0 | resized, ORM packed, WebP |
| `tex/sidewalk_*` | ambientCG Concrete034 + slab joints | ambientCG | CC0 | resized, ORM packed, joints added, WebP |
| `tex/facade_*` | ambientCG Facade006, Facade001, Bricks101, PaintedPlaster017 | ambientCG | CC0 | 2×2 atlas, windows added, WebP |
| `sky/sky_*.jpg`, `sky/sky.json` | Poly Haven `kloofendal_48d_partly_cloudy_puresky` | Poly Haven | CC0 | baked to LDR, sun direction and colours extracted |
| `peds/*.glb` | Quaternius Animated Men / Women (via poly.pizza) | Quaternius | CC0 | only the Walk and Idle clips kept; at runtime the parts are merged into one mesh, clothing is recoloured, and a Run cycle is derived from Walk |
| `props/bench.glb`, `trash_can.glb`, `hydrant.glb` | Poly Haven painted_wooden_bench, metal_trash_can, fire_hydrant | Poly Haven | CC0 | decimated |

Car attribution, as required by CC-BY 4.0 (credit line exactly as the licence asks):

This work is based on "Generic passenger car pack" (https://sketchfab.com/3d-models/generic-passenger-car-pack-20f9af9b8a404d5cb022ac6fe87f21f5) by Comrade1280 (https://sketchfab.com/comrade1280) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)

Modified as listed above. No manufacturer logos or badges are shown. (The earlier Khronos CarConcept model is no longer shipped.)

Everything else (buildings, roads, trees, street lights, cones, the on-foot figure) is generated in code.

## Libraries

[three.js](https://threejs.org) (MIT), [Rapier](https://rapier.rs) `@dimforge/rapier3d-compat` (Apache-2.0), [postprocessing](https://github.com/pmndrs/postprocessing) (Zlib), [n8ao](https://github.com/N8python/n8ao) (CC0), [Vite](https://vite.dev) (MIT).

Design ideas (no code) from Sketchbook (swift502) for car entry and the chase cam, and from the three.js example `physics_rapier_vehicle_controller`.
Behaviour ideas (no code, no assets) for the player and pedestrians from Delt06/gta-like-public (a Unity project with no licence: nothing copied).
