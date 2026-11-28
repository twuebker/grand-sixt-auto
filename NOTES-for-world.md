# Notes for the map owner (from Characters)

What the pedestrians need from the map. Nothing here blocks the default game: the grid city keeps
working with block loops (`people/walkNetwork.ts` → `gridCityWalkNetwork()`).

1. **Sidewalk paths in `WorldMap`.** Pedestrians walk a `WalkNetwork`: polylines down the middle of
   each sidewalk, open or closed, plus where they may cross. For the tile map, `/characters.html?map=tiles`
   derives these today (`roadGraphWalkNetwork()`). It offsets each `road` lane to its right until `groundAt`
   rises onto the kerb, then links path ends that are close (round a corner) or straight across a junction
   (a crossing). That works, but it guesses. Proposal, additive to CONTRACTS.md §3:
   ```ts
   interface WorldMap {
     // …
     walkPaths?: { points: THREE.Vector3[]; loop: boolean }[];  // sidewalk centre lines, y = surface height
     crossings?: { a: THREE.Vector3; b: THREE.Vector3 }[];       // zebra crossings, kerb to kerb
   }
   ```
   You already know where sidewalks, lot driveways and zebra crossings are (`tileSidewalks`,
   `RoadTiles.isSidewalk`, `tileMarkings`), so exporting them is cheap and exact. When `walkPaths` exists,
   I'll use it and drop the derivation.
2. **Plazas and the Sixt lot.** Pedestrians stay on sidewalk paths. If the showroom lot should have
   people (staff, customers looking at cars), a few `walkPaths` loops inside it are enough.
3. **`groundAt` is used per pedestrian per frame** (only while one is off its path: dodging, crossing,
   getting up). It's fast today; please keep it O(1).
