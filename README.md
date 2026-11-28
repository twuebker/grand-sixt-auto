# Grand Sixt Auto: a virtual test drive

HackaTUM 2026, Sixt challenge. Before you rent a car, test-drive it in the browser:
walk up to the car, get in, and drive it through a city with traffic and pedestrians.
It runs on phones as well as on desktops.

**Product idea:** you pick a car (and later get advice from an AI assistant), then you *feel* how it drives
in the situation you're worried about: rain, night, snow, a narrow old town, a mountain road.

## Run it

```bash
cd sample
npm install
npm run dev          # http://localhost:5173, also on your LAN IP for phones
```

Controls: `WASD` drive or walk · `E` get in or out · `C` camera · `Space` handbrake or jump · `R` reset.
On a phone, on-screen controls appear automatically.

Useful URL flags: `?quality=low|medium|high` locks the graphics tier.

## Where things are

| Folder | What |
|---|---|
| `sample/` | The game (Vite + TypeScript + three.js + Rapier physics) |
| `sample/src/` | Source code, one folder per system (see `CONTRIBUTING.md`) |
| `sample/public/assets/` | Models and textures |
| `sample/tools/` | Headless test tools: function test, performance gate, screenshots |
| `sample/docs/` | Screenshots and performance results |
| `sample/CREDITS.md` | Licences and credits for every third-party asset |
| `plan/` | The plan for the base game and for environments |
| `research/` | Background research: stack choice, open assets, ideas to stand out |

## Working together

Read **[CONTRIBUTING.md](CONTRIBUTING.md)** before your first change: branches, commit style,
who owns which folder, and the checks every pull request must pass.

## Credits

Third-party assets and their licences are listed in [sample/CREDITS.md](sample/CREDITS.md).
