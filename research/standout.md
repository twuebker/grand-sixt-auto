# How we stand out (orchestrator research, 2026-11-28)

The track is "Reinvent the car rental system" (Sixt). In 2025 Sixt's challenge asked how customers "discover value before they start their journey"; we haven't confirmed the 2026 brief. Most teams will vibe-code a low-poly Kenney demo that runs on a laptop. We win on three things that are hard to fake:

1. **It runs on the judge's own phone, instantly.** We show a QR code on a slide, the game loads in a few seconds, and it holds ≥ 30 fps.
2. **It looks real on that phone.** Lighting, car paint and sound make a car feel real far more than polygon count does.
3. **It answers a real rental question:** "can I handle *this* car *there*?" It's not a racing game.

**Product flow (user, 2026-11-28):** the customer first **picks a car**, then **test-drives it to feel how it handles**. Only the base is built now; car selection is NOT implemented yet. But the base must be ready for it: one car definition (model, dimensions, mass, engine and gearbox, grip, camera offsets) in a data config, so swapping cars later means swapping data, not code.

## What's possible (ranked by impact per hour)

| # | Feature | Why it stands out | Cost | Owner |
|---|---|---|---|---|
| 1 | **Fast load** (< 3 MB, first frame < 3 s on 4G). Meshopt/KTX2 car (1.3 MB → ~250 KB), 1k textures, lazy-loaded High assets, a loading screen that is already the scene | The judge scans the QR code and it just works. Most WebGL demos show a spinner for 20 s | low | base |
| 2 | **Perf proof**: perf gate in CI plus a fps overlay, and a filmed run on a mid-range phone | We can *show* "30 fps on a phone" instead of claiming it | low | base (queued) |
| 3 | **Engine sound**: procedural WebAudio engine (RPM- and load-driven), tyre, wind and indicator ticks. Asset research: Antonio-R1 procedural engine (MIT) plus CC0 loops | Sound adds more perceived realism than any shader, and almost nobody adds it | low | new `src/audio/` |
| 4 | **Car look**: clearcoat paint on High; on Low and Medium, a cheap env-map plus a fresnel "fake clearcoat"; baked AO on the car; contact shadow blob; HDR tone mapping | The hero car is on screen 100 % of the time. It gets the polish | med | base |
| 5 | **Phone-native controls**: tilt steering (DeviceOrientation; iOS needs `requestPermission()` inside the tap handler and HTTPS), on-screen pedals, landscape lock, Android haptics (`navigator.vibrate`; iOS has none) | It feels like a phone game, not a desktop port | low | input (base folder) |
| 6 | **AR "is this car right for me?"**: tap "View in your driveway" to put the real-size car in your space via `<model-viewer>` (WebXR / Scene Viewer on Android, Quick Look on iOS via auto-generated USDZ). Separate page, so zero risk to the base | A very Sixt-relevant wow moment, cheap since we reuse the same GLB | low | separate page `?ar` |
| 7 | **Unfamiliar-situation drives** (product layer, later): drive on the left before a UK rental, EV one-pedal/regen, a van in a narrow old-town street, snow and night (envs already planned) | The pitch: "reduce uncertainty before you rent", which is the business case and not just a game | med | product layer, later |
| 8 | Car-class swap (compact / SUV / van / EV) with real dimensions and handling | It feeds #7 and the booking flow | med | later |

## What's not worth it / can't be done well
- **Gaussian splats** (Spark 2.0) of a real Munich street: impressive, but mobile GPU memory caps and sorting cost per frame make 30 fps on Low unlikely, and it doesn't fit with driving physics. Skip.
- **Real OSM Munich** for the whole world: no JS lib turns OSM into a lane graph (PLAN §1.1). Maybe later as one district.
- **WebGPU**: patchy on phones, and our post-FX stack is WebGL-only (PLAN §1.2).
- **Water/ocean**: only if an environment needs it (e.g. a lake or coast route). Then a procedural Gerstner shader of a few KB, not assets.
- **Haptics on iOS**: no Vibration API in Safari. Android only.
- **Realistic CC0 cars**: none exist (asset catalog B1). Use the CC-BY Comrade1280 pack, with credits.

## References worth studying (behaviour only, never copy code)
- Slow Roads (three.js): treadmill world streaming, dynamic quality, and no allocations in the loop. https://web.dev/case-studies/slow-roads
- Speedmaxxing (Nov 2026): a plain three.js racer that runs on phones. https://discourse.threejs.org/t/speedmaxxing-a-three-js-racer-on-dubai-s-sheikh-zayed-road-with-cannon-es-crashes-and-an-fpv-replay-director/96230
- `<model-viewer>` AR: https://modelviewer.dev/examples/augmentedreality

## Rules that still apply
Everything beyond the base is off by default, behind a flag, on its own branch or worktree, and passes verify-sample twice (CLAUDE.md "Protect the base").
