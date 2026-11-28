# HackaTUM 2026 × Sixt: virtual test drive

Browser driving game used as a **virtual test drive for Sixt customers**: walk up to a car, get in, and drive a realistic car through a city with traffic and pedestrians. It must look realistic (GTA-like 3D, behind-the-car view) and run smoothly **on phones**. Team of 3, working in parallel (see `CONTRIBUTING.md`).

Current phase: **the base** (driving, entering and exiting cars, world, traffic, pedestrians, look, mobile). The product layer (booking, choices, damage) comes later; don't build it unless asked.

## Stack (decided; don't relitigate)
- Vite + TypeScript + **three.js** (WebGL2 `WebGLRenderer`, no WebGPU) + **Rapier** (`@dimforge/rapier3d-compat`)
- The app lives in `sample/`. Run it with `npm --prefix sample run dev` (port 5173, also on the LAN for phones). `.claude/launch.json` has the `sample` preview config.
- Background reading: `research/oss-landscape.md` (why this stack), `plan/PLAN.md` (full base-world plan and the browser-playable references in §11).

## Code layout (one owner per folder, so parallel work doesn't collide)
`sample/src/`: `core/` (config, quality tiers, physics helpers) · `world/` (city, props, lighting) · `car/` · `player/` · `traffic/` · `people/` · `input/` (keyboard and touch) · `camera/` · `main.ts` (loop and wiring only).
- Keep `main.ts` thin; put new systems in their own folder.
- Don't edit files another active session owns. Check the brief you were given.

## Git (shared repo, 3 people)
- Read `CONTRIBUTING.md`. Short version: never commit to `main` directly. Work on a branch (`<name>/<topic>`), open a pull request, and merge only when CI is green.
- Small commits with a plain-English subject (imperative, ≤ 72 chars, e.g. `Add rain to the Landstraße route`). No session IDs, no "WIP" on `main`.
- Stay in the folders you own (see the table in `CONTRIBUTING.md`). If you must touch another owner's folder, say so in the PR.
- Never commit secrets (API keys, `.env`), personal data, or Claude session notes.

## Hard rules
1. **Phone performance is non-negotiable.** On the Low and Medium tiers: ≥ 30 fps on a 375×812 viewport with 4× CPU throttling, ≤ 100 draw calls, ≤ 300k triangles on screen, pixel ratio ≤ 1.5, textures ≤ 1k. On desktop High: 60 fps. Extra realism goes into the **High** tier, never at the cost of Low. Use instancing, LOD and compressed textures (KTX2/meshopt).
2. **Camera:** third-person chase cam behind the car by default, plus a cockpit or hood cam. Never top-down as the main view.
3. **Assets: CC0 first** (Poly Haven, ambientCG, Kenney, Quaternius). CC-BY is OK only with an entry in `sample/CREDITS.md`. No NC, ND, GPL or share-alike art. **No real manufacturer logos or badges.** OSM data requires "© OpenStreetMap contributors".
4. **Downloads** go to a temporary folder first. Only download from the sources above, and never run anything you downloaded.
5. **No guns or violence theme.** This is a Sixt brand demo.

## Protect the base
The base game (drive, enter and exit cars, city, traffic, pedestrians, mobile) must always keep working. Any feature beyond it, such as environment and route selection, weather or seasons:
- is **off by default** and turned on with a URL flag or a config value (e.g. `?env=mountain`). With no flags, the base behaves exactly as before.
- plugs in through an interface (e.g. an `EnvironmentConfig` the world reads). It doesn't scatter conditionals through the existing systems.
- passes `verify-sample` **twice**: once in default mode, to prove the base hasn't regressed, and once with the feature on.
- gets built on its own branch or worktree, not on top of half-finished base work.

## Done means verified
Before you say something works:
- Run `npm --prefix sample run typecheck` and `npm --prefix sample run build`. Both must pass.
- Run it in the browser preview. Take screenshots of what changed (chase cam, on foot, cockpit) and save them in `sample/docs/`.
- Report fps and draw calls (the HUD shows them) on desktop and on the mobile viewport.
- Say plainly what you did not verify (e.g. a real phone).

The `verify-sample` skill (`.claude/skills/verify-sample/`) walks through these steps.
