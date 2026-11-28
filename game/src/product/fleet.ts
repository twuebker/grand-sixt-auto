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
}

// trucks and vans: a big logo on the cargo side, like the real Sixt vans; cars: on the doors
export const LINEUP: FleetLook[] = [
  { car: 'box-truck', logo: 'black', y: 1.72, z: -1.25, width: 3.2 },
  { car: 'transporter', logo: 'black', y: 1.55, z: -1.0, width: 1.95 },
  { car: 'pickup-electric', logo: 'black', y: 0.92, z: 0.55, width: 1.1 },
  { car: 'suv', logo: 'white', y: 0.9, z: 0.2, width: 1.1, paintKey: '#405573' },
  { car: 'luxury', logo: 'white', y: 0.6, z: 0.3, width: 1.4, hollowCabin: true, eye: [0.37, 1.06, -0.45], display: 'fleet/concept_black.glb' }, // its display model is black all over (body, glass, trim): one colour
  { car: 'supercar', logo: 'white', y: 0.55, z: 0.25, width: 0.95, paintKey: '#c8102e', paintTexture: true },
  { car: 'sports', logo: 'white', y: 0.6, z: 0.25, width: 1.0, paintKey: '#ad5500' },
  { car: 'premium', logo: 'black', y: 0.62, z: 0.3, width: 1.0, paintKey: '#a8a8a8' },
  { car: 'pickup', logo: 'white', y: 0.8, z: 0.4, width: 1.0 },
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
  return { ...LOGO[look.logo], center: [halfWidth - 0.3, look.y, look.z], width: look.width, depth: 1.0 };
}
