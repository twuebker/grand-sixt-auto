# Credits

## Art assets (`public/assets/`)

| Asset | Source | Author | Licence | Changes |
|---|---|---|---|---|
| `car/car_hi.glb`, `car/car_lo.glb` | [Generic passenger car pack](https://sketchfab.com/3d-models/generic-passenger-car-pack-20f9af9b8a404d5cb022ac6fe87f21f5) (Sedan), Sketchfab | Comrade1280 | **CC-BY 4.0** | only the Sedan kept; maker mark on one tail-lamp lens painted out; paint texture turned into a recolourable mask, generated roughness/metal map, cabin faces split into a dark interior material, lamps split front/rear; recentred, wheels as separate nodes; lo decimated; meshopt + WebP (≤ 1k). Built by `tools/build-car.mjs` |
| `car_luxury/car_hi.glb`, `car_luxury/car_lo.glb` | [Luxury concept car](https://sketchfab.com/3d-models/luxury-concept-car-0fb25698ba834ffa833c1049c50b7c24), Sketchfab | LagzDesign | **CC-BY 4.0** | scaled to metres, recentred, materials renamed, rim and tyre joined per wheel node, tyres decimated, lo without rims; meshopt. No maker badges in the source. Built by `tools/build-luxury-car.mjs`; used with `?car=luxury` |
| `livery/sixt_white.webp` | Sixt logo (white letters, orange arc), supplied by the team | Sixt SE | trademark of Sixt SE, used for this Sixt hackathon demo | background made transparent, cropped, upscaled. Built by `tools/build-livery.mjs` |
| `tex/asphalt_*` | ambientCG Asphalt025C | ambientCG | CC0 | resized, ORM packed, WebP |
| `tex/sidewalk_*` | ambientCG Concrete034 + slab joints | ambientCG | CC0 | resized, ORM packed, joints added, WebP |
| `tex/facade_*` | ambientCG Facade006, Facade001, Bricks101, PaintedPlaster017 | ambientCG | CC0 | 2×2 atlas, windows added, WebP |
| `sky/sky_*.jpg`, `sky/sky.json` | Poly Haven `kloofendal_48d_partly_cloudy_puresky` | Poly Haven | CC0 | baked to LDR, sun direction and colours extracted |
| `peds/*.glb` | Quaternius Animated Men / Women (via poly.pizza) | Quaternius | CC0 | only the Walk and Idle clips kept |
| `props/bench.glb`, `trash_can.glb`, `hydrant.glb` | Poly Haven painted_wooden_bench, metal_trash_can, fire_hydrant | Poly Haven | CC0 | decimated |

Car attribution, as required by CC-BY 4.0 (credit line exactly as the licence asks):

This work is based on "Generic passenger car pack" (https://sketchfab.com/3d-models/generic-passenger-car-pack-20f9af9b8a404d5cb022ac6fe87f21f5) by Comrade1280 (https://sketchfab.com/comrade1280) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)

This work is based on "Luxury concept car" (https://sketchfab.com/3d-models/luxury-concept-car-0fb25698ba834ffa833c1049c50b7c24) by LagzDesign (https://sketchfab.com/LagzDesign) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)

Modified as listed above. No manufacturer logos or badges are shown. (The earlier Khronos CarConcept model is no longer shipped.)

Everything else (buildings, roads, trees, street lights, cones, the on-foot figure) is generated in code.

## Libraries

[three.js](https://threejs.org) (MIT), [Rapier](https://rapier.rs) `@dimforge/rapier3d-compat` (Apache-2.0), [postprocessing](https://github.com/pmndrs/postprocessing) (Zlib), [n8ao](https://github.com/N8python/n8ao) (CC0), [Vite](https://vite.dev) (MIT).

Design ideas (no code) from Sketchbook (swift502) for car entry and the chase cam, and from the three.js example `physics_rapier_vehicle_controller`.
