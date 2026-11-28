---
name: verify-game
description: Check that the browser driving game in game/ builds, runs and meets the phone performance budget, and capture screenshots. Use after any change to game/ and before reporting work as done.
---

# Verify the driving game

Run every step. Report the results as a short table, and list anything you could not check.

1. **Static checks**
   - `npm --prefix game run typecheck`
   - `npm --prefix game run build`, then note the size of the `game/dist` JS bundle and of the assets (`du -sh game/dist`).
   - `npm --prefix game run perf`: the headless phone-budget gate. It runs Low, Medium and High on a desktop viewport and on 375×812 with 4× CPU throttling over a fixed route, and prints avg/max draws, tris, fps and pixel ratio. It exits non-zero if Low or Medium exceed 100 draws, 300k tris or pixel ratio 1.5 (High is reported only). It starts its own dev server and never opens a window. Paste its table into the report.
2. **Start the app** with the `game` preview config (`preview_start` name `game`). Wait for the loading screen to finish. The game opens on the Sixt lot; for the driving checks below open `/?scene=city` (or a test drive, `/?car=<id>`), and check the lot itself too when you changed it.
3. **Desktop check** (default viewport):
   - Walk up to a car, press `E` to get in, and drive for about 10 s down the main street.
   - Screenshot the chase cam. Press `C` to switch to the cockpit or hood cam and screenshot again.
   - Read the fps and draw calls from the HUD.
   - Check that traffic cars and pedestrians are moving: two screenshots about 2 s apart should differ.
4. **Mobile check:** `resize_window` preset `mobile`, then reload.
   - Confirm the touch controls are visible (joystick, gas, brake, enter/exit).
   - If possible, apply 4× CPU throttling (DevTools or a CDP script). Otherwise say it wasn't applied.
   - Read fps and draw calls on Low and Medium (`?quality=low`, `?quality=medium`).
   - Screenshot it. Then reset the viewport with preset `desktop`.
5. **Console:** `read_console_messages` with `onlyErrors`. There must be no errors.
6. **Save the screenshots** to `game/test-results/` with descriptive names. That folder is not committed; attach the important ones to the pull request.

## Pass criteria
| Check | Target |
|---|---|
| Typecheck + build | pass |
| `npm run perf` | exit 0 |
| Desktop High | ~60 fps |
| Mobile Low/Medium | ≥ 30 fps, ≤ 100 draw calls |
| Console errors | 0 |
| Enter/exit, traffic, pedestrians | work |

A real phone was never tested by this skill; always say so in the report.
