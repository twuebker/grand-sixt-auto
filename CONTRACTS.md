# Contracts between the parts

The parts of the game talk to each other only through the interfaces below, so each owner can change
their code without breaking the others. If you need to change one, say so in your pull request and
ask the owner of the other side to review it.

Status: **draft** (2026-11-28). Sections 1 and 2 describe code that already exists. Sections 3 and 4 are
new and get built behind flags first.

## 1. Car data (owner: Cars) — exists

One rentable car = one file `game/public/cars/<id>.json`, validated by `car.schema.json`
(`npm run check:cars`). See `game/public/cars/README.md`. Read the files; don't restructure them.

| Field | Meaning |
|---|---|
| `id`, `name`, `class`, `category`, `acriss`, `paints[]` | identity and look |
| `specs` | real-world data: `massKg`, `powerKw`, `torqueNm`, `drivetrain`, `gearbox`, `gears`, `topSpeedKmh`, `zeroTo100s`, dimensions, `aids` |
| `product` | what the customer sees: `seats`, `doors`, `luggageL`, `fuel`, `licence`, `pricePerDayEur`, `blurb` |
| `tuning` | optional physics overrides |

The game turns a car file into a `CarSpec` (`game/src/car/carSpec.ts`), which drives the physics
(`Vehicle`). The driving feel comes from `specs`, so a new car is a new JSON file, not new code.

Differences from the original brief: there is no single `cars.json`, and there is no `modelUrl` per car
yet (every car uses the shared test-car model in `CarSpec.models`). Flags such as `isConvertible` / `isEV`
are derived from `category`, `class` and `product.fuel`.

## 2. Input, camera, vehicle (owner: Base game) — exists

Reusable as-is by any page:
- `Input` (`input/input.ts`): keyboard, mouse and touch (on-screen controls appear on touch devices).
  Read `input.state` once per frame, call `input.endFrame()` at the end.
- `Vehicle` (`car/vehicle.ts`): `new Vehicle(scene, world, pos, yaw, visual, spec?)`.
  **Yaw convention everywhere: `yaw = atan2(dirX, dirZ)`, so 0 faces +Z and π/2 faces +X.**
- `FollowCamera` (`camera/followCamera.ts`): chase, far chase, cockpit and hood cams.

## 3. The world map (owner: Map) — new, `game/src/world/tilemap/`

A map is built once at boot from a 2D tile layout (`world/tilemap/layout.ts`, an ASCII grid) and
returns a `WorldMap`. The road graph is generated from the same layout, so traffic can't get out of
sync with what you see.

```ts
interface Pose { position: THREE.Vector3; yaw: number }   // yaw as in section 2

interface WorldMap {
  root: THREE.Group;                      // everything visible (add it to the scene)
  colliders: RAPIER.Collider[];           // static colliders, already created in the Rapier world you passed in:
                                          // boxes for buildings, a triangle mesh for kerbs and sidewalks, cylinders for poles
  roadGraph: RoadGraph;                   // for traffic AI
  spawnPoints: {
    showroom: Pose;                       // where the player stands in the Sixt lot at the start
    playerCar: Pose;                      // the car at the lot exit, facing the road
    lotCars: Pose[];                      // parking stalls in the lot, for the showroom row of cars
  };
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  groundAt(x: number, z: number): number; // surface height (0 on roads, kerb height on sidewalks)
  update(camera: THREE.Camera, focus: THREE.Vector3): void; // call once per frame (per-instance culling)
}

interface RoadGraph {
  nodes: RoadNode[];
  lanes: RoadLane[];                      // directed, right-hand traffic
  node(id: string): RoadNode;
  outgoing(nodeId: string): RoadLane[];   // lanes that start at this node
}
interface RoadNode { id: string; position: THREE.Vector3; junction: boolean }
interface RoadLane {
  id: string;
  from: string; to: string;               // node ids
  speedLimit: number;                     // m/s
  points: THREE.Vector3[];                // centre line of the lane, y = 0, in driving order
  length: number;                         // metres
  kind: 'road' | 'straight' | 'left' | 'right' | 'uturn'; // 'road' = between junctions, others = a movement through a junction
}
```

A car following the graph drives `lane.points` to `lane.to`, then picks one of `outgoing(lane.to)`.
Lanes inside a junction start at the stop line of the incoming road.

How it's turned on: the existing grid city (`world/city.ts`) stays the default. The tile map runs on the
dev page `/map.html` and, once traffic runs on it, in the game behind `?map=tiles`.

## 4. Game flow (owner: Base game wires it in `main.ts`; Product and AI listen) — new

A small state machine with typed events. Modules don't call each other; they emit and listen.

```ts
type GameState = 'showroom' | 'driving' | 'crashOffer' | 'booking';

interface GameEvents {
  carSelected: { carId: string };                 // showroom: player picked "Drive"
  crash:       { carId: string; speed: number };  // driving: impact above a threshold (m/s)
  offerClosed: { accepted: boolean };             // crashOffer: insurance offer answered
  bookingDone: { carId: string };                 // booking finished
  playerEnteredCar: { carId: string };            // seated after walking to the door (any state)
  playerExitedCar:  { carId: string };            // stepped out next to the car
}
// showroom --carSelected--> driving --crash--> crashOffer --offerClosed--> driving
// driving --(end of drive / "Book")--> booking
```

Implemented in `game/src/core/events.ts` (`events.on(name, fn)` / `events.emit(name, payload)`). `crash` also
carries `what?: 'pedestrian' | 'world'`; bumping a pedestrian fires it (they stumble, fall and get back up,
nobody gets hurt).

## 5. Player and pedestrians (owner: Base game) — new

Reusable by the showroom and any other page:
```ts
import { createPlayer } from 'player/player';
const player = createPlayer({ scene, world, spawn: pose, model? });  // model: a GLTF from loadPedestrianModels()
player.update(dt, input.state, cam.viewYaw);   // per physics substep (Rapier character controller)
player.sync(dt);                               // after the physics step
player.enterVehicle(vehicle, () => { /* seated: hand control to the car */ });
player.exitVehicle(vehicle): Pose;             // first free spot: driver door, passenger door, behind, front
player.state: 'foot' | 'entering' | 'inCar' | 'exiting'
```
Pedestrians walk a `WalkNetwork` (`people/walkNetwork.ts`): sidewalk polylines plus links. The grid city
and any `RoadGraph` + `groundAt` have builders; a map can also hand over its own paths (see
NOTES-for-world.md). `new Pedestrians(scene, network, { count?, crossings? })`, `setModels(gltfs)`,
`update(dt, focus, camera, hitters, playerOnFoot)`, `obstacles(out)` for traffic, `scare(pos, radius)` for a honk.

The AI chat goes through `game/src/advisor/` and a server-side proxy. **No API key in client code.**
