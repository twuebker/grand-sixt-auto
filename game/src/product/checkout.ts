import { fetchCarFile, type CarFile } from '../car/carFile';
import { LINEUP } from './fleet';
import { thisWeekend } from '../advisor/advisor';
import { booking, eur, extrasFor, iso, prices, quote, saveBooking, TIER_NAME, type Booking, type Tier } from './booking';

/** the longest rental the demo books (Sixt books long-term rentals separately) */
const MAX_DAYS = 30;
/** yyyy-mm-dd plus n days */
const maxDate = (d: string, n: number) => { const x = new Date(d + 'T12:00'); x.setDate(x.getDate() + n); return iso(x); };
const dayDiff = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00') - Date.parse(a + 'T12:00')) / 86400000);

/**
 * Checkout: the booking on one short card. Swap the car, change the dates, pick protection, kilometres and extras,
 * see the total, book. Everything starts from what the visit already knows (booking.ts): the car just test-driven,
 * the advisor's dates, the protection added after a crash. A demo: "Book it" books nothing.
 */
const CSS = `
.co-wrap { position: fixed; inset: 0; z-index: 70; display: flex; align-items: center; justify-content: center; padding: 20px;
  background: rgba(0,0,0,.45); opacity: 0; transition: opacity .22s; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
.co-wrap.open { opacity: 1; }
.co { width: 460px; max-width: 100%; max-height: calc(100vh - 40px); overflow-y: auto; color: #f4f4f4; background: rgba(16,16,18,.97);
  border-radius: 18px; box-shadow: 0 20px 60px rgba(0,0,0,.55); padding: 20px 20px 16px; position: relative;
  transform: translateY(14px); transition: transform .3s cubic-bezier(.2,1.3,.4,1); }
.co-wrap.open .co { transform: none; }
.co > img { height: 18px; display: block; margin-bottom: 10px; }
.co-x { position: absolute; top: 14px; right: 14px; background: none; border: 0; color: #888; font-size: 22px; cursor: pointer; line-height: 1; }
.co h2 { margin: 0 0 10px; font-size: 26px; font-weight: 900; letter-spacing: -.02em; }
.co-sec { margin: 0 0 10px; }
.co-sec > label { display: block; font-size: 10px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; color: #8a8a8a; margin-bottom: 6px; }
.co select, .co input[type=date] { background: rgba(255,255,255,.07); color: #fff; border: 1px solid rgba(255,255,255,.14); border-radius: 10px;
  padding: 9px 10px; font: 600 14px system-ui, sans-serif; color-scheme: dark; }
.co select { width: 100%; }
.co-dates { display: flex; align-items: center; gap: 8px; } .co-dates input { flex: 1; min-width: 0; } .co-dates span { color: #888; }
.co-days { font-size: 12px; color: #aaa; margin-top: 5px; }
.co-pills { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 6px; }
.co-pills button { padding: 7px 6px; border-radius: 10px; border: 1px solid rgba(255,255,255,.14); background: none; color: #ddd; cursor: pointer;
  font: 700 13px system-ui, sans-serif; line-height: 1.25; }
.co-pills button small { display: block; font-weight: 600; font-size: 11px; color: #999; }
.co-pills button.on { border-color: #ff5f00; background: rgba(255,95,0,.14); color: #fff; } .co-pills button.on small { color: #ffb185; }
.co-extras { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.co-extras button { display: flex; gap: 8px; align-items: center; padding: 6px 9px; border-radius: 10px; border: 1px solid rgba(255,255,255,.14);
  background: none; color: #ddd; cursor: pointer; text-align: left; font: 600 12.5px system-ui, sans-serif; }
.co-extras button i { font-style: normal; font-size: 18px; } .co-extras button small { display: block; color: #999; font-size: 11px; }
.co-extras button.on { border-color: #ff5f00; background: rgba(255,95,0,.14); color: #fff; }
/* the total and the button stay in view while the options scroll */
.co-foot { position: sticky; bottom: -16px; margin: 0 -20px -16px; padding: 10px 20px 14px; background: rgba(16,16,18,.98); border-top: 1px solid rgba(255,255,255,.08); }
.co-total { display: flex; align-items: baseline; justify-content: space-between; }
.co-total b { font-size: 30px; font-weight: 900; } .co-total button { background: none; border: 0; color: #ff8a3d; font: 700 13px system-ui, sans-serif; cursor: pointer; }
.co-lines { display: none; margin: 8px 0 0; font-size: 12.5px; color: #bbb; } .co-lines.on { display: block; }
.co-lines div { display: flex; justify-content: space-between; padding: 2px 0; }
.co-go { width: 100%; margin-top: 10px; border: 0; border-radius: 12px; padding: 14px; font-size: 17px; font-weight: 900; cursor: pointer; background: #ff5f00; color: #111; }
.co-go:hover { background: #ff7a26; }
.co-small { margin-top: 8px; font-size: 10.5px; color: #6f6f6f; text-align: center; }
.co-link { background: none; border: 0; color: #ff8a3d; font: 700 12px system-ui, sans-serif; cursor: pointer; padding: 4px 0 0; }
.co-done { text-align: center; padding: 10px 0 4px; }
.co-done .big { font-size: 54px; line-height: 1; margin-bottom: 8px; }
.co-done p { color: #cfcfcf; font-size: 14px; line-height: 1.5; margin: 6px 0; }
.co-done code { font: 800 18px ui-monospace, monospace; letter-spacing: .12em; color: #ff8a3d; }
.co-done .row { display: flex; gap: 8px; margin-top: 14px; } .co-done .row button { flex: 1; }
.co-done .row .alt { background: rgba(255,255,255,.08); color: #eee; }
@media (max-width: 700px) {
  .co-wrap { align-items: flex-end; padding: 0; }
  .co { width: 100%; border-radius: 18px 18px 0 0; max-height: 90vh; }
}`;

let isOpen = false;
/** checkout is open (the game takes no driving input) */
export const checkoutOpen = () => isOpen;

export interface CheckoutActions {
  /** the car being test-driven, if any */
  current?: string;
  testDrive(carId: string): void;
  toLot(): void;
}

const MOOD = ['Almost yours 🔑', 'Nice pick. Let’s seal it 🔑', 'Ready when you are 🔑'];

export async function openCheckout(actions: CheckoutActions): Promise<void> {
  if (isOpen) return;
  isOpen = true;
  document.exitPointerLock?.();
  if (!document.getElementById('co-css')) {
    const st = document.createElement('style');
    st.id = 'co-css';
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  const files = await Promise.all(LINEUP.map((l) => fetchCarFile(l.car).catch(() => null)));
  const cars = files.filter((f): f is CarFile => !!f);
  let b = booking();
  // defaults: the car on the road (or the last one picked), and the advisor's dates (or a weekend a week from now)
  // (never the first in the lineup, the box truck: the last car looked at or driven, else the popular sedan)
  const has = (id?: string) => !!id && cars.some((c) => c.id === id);
  const carId = [actions.current, b.car, 'premium'].find(has) ?? cars[0]?.id;
  // the same default the advisor offers (this weekend); dates in the past move to today
  const today = iso(new Date());
  if (!b.from || !b.to || b.from < today) {
    const w = thisWeekend();
    b = saveBooking({ from: iso(w.from), to: iso(w.to) });
  }
  b = saveBooking({ car: carId });

  const wrap = document.createElement('div');
  wrap.className = 'co-wrap';
  wrap.innerHTML = `<div class="co" role="dialog" aria-modal="true" aria-label="Checkout"></div>`;
  document.body.appendChild(wrap);
  const card = wrap.querySelector<HTMLDivElement>('.co')!;
  const mood = MOOD[Math.floor(Math.random() * MOOD.length)];
  let details = false;

  const close = () => {
    isOpen = false;
    window.removeEventListener('keydown', onKey, true);
    wrap.classList.remove('open');
    setTimeout(() => wrap.remove(), 220);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (!(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) e.stopPropagation(); // keys don't drive
  };
  window.addEventListener('keydown', onKey, true);
  wrap.addEventListener('pointerdown', (e) => { if (e.target === wrap) close(); });

  const render = () => {
    const file = cars.find((c) => c.id === b.car) ?? null;
    const p = prices(file), q = quote(b, file), tier: Tier = b.protection ?? 'basic';
    const pill = (on: boolean, data: string, label: string, small: string) => `<button class="${on ? 'on' : ''}" ${data}>${label}<small>${small}</small></button>`;
    card.innerHTML = `
      <img src="${import.meta.env.BASE_URL}assets/livery/sixt_white.webp" alt="SIXT">
      <button class="co-x" aria-label="Close">×</button>
      <h2>${mood}</h2>
      <div class="co-sec"><label>Your car</label>
        <select data-k="car">${cars.map((c) => `<option value="${c.id}" ${c.id === b.car ? 'selected' : ''}>${c.name} · ${eur(c.product.pricePerDayEur)}/day</option>`).join('')}</select>
        ${b.car !== actions.current ? `<button class="co-link" data-act="drive">Test-drive this one first →</button>` : ''}
      </div>
      <div class="co-sec"><label>When</label>
        <div class="co-dates"><input type="date" data-k="from" value="${b.from}" min="${today}" max="${maxDate(today, 365)}"><span>→</span><input type="date" data-k="to" value="${b.to}" min="${maxDate(b.from!, 1)}" max="${maxDate(b.from!, MAX_DAYS)}"></div>
        <div class="co-days">${q.days} day${q.days > 1 ? 's' : ''}${q.days >= 7 ? ' · a proper trip 🧳' : q.days <= 2 ? ' · quick getaway' : ''}</div>
      </div>
      <div class="co-sec"><label>Protection</label><div class="co-pills">
        ${(['basic', 'smart', 'all'] as Tier[]).map((t) => pill(tier === t, `data-tier="${t}"`, TIER_NAME[t], t === 'basic' ? `up to ${eur(p.deductible)}` : `${t === 'smart' ? `up to ${eur(p.smartDeductible)}` : '€0'} · +${eur(p.tier[t])}/day`)).join('')}
      </div></div>
      <div class="co-sec"><label>Kilometres</label><div class="co-pills">
        ${pill(!b.unlimitedKm, 'data-km="0"', `${p.kmPerDay} km/day`, 'included')}
        ${pill(!!b.unlimitedKm, 'data-km="1"', 'Unlimited ∞', `+${eur(p.unlimitedKm)}/day`)}
      </div></div>
      <div class="co-sec"><label>Extras</label><div class="co-extras">
        ${extrasFor(file, b.from).map((x) => `<button class="${b.extras[x.id] ? 'on' : ''}" data-x="${x.id}"><i>${x.icon}</i><span>${x.name}<small>${x.perDay ? `+${eur(x.perDay)}/day` : `${eur(x.once ?? 0)} once`} · ${x.hint}</small></span></button>`).join('')}
      </div></div>
      <div class="co-foot">
        <div class="co-total"><span><b>${eur(q.total)}</b> total</span><button data-act="details">${details ? 'Hide' : 'Price details'}</button></div>
        <div class="co-lines ${details ? 'on' : ''}">${q.lines.map((l) => `<div><span>${l.label}</span><span>${eur(l.eur)}</span></div>`).join('')}</div>
        <button class="co-go" data-act="book">Book it 🎉</button>
        <div class="co-small">Demo: nothing is booked, prices are examples.</div>
      </div>`;
    card.querySelector('.co-x')!.addEventListener('click', close);
  };
  const set = (patch: Partial<Booking>) => { b = saveBooking(patch); render(); };

  card.addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement | HTMLSelectElement, k = t.dataset.k;
    if (k === 'car') set({ car: t.value });
    else if (k === 'from') {
      // never in the past; keep the trip length, at most MAX_DAYS
      const from = !t.value || t.value < today ? today : t.value;
      const len = Math.min(MAX_DAYS, Math.max(1, dayDiff(b.from!, b.to!)));
      set({ from, to: maxDate(from, len) });
    }
    else if (k === 'to') {
      const to = !t.value || t.value <= b.from! ? maxDate(b.from!, 1) : t.value > maxDate(b.from!, MAX_DAYS) ? maxDate(b.from!, MAX_DAYS) : t.value;
      set({ to });
    }
  });
  card.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest('button');
    if (!t) return;
    if (t.dataset.tier) set({ protection: t.dataset.tier as Tier });
    else if (t.dataset.km) set({ unlimitedKm: t.dataset.km === '1' });
    else if (t.dataset.x) set({ extras: { ...b.extras, [t.dataset.x]: !b.extras[t.dataset.x as keyof Booking['extras']] } });
    else if (t.dataset.act === 'details') { details = !details; render(); }
    else if (t.dataset.act === 'drive' && b.car) { close(); actions.testDrive(b.car); }
    else if (t.dataset.act === 'book') booked();
  });

  const booked = () => {
    const file = cars.find((c) => c.id === b.car) ?? null, q = quote(b, file);
    const ref = 'SX-' + Math.random().toString(36).slice(2, 6).toUpperCase();
    const fmt = (s?: string) => (s ? new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');
    card.innerHTML = `<img src="${import.meta.env.BASE_URL}assets/livery/sixt_white.webp" alt="SIXT">
      <div class="co-done"><div class="big">🎉</div><h2>Booked! (Well, demo-booked.)</h2>
        <p><b>${file?.name ?? 'Your car'}</b> · ${fmt(b.from)} – ${fmt(b.to)} · ${eur(q.total)}</p>
        <p>Your code <code>${ref}</code>. See you at the counter 👋</p>
        <div class="row"><button class="co-go alt" data-act="lot">Back to the lot</button><button class="co-go" data-act="close">Keep driving</button></div>
      </div>`;
    card.querySelector('[data-act="lot"]')!.addEventListener('click', () => { close(); actions.toLot(); });
    card.querySelector('[data-act="close"]')!.addEventListener('click', close);
  };

  render();
  requestAnimationFrame(() => wrap.classList.add('open'));
}
