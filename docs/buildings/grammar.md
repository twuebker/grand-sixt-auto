# Building grammar (Phase 2)

Read off the 3 artist-made MegaKit examples, as recovered piece by piece in Phase 1
(`data/buildings/examples/*.json`; 93–99 % of triangles; see `docs/buildings/recovery/`). The machine-readable
version is [`data/buildings/grammar.json`](../../data/buildings/grammar.json); this page explains it with pictures.

Short names: **L** = `Building_Large_2`, **M** = `Building_Medium_2_001`, **S** = `Building_Small_1`.
Every rule is tagged with the examples it comes from: **3/3** is certain, **2/3** is likely, **1/3** is one artist's
choice, i.e. a guess when we vary it.

Reproduce: `node game/tools/buildings/recover/analyze.mjs` prints every facade as a grid of pieces;
`node game/tools/buildings/recover/render-recovery.mjs --elevations` renders the pictures below; `/buildings.html`
(dev server) shows the originals and their reconstructions in the game's lighting.

## How certain is each rule?

| rule | seen in | certainty |
|---|---|---|
| 2 m module grid, 4 m double modules, pieces on module centres | L M S | certain |
| 3 m floors above the ground floor | L M S | certain |
| ground floor taller (4 or 6 m) with its own piece family | L M S | certain |
| belt course at the top of the ground floor | L M S (M: front only) | certain (sides: 2/3) |
| windows in vertical stacks, same rhythm on every floor | L M S | certain |
| top floor uses a different, lighter piece than the middle floors | L M S | certain |
| 1 m cornice on all 4 sides, `_L` first module, `_Center`, `_R` last module | L M S | certain |
| flat roof inside the cornice | L M S | certain |
| exactly one door, front facade, middle module | L M S | certain |
| plain sides and back: `Brick_Plain_3(_noWear)`, rows continue around | L M S | certain |
| window interiors vary per window (`MI_FakeInterior_1..4`) | L M S | certain |
| rows (belt, cornice) at the same height on all facades | L M S | certain |
| 6 m ground floor = shop row + mezzanine / transom row | L M | likely |
| squashed belt (0.54 m) under the top floor | L (S hand-edited) | likely |
| plain back corners: one `Brick_Corner_Plain` stretched to the height | L M | likely |
| ground floor wraps all 4 sides | M S (L: plain brick on plain sides) | likely |
| window piece changes once going up (tall → small) | M | guess |
| pilaster rhythm (pier / window / pier, odd module count) | M | guess |
| raised entrance with stairs, 1 m plinth | S | guess |
| full-height corner pilasters | S | guess |
| worn `Brick_Plain_3` on the first upper floor, `_noWear` above | M | guess |
| **corner building: two decorated facades** | **L** | **guess (but a real artist example)** |

## Grid

- **Module 2 m** wide; window pieces are 2 m (`Metal_FullWindow`, `Brick_Window_Trim`) or 4 m (`Metal_Window`,
  `Brick_Window_CurvedDouble`, `Brick_Inset_Window_Curved_Small`). **Floor 3 m.** Depth step 2 m (plain side walls).
- Piece frame: local x across the facade (2 m piece: −1…1), y up from its floor, outer face at z = 0, interior
  toward −z. `rotationY` 0 faces +Z (front), 90 +X, 180 −Z, 270 −X.
- Building frame: front in the plane z = 0 facing +Z, footprint x ∈ [x0, x0 + W], z ∈ [−D, 0]. Pieces sit on module
  centres (x0 + 1, x0 + 3, …). Everything snaps to 1 m in x/z and to the row heights in y.
- Example sizes in modules: L 10 × 8 (20 × 16 m), M 7 × 6 (14 × 12 m), S 6 × 6 (12 × 12 m).
- Quirk: M's sides and back are 4 cm off the front grid (artist imprecision); the generator uses the exact grid.

Blue lines below are every 2 m (piece centres sit between them on the 1 m marks), orange lines are the heights where
a row of pieces starts.

## Vertical stack

| layer | L (metal) | M (trim) | S (brick) |
|---|---|---|---|
| ground | 6 m: `Metal_FirstFloor_*` (0–3) + transom row `Metal_Window_Half` / `Metal_Plain_3` (3–6) | 6 m: `Trim_FirstFloor_Window_001` (0–3) + mezzanine `Trim_Window` / `Trim_Plain_3` + `Trim_Wall_Guard` (3–6) | 4 m: `Metal_FirstFloor_Wall_1` plinth (0–1) + `Metal_FirstFloor_Wall` (1–4) |
| belt | `Cornice_Metal_*` at 5 (1 m), all sides | `Cornice_Trim_Center` at 5, front only | `Cornice_Metal_Center` squashed to 0.54 m at 4, all sides |
| middle | 6 × `Metal_Window` (4 m) | 6 floors: pilasters + `Brick_Window_Trim` (3) then `Brick_Window_Trim_Single` (2) | 3 × `Brick_Window_CurvedDouble` (4 m) |
| top belt | squashed `Cornice_Metal_Center` at 24 | – | hand-edited 0.4 m band at 12.85 |
| top | `Metal_FullWindow` (2 m, continuous glass) | `Brick_HalfTrim` attic band | `Brick_Inset_Window_Curved_Small` |
| cornice | `Cornice_Metal_L/Center/R` at 27 | `Cornice_Trim_L/Center/R` at 24 | `Cornice_Metal_L/Center/R` at 16 |
| height | 28 m | 25 m | 17 m |

The belt and the cornice are mounted 1 m below the top of the wall they crown (they overlap it), except S's squashed
belt, which sits on the ground-floor top.

![L front](grammar/Building_Large_2_front.jpg)
![M front](grammar/Building_Medium_2_001_front.jpg)
![S front](grammar/Building_Small_1_front.jpg)

## Horizontal rules

- **Cornice and belt**: `_L` on the first module of each facade (seen from outside), `_R` on the last, `_Center`
  in between. Two facades meet with an `_R` / `_L` pair at the corner (3/3).
- **Decorated facade** (faces a street): windows in every window slot, the same column positions on every floor.
  - metal (L): `Metal_Window` every 4 m on the middle floors, `Metal_FullWindow` every 2 m on the top floor; ground
    floor in bays: 2 × `Metal_FirstFloor_Window` (+ `Metal_Window_Half` above) between `Metal_FirstFloor_Wall`s.
  - trim (M): odd number of 2 m modules, *pier, window, pier, …, pier*. Piers = `Brick_Plain_3` +
    `Brick_HalfColumn_Bottom/Center/Top` (Bottom on the first upper floor, Top on the top floor); windows in between.
  - brick (S): `Brick_Window_CurvedDouble` every 4 m.
- **Door**: the middle module of the front, in the ground floor, with the style's frame (`DoorFrame_Wooden`,
  `DoorFrame_Trim`, `DoorFrame_Metal_Single`) (3/3). S raises it 1 m with `Stairs_Entrance_Concrete` +
  `Stairs_Rails_Metal` in front (1/3).
- **Plain facade**: `Brick_Plain_3` / `_noWear`, all rows continue (belt, cornice) (3/3). Ground floor: the ground
  family wraps around (M, S) or plain brick (L).
- **Corners** (each style its own, 1/3 each):
  - metal: `Metal_Column_Bottom` + `_Top` at all 4 corners of the ground floor; `Metal_Column_Small_*` between the
    bays of a decorated side; above the ground floor the windows run to the edge.
  - trim: `Trim_Column_Bottom/Top` (scaled 0.975 in x) at the front corners of the ground floor,
    `Brick_Column_TrimBricks` stacked above them up to the cornice.
  - brick: full-height corner pilasters on all 4 corners: `Brick_CornerColumn_Bottom`, `_Center` (3 m each), one
    `_Center_Half` (2 m) to make up the height, `_Top` + `_Cap` at the top.
  - back corners (L, M): `Brick_Corner_Plain` from the ground floor to the top, one piece stretched.

![L left (decorated side)](grammar/Building_Large_2_left.jpg)
![M right (plain side)](grammar/Building_Medium_2_001_right.jpg)
![S right](grammar/Building_Small_1_right.jpg)

## Stretched and scaled pieces (allowed, like the artist)

Same format as the recovered JSON: `scale: [sx, sy, sz]` in piece space; `stretch: { from: [a, b], by }` keeps
vertices with y ≤ a, moves those with y ≥ b by `by`, interpolates in between. Whole buildings are never scaled.

| piece | change | use | seen in |
|---|---|---|---|
| `Brick_Corner_Plain` | `stretch {from: [1, 3], by: H − 3}` | one plain back corner from the ground-floor top to the cornice | L M |
| `Cornice_Metal_Center` (+ `_L`/`_R` ends) | `stretch {from: [0.115, 0.6], by: −0.46}` | 0.54 m belt course | L S |
| `Trim_Column_Bottom/Top` | `scale [0.975, 1, 1]` | trim corner columns | M |

## Styles (compatible sets)

One style per building, so never two on one facade. The plain pieces (`Brick_Plain_3(_noWear)`,
`Brick_Corner_Plain`) and the roof are shared by all.

| style | from | look | pieces |
|---|---|---|---|
| **metal** | L | steel-frame loft, wide metal windows between brick piers, dark shopfront | `Metal_FirstFloor_Wall/Window`, `Metal_Plain_3`, `Metal_Window_Half`, `Metal_Window`, `Metal_FullWindow`, `Metal_Column_*`, `Cornice_Metal_*`, `DoorFrame_Wooden` |
| **trim** | M | classic: stone ground floor with shop windows, brick with stone pilasters and framed windows, deep stone cornice | `Trim_FirstFloor_Window_001/Wall`, `Trim_Plain_3`, `Trim_Window`, `Trim_Wall_Guard`, `Trim_Column_*`, `Brick_HalfColumn_*`, `Brick_Window_Trim(_Single)`, `Brick_HalfTrim`, `Brick_Column_TrimBricks`, `Cornice_Trim_*`, `DoorFrame_Trim` |
| **brick** | S | warehouse / walk-up, dark metal ground floor on a stone plinth, arched double windows, pale corner pilasters | `Metal_FirstFloor_Wall(_1)`, `Brick_Window_CurvedDouble`, `Brick_Inset_Window_Curved_Small`, `Brick_CornerColumn_*`, `Cornice_Metal_*`, `DoorFrame_Metal_Single`, `Stairs_*` |

Cornice family: metal and brick both use `Cornice_Metal_*`, trim uses `Cornice_Trim_*`. The kit's other cornice
(`Cornice_Brick_*`) and its mansard roofs (`Roof_Slate*`) appear in no example, so they stay out until you want them.

## Corner buildings (proposal)

Evidence: **L is a corner building**. Its front (+Z) and left side (−X) are both decorated, with windows on every
floor and shop bays on both. The right side and back are plain. That's one example, so the details below are a
proposal built on it:

```
            street B
   ┌──────────────────────────┐
   │ plain back    (party)    │      decorated = street facades (A and B), same style, same rows
 s │                          │      plain     = facades on neighbours / back yard
 t │ decorated     plain      │      ◆ street corner: the style's corner piece (metal: Metal_Column,
 r │  (side)       (party)    │        trim: Trim_Column + Brick_Column_TrimBricks, brick: CornerColumn)
 e │                          │      ◇ back corners: Brick_Corner_Plain, stretched to the height
 e │                          │      D door: middle module of the longer street facade (the "front")
 t ◆──────── D ─────────────◇
   │   decorated (front)      │
   └──────────────────────────┘
            street A
```

1. Each side is classified from the lot: **street** (decorated) or **party / back** (plain). A corner lot has two
   adjacent street sides.
2. Both street facades use the building's style and the same rows, so belts and the cornice line up and run
   around the corner (certain: rows are building-wide in all 3).
3. The street corner gets the style's corner piece; the cornice meets with `_R` / `_L` there (as on L).
4. The ground floor is a shop on both street sides; the corner module is a shop window both ways (L's side has shop
   bays). The door goes on the longer street facade (the "front"). An optional second door on the side is a guess:
   no example has one.
5. Facade lengths are whole modules of the style (metal and brick: 4 m steps; trim: odd module counts). If a side
   doesn't fit, the leftover module at the back end gets a plain 2 m piece of the style (`Metal_FullWindow` /
   `Brick_Plain_3`). That's a guess; L's sides fit exactly.
6. Mid-block buildings: one street facade, both party walls plain (M, S as they are).

## Grid vs. our city

Lots (from `buildTileMap.ts`): a building cell is 24 m and grows into a neighbouring straight road by
12 − (road half-width) − sidewalk: +1.5 m per 12 m street, +1 m per boulevard, +6.7 m per 7 m lane. So a downtown
corner lot is 25.5–27 m, a mid-block lot 12 m wide (two per cell) × 24–25.5 m deep, and a small-town house ~12 × 12 m.

| lot side | modules | metal | trim | brick |
|---|---|---|---|---|
| 24 m | 12 | exact (6 × 4 m) | 11 modules = 22 m (+1 m each side) | exact |
| 25.5–27 m | 12–13 | 24 m + 1.5–3 m setback | 13 modules = 26 m | 24 m + setback |
| 12 m | 6 | exact (3 × 4 m) | 5 modules = 10 m (1 m alley each side) | exact |
| depth 24 m | 12 | exact (plain sides are 2 m modules) | exact | exact |

Proposal: **(a) size buildings in whole modules to the lot, leftover ≤ 2–3 m becomes setback, alley or plaza.** The
24 m cell is already exactly 12 modules, so changing the city (b) gains nothing. Your call.

## What the generator adds (gaps in the recovery, handled in Phase 3)

- **Roof and floor slabs**: the examples use one custom quad each. The generator tiles `Roof_4x4` (+ `Roof_2x2` for
  2 m strips) at the wall top, and `Floor_4x4` / `Floor_2x2` at the ground.
- **Door leaves**: `Door_1/2/3` in every door frame, set back 0.12 m (`DoorFrame_Wooden`, `DoorFrame_Trim`) or 0.1 m
  (`DoorFrame_Metal_Single`).
- **S's upper belt** (hand-edited 0.4 m band): replaced by the regular squashed belt, ends included.
- **M's dark rectangle** on the back wall: no decorative piece sits on that wall in the recovered data, so it isn't a
  misplaced piece. It's most likely a small missing plain patch where the interior wall shows through. The
  generator fills every module, so it won't happen there.
- Window glass stays one shared `MI_Glass`, and the 4 interior variants stay as they are, so lit windows and
  emissive glass can come later in the lighting pass.
