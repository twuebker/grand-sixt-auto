/**
 * City grid layout. Everything that needs to know where roads, lanes and
 * sidewalks are (world builder, traffic, pedestrians) reads it from here.
 *
 *   road i (i = 0..GRID) runs along both axes at coordinate roadCoord(i)
 *   block (bx, bz) sits between roads bx..bx+1 and bz..bz+1
 */
export const GRID = 5;            // blocks per axis
export const ROAD_W = 12;         // full road width (2 lanes + gutters)
export const BLOCK = 56;          // block size incl. sidewalk
export const SIDEWALK = 3.5;      // sidewalk width around each block
export const CURB_H = 0.15;       // sidewalk height
export const PITCH = BLOCK + ROAD_W;
export const HALF = (GRID * PITCH) / 2;
export const LANE_OFFSET = 3;     // lane centre distance from road centreline (right-hand traffic)
export const CITY_EXTENT = HALF + ROAD_W / 2;
export const PARK_BLOCKS = new Set(['2,2']);

export function roadCoord(i: number): number {
  return -HALF + i * PITCH;
}

export interface BlockRect { bx: number; bz: number; x0: number; x1: number; z0: number; z1: number; park: boolean }

export function blockRect(bx: number, bz: number): BlockRect {
  const x0 = roadCoord(bx) + ROAD_W / 2;
  const z0 = roadCoord(bz) + ROAD_W / 2;
  return { bx, bz, x0, x1: x0 + BLOCK, z0, z1: z0 + BLOCK, park: PARK_BLOCKS.has(`${bx},${bz}`) };
}

export function allBlocks(): BlockRect[] {
  const out: BlockRect[] = [];
  for (let bx = 0; bx < GRID; bx++) for (let bz = 0; bz < GRID; bz++) out.push(blockRect(bx, bz));
  return out;
}

/** Small deterministic PRNG so the city looks the same every load. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
