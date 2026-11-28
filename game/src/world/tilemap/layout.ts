import * as THREE from 'three';

/**
 * The tile map: one character per 24 m × 24 m cell. Row 0 is north (−Z), column 0 is west (−X).
 * Edit the grid below to change the city; roads, sidewalks, markings and the traffic road graph are all
 * generated from it.
 *
 * Roads connect to every road cell next to them (not diagonally), so keep at least one non-road cell
 * between parallel roads. Change the road class (# = -) only at junctions; a straight or a bend that
 * joins two classes gets a kerb step (a warning is logged).
 *
 *   #  street       12 m, 2 lanes, 50 km/h, markings, crosswalks at junctions
 *   =  boulevard    14 m, 2 lanes, 80 km/h, trees on the sidewalk (top-speed test)
 *   -  old-town lane 7 m, paved, 30 km/h, no markings (tight: car size test)
 *   B  downtown building (tall)       H  residential building       O  old-town houses (low, gabled roofs)
 *   X  Sixt showroom building         S  Sixt lot (flat, marked)    s  lot driveway (opens the sidewalk to the road)
 *   P  park                           .  paved plaza                T  trees on grass        (space) open grass
 */
export const CITY_LAYOUT: readonly string[] = [
  '##############################',
  '#BB#BB#BB#BBB#OO-OO-OOOOOOOOO#',
  '#BB#BB#BB#BBB#OO-OO-OOOOOOOOO#',
  '##############---------------#',
  '#BB#BB#..#BBB#OO-OO-OO-OO-OOO#',
  '#BB#BB#BB#BBB#OO-OO-OO-OO-OOO#',
  '##############---------OO-OOO#',
  '#BB#BB#BB#BBB#OO-OOO..-OO-OOO#',
  '#BB#BB#BB#BBB#OO-OOO..-OO-OOO#',
  '##############OO-------------#',
  '#BBBBB#BBBBBB#OO-OOOOO-OOOOOO#',
  '#BBBBB#BBBBBB#OO-OOOOO-OOOOOO#',
  '==============================',
  '#SSsSS#HHHHHH#PP#TTTTTTTTT#T #',
  '#SSSSs#HHHHHH#PP##TTTTTT T#TT#',
  '#XXXHH#HHHHHH#TTT##TTT  TT##T#',
  '##############TTTT##TT  TTT#T#',
  '#HHHHH#PPPPPP#TTTTT##TTTTT##T#',
  '#HHHHH#PPPPPP#TTTTTT##TTTT#T #',
  '##############TTTTTTT##TTT##T#',
  '#HHHHH#HHHHHH#TTTT  TT##TTT#T#',
  '#HHHHH#HHHHHH#TTTT   TT##TT#T#',
  '#HHHHH#HHHHHH#TTTTTTTTTT#  #T#',
  '##############################',
];

/** Cell size in metres. A road of width w leaves (TILE − w) / 2 of sidewalk on each side. */
export const TILE = 24;
export const KERB_H = 0.15;

export interface RoadSpec {
  char: string;
  name: 'street' | 'boulevard' | 'lane';
  width: number;
  /** lane centre distance from the road centre line */
  laneOffset: number;
  /** m/s */
  speedLimit: number;
  markings: boolean;
  /** sidewalk width left in front of buildings (they extend into the road cell to meet it) */
  sidewalk: number;
}

export const ROADS: Record<string, RoadSpec> = {
  '#': { char: '#', name: 'street', width: 12, laneOffset: 3, speedLimit: 50 / 3.6, markings: true, sidewalk: 4.5 },
  '=': { char: '=', name: 'boulevard', width: 14, laneOffset: 3.5, speedLimit: 80 / 3.6, markings: true, sidewalk: 4 },
  '-': { char: '-', name: 'lane', width: 7, laneOffset: 1.75, speedLimit: 30 / 3.6, markings: false, sidewalk: 1.8 },
};

export type Zone = 'road' | 'downtown' | 'residential' | 'oldtown' | 'showroom' | 'lot' | 'driveway' | 'park' | 'plaza' | 'trees' | 'grass';

const ZONES: Record<string, Zone> = {
  '#': 'road', '=': 'road', '-': 'road',
  B: 'downtown', H: 'residential', O: 'oldtown', X: 'showroom', S: 'lot', s: 'driveway',
  P: 'park', '.': 'plaza', T: 'trees', ' ': 'grass',
};

/** Directions on the grid: 0 = east (+X), 1 = south (+Z), 2 = west (−X), 3 = north (−Z). */
export const DIRS: readonly (readonly [number, number])[] = [[1, 0], [0, 1], [-1, 0], [0, -1]];

/** Unit vector to the right of travel direction `d` (right-hand traffic drives on this side). */
export function rightOf(d: number): [number, number] {
  const [dx, dz] = DIRS[d];
  return [-dz, dx];
}

export class TileGrid {
  readonly w: number;
  readonly h: number;
  private rows: string[];

  constructor(rows: readonly string[]) {
    this.h = rows.length;
    this.w = Math.max(...rows.map((r) => r.length));
    this.rows = rows.map((r) => r.padEnd(this.w, ' '));
    for (const r of this.rows) for (const c of r) if (!(c in ZONES)) console.warn(`tile map: unknown character '${c}', treated as grass`);
  }

  char(i: number, j: number): string {
    if (i < 0 || j < 0 || i >= this.w || j >= this.h) return ' ';
    const c = this.rows[j][i];
    return c in ZONES ? c : ' ';
  }
  zone(i: number, j: number): Zone { return ZONES[this.char(i, j)]; }
  road(i: number, j: number): RoadSpec | null { return ROADS[this.char(i, j)] ?? null; }

  /** World position of a cell centre (the map is centred on the origin). */
  centerX(i: number): number { return (i - (this.w - 1) / 2) * TILE; }
  centerZ(j: number): number { return (j - (this.h - 1) / 2) * TILE; }
  center(i: number, j: number, out = new THREE.Vector3()): THREE.Vector3 { return out.set(this.centerX(i), 0, this.centerZ(j)); }

  cellAt(x: number, z: number): [number, number] {
    return [Math.round(x / TILE + (this.w - 1) / 2), Math.round(z / TILE + (this.h - 1) / 2)];
  }

  get halfX(): number { return (this.w * TILE) / 2; }
  get halfZ(): number { return (this.h * TILE) / 2; }

  forEach(fn: (i: number, j: number, c: string) => void): void {
    for (let j = 0; j < this.h; j++) for (let i = 0; i < this.w; i++) fn(i, j, this.rows[j][i]);
  }
}
