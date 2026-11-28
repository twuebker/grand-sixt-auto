# Notes for the base-game owner (from Map)

What the tile map (`game/src/world/tilemap/`, dev page `/map.html`) needs from code I don't own.
Nothing here is urgent for the default game: the grid city stays the default and nothing changed in it.

1. **Traffic on the generic road graph.** `traffic/traffic.ts` is tied to the grid city (`Node {i,j}`,
   `straightLeg`, `GRID`). The tile map provides a `RoadGraph` (see `CONTRACTS.md` §3): directed lanes with
   polylines, speed limits and junction nodes. My next step is simple traffic on that graph (kinematic,
   random turn at junctions, brake for what's ahead, spawn/despawn around the player). Proposal: I add it
   as a **new file** `traffic/graphTraffic.ts` with the same public shape as `Traffic`
   (`update(h, obstacles)`, `sync()`), without touching the existing files. OK with you, or would you rather
   it lives in `world/tilemap/`?
2. **A `?map=tiles` branch in `main.ts`.** One `if` at the top of `main()`: build `buildTileMap(world, assets)`
   instead of `buildCity`, spawn the player and car from `map.spawnPoints`, call `map.update(camera, focus)`
   per frame. Without the flag nothing changes. I'll open that as a small PR for you to review once traffic runs.
3. **Pedestrians** are tied to `allBlocks()` too. The tile map can export sidewalk paths in the same way as
   the road graph when we get there.
4. **Nice to have: `Vehicle.placeAt(pos, yaw)`.** `/map.html` teleports the car by setting
   `car.body` translation, rotation and velocities directly; a method on `Vehicle` would be cleaner.
5. **`tools/perf.mjs` fps on macOS:** it launches Chrome with `--use-angle=gl`, which renders in software
   headless on a Mac (3–8 fps). `--use-angle=metal` on darwin gives real numbers (60 fps). Draw calls and
   triangles are correct either way. `tools/map-check.mjs` already switches by platform.
