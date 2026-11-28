# Cars

One JSON file per rentable car. This folder is the single source of truth for the car lineup:
the game, the car selection and the AI advisor all read these files.

## Add or change a car

1. Copy the file closest to your car (e.g. `compact.json`) to `<id>.json`. The `id` inside must match the file name.
2. Fill in real numbers from a spec sheet. Your editor (VS Code) explains every field and
   underlines mistakes, because each file points at `car.schema.json`.
3. Run the check:
   ```bash
   cd sample
   npm run check:cars
   ```
4. Open a pull request. CI runs the same check.

Use generic names (`Premium sedan`), never real brand or model names, and no manufacturer logos.

## The three parts of a car file

| Part | Who reads it | What goes in |
|---|---|---|
| `specs` | The game (driving physics) | Real-world numbers: weight, power, torque, driven wheels, gearbox, top speed, 0–100, tyre width, size, driver aids |
| `product` | Car selection and AI advisor | Seats, doors, boot, fuel, range, cargo, licence, demo price, a short description |
| `model` | The game (3D) | The detailed and the simple 3D model in `public/assets/`. Leave it out until a model exists: the game then shows the default sedan |

`tuning` is for physics experts only and normally stays empty `{}`. The game derives the driving
feel from `specs`: for example, a light car with lots of power and rear-wheel drive will
step out at the back if you push it.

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

The files are checked by CI. The game itself still drives the built-in sedan until the loader
(JSON to physics) is merged; after that, `?car=<id>` picks a car.
