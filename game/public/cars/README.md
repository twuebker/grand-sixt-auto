# Cars

One JSON file per rentable car. This folder is the single source of truth for the car lineup:
the game, the car selection and the AI advisor all read these files.

## Add or change a car

1. Copy the file closest to your car (e.g. `compact.json`) to `<id>.json`. The `id` inside must match the file name.
2. Fill in real numbers from a spec sheet. Your editor (VS Code) explains every field and
   underlines mistakes, because each file points at `car.schema.json`.
3. Run the check:
   ```bash
   cd game
   npm run check:cars
   ```
4. Open a pull request. CI runs the same check.

Use generic names (`Premium sedan`), never real brand or model names, and no manufacturer logos.

## The three parts of a car file

| Part | Who reads it | What goes in |
|---|---|---|
| `specs` | The game (driving physics) | Real-world numbers: weight, power, torque, driven wheels, gearbox, top speed, 0–100, tyre width, size, wheelbase, track, tyre size, driver aids |
| `product` | Car selection and AI advisor | Seats, doors, boot, fuel, range, cargo, licence, demo price, a short description |
| `model` | The game (3D) | The detailed and the simple 3D model in `public/assets/`. Leave it out until a model exists: the game then shows the default sedan |

`tuning` is for physics experts only and normally stays empty `{}`. The game derives the driving
feel from `specs`: for example, a light car with lots of power and rear-wheel drive will
step out at the back if you push it.

## Wheels and size

Three optional fields in `specs` give the wheel geometry. The game places the wheels and sizes the car from
them; `npm run check:cars` prints what it derives for every car.

| Field | What | Example |
|---|---|---|
| `wheelbaseMm` | Front axle to rear axle, whole millimetres | `2615` |
| `trackMm` | Left to right tyre centre; the average of the front and rear track | `1400` |
| `tyreSize` | As on the tyre sidewall: `width/profile Rrim`, vans may add `C` (commercial) | `"205/55 R16"`, `"215/65 R16C"` |

The tyre width in `tyreSize` must equal `tyreWidthMm`. The wheel radius in mm is

    radius = rim × 25.4 / 2 + width × profile / 100

Example: the sedan has `"205/50 R16"`: 16 × 25.4 / 2 + 205 × 50 / 100 = 203.2 + 102.5 = **305.7 mm**.
Its 3D model's wheels measure 305 mm; the 0.7 mm difference is accepted. The default game keeps using the
model's measured numbers, so the sedan drives the same with or without `?car=sedan`.

When a field is missing, check-cars warns (no error) and the game uses a rule of thumb: wheelbase 0.6 × length,
track 0.86 × width, and a 55 profile tyre of `tyreWidthMm` on a typical rim (15″ below 195 mm, 16″ below 225,
17″ below 245, otherwise 18″).

### 3D models: where the wheels go

A car's own model must put its wheels at exactly these numbers, so that what you see is what drives:

- Four wheel nodes named `FL`, `FR`, `RL`, `RR` (front left, front right, rear left, rear right).
- Each node's pivot (origin) is the wheel centre, and the axle is the node's local X axis.
- Model frame: metres, +Y up, **+Z forward** (the car's nose points to +Z), +X to the car's left, origin on
  the ground midway between the axles.
- So `|FL.z − RL.z|` = `wheelbaseMm` / 1000, `|FL.x − FR.x|` = `trackMm` / 1000, and each wheel centre sits
  one radius (from `tyreSize`) above the ground.

Until a car has its own model, the game stretches the sedan model to the car's length, width and height
and places its wheels at these numbers.

### Lamps

A model whose lamps are painted into its colours (the low-poly fleet) says where they are in `model.lamps`, and
the game lights them up while you drive: head lamps (`L` switches them), a dim tail glow, brighter brake lights.
Same model frame as above:

```json
"lamps": {
  "front": [{ "x": 0.63, "y": 0.69, "w": 0.2, "h": 0.12 }],
  "rear":  [{ "x": 0.69, "y": 0.815, "w": 0.19, "h": 0.19, "round": true }]
}
```

- `x`: the lamp centre's distance from the centre line; the lamp is mirrored to the other side. `x: 0` is one
  lamp across the middle (a light bar), with `w` its full width.
- `y`: height of the lamp centre above the ground; `w` × `h`: the size of the lit face; `round`: a round lamp.
- The game finds the body surface itself (looking at the lamp from in front, or from behind), so there is no z.

Models with their own `Headlight` and `Brakelight` materials (the sedan, the luxury car) need no `lamps`.

## Lineup

| File | Class | Example of |
|---|---|---|
| `economy.json` | Economy | Small city car |
| `compact.json` | Compact | Compact hatchback |
| `sedan.json` | Mid-size | Today's test car (has a 3D model) |
| `estate.json` | Estate | Family estate |
| `suv.json` | SUV | Mid-size SUV, all-wheel drive |
| `electric.json` | SUV, electric | Electric SUV |
| `premium.json` | Premium | Rear-wheel-drive premium sedan |
| `luxury.json` | Luxury | Large luxury saloon |
| `sports.json` | Sports | Sports coupé |
| `convertible.json` | Convertible | Four-seat convertible |
| `minibus.json` | Van | 9-seat minibus |
| `transporter.json` | Van | Cargo van, normal licence |

Prices are placeholders for the demo.

## Status

The files are checked by CI. `?car=<id>` drives a car from this folder (e.g. `?car=transporter`); without it
the game drives the built-in test sedan.
