import { isTyping } from '../input/input';
import { thisWeekend, type Advisor, type AdvisorReply, type Recommendation, type TestEnv } from './advisor';
import { saveBooking } from '../product/booking';

/**
 * The advisor chat on the Sixt lot: a launcher button ("Ask the Sixt advisor", or T), and a panel with the
 * conversation, quick answers, a date picker when it asks for dates, and the recommended cars with "Show me" (walk to
 * the car on the lot) and "Test drive" (in the environment that matches the trip). Talks to an `Advisor` (advisor.ts).
 */
const CSS = `
.adv-launch { position: fixed; left: 16px; bottom: 16px; z-index: 40; display: flex; align-items: center; gap: 8px; padding: 11px 15px;
  border: 0; border-radius: 14px; background: #ff5f00; color: #111; font: 800 14px system-ui, -apple-system, 'Segoe UI', sans-serif;
  cursor: pointer; box-shadow: 0 8px 24px rgba(0,0,0,.35); }
.adv-launch:hover { background: #ff7a26; }
.adv-launch kbd { font: 700 11px system-ui, sans-serif; padding: 2px 6px; border-radius: 5px; background: rgba(0,0,0,.18); }
.adv-launch.hidden { display: none; }
.adv { position: fixed; left: 16px; top: 16px; bottom: 16px; width: 380px; z-index: 45; display: flex; flex-direction: column;
  background: rgba(16,16,18,.95); color: #eee; border-radius: 18px; box-shadow: 0 20px 60px rgba(0,0,0,.5);
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; transform: translateX(-30px); opacity: 0; pointer-events: none;
  transition: transform .25s cubic-bezier(.2,.8,.2,1), opacity .2s; }
.adv.open { transform: none; opacity: 1; pointer-events: auto; }
.adv-head { display: flex; align-items: center; gap: 10px; padding: 16px 18px 12px; border-bottom: 1px solid rgba(255,255,255,.08); }
.adv-head img { height: 18px; }
.adv-head b { font-size: 15px; flex: 1; }
.adv-head small { font-size: 10px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: #111; background: #ffb07a; padding: 3px 6px; border-radius: 5px; }
.adv-x { background: none; border: 0; color: #aaa; font-size: 22px; cursor: pointer; }
.adv-log { flex: 1; overflow-y: auto; padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
.adv-msg { max-width: 88%; padding: 10px 13px; border-radius: 14px; font-size: 14px; line-height: 1.45; white-space: pre-wrap; }
.adv-msg.bot { background: rgba(255,255,255,.07); border-bottom-left-radius: 4px; align-self: flex-start; }
.adv-msg.me { background: #ff5f00; color: #111; font-weight: 600; border-bottom-right-radius: 4px; align-self: flex-end; }
.adv-msg.typing { color: #999; font-style: italic; }
.adv-pick { align-self: stretch; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.1); border-radius: 14px; padding: 12px 14px; }
.adv-pick h4 { margin: 0 0 2px; font-size: 16px; display: flex; justify-content: space-between; gap: 8px; }
.adv-pick h4 span { color: #ff8a3d; font-size: 14px; white-space: nowrap; }
.adv-pick ul { margin: 6px 0 10px; padding-left: 18px; font-size: 13px; color: #cfcfcf; line-height: 1.45; }
.adv-pick .row { display: flex; gap: 8px; }
.adv-pick button { flex: 1; border-radius: 10px; padding: 9px 8px; font: 700 13px system-ui, sans-serif; cursor: pointer; border: 1px solid rgba(255,255,255,.2); background: rgba(255,255,255,.06); color: #eee; }
.adv-pick button.go { background: #ff5f00; border-color: #ff5f00; color: #111; }
.adv-ctl { padding: 10px 14px 14px; border-top: 1px solid rgba(255,255,255,.08); display: flex; flex-direction: column; gap: 8px; }
.adv-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.adv-chips button { border: 1px solid rgba(255,255,255,.2); background: rgba(255,255,255,.06); color: #eee; border-radius: 999px; padding: 6px 11px; font: 600 12px system-ui, sans-serif; cursor: pointer; }
.adv-chips button:hover { border-color: #ff5f00; color: #ff8a3d; }
.adv-dates { display: flex; gap: 6px; align-items: center; font-size: 12px; color: #999; }
.adv-dates input { flex: 1; min-width: 0; background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.15); color: #eee; border-radius: 8px; padding: 6px; font: 13px system-ui, sans-serif; color-scheme: dark; }
.adv-dates button, .adv-send button { background: #ff5f00; border: 0; border-radius: 8px; padding: 7px 12px; font: 800 13px system-ui, sans-serif; color: #111; cursor: pointer; }
.adv-send { display: flex; gap: 6px; }
.adv-send input { flex: 1; background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.15); color: #eee; border-radius: 10px; padding: 9px 11px; font: 14px system-ui, sans-serif; }
@media (max-width: 700px) {
  .adv { left: 0; right: 0; top: auto; bottom: 0; width: auto; height: 82vh; border-radius: 18px 18px 0 0; transform: translateY(40px); }
  .adv-launch { left: 50%; transform: translateX(-50%); bottom: auto; top: 52px; }
  .adv-launch kbd { display: none; }
}`;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const ENV_LABEL: Record<TestEnv, string> = { city: 'City', mountain: 'Mountain road', 'snowy-mountain': 'Snowy mountain road', highway: 'Highway', 'highway-jam': 'Highway, rush hour' };

export interface ChatActions {
  /** walk to this car on the lot and open its card (its test drive in `env`) */
  show(carId: string, env: TestEnv): void;
  /** leave for a test drive of this car in this environment */
  testDrive(carId: string, env: TestEnv): void;
}

export class AdvisorChat {
  private panel: HTMLDivElement;
  private log: HTMLDivElement;
  private ctl: HTMLDivElement;
  private launch: HTMLButtonElement;
  private started = false;
  private busyUntil = 0;

  /** `launcher: false`: no "Ask the Sixt advisor" button (opened from the menu, src/product/visit.ts) */
  constructor(private advisor: Advisor, private actions: ChatActions, opts: { launcher?: boolean } = {}) {
    if (!document.getElementById('adv-css')) {
      const st = document.createElement('style');
      st.id = 'adv-css';
      st.textContent = CSS;
      document.head.appendChild(st);
    }
    this.launch = document.createElement('button');
    this.launch.className = 'adv-launch';
    this.launch.innerHTML = 'Ask the Sixt advisor <kbd>T</kbd>';
    this.launch.addEventListener('click', () => this.open());
    if (opts.launcher !== false) document.body.appendChild(this.launch);

    this.panel = document.createElement('div');
    this.panel.className = 'adv';
    this.panel.innerHTML = `
      <div class="adv-head"><img src="${import.meta.env.BASE_URL}assets/livery/sixt_white.webp" alt="Sixt"><b>Advisor</b><small class="adv-badge">${esc(advisor.label ?? 'Demo')}</small><button class="adv-x" aria-label="Close">×</button></div>
      <div class="adv-log"></div>
      <div class="adv-ctl"></div>`;
    document.body.appendChild(this.panel);
    this.log = this.panel.querySelector('.adv-log')!;
    this.ctl = this.panel.querySelector('.adv-ctl')!;
    this.panel.querySelector('.adv-x')!.addEventListener('click', () => this.close());
    window.addEventListener('keydown', (e) => {
      if (isTyping(e)) { if (e.code === 'Escape') (e.target as HTMLElement).blur(); return; }
      if (e.code === 'KeyT' && !e.repeat && !this.isOpen) { e.preventDefault(); this.open(); }
      else if (e.code === 'Escape' && this.isOpen) this.close();
    });
  }

  get isOpen(): boolean { return this.panel.classList.contains('open'); }
  /** open, or closed a moment ago (the key that closed it must not reach the game) */
  get blocking(): boolean { return this.isOpen || performance.now() < this.busyUntil; }

  open(): void {
    if (document.pointerLockElement) document.exitPointerLock(); // give the mouse back for the chat
    this.panel.classList.add('open');
    this.launch.classList.add('hidden');
    if (!this.started) { this.started = true; this.reply(this.advisor.start()); }
    setTimeout(() => this.panel.querySelector<HTMLInputElement>('.adv-send input')?.focus(), 250);
  }

  close(): void {
    this.panel.classList.remove('open');
    this.launch.classList.remove('hidden');
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.busyUntil = performance.now() + 300;
  }

  private bubble(text: string, who: 'bot' | 'me', extra = ''): HTMLDivElement {
    const d = document.createElement('div');
    d.className = `adv-msg ${who} ${extra}`;
    d.textContent = text;
    this.log.appendChild(d);
    this.log.scrollTop = this.log.scrollHeight;
    return d;
  }

  private async say(text: string, dates?: { from: Date; to: Date }): Promise<void> {
    this.bubble(text, 'me');
    // while the AI thinks (it can take a while): the box stays, greyed out, and the bubble says what is going on
    this.ctl.innerHTML = `<form class="adv-send"><input type="text" placeholder="SIXT AI is thinking…" disabled><button disabled>Send</button></form>`;
    const typing = this.bubble('Thinking…', 'bot', 'typing');
    const steps = ['Checking the fleet…', 'Looking at the forecast…', 'Picking the best cars…', 'Almost there…'];
    let n = 0;
    const tick = setInterval(() => { typing.textContent = steps[Math.min(n++, steps.length - 1)]; }, 3500);
    await new Promise((r) => setTimeout(r, 450)); // a short pause reads more naturally than an instant answer
    const reply = await (/^start over$/i.test(text) ? Promise.resolve(this.advisor.start()) : this.advisor.send({ text: dates ? undefined : text, dates })).finally(() => clearInterval(tick));
    typing.remove();
    this.reply(reply);
  }

  private reply(r: AdvisorReply): void {
    this.panel.querySelector('.adv-badge')!.textContent = this.advisor.label ?? 'Demo'; // "Demo" once the AI is offline
    this.bubble(r.text, 'bot');
    // the trip's dates go into the booking: checkout starts from them
    if (r.trip) saveBooking({ from: iso(new Date(r.trip.from)), to: iso(new Date(r.trip.to)) });
    for (const p of r.picks ?? []) this.pick(p);
    this.controls(r);
  }

  private pick(p: Recommendation): void {
    const d = document.createElement('div');
    d.className = 'adv-pick';
    d.innerHTML = `<h4>${esc(p.car.name)}<span>€${p.totalEur} total</span></h4>
      <ul>${p.reasons.map((r) => `<li>${esc(r)}</li>`).join('') || `<li>${esc(p.car.product.blurb)}</li>`}</ul>
      <div class="row"><button class="show">Show me</button><button class="go">Test drive · ${ENV_LABEL[p.env]}</button></div>`;
    d.querySelector('.show')!.addEventListener('click', () => this.actions.show(p.car.id, p.env));
    d.querySelector('.go')!.addEventListener('click', (e) => {
      (e.target as HTMLButtonElement).textContent = 'Getting your car ready…';
      this.actions.testDrive(p.car.id, p.env);
    });
    this.log.appendChild(d);
    this.log.scrollTop = this.log.scrollHeight;
  }

  private controls(r: AdvisorReply): void {
    this.ctl.innerHTML = '';
    if (r.ask === 'dates') {
      const w = thisWeekend();
      const row = document.createElement('div');
      row.className = 'adv-dates';
      const today = iso(new Date());
      row.innerHTML = `<input type="date" value="${iso(w.from)}" min="${today}" aria-label="From"> to <input type="date" value="${iso(w.to)}" min="${today}" aria-label="To"><button>OK</button>`;
      const [a, b] = row.querySelectorAll('input');
      row.querySelector('button')!.addEventListener('click', () => {
        const from = new Date(a.value + 'T00:00'), to = new Date(b.value + 'T00:00');
        if (isNaN(+from) || isNaN(+to) || a.value < today || b.value < today) return;
        const [f, t] = from <= to ? [from, to] : [to, from];
        void this.say(`${a.value} to ${b.value}`, { from: f, to: t });
      });
      this.ctl.appendChild(row);
    }
    if (r.chips?.length) {
      const chips = document.createElement('div');
      chips.className = 'adv-chips';
      for (const c of r.chips) {
        const b = document.createElement('button');
        b.textContent = c;
        b.addEventListener('click', () => void this.say(c));
        chips.appendChild(b);
      }
      this.ctl.appendChild(chips);
    }
    const send = document.createElement('form');
    send.className = 'adv-send';
    send.innerHTML = `<input type="text" placeholder="Type your answer…" aria-label="Your answer" autocomplete="off"><button>Send</button>`;
    send.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = send.querySelector('input')!;
      const t = input.value.trim();
      if (t) void this.say(t);
    });
    this.ctl.appendChild(send);
    if (this.isOpen) setTimeout(() => send.querySelector('input')?.focus(), 50);
  }
}
