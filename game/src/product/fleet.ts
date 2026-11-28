import type { LiverySpec } from '../car/carSpec';
import type { CarExtras } from '../car/carFile';
import { LOGO } from './livery';

/**
 * The Sixt look of each rentable car that has a 3D model: which logo it carries and where. The car itself (name,
 * specs, product data, model files) is its car file in public/cars/<id>.json. The order is the display order on the
 * Sixt lot, left to right as seen from the front.
 */
export interface FleetLook {
  /** car file id (public/cars/<id>.json) */
  car: string;
  /** black letters on light paint, white letters on dark paint (the arc is orange in both) */
  logo: keyof typeof LOGO;
  /** logo centre on the side: height above the ground and position along the vehicle (+ = toward the front), m */
  y: number;
  z: number;
  /** logo width, m */
  width: number;
  /** where the logo's projector stands across the vehicle and how far it reaches (m); default just inside the widest
   *  point (the mirrors), 1 m deep. A motorbike: on its fairing, shallow, so it doesn't reach the other side */
  x?: number;
  depth?: number;
  /** one logo on the front instead of one on each side (a motorbike's fairing): centred, at height `y`, the projector
   *  at `z` (just in front of the surface) */
  front?: boolean;
  /** the model has no cabin: the drivable car draws its shell double-sided (see CarSpec.hollowCabin) */
  hollowCabin?: boolean;
  /** driver's eye (left seat) in a model with a cabin, model frame with the ground at y = 0; default: from the car's
   *  size. Models with opaque windows get a view from just in front of the windscreen instead (src/car/carFile.ts). */
  eye?: [number, number, number];
  /** a lighter model for the static display, relative to public/assets/ (default: the car file's model.hi) */
  display?: string;
  /** the body colour as the model stores it (sRGB hex): a vertex colour, or with `paintTexture` the hue of its texture.
   *  With it the customer can pick another of the car file's paints (product/paint.ts); without it the vehicle comes in
   *  one colour (vans, trucks, pickups). A model with its own paint material (the luxury car) needs it only for its
   *  display model. */
  paintKey?: string;
  paintTexture?: boolean;
  /** more body colours of the model (a body in two shades, e.g. the motorbike's tank and fairing) */
  paintKeys?: string[];
  /** the body colour key is good for white mode only: no other paints on the card */
  whiteOnly?: boolean;
  /** repaint only below this height (m), and flat surfaces facing up (bonnet, boot lid) below `paintFlatBelow`: the
   *  model's windows and roof share the body colour */
  paintBelow?: number;
  paintFlatBelow?: number;
}

/** `?white` (anywhere in the address): every vehicle comes in white (with black letters), on the lot and on its test
 *  drive, unless the customer picks another of its paints. One-colour vehicles too: their body colour is a paintKey,
 *  and with a single paint in their car file the card offers no other. */
export const whiteMode = typeof location !== 'undefined' && new URLSearchParams(location.search).has('white');
export const WHITE = '#f2f2f2';
/** the paint a vehicle shows when the customer hasn't picked one: white in white mode, else its own (null) */
export const defaultPaint = (): string | null => (whiteMode ? WHITE : null);
/** every body colour key of a vehicle */
export const paintKeysOf = (look: FleetLook | undefined): string[] => (look?.paintKey ? [look.paintKey, ...(look.paintKeys ?? [])] : []);

// trucks and vans: a big logo on the cargo side, like the real Sixt vans; cars: on the doors
export const LINEUP: FleetLook[] = [
  { car: 'box-truck', logo: 'black', y: 1.72, z: -1.25, width: 3.2 },
  { car: 'transporter', logo: 'black', y: 1.55, z: -1.0, width: 1.95 },
  { car: 'pickup-electric', logo: 'black', y: 0.92, z: 0.55, width: 1.1, paintKey: '#3b3b3b', paintKeys: ['#686868'] },
  { car: 'suv', logo: 'white', y: 0.9, z: 0.2, width: 1.1, paintKey: '#405573' },
  { car: 'luxury', logo: 'white', y: 0.6, z: 0.3, width: 1.4, hollowCabin: true, eye: [0.37, 1.06, -0.45], display: 'fleet/concept_black.glb', paintKey: '#000000', paintBelow: 1.02, paintFlatBelow: 1.15, whiteOnly: true }, // its display model: body and windows #000000 (tyres #0d0d0d, trim #454545): repainted below the window line, the glass roof stays black; white mode only; the drivable one has a paint material of its own
  { car: 'supercar', logo: 'white', y: 0.55, z: 0.25, width: 0.95, paintKey: '#c8102e', paintTexture: true },
  { car: 'sports', logo: 'white', y: 0.6, z: 0.25, width: 1.0, paintKey: '#ad5500' },
  { car: 'premium', logo: 'black', y: 0.62, z: 0.3, width: 1.0, paintKey: '#a8a8a8' },
  { car: 'pickup', logo: 'white', y: 0.8, z: 0.4, width: 1.0, paintKey: '#3f9a3a', paintTexture: true },
  { car: 'hyper-gt', logo: 'white', y: 0.55, z: 0.05, width: 0.95, paintKey: '#ff0000' }, // the fastest car on the lot
  // on the lot only for now (its car file has no model: no test ride until it has riding physics)
  { car: 'motorbike', logo: 'white', y: 0.86, z: 0.8, width: 0.24, depth: 0.45, front: true, display: 'fleet/motorbike.glb', paintKey: '#530000', paintKeys: ['#951c1c'] }, // on the front of the fairing
];

export function lookOf(carId: string): FleetLook | undefined {
  return LINEUP.find((l) => l.car === carId);
}

/** What a car file doesn't hold, for turning it into a drivable CarSpec (src/car/carFile.ts). */
/** The logo for a paint: black letters on light paint, white letters on dark (by its brightness). */
export function logoFor(hex: string): keyof typeof LOGO {
  const n = parseInt(hex.slice(1), 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55 ? 'black' : 'white';
}

/** `paint`: a colour picked instead of the model's own, which then also picks the logo's colour */
export function carExtras(carId: string, paint?: string | null): CarExtras {
  const own = lookOf(carId);
  if (!own) return {};
  const look = paint ? { ...own, logo: logoFor(paint) } : own;
  return { livery: (halfWidth) => liveryOf(look, halfWidth), hollowCabin: look.hollowCabin, eye: look.eye };
}

/** The logo of a car as a CarSpec livery. `halfWidth` is half the model's width (over the mirrors). */
export function liveryOf(look: FleetLook, halfWidth: number): LiverySpec {
  // the projector sits just inside the widest point (the mirrors) and reaches across the side panel
  return { ...LOGO[look.logo], center: [look.x ?? halfWidth - 0.3, look.y, look.z], width: look.width, depth: look.depth ?? 1.0 };
}
