import { DIRS, TILE, type TileGrid } from './layout';
import { RoadTiles, type RoadTile } from './roads';
import type { BuildingPlacement } from '../buildings/buildingSet';
import type { BuildingKit } from '../buildings/buildingKit';

/** A cell's building area in world space (x0 < x1, z0 < z1). */
export interface Rect { x0: number; x1: number; z0: number; z1: number }

/** Building types are grouped by footprint: `dt_` (a whole 24 m cell, corner buildings), `mid_` (12 m frontage,
 *  24 m deep), `low_` (small-town houses, ~12 × 12 m). See tools/buildings/recipes.mjs. */
const pool = (kit: BuildingKit, prefix: string) => kit.types.filter((t) => t.id.startsWith(prefix)).map((t) => t.id);

/** Side indices as in DIRS: 0 E, 1 S, 2 W, 3 N. The side to the right of a building facing `f` (seen from outside). */
const rightSide = (f: number) => (f + 3) % 4;

/**
 * Fills the building cells of the layout (B downtown, H residential, O small town) with kit buildings:
 *  - downtown corners: one corner building (shops on both street sides); elsewhere two 12 m buildings side by side;
 *  - residential: 12 m buildings facing the street;
 *  - small town: up to four low houses per cell, each facing a street it touches.
 * Buildings stand flush with the sidewalk and are stretched by at most ±25 % to fill their lot.
 */
export function placeCityBuildings(grid: TileGrid, tiles: RoadTiles, area: (i: number, j: number) => Rect, kit: BuildingKit, rnd: () => number): BuildingPlacement[] {
  const out: BuildingPlacement[] = [];
  const dt = pool(kit, 'dt_'), mid = pool(kit, 'mid_'), low = pool(kit, 'low_');
  let last = '';
  const pick = (list: string[]) => {
    let id = list[Math.floor(rnd() * list.length)];
    if (id === last && list.length > 1) id = list[(list.indexOf(id) + 1) % list.length];
    return (last = id);
  };

  /** Fit type `id` into rect `r`, front facing side `f`, flush with that side. */
  const place = (id: string, r: Rect, f: number) => {
    const t = kit.byId.get(id)!;
    const [dx, dz] = DIRS[f];
    const alongX = dx !== 0;                       // the front axis runs along X
    const depth = alongX ? r.x1 - r.x0 : r.z1 - r.z0;
    const width = alongX ? r.z1 - r.z0 : r.x1 - r.x0;
    const sx = Math.min(1.25, Math.max(0.8, width / t.footprint[0]));
    const sz = Math.min(1.25, Math.max(0.8, depth / t.footprint[1]));
    const d = t.footprint[1] * sz;
    // centre: in the middle along the width, flush with the front edge
    const front = alongX ? (dx > 0 ? r.x1 : r.x0) : (dz > 0 ? r.z1 : r.z0);
    const c = front - (alongX ? dx : dz) * (d / 2);
    const mid2 = alongX ? (r.z0 + r.z1) / 2 : (r.x0 + r.x1) / 2;
    out.push({ type: id, x: alongX ? c : mid2, z: alongX ? mid2 : c, yaw: Math.atan2(dx, dz), sx, sz });
  };
  /** split `r` into two halves across the front axis of side `f` (side by side along the street) */
  const halves = (r: Rect, f: number): [Rect, Rect] => {
    if (DIRS[f][0] !== 0) { const zm = (r.z0 + r.z1) / 2; return [{ ...r, z1: zm }, { ...r, z0: zm }]; }
    const xm = (r.x0 + r.x1) / 2;
    return [{ ...r, x1: xm }, { ...r, x0: xm }];
  };

  grid.forEach((i, j) => {
    const zone = grid.zone(i, j);
    if (zone !== 'downtown' && zone !== 'residential' && zone !== 'oldtown') return;
    const r = area(i, j);
    const roads = [0, 1, 2, 3].filter((s) => tiles.at(i + DIRS[s][0], j + DIRS[s][1]));
    const corner = roads.find((f) => roads.includes(rightSide(f)));
    if (zone === 'oldtown') {
      // four quadrants, each a house facing a street it touches (none: a garden)
      const xm = (r.x0 + r.x1) / 2, zm = (r.z0 + r.z1) / 2;
      for (const qx of [0, 1]) for (const qz of [0, 1]) {
        const q = { x0: qx ? xm : r.x0, x1: qx ? r.x1 : xm, z0: qz ? zm : r.z0, z1: qz ? r.z1 : zm };
        const touches = [qx ? 0 : 2, qz ? 1 : 3].filter((s) => roads.includes(s));
        if (!touches.length) continue;
        place(pick(low), q, touches[Math.floor(rnd() * touches.length)]);
      }
      return;
    }
    if (!roads.length) return;
    if (zone === 'downtown' && corner !== undefined) { place(pick(dt), r, corner); return; }
    if (zone === 'downtown' && rnd() < 0.3) { place(pick(dt), r, roads[0]); return; }
    // two 12 m buildings side by side, facing the (first) street
    const f = roads[Math.floor(rnd() * roads.length)];
    for (const h of halves(r, f)) place(pick(mid), h, f);
  });
  return out;
}

/** A ring of buildings outside the map edge, facing inward: no colliders, mostly seen through the fog. */
export function skylineRing(grid: TileGrid, kit: BuildingKit, rnd: () => number): BuildingPlacement[] {
  const out: BuildingPlacement[] = [];
  const ids = [...pool(kit, 'dt_'), ...pool(kit, 'mid_')];
  const hx = grid.halfX, hz = grid.halfZ;
  // walk around the rectangle in 30 m steps, 25–70 m outside the wall
  for (const [ax, az, len, nx, nz] of [[-hx, -hz, hx * 2, 0, -1], [hx, -hz, hz * 2, 1, 0], [hx, hz, hx * 2, 0, 1], [-hx, hz, hz * 2, -1, 0]] as const) {
    const tx = nz !== 0 ? Math.sign(-ax) : 0, tz = nx !== 0 ? Math.sign(-az) : 0;
    for (let u = 0; u < len; u += 26 + rnd() * 10) {
      const off = 25 + rnd() * 45;
      const id = ids[Math.floor(rnd() * ids.length)];
      out.push({ type: id, x: ax + tx * u + nx * off, z: az + tz * u + nz * off, yaw: Math.atan2(-nx, -nz), sx: 1, sz: 1 });
    }
  }
  return out;
}

/** Problems with what stands where: buildings on a road or on the walkable part of a sidewalk, in the Sixt lot or in
 *  the canal; posts and trees on the carriageway. Returns readable messages (empty = all good). */
export function validatePlacement(
  grid: TileGrid, tiles: RoadTiles,
  boxes: { cx: number; cz: number; hx: number; hz: number }[],
  posts: { x: number; z: number; r: number }[],
): string[] {
  const issues: string[] = [];
  const H = TILE / 2;
  /** distance from a point to the carriageway of road tile t (negative: on it), and the sidewalk width that the
   *  nearest road edge should keep free */
  const toCarriageway = (t: RoadTile, u: number, v: number): [number, number] => {
    if (t.kind === 'corner') {
      const { a, sx, sz } = RoadTiles.cornerOf(t);
      const d = Math.hypot(u - sx * H, v - sz * H), h = t.half[a];
      return [d < H ? H - h - d : d - H - h, t.spec.sidewalk];
    }
    let best: [number, number] = [Infinity, t.spec.sidewalk];
    for (const s of [0, 1, 2, 3]) {
      const e = t.edge[s];
      if (!e) continue;
      const d = (s % 2 === 0 ? Math.abs(v) : Math.abs(u)) - t.half[s];
      if (d < best[0]) best = [d, e.sidewalk];
    }
    return best;
  };
  const blocked = (x: number, z: number): string | null => {
    const [i, j] = grid.cellAt(x, z);
    const zone = grid.zone(i, j);
    if (zone === 'lot' || zone === 'driveway' || zone === 'water') return zone;
    const t = tiles.at(i, j);
    if (!t) return null;
    const [d, walk] = toCarriageway(t, x - t.cx, z - t.cz);
    if (d < 0) return 'road';
    if (d < walk - 0.05) return 'sidewalk';
    return null;
  };
  boxes.forEach((b, n) => {
    for (let x = b.cx - b.hx + 0.1; x <= b.cx + b.hx - 0.1; x += 1) for (let z = b.cz - b.hz + 0.1; z <= b.cz + b.hz - 0.1; z += 1) {
      const what = blocked(x, z);
      if (what) { issues.push(`building ${n} at (${b.cx.toFixed(0)}, ${b.cz.toFixed(0)}) stands on a ${what} at (${x.toFixed(1)}, ${z.toFixed(1)})`); return; }
    }
  });
  for (const p of posts) {
    const [i, j] = grid.cellAt(p.x, p.z);
    const t = tiles.at(i, j);
    if (t && toCarriageway(t, p.x - t.cx, p.z - t.cz)[0] < p.r) issues.push(`post at (${p.x.toFixed(1)}, ${p.z.toFixed(1)}) stands on the road`);
  }
  return issues;
}
