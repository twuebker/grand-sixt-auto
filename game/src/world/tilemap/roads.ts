import { DIRS, TILE, type RoadSpec, type TileGrid } from './layout';

export type TileKind = 'straight' | 'corner' | 'junction' | 'deadend' | 'isolated';

/** A road cell, with what it connects to. Sides are indexed like DIRS (0 E, 1 S, 2 W, 3 N). */
export interface RoadTile {
  i: number;
  j: number;
  cx: number;
  cz: number;
  spec: RoadSpec;
  kind: TileKind;
  arms: boolean[];
  /** per side: the road spec at that edge (the narrower of the two cells), or null without an arm */
  edge: (RoadSpec | null)[];
  /** per side: half road width at that edge (0 without an arm) */
  half: number[];
  /** per side: the neighbour is a lot driveway, so that sidewalk is left out */
  open: boolean[];
  /** a straight road over the canal: only the carriageway and its sidewalks, water on both sides */
  bridge: boolean;
}

const key = (i: number, j: number) => j * 4096 + i;

export class RoadTiles {
  private map = new Map<number, RoadTile>();
  readonly list: RoadTile[] = [];

  constructor(readonly grid: TileGrid) {
    grid.forEach((i, j) => {
      const spec = grid.road(i, j);
      if (!spec) return;
      const arms = DIRS.map(([dx, dz]) => grid.road(i + dx, j + dz) !== null);
      const edge = DIRS.map(([dx, dz], s) => {
        if (!arms[s]) return null;
        const n = grid.road(i + dx, j + dz)!;
        return n.width < spec.width ? n : spec;
      });
      const half = edge.map((e) => (e ? e.width / 2 : 0));
      const open = DIRS.map(([dx, dz]) => grid.zone(i + dx, j + dz) === 'driveway');
      const n = arms.filter(Boolean).length;
      const kind: TileKind = n >= 3 ? 'junction' : n === 2 ? (arms[0] === arms[2] ? 'straight' : 'corner') : n === 1 ? 'deadend' : 'isolated';
      if ((kind === 'straight' || kind === 'corner') && edge.some((e) => e && e !== spec)) {
        console.warn(`tile map: road class changes at (${i},${j}) outside a junction; expect a kerb step`);
      }
      const bridge = kind === 'straight' && DIRS.some(([dx, dz]) => grid.zone(i + dx, j + dz) === 'water');
      const t: RoadTile = { i, j, cx: grid.centerX(i), cz: grid.centerZ(j), spec, kind, arms, edge, half, open, bridge };
      this.map.set(key(i, j), t);
      this.list.push(t);
    });
  }

  at(i: number, j: number): RoadTile | undefined { return this.map.get(key(i, j)); }

  /** For a bend: the two arm sides and the cell corner the curve wraps around (local coordinates, ±TILE/2). */
  static cornerOf(t: RoadTile): { a: number; b: number; sx: number; sz: number } {
    const sides = [0, 1, 2, 3].filter((s) => t.arms[s]);
    const [a, b] = sides;
    const sx = DIRS[a][0] + DIRS[b][0], sz = DIRS[a][1] + DIRS[b][1];
    return { a, b, sx, sz };
  }

  /** Half width of a bridge deck (carriageway + sidewalks). */
  static deckHalf(t: RoadTile): number {
    return (t.arms[0] ? t.half[0] : t.half[1]) + t.spec.sidewalk;
  }

  /**
   * Is the local point (u, v) (relative to the tile centre) on the raised sidewalk?
   * Mirrors the sidewalk geometry in geometry.ts, so `groundAt` matches what you see.
   */
  static isSidewalk(t: RoadTile, u: number, v: number): boolean {
    const H = TILE / 2;
    if (t.kind === 'corner') {
      const { sx, sz } = RoadTiles.cornerOf(t);
      const d = Math.hypot(u - sx * H, v - sz * H);
      const h = t.half[RoadTiles.cornerOf(t).a];
      return d < H - h || d > H + h;
    }
    if (t.bridge) return (t.arms[0] ? Math.abs(v) : Math.abs(u)) >= (t.arms[0] ? t.half[0] : t.half[1]);
    const sx = u >= 0 ? 1 : -1, sz = v >= 0 ? 1 : -1;
    const xSide = sx > 0 ? 0 : 2, zSide = sz > 0 ? 1 : 3;
    if (t.kind === 'straight' && (t.open[zSide] || t.open[xSide])) return false;
    const ez = t.arms[xSide] ? t.half[xSide] : 0;
    const ex = t.arms[zSide] ? t.half[zSide] : 0;
    if (t.kind === 'isolated') return false;
    return Math.abs(u) >= ex && Math.abs(v) >= ez;
  }
}
