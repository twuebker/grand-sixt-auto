import type { TestEnv } from '../advisor/advisor';
import type { CarFile } from '../car/carFile';
import { isTyping } from '../input/input';
import { saveBooking } from './booking';

/**
 * The car card of the Sixt lot: walk up to a car, press E (or tap E), and its data sheet slides in: name and class,
 * the three numbers people care about (power, 0–100, top speed), the details, the daily price and "Test drive".
 * Keyboard: ← / → (or A / D) = the car to the left / right, Enter = test drive, Esc or E = close. Opening the card
 * releases the mouse (pointer lock), so the buttons can be clicked. Everything comes from the car file.
 */
const CSS = `
.cc-wrap { position: fixed; inset: 0; z-index: 50; display: flex; justify-content: flex-end; align-items: center; padding: 24px;
  background: linear-gradient(90deg, rgba(0,0,0,0) 30%, rgba(0,0,0,.45)); opacity: 0; transition: opacity .2s; pointer-events: none;
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
.cc-wrap.open { opacity: 1; }
/* only the card takes clicks: the rest of the screen stays usable (e.g. the advisor chat beside it) */
.cc-wrap.open .cc { pointer-events: auto; }
.cc { width: 380px; max-height: calc(100vh - 48px); overflow-y: auto; color: #f4f4f4; background: rgba(16,16,18,.94);
  border-radius: 18px; box-shadow: 0 20px 60px rgba(0,0,0,.5); transform: translateX(30px);
  transition: transform .25s cubic-bezier(.2,.8,.2,1); }
.cc-wrap.open .cc { transform: none; }
.cc-head { padding: 20px 22px 14px; border-bottom: 1px solid rgba(255,255,255,.08); }
.cc-brand { display: flex; align-items: center; justify-content: space-between; margin-bottom: 14px; }
.cc-brand img { height: 22px; }
.cc-nav { display: flex; align-items: center; gap: 6px; color: #8a8a8a; font-size: 12px; }
.cc-nav button { width: 30px; height: 30px; border-radius: 8px; border: 1px solid rgba(255,255,255,.15); background: rgba(255,255,255,.06);
  color: #eee; font-size: 16px; cursor: pointer; line-height: 1; }
.cc-nav button:hover:not([disabled]) { border-color: #ff5f00; color: #ff5f00; }
.cc-nav button[disabled] { opacity: .3; cursor: default; }
.cc-x { background: none; border: 0; color: #aaa; font-size: 22px; cursor: pointer; line-height: 1; padding: 4px 6px; }
.cc-name { font-size: 26px; font-weight: 800; letter-spacing: -.02em; margin: 0; }
.cc-tags { display: flex; gap: 6px; margin-top: 8px; flex-wrap: wrap; }
.cc-tag { font-size: 11px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; padding: 4px 8px; border-radius: 6px;
  background: rgba(255,255,255,.08); color: #ddd; }
.cc-tag.o { background: #ff5f00; color: #111; }
.cc-hero { display: grid; grid-template-columns: repeat(3, 1fr); gap: 1px; background: rgba(255,255,255,.08); }
.cc-hero div { background: rgba(16,16,18,.94); padding: 14px 8px; text-align: center; }
.cc-hero b { display: block; font-size: 24px; font-weight: 800; }
.cc-hero span { font-size: 11px; color: #9a9a9a; text-transform: uppercase; letter-spacing: .06em; }
.cc-body { padding: 16px 22px 6px; }
.cc-blurb { font-size: 14px; line-height: 1.45; color: #cfcfcf; margin: 0 0 14px; }
.cc-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 16px; margin: 0; }
.cc-grid dt { font-size: 11px; color: #8a8a8a; text-transform: uppercase; letter-spacing: .06em; }
.cc-grid dd { margin: 2px 0 0; font-size: 15px; font-weight: 600; }
.cc-paints { display: flex; gap: 8px; margin: 14px 0 4px; align-items: center; font-size: 12px; color: #8a8a8a; }
.cc-paints i { width: 18px; height: 18px; border-radius: 50%; border: 2px solid rgba(255,255,255,.25); display: inline-block; }
.cc-paints i.on { border-color: #ff5f00; }
.cc-paints button { width: 26px; height: 26px; border-radius: 50%; border: 2px solid rgba(255,255,255,.25); padding: 0; cursor: pointer;
  transition: transform .12s, border-color .12s; }
.cc-paints button:hover { transform: scale(1.12); }
.cc-paints button.on { border-color: #ff5f00; box-shadow: 0 0 0 2px rgba(255,95,0,.35); }
.cc-paints small { margin-left: 4px; color: #777; }
.cc-foot { padding: 14px 22px 20px; display: flex; align-items: center; gap: 14px; }
.cc-price b { font-size: 26px; font-weight: 800; }
.cc-price span { display: block; font-size: 11px; color: #8a8a8a; }
.cc-go { flex: 1; border: 0; border-radius: 12px; padding: 15px 14px; font-size: 16px; font-weight: 800; cursor: pointer;
  background: #ff5f00; color: #111; transition: transform .1s, background .15s; }
.cc-go:hover { background: #ff7a26; } .cc-go:active { transform: scale(.98); }
.cc-go[disabled] { opacity: .7; cursor: wait; }
.cc-keys { padding: 0 22px 16px; font-size: 11px; color: #6f6f6f; }
@media (max-width: 700px) {
  .cc-wrap { align-items: flex-end; justify-content: center; padding: 0; background: linear-gradient(180deg, rgba(0,0,0,0) 30%, rgba(0,0,0,.5)); }
  .cc { width: 100%; max-height: 78vh; border-radius: 18px 18px 0 0; transform: translateY(40px); }
  .cc-keys { display: none; }
}`;

const FUEL: Record<CarFile['product']['fuel'], string> = { petrol: 'Petrol', diesel: 'Diesel', hybrid: 'Hybrid', electric: 'Electric' };
const DRIVE: Record<CarFile['specs']['drivetrain'], string> = { fwd: 'Front-wheel', rwd: 'Rear-wheel', awd: 'All-wheel' };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Browsing to the neighbouring cars from the card (absent at the ends of the row). */
export interface CardNav {
  prev?: () => void; next?: () => void; label?: string; onClose?: () => void; driveLabel?: string;
  /** the colours to pick from (the car file's paints) and the one picked; without it the paints are only shown */
  paint?: { current: string; pick(hex: string): void };
}

export class CarCard {
  private wrap: HTMLDivElement;
  private file: CarFile | null = null;
  private onDrive: ((file: CarFile) => void) | null = null;
  private nav: CardNav = {};
  private closedAt = -1e9;

  constructor() {
    if (!document.getElementById('car-card-css')) {
      const st = document.createElement('style');
      st.id = 'car-card-css';
      st.textContent = CSS;
      document.head.appendChild(st);
    }
    this.wrap = document.createElement('div');
    this.wrap.className = 'cc-wrap';
    document.body.appendChild(this.wrap);
    window.addEventListener('keydown', (e) => {
      if (!this.isOpen || isTyping(e)) return;
      if (e.code === 'Escape' || e.code === 'KeyE') { e.preventDefault(); this.close(); }
      else if (e.code === 'Enter') { e.preventDefault(); this.drive(); }
      else if ((e.code === 'ArrowLeft' || e.code === 'KeyA') && !e.repeat) { e.preventDefault(); this.nav.prev?.(); }
      else if ((e.code === 'ArrowRight' || e.code === 'KeyD') && !e.repeat) { e.preventDefault(); this.nav.next?.(); }
    });
  }

  get isOpen(): boolean { return this.wrap.classList.contains('open'); }
  /** open, or closed a moment ago: the E that closed the card must not reach the game and open it again */
  get blocking(): boolean { return this.isOpen || performance.now() - this.closedAt < 300; }

  open(file: CarFile, onDrive: (file: CarFile) => void, nav: CardNav = {}): void {
    this.file = file;
    if (!riding(file)) saveBooking({ car: file.id }); // the car last looked at: checkout's default
    this.onDrive = onDrive;
    this.nav = nav;
    // the game holds the mouse (pointer lock) for looking around: give it back for the card
    if (document.pointerLockElement) document.exitPointerLock();
    const s = file.specs, p = file.product, ev = p.fuel === 'electric';
    const ps = Math.round(s.powerKw * 1.36);
    const rows: [string, string][] = [
      ['Engine', `${FUEL[p.fuel]} · ${s.torqueNm} Nm`],
      ['Drive', `${DRIVE[s.drivetrain]} · ${ev ? 'single speed' : `${s.gears}-speed ${s.gearbox}`}`],
      ['Seats', p.doors ? `${p.seats} seats · ${p.doors} doors` : `${p.seats} seats`],
      p.cargoM3 !== undefined ? ['Cargo', `${p.cargoM3} m³${p.payloadKg ? ` · ${(p.payloadKg / 1000).toFixed(1)} t payload` : ''}`] : ['Luggage', `${p.luggageL} L`],
      ev && p.rangeKm ? ['Range', `${p.rangeKm} km`] : ['Weight', `${(s.massKg / 1000).toFixed(2)} t`],
      ['Licence', `${p.licence}${p.minAge ? ` · from ${p.minAge}` : ''}`],
      ['Size', `${(s.lengthMm / 1000).toFixed(2)} × ${(s.widthMm / 1000).toFixed(2)} m`],
      ['Driver aids', [s.aids.abs && 'ABS', s.aids.traction && 'TC', s.aids.stability && 'ESC'].filter(Boolean).join(' · ') || 'none'],
    ];
    this.wrap.innerHTML = `
      <div class="cc" role="dialog" aria-label="${esc(file.name)}">
        <div class="cc-head">
          <div class="cc-brand"><img src="${import.meta.env.BASE_URL}assets/livery/sixt_white.webp" alt="Sixt">
            <div class="cc-nav"><button class="cc-prev" aria-label="Car to the left"${nav.prev ? '' : ' disabled'}>‹</button>${nav.label ? `<span>${esc(nav.label)}</span>` : ''}<button class="cc-next" aria-label="Car to the right"${nav.next ? '' : ' disabled'}>›</button><button class="cc-x" aria-label="Close">×</button></div></div>
          <h2 class="cc-name">${esc(file.name)}</h2>
          <div class="cc-tags"><span class="cc-tag o">${esc(file.class)}</span>${file.acriss ? `<span class="cc-tag">${esc(file.acriss)}</span>` : ''}<span class="cc-tag">${esc(file.category)}</span></div>
        </div>
        <div class="cc-hero">
          <div><b>${ps}</b><span>PS · ${s.powerKw} kW</span></div>
          <div><b>${s.zeroTo100s.toFixed(1)} s</b><span>0–100 km/h</span></div>
          <div><b>${s.topSpeedKmh}</b><span>km/h top</span></div>
        </div>
        <div class="cc-body">
          <p class="cc-blurb">${esc(p.blurb)}</p>
          <dl class="cc-grid">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
          ${file.paints?.length ? `<div class="cc-paints">${nav.paint && file.paints.length > 1
            ? `Colour ${file.paints.map((c) => `<button data-paint="${esc(c)}" class="${c === nav.paint!.current ? 'on' : ''}" style="background:${esc(c)}" aria-label="Paint ${esc(c)}"></button>`).join('')}`
            : `Colour <i class="on" style="background:${esc(file.paints[0])}"></i><small>${file.paints.length > 1 ? '' : 'one colour'}</small>`}</div>` : ''}
        </div>
        <div class="cc-foot">
          <div class="cc-price"><b>€${p.pricePerDayEur}</b><span>per day · demo price</span></div>
          ${riding(file) ? '<button class="cc-go" disabled title="Riding physics for the motorbike is on its way">Test ride coming soon</button>' : `<button class="cc-go">${esc(nav.driveLabel ?? 'Test drive in the city')} →</button>`}
        </div>
        <div class="cc-keys">← →: other cars · Enter: test drive · Esc / E: close</div>
      </div>`;
    this.wrap.querySelector('.cc-x')!.addEventListener('click', () => this.close());
    this.wrap.querySelector('.cc-go')!.addEventListener('click', () => this.drive());
    this.wrap.querySelectorAll<HTMLButtonElement>('[data-paint]').forEach((b) => b.addEventListener('click', () => {
      this.wrap.querySelectorAll('[data-paint]').forEach((x) => x.classList.toggle('on', x === b));
      this.nav.paint?.pick(b.dataset.paint!);
    }));
    this.wrap.querySelector('.cc-prev')!.addEventListener('click', () => this.nav.prev?.());
    this.wrap.querySelector('.cc-next')!.addEventListener('click', () => this.nav.next?.());
    requestAnimationFrame(() => this.wrap.classList.add('open'));
  }

  close(): void {
    this.wrap.classList.remove('open');
    this.file = null;
    const onClose = this.nav.onClose;
    this.nav = {};
    onClose?.();
    this.closedAt = performance.now();
  }

  private drive(): void {
    if (!this.file || !this.onDrive || riding(this.file)) return;
    const btn = this.wrap.querySelector<HTMLButtonElement>('.cc-go');
    if (btn) { btn.disabled = true; btn.textContent = 'Getting your car ready…'; }
    this.onDrive(this.file);
  }
}

/** A motorbike without a drivable model yet (its car file has no `model`): on the lot to look at, no test ride. */
const riding = (file: CarFile) => file.category === 'motorbike' && !file.model;

/** Leave for the city with this car: the same page with ?car=<id> (other flags such as ?quality are kept). */
export function testDrive(file: CarFile): void {
  testDriveIn(file.id, 'city');
}

/** The test-drive routes, as the menu offers them. */
export const ROUTES: { env: TestEnv; label: string; hint: string; icon: string }[] = [
  { env: 'city', label: 'City', hint: 'Streets, lights, traffic', icon: '🏙️' },
  { env: 'highway', label: 'Highway · open road', hint: 'Few cars: room to go fast', icon: '🛣️' },
  { env: 'highway-jam', label: 'Highway · rush hour', hint: 'Stop and go before roadworks', icon: '🚧' },
  { env: 'mountain', label: 'Mountain pass', hint: 'Hairpins on a summer day', icon: '⛰️' },
  { env: 'snowy-mountain', label: 'Snowy mountain pass', hint: 'Packed snow, winter grip', icon: '❄️' },
];

/** the route of the test drive on now (null on the lot) */
export function currentRoute(): TestEnv | null {
  const q = new URLSearchParams(location.search), env = q.get('env');
  if (env === 'mountain') return q.get('weather') === 'clear' ? 'mountain' : 'snowy-mountain';
  if (env === 'highway' || env === 'coast') return q.get('traffic') === 'jam' ? 'highway-jam' : 'highway';
  return q.has('car') || q.get('scene') === 'city' ? 'city' : null;
}

/** Leave for a test drive of car `carId` on a route: the city, the mountain road (`?env=mountain&weather=clear`), the
 *  snowy mountain road (`?env=mountain`), the highway (`?env=highway`) or the highway in rush hour (`&traffic=jam`). */
export function testDriveIn(carId: string, env: TestEnv): void {
  const q = new URLSearchParams(location.search);
  q.delete('scene');
  q.set('car', carId);
  for (const k of ['env', 'weather', 'traffic']) q.delete(k);
  if (env === 'highway' || env === 'highway-jam') q.set('env', 'highway');
  else if (env !== 'city') q.set('env', 'mountain');
  if (env === 'mountain') q.set('weather', 'clear');
  if (env === 'highway-jam') q.set('traffic', 'jam');
  // a test drive from the lot has crash damage and the protection offer (src/damage/, protectionOffer.ts)
  q.set('damage', '1');
  location.assign(`${location.pathname}?${q}`);
}
