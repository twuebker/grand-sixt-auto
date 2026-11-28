import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DIRS, KERB_H, TILE, rightOf, type TileGrid } from './layout';
import { RoadTiles, type RoadTile } from './roads';

const H = TILE / 2;

/** Raised slab (sidewalk / plaza) piece: a box from y = 0 to the kerb height. */
function slab(x0: number, x1: number, z0: number, z1: number): THREE.BufferGeometry {
  return new THREE.BoxGeometry(x1 - x0, KERB_H, z1 - z0).translate((x0 + x1) / 2, KERB_H / 2, (z0 + z1) / 2).toNonIndexed();
}

/** Extrude an XZ polygon up to the kerb height. */
function extrudeXZ(pts: [number, number][], ox: number, oz: number, segments: number): THREE.BufferGeometry {
  // Shape space (x, y) = world (x, −z); rotating −90° about X turns the extrusion axis into +Y
  const shape = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: KERB_H, bevelEnabled: false, curveSegments: segments });
  g.rotateX(-Math.PI / 2).translate(ox, 0, oz);
  const ng = g.index ? g.toNonIndexed() : g;
  ng.clearGroups();
  return ng;
}

function arcPts(cx: number, cz: number, r: number, a0: number, a1: number, n: number): [number, number][] {
  const out: [number, number][] = [];
  for (let k = 0; k <= n; k++) {
    const a = a0 + ((a1 - a0) * k) / n;
    out.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
  }
  return out;
}

/** Sidewalk pieces of one road tile (world space). Must match RoadTiles.isSidewalk. */
export function tileSidewalks(t: RoadTile, arcSegments: number): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  if (t.kind === 'isolated') return out;
  if (t.kind === 'corner') {
    const { a, sx, sz } = RoadTiles.cornerOf(t);
    const h = t.half[a];
    const cx = sx * H, cz = sz * H;           // corner the bend wraps around (local)
    const aX = Math.atan2(0, -sx), aZ = Math.atan2(-sz, 0); // directions from that corner into the cell
    let da = aZ - aX;
    if (da > Math.PI) da -= Math.PI * 2;
    if (da < -Math.PI) da += Math.PI * 2;
    // inside of the bend: quarter disc
    const r1 = H - h;
    if (r1 > 0.05) out.push(extrudeXZ([[cx, cz], ...arcPts(cx, cz, r1, aX, aX + da, arcSegments)], t.cx, t.cz, arcSegments));
    // outside of the bend: the cell minus the outer disc
    const r2 = H + h;
    const outer: [number, number][] = [
      ...arcPts(cx, cz, r2, aX + da, aX, arcSegments),   // from the edge z = cz·… around to the edge x = …
      [-sx * H, sz * H], [-sx * H, -sz * H], [sx * H, -sz * H],
    ];
    out.push(extrudeXZ(outer, t.cx, t.cz, arcSegments));
    return out;
  }
  if (t.bridge) {
    // only the deck: a sidewalk strip on each side of the carriageway
    const h = t.arms[0] ? t.half[0] : t.half[1], d = RoadTiles.deckHalf(t);
    for (const s of [-1, 1]) {
      const a = s * h, b = s * d;
      out.push(t.arms[0]
        ? slab(t.cx - H, t.cx + H, t.cz + Math.min(a, b), t.cz + Math.max(a, b))
        : slab(t.cx + Math.min(a, b), t.cx + Math.max(a, b), t.cz - H, t.cz + H));
    }
    return out;
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const xSide = sx > 0 ? 0 : 2, zSide = sz > 0 ? 1 : 3;
    if (t.kind === 'straight' && t.open[zSide]) continue;
    if (t.kind === 'straight' && t.open[xSide]) continue;
    const ez = t.arms[xSide] ? t.half[xSide] : 0;
    const ex = t.arms[zSide] ? t.half[zSide] : 0;
    const xa = t.cx + sx * ex, xb = t.cx + sx * H, za = t.cz + sz * ez, zb = t.cz + sz * H;
    out.push(slab(Math.min(xa, xb), Math.max(xa, xb), Math.min(za, zb), Math.max(za, zb)));
  }
  return out;
}

export function cellSlab(grid: TileGrid, i: number, j: number): THREE.BufferGeometry {
  const x = grid.centerX(i), z = grid.centerZ(j);
  return slab(x - H, x + H, z - H, z + H);
}

/** Flat quads (one per cell), for asphalt and paved lanes. */
export function cellQuads(cells: { x: number; z: number }[], y: number): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [];
  for (const { x, z } of cells) {
    const a = [x - H, z - H], b = [x + H, z - H], c = [x + H, z + H], d = [x - H, z + H];
    for (const p of [a, d, c, a, c, b]) { pos.push(p[0], y, p[1]); nor.push(0, 1, 0); uv.push(0, 0); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

/** Collects painted lines (flat ribbons with a vertex colour) into one geometry = one draw call. */
export class PaintBuilder {
  private pos: number[] = [];
  private col: number[] = [];
  private c = new THREE.Color();
  constructor(private y = 0.03) {}

  /** A strip of half-width hw along a polyline (XZ). */
  line(pts: [number, number][], hw: number, color: THREE.ColorRepresentation): void {
    this.c.set(color);
    for (let k = 0; k < pts.length - 1; k++) {
      const [x0, z0] = pts[k], [x1, z1] = pts[k + 1];
      const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz) || 1;
      const nx = (-dz / len) * hw, nz = (dx / len) * hw;
      this.quad([x0 - nx, z0 - nz], [x0 + nx, z0 + nz], [x1 + nx, z1 + nz], [x1 - nx, z1 - nz]);
    }
  }

  /** Axis-free rectangle: centre, direction (unit) of its length, length and width. */
  rect(cx: number, cz: number, dx: number, dz: number, len: number, wid: number, color: THREE.ColorRepresentation): void {
    this.c.set(color);
    const lx = dx * len / 2, lz = dz * len / 2, wx = -dz * wid / 2, wz = dx * wid / 2;
    this.quad([cx - lx - wx, cz - lz - wz], [cx - lx + wx, cz - lz + wz], [cx + lx + wx, cz + lz + wz], [cx + lx - wx, cz + lz - wz]);
  }

  private quad(a: number[], b: number[], c: number[], d: number[]): void {
    // wind so the face points up (+Y)
    for (const p of [a, b, c, a, c, d]) { this.pos.push(p[0], this.y, p[1]); this.col.push(this.c.r, this.c.g, this.c.b); }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeVertexNormals();
    // normals from the winding may point down for some quads: force up (they are all flat)
    const n = g.getAttribute('normal') as THREE.BufferAttribute;
    for (let k = 0; k < n.count; k++) n.setXYZ(k, 0, 1, 0);
    return g;
  }
}

const WHITE = 0xe9e9e4, YELLOW = 0xd9b23c;

/** Lane markings of one road tile: centre and edge lines on straights and bends, stop lines and zebras at junctions. */
export function tileMarkings(t: RoadTile, paint: PaintBuilder): void {
  if (!t.spec.markings || t.kind === 'isolated') return;
  if (t.kind === 'straight' || t.kind === 'corner') {
    // the centre line of the tile as a polyline, then offset copies of it
    const offsetLine = (o: number): [number, number][] => {
      if (t.kind === 'straight') {
        const ax = t.arms[0] ? 1 : 0, az = 1 - ax; // along X or along Z
        return [[t.cx - ax * H - az * o, t.cz - az * H + ax * o], [t.cx + ax * H - az * o, t.cz + az * H + ax * o]];
      }
      const { sx, sz } = RoadTiles.cornerOf(t);
      const cx = t.cx + sx * H, cz = t.cz + sz * H;
      const aX = Math.atan2(0, -sx), aZ = Math.atan2(-sz, 0);
      let da = aZ - aX;
      if (da > Math.PI) da -= Math.PI * 2;
      if (da < -Math.PI) da += Math.PI * 2;
      return arcPts(cx, cz, H + o, aX, aX + da, 12);
    };
    const h = t.half[t.arms.indexOf(true)];
    for (const o of [-0.14, 0.14]) paint.line(offsetLine(o), 0.055, YELLOW);
    for (const o of [-(h - 0.5), h - 0.5]) paint.line(offsetLine(o), 0.06, WHITE);
    return;
  }
  if (t.kind !== 'junction') return;
  for (let s = 0; s < 4; s++) {
    const e = t.edge[s];
    if (!e || !e.markings) continue;
    const [dx, dz] = DIRS[s];
    const din = (s + 2) % 4;              // traffic entering through this side travels this way
    const [rx, rz] = rightOf(din);
    const hw = e.width / 2;
    // stop line across the incoming half of the road, right at the tile edge
    const sd = H - 0.3;
    paint.rect(t.cx + dx * sd + rx * hw / 2, t.cz + dz * sd + rz * hw / 2, rx, rz, hw - 0.3, 0.35, WHITE);
    // zebra crossing just inside the junction
    if (e.name !== 'street') continue;
    const zd = H - 2.6;
    for (let k = -hw + 0.9; k <= hw - 0.9; k += 1.0) {
      paint.rect(t.cx + dx * zd + rx * k, t.cz + dz * zd + rz * k, dx, dz, 3.0, 0.5, WHITE);
    }
  }
}

export function merge(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (geos.length === 0) return new THREE.BufferGeometry();
  // keep only the attributes all of them share
  const names = ['position', 'normal', 'uv'].filter((n) => geos.every((g) => g.getAttribute(n)));
  for (const g of geos) for (const n of Object.keys(g.attributes)) if (!names.includes(n)) g.deleteAttribute(n);
  const m = mergeGeometries(geos, false);
  if (!m) throw new Error('tile map: geometry merge failed');
  return m;
}
