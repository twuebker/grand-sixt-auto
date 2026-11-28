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

/** A building wall that faces a street or an alley: a point at the foot of the wall (its middle), the direction it
 *  faces (unit, horizontal), its width and the building's height. The night lights hang their neon on these (sky/). */
export interface StreetFront {
  x: number; z: number; nx: number; nz: number; w: number; h: number;
  /** height of a straight, flat roof edge right along this wall (roof-line neon goes there); absent when the top of
   *  the wall isn't one (a cornice, a rooftop structure, a tower stepping back) */
  top?: number;
}

/** A street lamp: the middle of its lens (the light comes out of its underside), and the direction its arm reaches
 *  out over the road (unit, horizontal). The night lights light these up (sky/streetLights.ts). */
export interface StreetLamp { x: number; y: number; z: number; dx: number; dz: number }

/** The walls of an axis-aligned building (footprint x0..x1, z0..z1) that face the streets around its block. `top`: its
 *  flat roof edge over those walls (see StreetFront), if it has one */
export function streetFronts(x0: number, x1: number, z0: number, z1: number, h: number, top?: number): StreetFront[] {
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const r = blockRect(Math.floor((cx + HALF) / PITCH), Math.floor((cz + HALF) / PITCH));
  const near = SIDEWALK + 1.2, out: StreetFront[] = [];
  if (x0 - r.x0 < near) out.push({ x: x0, z: cz, nx: -1, nz: 0, w: z1 - z0, h, top });
  if (r.x1 - x1 < near) out.push({ x: x1, z: cz, nx: 1, nz: 0, w: z1 - z0, h, top });
  if (z0 - r.z0 < near) out.push({ x: cx, z: z0, nx: 0, nz: -1, w: x1 - x0, h, top });
  if (r.z1 - z1 < near) out.push({ x: cx, z: z1, nx: 0, nz: 1, w: x1 - x0, h, top });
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
