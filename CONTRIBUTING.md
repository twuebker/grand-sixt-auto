# Working together

Three people are changing this game at the same time. These rules keep `main` playable at all times.

## 1. Branches and pull requests

- **Never commit to `main` directly.** `main` must always run.
- Create a branch for each piece of work: `<your-name>/<topic>`, for example `anna/car-lineup` or `ben/munich-map`.
- When it works, open a **pull request** into `main`. Merge it only when the checks are green.
- Keep branches short-lived (hours, not days). Pull `main` into your branch often:
  ```bash
  git fetch origin
  git merge origin/main      # or: git rebase origin/main
  ```

## 2. Commits

Simple and readable, so the history tells the story of the project.

- One logical change per commit.
- Subject line: imperative, plain English, at most 72 characters, with no trailing full stop.
  - Good: `Add a wagon and an SUV to the car lineup`
  - Good: `Fix the player walking through pedestrians`
  - Bad: `wip`, `fix stuff`, `changes`, `asdf`
- If it needs explaining, add a short body after a blank line: *what* changed and *why*.
- Don't commit generated files (`dist/`, `node_modules/`), secrets (`.env`, API keys) or personal notes.

## 3. Who owns which folder

Change your own folders freely. If you need to change someone else's, mention it in the pull request
and ask them to review it.

| Area | Folders | Owner |
|---|---|---|
| Driving, physics, player, traffic, pedestrians, camera, controls | `sample/src/car/` (physics), `player/`, `traffic/`, `people/`, `camera/`, `input/`, `main.ts` | Base game |
| Cars: models, look, lineup | `sample/public/cars/`, `sample/public/assets/car*/`, `sample/tools/build-car.mjs`, car presets in `sample/src/car/carSpec.ts` | Cars |
| Map: city, roads, buildings, nature | `sample/src/world/`, `sample/public/assets/world/` | Map |
| Product: car selection, booking, Sixt look | `sample/src/product/` (new) | Product |
| AI advisor | `sample/src/advisor/` (new) and its server proxy | AI |

Shared files (`sample/package.json`, `main.ts`, `CREDITS.md`): keep changes small and say so in the PR.

## 4. Interfaces between the parts

Parts talk to each other only through these, so one can change without breaking the others.

- **Car files** (`sample/public/cars/<id>.json`): one rentable car as real-world data (weight, power,
  driven wheels, seats, boot, price...). A new car is a new JSON file, not new code. The game turns
  it into a `CarSpec` (`sample/src/car/carSpec.ts`) for the physics. How to add one:
  [`sample/public/cars/README.md`](sample/public/cars/README.md).
- **The world** gives the game: a road network for traffic, spawn points, collision geometry and the
  ground height. A new map must keep providing these, so traffic, the player and the car still work.
- **Feature flags:** anything new is **off by default** and switched on by a URL flag
  (`?map=munich`, `?car=premium`). With no flags, the game behaves exactly as on `main` today.

## 5. Checks every pull request must pass

The CI on GitHub runs these automatically. Run them locally before you push:

```bash
cd sample
npm run check:cars  # every car file matches the schema
npm run typecheck
npm run build
npm run perf        # phone budget: fails if Low/Medium exceed 100 draw calls or 300k triangles
```

`npm run perf` needs Chromium once: `npx playwright install chromium`.

Also play it yourself for a minute: walk to the car, get in, drive, get out.

## 6. Phone budget

The game must run at ≥ 30 fps on a mid-range phone. On the Low and Medium tiers:
≤ 100 draw calls, ≤ 300k triangles, pixel ratio ≤ 1.5, textures ≤ 1k.
Extra detail goes into the High tier only.

## 7. Assets and licences

- CC0 first (Poly Haven, ambientCG, Kenney, Quaternius). CC-BY is fine with a line in `sample/CREDITS.md`.
- No NC, ND, GPL or share-alike art.
- **No real car manufacturer logos or badges.** The Sixt logo and livery are fine.
- Map data from OpenStreetMap needs "© OpenStreetMap contributors".
