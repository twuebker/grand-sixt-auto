import type { CarFile } from '../car/carFile';

/**
 * The customer's booking as it takes shape over the visit: the car they test-drove, the dates the advisor learned, the
 * protection they added after a crash, the extras picked at checkout. Kept for the browser session (sessionStorage),
 * so it survives the page loads between the lot and the test drives.
 *
 * Options follow what SIXT offers when booking (sixt.com help centre: protection packages, add-ons, mileage):
 * Basic / Smart / All Inclusive protection, a mileage package or unlimited kilometres, an additional driver, child
 * seats, navigation, the refuelling (or recharging) service and winter tyres. All prices here are demo prices.
 */
export type Tier = 'basic' | 'smart' | 'all';
export type ExtraId = 'driver' | 'child' | 'gps' | 'refuel' | 'winter';

export interface Booking {
  car?: string;
  /** yyyy-mm-dd */
  from?: string;
  to?: string;
  protection?: Tier;
  /** the colour picked per car (car id → hex), from the car file's paints */
  paint?: Record<string, string>;
  unlimitedKm?: boolean;
  extras: Partial<Record<ExtraId, boolean>>;
  /** protection offers turned down so far, and what the uncovered dents of this visit would have cost */
  declined: number;
  owed: number;
}

const KEY = 'sixt.booking';

export function booking(): Booking {
  try {
    const b = JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Partial<Booking>;
    // (an older build stored protection as true/false: read that as no package)
    if (typeof b.protection !== 'string') delete b.protection;
    return { extras: {}, declined: 0, owed: 0, ...b };
  } catch { return { extras: {}, declined: 0, owed: 0 }; }
}

export function saveBooking(patch: Partial<Booking>): Booking {
  const b = { ...booking(), ...patch };
  try { sessionStorage.setItem(KEY, JSON.stringify(b)); } catch { /* private mode: this page only */ }
  return b;
}

export const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const eur = (n: number) => '€' + Math.round(n).toLocaleString('en-US');
const round50 = (n: number) => Math.round(n / 50) * 50;

export const TIER_NAME: Record<Tier, string> = { basic: 'Basic', smart: 'Smart', all: 'All Inclusive' };

/** Demo prices for a car: the protection upgrades and unlimited kilometres per day, the Basic deductible, and what a
 *  crash costs to repair. */
export function prices(file: CarFile | null) {
  const day = file?.product.pricePerDayEur ?? 70, big = file?.category === 'van' || file?.category === 'truck';
  return {
    day,
    deductible: big ? 1500 : day < 100 ? 1100 : day < 200 ? 1500 : 2500,
    /** Smart lowers the deductible, All Inclusive takes it to €0 */
    smartDeductible: big ? 400 : day < 100 ? 300 : day < 200 ? 450 : 700,
    tier: { basic: 0, smart: Math.round(day * 0.12 + 8), all: Math.round(day * 0.2 + 13) } as Record<Tier, number>,
    unlimitedKm: Math.round(day * 0.15 + 6),
    /** km a day included without unlimited kilometres */
    kmPerDay: big ? 150 : 250,
    repair: (kmh: number, lampsBroken: number) => round50((350 + kmh * kmh * 2.2 + lampsBroken * 450) * (0.7 + day / 150)),
  };
}

export interface Extra { id: ExtraId; icon: string; name: string; perDay?: number; once?: number; hint: string }
/** The add-ons, for a car (electric: recharging instead of refuelling). Winter tyres only in the cold months. */
export function extrasFor(file: CarFile | null, from?: string): Extra[] {
  const ev = file?.product.fuel === 'electric';
  const month = from ? +from.slice(5, 7) : new Date().getMonth() + 1;
  const list: Extra[] = [
    { id: 'driver', icon: '👥', name: 'Extra driver', perDay: 12, hint: 'Share the wheel' },
    { id: 'child', icon: '👶', name: 'Child seat', perDay: 9, hint: 'Baby, toddler or booster' },
    { id: 'gps', icon: '🧭', name: 'Navigation', perDay: 8, hint: 'Never lost' },
    { id: 'refuel', icon: ev ? '🔌' : '⛽', name: ev ? 'Recharging service' : 'Refuelling service', once: ev ? 39 : 59, hint: ev ? 'Return it flat' : 'Return it empty' },
  ];
  if (month >= 11 || month <= 3) list.push({ id: 'winter', icon: '❄️', name: 'Winter tyres', perDay: 10, hint: 'Snow-ready grip' });
  return list;
}

/** Days between the dates (at least 1), and the total of a booking for a car. */
export function quote(b: Booking, file: CarFile | null) {
  const p = prices(file);
  const from = b.from ? new Date(b.from) : null, to = b.to ? new Date(b.to) : null;
  const days = from && to ? Math.max(1, Math.round((to.getTime() - from.getTime()) / 86400000)) : 3;
  const lines: { label: string; eur: number }[] = [{ label: `${file?.name ?? 'Car'} · ${days} day${days > 1 ? 's' : ''}`, eur: p.day * days }];
  const tier = b.protection ?? 'basic';
  if (tier !== 'basic') lines.push({ label: `${TIER_NAME[tier]} protection`, eur: p.tier[tier] * days });
  if (b.unlimitedKm) lines.push({ label: 'Unlimited km', eur: p.unlimitedKm * days });
  for (const x of extrasFor(file, b.from)) if (b.extras[x.id]) lines.push({ label: x.name, eur: (x.perDay ?? 0) * days + (x.once ?? 0) });
  return { days, lines, total: lines.reduce((s, l) => s + l.eur, 0), p };
}
