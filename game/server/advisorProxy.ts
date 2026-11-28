import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import Anthropic from '@anthropic-ai/sdk';
import { forecast, type Destination } from '../src/advisor/advisor';

/**
 * Server side of the Sixt advisor (CONTRACTS.md: the API key never reaches the browser). Mounted into the Vite dev
 * and preview servers as POST /api/advisor and GET /api/advisor/status. The key comes from SIXT_LLM_KEY in
 * game/.env.local (git-ignored); without it the status says so and the game keeps the simulated advisor.
 *
 * One POST is one customer message: Claude (through the Sixt LLM gateway's Anthropic Messages endpoint) may look up
 * the forecast, and ends its turn by asking the customer something or by showing recommendations - both are tools,
 * so the chat gets structured answers (quick replies, a date picker, car ids). The conversation history lives in the
 * browser and comes back with every request, unchanged (append-only, as preserved thinking requires).
 */
const GATEWAY = 'https://llm.orange.sixt.com';
const MODEL = 'claude-opus-5.5'; // the gateway's name for Claude Opus 5.5
const MAX_CALLS_PER_MESSAGE = 4;  // forecast lookups + the final answer
const MAX_HISTORY = 60;           // messages; then the customer is asked to start over (no history trimming)
const MAX_TEXT = 1000;            // characters per customer message
const RATE_PER_MIN = 20;          // requests per minute for this dev server (the team shares the gateway budget)

// ---------- the fleet the advisor may recommend: every car file with its own 3D model ----------
interface CarFile {
  id: string; name: string; category: string; class: string; model?: { hi: string };
  specs: { powerKw: number; drivetrain: string; zeroTo100s: number; topSpeedKmh: number; lengthMm: number; massKg: number };
  product: { seats: number; doors: number; luggageL: number; fuel: string; rangeKm?: number; cargoM3?: number; payloadKg?: number; licence: string; minAge?: number; pricePerDayEur: number; blurb: string };
}
function loadFleet(root: string): CarFile[] {
  const dir = path.join(root, 'public', 'cars');
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'car.schema.json')
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as CarFile)
    .filter((c) => c.model && c.id !== 'sedan')
    .sort((a, b) => a.product.pricePerDayEur - b.product.pricePerDayEur);
}
function fleetTable(cars: CarFile[]): string {
  return cars.map((c) => {
    const p = c.product, s = c.specs;
    const extra = [p.cargoM3 ? `${p.cargoM3} m³ cargo, ${p.payloadKg ?? '?'} kg payload` : `${p.luggageL} L boot`, p.rangeKm ? `${p.rangeKm} km range` : '', p.minAge ? `min age ${p.minAge}` : ''].filter(Boolean).join(', ');
    return `- ${c.id}: ${c.name} (${c.category}, ${c.class}); ${p.seats} seats, ${p.doors} doors; ${s.drivetrain.toUpperCase()}, ${p.fuel}, ${s.powerKw} kW, 0-100 ${s.zeroTo100s} s, ${s.topSpeedKmh} km/h; ${(s.lengthMm / 1000).toFixed(2)} m long; ${extra}; licence ${p.licence}; €${p.pricePerDayEur}/day. ${p.blurb}`;
  }).join('\n');
}

const DESTINATIONS = ['city', 'alps', 'lake', 'coast', 'moving'] as const;

function systemPrompt(cars: CarFile[]): string {
  return `You are the Sixt rental advisor in a browser test-drive game. The customer is standing on the Sixt lot, chatting with you in a small chat panel.

Find out when they travel, where to and how many people are coming, then recommend up to three cars from the fleet below that fit the trip, the season and the forecast. Skip questions the customer already answered, and ask for one missing thing at a time. Keep every message short (one to three sentences) and friendly. Always write in English, the language of the game, also when the customer writes in another language (you understand it; just answer in English). Prices are demo prices. A rental is priced per day between pick-up and return (Fri to Sun is 2 days). Without dates, suggest the coming weekend (Friday to Sunday), and never dates in the past.

Once you know the destination and the dates, look up the forecast with get_forecast; it is simulated for this demo, so present it as a forecast and do not mention that. Each of your turns ends by calling exactly one of ask_customer or show_recommendations: everything the customer reads goes in their \`message\`, so do not write text outside them.

Destination types: city (Munich or another town), alps (mountains, skiing, snow), lake (lakes, Italian road trips inland), coast (the seaside, beaches, the Riviera), moving (moving house or transporting things). The game lets the customer test-drive in the city for city and moving trips, on the highway (an open motorway) for coast and lake trips, and on a mountain road for alps trips.

Recommend only cars from this fleet, by id. Give concrete reasons from the specs and the forecast (for example all-wheel drive on snowy pass roads, 20 m³ of cargo space for moving, enough seats for the family):
${fleetTable(cars)}`;
}

function tools(cars: CarFile[]): Anthropic.Tool[] {
  const date = { type: 'string', description: 'YYYY-MM-DD' };
  const destination = { type: 'string', enum: [...DESTINATIONS] };
  return [
    {
      name: 'get_forecast',
      description: 'Weather and road conditions for a destination and dates. Call it once the destination and the dates are known.',
      strict: true,
      input_schema: {
        type: 'object',
        properties: { destination, place: { type: 'string', description: 'e.g. Munich, Garmisch, Lake Garda' }, from: date, to: date },
        required: ['destination', 'place', 'from', 'to'], additionalProperties: false,
      },
    },
    {
      name: 'ask_customer',
      description: 'Show the customer a message that asks for something still missing, with a few quick replies to tap. Ends your turn.',
      strict: true,
      input_schema: {
        type: 'object',
        properties: {
          message: { type: 'string' },
          asking: { type: 'string', enum: ['dates', 'destination', 'people', 'other'], description: '"dates" also shows a date picker' },
          quick_replies: { type: 'array', items: { type: 'string' }, description: 'up to 4 short answers, in English' },
        },
        required: ['message', 'asking', 'quick_replies'], additionalProperties: false,
      },
    },
    {
      name: 'show_recommendations',
      description: 'Show the customer your recommended cars (1 to 3, best first) for the trip. Ends your turn.',
      strict: true,
      input_schema: {
        type: 'object',
        properties: {
          message: { type: 'string', description: 'a short summary of the forecast and your advice' },
          trip: {
            type: 'object',
            properties: { from: date, to: date, destination, place: { type: 'string' }, people: { type: 'integer' } },
            required: ['from', 'to', 'destination', 'place', 'people'], additionalProperties: false,
          },
          picks: {
            type: 'array',
            items: {
              type: 'object',
              properties: { car_id: { type: 'string', enum: cars.map((c) => c.id) }, reasons: { type: 'array', items: { type: 'string' }, description: '1 to 3 short reasons' } },
              required: ['car_id', 'reasons'], additionalProperties: false,
            },
          },
        },
        required: ['message', 'trip', 'picks'], additionalProperties: false,
      },
    },
  ];
}

// ---------- the reply the chat understands ----------
interface ProxyReply {
  text: string;
  ask?: 'dates' | 'destination' | 'people' | null;
  chips?: string[];
  trip?: { from: string; to: string; destination: Destination; place: string; people: number };
  picks?: { carId: string; reasons: string[] }[];
}

const dayCount = (from: string, to: string) => Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 86400000));
function runForecast(input: Record<string, unknown>): string {
  const dest = DESTINATIONS.includes(input.destination as Destination) ? (input.destination as Destination) : 'city';
  const from = new Date(String(input.from) + 'T00:00'), days = dayCount(String(input.from), String(input.to));
  if (isNaN(+from)) return JSON.stringify({ error: 'from must be YYYY-MM-DD' });
  return JSON.stringify({ place: input.place, ...forecast(dest, from, days) });
}

/** Tool results for the tool calls of the last assistant message (the UI tools: "shown"). */
function resultsFor(content: Anthropic.ContentBlock[]): Anthropic.ToolResultBlockParam[] {
  return content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use').map((b) => ({
    type: 'tool_result', tool_use_id: b.id,
    content: b.name === 'get_forecast' ? runForecast(b.input as Record<string, unknown>) : 'Shown to the customer.',
  }));
}

function replyFrom(block: Anthropic.ToolUseBlock): ProxyReply {
  const i = block.input as Record<string, unknown>;
  if (block.name === 'ask_customer') {
    const asking = i.asking === 'dates' || i.asking === 'destination' || i.asking === 'people' ? i.asking : null;
    return { text: String(i.message ?? ''), ask: asking, chips: (Array.isArray(i.quick_replies) ? i.quick_replies.map(String) : []).slice(0, 4) };
  }
  const trip = i.trip as ProxyReply['trip'];
  const picks = (Array.isArray(i.picks) ? i.picks : []).slice(0, 3).map((p: { car_id?: unknown; reasons?: unknown }) => ({
    carId: String(p.car_id), reasons: (Array.isArray(p.reasons) ? p.reasons.map(String) : []).slice(0, 3),
  }));
  return { text: String(i.message ?? ''), ask: null, trip, picks, chips: ['Start over'] };
}

async function advise(client: Anthropic, cars: CarFile[], history: Anthropic.MessageParam[], text: string): Promise<{ history: Anthropic.MessageParam[]; reply: ProxyReply }> {
  const messages = [...history];
  const last = messages[messages.length - 1];
  // answer the tool calls of the previous turn (the customer saw the question / the cars), then the new message
  const pending = last?.role === 'assistant' && Array.isArray(last.content) ? resultsFor(last.content as Anthropic.ContentBlock[]) : [];
  messages.push({ role: 'user', content: [...pending, { type: 'text', text }] });
  const today = new Date().toISOString().slice(0, 10);
  const system: Anthropic.TextBlockParam[] = [
    { type: 'text', text: systemPrompt(cars), cache_control: { type: 'ephemeral' } },
    { type: 'text', text: `Today is ${today}.` }, // after the cache breakpoint: the date changes daily
  ];
  for (let call = 0; call < MAX_CALLS_PER_MESSAGE; call++) {
    const res = await client.messages.create({
      model: MODEL, max_tokens: 16000, system, tools: tools(cars), messages,
      output_config: { effort: 'low' }, // a short chat turn: low effort keeps it quick
    });
    messages.push({ role: 'assistant', content: res.content });
    if (res.stop_reason === 'refusal') return { history: messages, reply: { text: "Sorry, I can't help with that. Shall we look for a car for your trip?", chips: ['Start over'] } };
    const uses = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
    const final = uses.find((u) => u.name === 'ask_customer' || u.name === 'show_recommendations');
    if (final) return { history: messages, reply: replyFrom(final) };
    if (uses.length && res.stop_reason === 'tool_use') { messages.push({ role: 'user', content: resultsFor(res.content) }); continue; }
    // plain text (or max_tokens): show what there is
    const said = res.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map((b) => b.text).join('\n').trim();
    return { history: messages, reply: { text: said || 'Sorry, could you say that again?' } };
  }
  return { history: messages, reply: { text: 'Sorry, that took too long. Could you say it again in other words?' } };
}

// ---------- HTTP ----------
function readBody(req: IncomingMessage, limit = 400_000): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => { size += c.length; if (size > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
const send = (res: ServerResponse, status: number, body: unknown) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };

export function advisorProxy(key: string | undefined, root: string): Plugin {
  const client = key ? new Anthropic({ baseURL: GATEWAY, authToken: key, apiKey: null, maxRetries: 1, timeout: 60_000 }) : null;
  const cars = loadFleet(root);
  const recent: number[] = [];
  const handler = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = req.url ?? '';
    if (url.startsWith('/api/advisor/status')) return send(res, 200, { ok: !!client, model: client ? MODEL : null });
    if (!url.startsWith('/api/advisor') || req.method !== 'POST') return next();
    if (!client) return send(res, 503, { error: 'no SIXT_LLM_KEY in game/.env.local' });
    const now = Date.now();
    while (recent.length && now - recent[0] > 60_000) recent.shift();
    if (recent.length >= RATE_PER_MIN) return send(res, 429, { error: 'too many requests, wait a minute' });
    recent.push(now);
    try {
      const body = JSON.parse(await readBody(req)) as { history?: Anthropic.MessageParam[]; text?: string };
      const text = String(body.text ?? '').trim().slice(0, MAX_TEXT);
      const history = Array.isArray(body.history) ? body.history : [];
      if (!text) return send(res, 400, { error: 'empty message' });
      if (history.length > MAX_HISTORY) return send(res, 200, { history, reply: { text: 'This chat is getting long. Let\'s start over?', chips: ['Start over'] } });
      send(res, 200, await advise(client, cars, history, text));
    } catch (e) {
      const status = e instanceof Anthropic.RateLimitError ? 429 : e instanceof Anthropic.APIError ? 502 : 500;
      console.warn('[advisor]', e instanceof Error ? e.message : e);
      send(res, status, { error: e instanceof Error ? e.message : 'failed' });
    }
  };
  return {
    name: 'sixt-advisor-proxy',
    configureServer(server) { server.middlewares.use((req, res, next) => void handler(req, res, next)); },
    configurePreviewServer(server) { server.middlewares.use((req, res, next) => void handler(req, res, next)); },
  };
}
