import type { CarFile } from '../car/carFile';

/**
 * The Sixt advisor: a short chat that asks when and where the customer travels, looks at the weather and the roads
 * there, and recommends cars from the fleet, each with a test drive in a matching environment (the city, or the
 * snowy mountain road).
 *
 * `Advisor` is the interface the chat UI (chat.ts) talks to. Two implementations: `LlmAdvisor` (llmAdvisor.ts, the
 * default) asks Claude through the game's server (server/advisorProxy.ts; CONTRACTS.md: no API key in client code);
 * `MockAdvisor` below needs no AI - scripted questions, keyword understanding (English and Chinese), rule-based
 * scoring - and takes over when the AI isn't available (or with `?advisor=mock`). Both use the simulated forecast
 * and the test-drive routing below.
 */

export type Destination = 'city' | 'alps' | 'lake' | 'coast' | 'moving';
/** Where the test drive happens: the city, the mountain road (snowy when the forecast says snow), the highway (the
 *  open road; with traffic=jam in rush hour). */
export type TestEnv = 'city' | 'mountain' | 'snowy-mountain' | 'highway' | 'highway-jam';

/** The test drive follows the trip: moving house and Munich drive in the city, the seaside and the lakes on the
 *  highway's open road (the long drive there), the Alps on the mountain road, with snow on it when the forecast has
 *  snow. */
export function testEnvFor(trip: Trip, w: Weather): TestEnv {
  if (trip.destination === 'city' || trip.destination === 'moving') return 'city';
  if (trip.destination === 'coast' || trip.destination === 'lake') return 'highway';
  return w.snow ? 'snowy-mountain' : 'mountain';
}

export interface Trip { from: Date; to: Date; days: number; destination: Destination; place: string; people: number }
export interface Weather { summary: string; tempMin: number; tempMax: number; snow: boolean; roads: string }
export interface Recommendation { car: CarFile; reasons: string[]; totalEur: number; env: TestEnv }

/** What the customer answered: free text, or a structured answer from the chat's controls. */
export interface UserInput { text?: string; dates?: { from: Date; to: Date } }

export interface AdvisorReply {
  text: string;
  /** what the next answer is about (the chat shows the matching controls) */
  ask?: 'dates' | 'destination' | 'people' | null;
  /** quick answers to offer */
  chips?: string[];
  trip?: Trip;
  weather?: Weather;
  picks?: Recommendation[];
}

export interface Advisor {
  start(): AdvisorReply;
  send(input: UserInput): Promise<AdvisorReply>;
  /** shown in the chat header, e.g. "AI" or "Demo" */
  readonly label?: string;
}

const DAY = 86400000;
const dayOnly = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const fmt = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/** Next Friday to Sunday, from `now`. */
export function thisWeekend(now = new Date()): { from: Date; to: Date } {
  const d = dayOnly(now), toFri = (5 - d.getDay() + 7) % 7;
  const from = new Date(d.getTime() + toFri * DAY);
  return { from, to: new Date(from.getTime() + 2 * DAY) };
}

// ---------- understanding the answers (keywords; the LLM version replaces this) ----------
const DEST_WORDS: [Destination, RegExp, string][] = [
  ['moving', /mov(e|ing)|furniture|ikea|umzug|搬家|搬运|家具/i, 'moving house'],
  ['alps', /ski|alp|mountain|snow|berg|garmisch|innsbruck|zugspitze|dolomit|滑雪|雪山|山区|山路|阿尔卑斯|下雪/i, 'the Alps'],
  ['coast', /coast|beach|seaside|\bsea\b|riviera|amalfi|c[oô]te d|\bnice\b|mallorca|sardini|algarve|海边|海滩|沙滩|海岸|海滨/i, 'the coast'],
  ['lake', /lake|garda|italy|see\b|湖|意大利/i, 'Lake Garda'],
  ['city', /city|munich|münchen|town|downtown|urban|城市|市区|慕尼黑|城里/i, 'Munich'],
];
export function parseDestination(text: string): { destination: Destination; place: string } | null {
  for (const [destination, re, place] of DEST_WORDS) if (re.test(text)) return { destination, place };
  return null;
}
export function parsePeople(text: string): number | null {
  if (/just me|alone|myself|solo|一个人|我自己|就我/i.test(text)) return 1;
  // a number with a counting word first ("4 people", "四口", "三个人"), so "一家四口" reads 4, not 1
  const m = /([1-9]|[一二两三四五六七八九])\s*(people|persons?|adults|个人|人|口|位)/i.exec(text)
    ?? (/family|kids|children|家人|全家|孩子|一家/i.test(text) ? ['', '4'] : null)
    ?? /(\d+)/.exec(text) ?? /([一二两三四五六七八九])/.exec(text);
  if (!m) return null;
  const zh: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  return Math.min(9, Math.max(1, zh[m[1]] ?? parseInt(m[1], 10)));
}
export function parseDates(text: string, now = new Date()): { from: Date; to: Date } | null {
  const today = dayOnly(now);
  const exact = parseExactDates(text, today);
  if (exact) return exact;
  if (/weekend|周末/i.test(text)) return thisWeekend(now);
  if (/christmas|xmas|圣诞/i.test(text)) { const y = today.getMonth() === 11 && today.getDate() > 27 ? today.getFullYear() + 1 : today.getFullYear(); return { from: new Date(y, 11, 23), to: new Date(y, 11, 28) }; }
  const days = /(\d+)\s*(days?|天)/i.exec(text) ?? (/(a|one|1)\s*week|一周|一个星期/i.test(text) ? ['', '7'] : null);
  if (days) { const from = new Date(today.getTime() + DAY); return { from, to: new Date(from.getTime() + (parseInt(days[1], 10) - 1) * DAY) }; }
  if (/tomorrow|明天/i.test(text)) { const from = new Date(today.getTime() + DAY); return { from, to: new Date(from.getTime() + DAY) }; }
  return null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** Dates written out: "2027-07-10 to 2027-07-17", "2027年6月10号到14号", "6月10日-6月14日", "June 10 to 14",
 *  "10–14 June". Without a year: this year, or next year once the day has passed. One date alone: three days. */
function parseExactDates(text: string, today: Date): { from: Date; to: Date } | null {
  const make = (y: number | null, m: number, d: number) => {
    let date = new Date(y ?? today.getFullYear(), m, d);
    if (y === null && date < today) date = new Date(today.getFullYear() + 1, m, d);
    return date;
  };
  const span = (from: Date, to: Date | null) => {
    if (isNaN(from.getTime())) return null;
    let end = to && !isNaN(to.getTime()) ? to : new Date(from.getTime() + 2 * DAY);
    if (end < from) end = new Date(end.getFullYear() + 1, end.getMonth(), end.getDate());
    return { from, to: end };
  };
  const iso = [...text.matchAll(/(\d{4})-(\d{1,2})-(\d{1,2})/g)];
  if (iso.length) {
    const d = (k: RegExpMatchArray) => new Date(+k[1], +k[2] - 1, +k[3]);
    return span(d(iso[0]), iso[1] ? d(iso[1]) : null);
  }
  const zh = /(?:(\d{4})年)?(\d{1,2})月(\d{1,2})[号日]?(?:\s*(?:到|至|-|–|~)\s*(?:(\d{1,2})月)?(\d{1,2})[号日]?)?/.exec(text);
  if (zh) {
    const y = zh[1] ? +zh[1] : null, from = make(y, +zh[2] - 1, +zh[3]);
    return span(from, zh[5] ? new Date(from.getFullYear(), (zh[4] ? +zh[4] : +zh[2]) - 1, +zh[5]) : null);
  }
  const mon = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
  const md = new RegExp(`${mon}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*(?:-|–|to|until|till)\\s*(?:${mon}\\s+)?(\\d{1,2}))?`, 'i').exec(text);
  if (md) {
    const m = MONTHS.indexOf(md[1].toLowerCase()), from = make(null, m, +md[2]);
    return span(from, md[4] ? new Date(from.getFullYear(), md[3] ? MONTHS.indexOf(md[3].toLowerCase()) : m, +md[4]) : null);
  }
  const dm = new RegExp(`(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*(?:-|–|to|until|till)\\s*(\\d{1,2})(?:st|nd|rd|th)?)?\\s+(?:of\\s+)?${mon}`, 'i').exec(text);
  if (dm) {
    const m = MONTHS.indexOf(dm[3].toLowerCase()), from = make(null, m, +dm[1]);
    return span(from, dm[2] ? new Date(from.getFullYear(), m, +dm[2]) : null);
  }
  return null;
}

// ---------- the simulated forecast ----------
/** Deterministic pseudo-forecast for a destination and dates (the real advisor asks a weather service). */
export function forecast(dest: Destination, from: Date, days: number): Weather {
  const m = from.getMonth(), winter = m <= 2 || m >= 10, summer = m >= 5 && m <= 8;
  const wob = ((from.getDate() * 7 + days * 3) % 5) - 2; // a little day-to-day variation, stable per trip
  if (dest === 'alps') {
    if (winter) return { summary: `Snow on ${Math.max(1, Math.round(days / 2))} of ${days} days`, tempMin: -9 + wob, tempMax: -1 + wob, snow: true, roads: 'snow-covered pass roads, winter tyres required, chains possible above 1500 m' };
    return { summary: summer ? 'Mostly sunny, afternoon storms possible' : 'Changeable, cool', tempMin: summer ? 9 : 2, tempMax: summer ? 22 + wob : 12 + wob, snow: false, roads: 'dry, winding mountain roads' };
  }
  if (dest === 'coast') {
    if (summer) return { summary: 'Hot and sunny, a sea breeze', tempMin: 21, tempMax: 31 + wob, snow: false, roads: 'dry, winding coast roads, busy near the beaches' };
    return { summary: winter ? 'Mild, windy, some rain' : 'Pleasant, mostly sunny', tempMin: winter ? 7 : 13, tempMax: winter ? 14 + wob : 22 + wob, snow: false, roads: winter ? 'wet coast roads' : 'dry coast roads' };
  }
  if (dest === 'lake') {
    if (summer) return { summary: 'Sunny and warm', tempMin: 19, tempMax: 30 + wob, snow: false, roads: 'dry, busy lakeside roads' };
    return { summary: winter ? 'Cool, some rain' : 'Mild, mixed', tempMin: winter ? 2 : 9, tempMax: winter ? 9 + wob : 18 + wob, snow: false, roads: winter ? 'wet roads, snow on the Brenner pass on the way' : 'mostly dry' };
  }
  if (winter) return { summary: 'Cold, chance of sleet', tempMin: -3 + wob, tempMax: 4 + wob, snow: m === 0 || m === 11, roads: 'wet or slushy city streets' };
  return { summary: summer ? 'Warm and sunny' : 'Mild with showers', tempMin: summer ? 15 : 6, tempMax: summer ? 27 + wob : 14 + wob, snow: false, roads: 'city traffic' };
}

// ---------- the recommendation ----------
const isSporty = (c: CarFile) => c.class === 'sports' || c.class === 'convertible';
export function recommend(cars: CarFile[], trip: Trip, w: Weather): Recommendation[] {
  const env = testEnvFor(trip, w);
  // (a motorbike without a drivable model yet can't be test-ridden: not recommended until it can)
  const scored = cars.filter((c) => c.product.seats >= trip.people && !(c.category === 'motorbike' && !c.model)).map((c) => {
    const s = c.specs, p = c.product, reasons: string[] = [];
    let score = 0;
    const add = (v: number, why?: string) => { score += v; if (why && v > 0) reasons.push(why); };
    if (trip.destination === 'moving') {
      add((p.cargoM3 ?? 0) / 3, p.cargoM3 ? `${p.cargoM3} m³ of cargo space${p.payloadKg ? `, ${(p.payloadKg / 1000).toFixed(1)} t payload` : ''}` : undefined);
      add(c.category === 'car' || c.category === 'motorbike' ? -4 : 2, p.licence === 'B' ? 'drivable with a normal (B) licence' : undefined);
    } else {
      add(c.category === 'car' ? 0 : c.category === 'van' ? -2 : -4);
      if (c.category === 'motorbike' && (w.snow || trip.destination === 'alps' && w.tempMax < 8)) add(-6); // no bike in the snow
    }
    if (w.snow || trip.destination === 'alps') {
      if (s.drivetrain === 'awd') add(4, 'all-wheel drive for snowy pass roads');
      else if (s.drivetrain === 'fwd') add(1, 'front-wheel drive, steady in the snow');
      else add(-3);
      if (c.class === 'suv') add(2, 'high ground clearance for snow and ruts');
      if (isSporty(c)) add(-4);
      if (s.aids.stability && s.aids.traction) add(0.5);
      if (p.fuel === 'electric') add(-0.5);
      if (p.luggageL >= 450) add(1, `${p.luggageL} L of boot space for skis and luggage`);
    }
    if (trip.destination === 'coast') {
      if (c.class === 'convertible') add(4, 'top down along the sea');
      else if (isSporty(c) && trip.people <= 2) add(2.5, 'made for winding coast roads');
      if (p.luggageL >= 400) add(1, `${p.luggageL} L of boot space for beach gear`);
    }
    if (trip.destination === 'lake' && !w.snow) {
      if (isSporty(c) && trip.people <= 2) add(3, 'made for winding lakeside roads');
      if (p.luggageL >= 400) add(1, `${p.luggageL} L of boot space`);
    }
    if (trip.destination === 'city') {
      if (s.lengthMm < 4800) add(1.5, `easy to park (${(s.lengthMm / 1000).toFixed(1)} m long)`);
      if (p.fuel === 'electric' || p.fuel === 'hybrid') add(1, p.fuel === 'electric' ? 'electric: quiet and cheap in city traffic' : 'hybrid: efficient in stop-and-go traffic');
      if (s.lengthMm > 5500) add(-2);
    }
    if (trip.people >= 4) add(p.seats >= 5 ? 2 : 0, p.seats >= 5 ? `${p.seats} seats for the whole group` : undefined);
    if (trip.people === 1 && isSporty(c) && !w.snow) add(1, 'a treat for a solo trip');
    add(-p.pricePerDayEur / 250);
    return { car: c, score, reasons: reasons.slice(0, 3), totalEur: p.pricePerDayEur * trip.days, env };
  });
  return scored.sort((a, b) => b.score - a.score).slice(0, 3).map(({ score: _s, ...r }) => r);
}

// ---------- the scripted conversation ----------
/** The advisor without AI: asks for the dates, the destination and the people, then recommends. */
export class MockAdvisor implements Advisor {
  private dates: { from: Date; to: Date } | null = null;
  private dest: { destination: Destination; place: string } | null = null;
  private people: number | null = null;
  private asked: AdvisorReply['ask'] = null;
  constructor(private cars: () => Promise<CarFile[]>) {}

  start(): AdvisorReply {
    this.dates = this.dest = null; this.people = null; this.asked = 'dates';
    return {
      text: "Hi, I'm your Sixt advisor (demo: answers are simulated). Let's find the right car for your trip. When do you need it?",
      ask: 'dates', chips: ['This weekend', 'One week from tomorrow', 'Christmas holidays'],
    };
  }

  async send(input: UserInput): Promise<AdvisorReply> {
    const text = input.text ?? '';
    // take whatever the answer contains (people often say several things at once)
    if (input.dates) this.dates = input.dates;
    else if (!this.dates && text) this.dates = parseDates(text);
    if (text) this.dest = parseDestination(text) ?? this.dest;
    // a number counts as people only when asked for them, or next to a word for people ("5 days" is not 5 people)
    if (text && (this.asked === 'people' || /people|persons?|adults|family|kids|\bme\b|人|家/i.test(text))) this.people = parsePeople(text) ?? this.people;
    const reply = await this.next();
    this.asked = reply.ask ?? null;
    return reply;
  }

  private async next(): Promise<AdvisorReply> {

    if (!this.dates) return { text: "Sorry, I didn't catch the dates. Pick them below, or tell me e.g. \"this weekend\" or \"5 days\".", ask: 'dates', chips: ['This weekend', 'One week from tomorrow'] };
    const days = Math.max(1, Math.round((dayOnly(this.dates.to).getTime() - dayOnly(this.dates.from).getTime()) / DAY) + 1);
    if (!this.dest) return {
      text: `${fmt(this.dates.from)} to ${fmt(this.dates.to)}, ${days} day${days > 1 ? 's' : ''}. Where are you heading?`,
      ask: 'destination', chips: ['Around Munich', 'Ski trip to the Alps', 'Lake Garda road trip', 'Moving house'],
    };
    if (!this.people) return { text: `${this.dest.place}, nice. How many people are travelling?`, ask: 'people', chips: ['Just me', '2 people', 'Family of 4–5'] };

    const trip: Trip = { from: this.dates.from, to: this.dates.to, days, destination: this.dest.destination, place: this.dest.place, people: this.people };
    const weather = forecast(trip.destination, trip.from, days);
    const picks = recommend(await this.cars(), trip, weather);
    const where = trip.destination === 'moving' ? 'Munich' : trip.place;
    return {
      text: `Forecast for ${where}, ${fmt(trip.from)}–${fmt(trip.to)} (simulated): ${weather.summary}, ${weather.tempMin} to ${weather.tempMax} °C; ${weather.roads}. `
        + `Here is what I'd take, and you can try each one ${{ city: 'in the city', mountain: 'on a mountain road', 'snowy-mountain': 'on a snowy mountain road', highway: 'on the highway', 'highway-jam': 'in a highway jam' }[testEnvFor(trip, weather)]} first:`,
      ask: null, trip, weather, picks, chips: ['Start over'],
    };
  }
}
