import type { CarFile } from '../car/carFile';
import { forecast, testEnvFor, type Advisor, type AdvisorReply, type Destination, type Trip, type UserInput } from './advisor';

/**
 * The advisor with AI: the same `Advisor` interface as the simulated one, answered by Claude through the game's own
 * server (POST /api/advisor, server/advisorProxy.ts - the API key stays on the server). The browser keeps the
 * conversation and sends it back each time, unchanged.
 *
 * When the server can't answer (no key, no server in a static build, offline, rate limit), it says so once and the
 * simulated advisor takes over for the rest of the chat, so the lot always works.
 */
interface ProxyReply {
  text: string;
  ask?: 'dates' | 'destination' | 'people' | null;
  chips?: string[];
  trip?: { from: string; to: string; destination: Destination; place: string; people: number };
  picks?: { carId: string; reasons: string[] }[];
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const DAY = 86400000;

export class LlmAdvisor implements Advisor {
  private history: unknown[] = [];
  private offline = false;

  constructor(private cars: () => Promise<CarFile[]>, private fallback: Advisor) {}

  /** shown in the chat header */
  get label(): string { return this.offline ? 'Demo' : 'AI'; }

  start(): AdvisorReply {
    this.history = [];
    if (this.offline) return this.fallback.start();
    return {
      text: "Hi, I'm your Sixt advisor. Tell me about your trip: when are you going, where to, and who's coming along?",
      ask: 'dates', chips: ['Ski weekend in the Alps', 'Moving house in Munich', 'Road trip to Lake Garda'],
    };
  }

  async send(input: UserInput): Promise<AdvisorReply> {
    if (this.offline) return this.fallback.send(input);
    const text = input.dates ? `From ${iso(input.dates.from)} to ${iso(input.dates.to)}` : (input.text ?? '');
    try {
      const r = await fetch(`${import.meta.env.BASE_URL}api/advisor`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ history: this.history, text }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const { history, reply } = (await r.json()) as { history: unknown[]; reply: ProxyReply };
      this.history = history;
      return await this.toReply(reply);
    } catch (e) {
      console.warn('advisor: the AI is not available, using the simulated advisor', e);
      this.offline = true;
      this.fallback.start();
      const next = await this.fallback.send(input);
      return { ...next, text: `(The AI advisor is offline, so I'm the demo advisor now.) ${next.text}` };
    }
  }

  private async toReply(r: ProxyReply): Promise<AdvisorReply> {
    if (!r.trip || !r.picks?.length) return { text: r.text, ask: r.ask ?? null, chips: r.chips };
    const from = new Date(r.trip.from + 'T00:00'), to = new Date(r.trip.to + 'T00:00');
    const days = Math.max(1, Math.round((to.getTime() - from.getTime()) / DAY) + 1);
    const trip: Trip = { from, to, days, destination: r.trip.destination, place: r.trip.place, people: r.trip.people };
    const weather = forecast(trip.destination, from, days); // the same forecast the AI was given
    const env = testEnvFor(trip, weather);
    const byId = new Map((await this.cars()).map((c) => [c.id, c]));
    const picks = r.picks.flatMap((p) => {
      const car = byId.get(p.carId);
      return car ? [{ car, reasons: p.reasons, totalEur: car.product.pricePerDayEur * days, env }] : [];
    });
    return { text: r.text, ask: null, chips: r.chips ?? ['Start over'], trip, weather, picks };
  }
}
