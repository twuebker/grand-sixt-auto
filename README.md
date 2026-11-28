# Grand Sixt Auto: a virtual test drive

HackaTUM 2026, Sixt challenge. Before you rent a car, test-drive it in the browser:
walk up to the car, get in, and drive it through a city with traffic and pedestrians.
It runs on phones as well as on desktops.

**Product idea:** you pick a car (and later get advice from an AI assistant), then you *feel* how it drives
in the situation you're worried about: rain, night, snow, a narrow old town, a mountain road.

## Run it

```bash
cd game
npm install
npm run dev          # http://localhost:5173 (opens on the Sixt lot), also on your LAN IP for phones
```

For the phone demo, use a production build: `npm run build && npm run preview`.

![Driving in the city](docs/driving.jpg)

## Controls

| | Keyboard and mouse | Phone (on-screen) |
|---|---|---|
| Walk or steer | `WASD` or arrow keys | joystick |
| Gas, brake and reverse | `W` / `S` | GAS / BRAKE |
| Handbrake | `Space` | DRIFT |
| Jump (on foot) | `Space` | JUMP |
| Run | `Shift` | push the joystick fully |
| Get in or out | `E` | E |
| Reset a flipped car | `R` | automatic |
| Head lamps on or off (on when you get in) | `L` | |
| Back to the Sixt lot (test drive of a lot car) | `B` | ← Sixt lot button |
| Mute engine sound | `M` | |
| Look around | click, then move the mouse | drag on the right half |

## URL flags

| Flag | Effect |
|---|---|
| `?quality=low\|medium\|high` | Locks the graphics tier. Without it, desktops get High and phones Medium or Low. |
| `?car=<id>` | A test drive in the city of the car described by `game/public/cars/<id>.json` (e.g. `premium`, `sports`, `transporter`); its physics is derived from the spec sheet. With `sedan`, today's test sedan. Cars without their own model still show the sedan. |
| `?esc=normal\|sport\|off` | Stability control mode. Default `normal`; `sport` allows more slide; `off` leaves only ABS. |
| `?tyre=legacy` | Uses the old Rapier tyre friction instead of the slip-based tyre model, for comparison. |
| (none) / `?scene=lot` | The game opens on the Sixt lot: the fleet on display. **E** in front of a car shows its card (**← →** browse, **Enter** test drive in the city); **T** opens the advisor chat, which asks about the trip and recommends cars. The advisor is Claude (through the Sixt LLM gateway) when `game/.env.local` has `SIXT_LLM_KEY` (see `game/.env.example`; the key stays on the dev server), otherwise a simulated advisor. |
| `?scene=city` | The city without a picked car: on foot next to the test sedan (the old start). For development and the checks in `game/tools/`. |
| `?advisor=mock` | Uses the simulated advisor even when the AI is available. |
| `?env=mountain` | A mountain pass: a 2.5 km loop that climbs a serpentine of hairpins, crosses the ridge and sweeps back down, with now and then a car coming the other way. Snowy by default (packed-snow grip); add `&weather=clear` for a dry summer day. The advisor sends Alps trips here (snowy when the forecast has snow). |
| `?env=highway` | A motorway on a summer day: a 6 km loop through farmland, two lanes each way, a 10 m viaduct over a river and a local road, an interchange with four ramps, overhead signs, wind turbines. The open road: a handful of cars, room to go fast. The test drive starts on the ramp onto the loop, which never ends. The advisor sends seaside and lake trips here (old `?env=coast` links too). |
| `?env=highway&traffic=jam` | The same highway in rush hour: the westbound side stands in a jam from roadworks just past the ramp back onto the viaduct (stop and go at walking pace): the ramp joins it in the middle. The other side flows. |
| `?city=classic` | The city with its old box buildings, lamps and trees instead of the Downtown City Kit's buildings and street furniture. |
| `?touch=0` / `?touch=1` | Forces the desktop (keyboard and mouse) or the phone (touch) version, e.g. on a laptop with a touch screen. |
| `?white` | White mode: every vehicle on the lot is white with black Sixt letters, and its test drive starts in white unless the customer picks another of its paints on the card. Stays on through test drives and back to the lot. The luxury car keeps its black (its model's windows share the body colour). |
| `?livery=none` | Hides the Sixt logos on the cars. |
| `?damage=1` | Crash damage: the car you drive dents where it hits something, lamps in the dent break, sparks and shards fly, and a panel shows the damage per side. After a crash from 10 km/h the camera shows the dent and SIXT offers protection (Basic, Smart, All Inclusive; demo prices). Looks only: the car drives the same. Test drives started from the Sixt lot have it on. |

The menu (**Tab**, or its button) has: pick another car, **Test-drive route** (city, highway open road, highway rush hour, mountain pass, snowy mountain pass: the same car on another route), the SIXT advisor, checkout.

New features are always off by default and switched on by their own flag.

## Where things are

| Folder | What |
|---|---|
| `game/` | The game (Vite + TypeScript + three.js + Rapier physics) |
| `game/src/` | Source code, one folder per system (see `CONTRIBUTING.md`) |
| `game/public/assets/` | Models and textures |
| `game/public/cars/` | One JSON file per rentable car (see its README) |
| `game/tools/` | Checks and asset build scripts (see `game/tools/README.md`) |
| `game/CREDITS.md` | Licences and credits for every third-party asset |

## Working together

Read **[CONTRIBUTING.md](CONTRIBUTING.md)** before your first change: branches, commit style,
who owns which folder, and the checks every pull request must pass.

## Credits

Third-party assets and their licences are listed in [game/CREDITS.md](game/CREDITS.md).
