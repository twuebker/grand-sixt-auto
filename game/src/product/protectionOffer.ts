import type { CarFile } from '../car/carFile';
import type { CrashInfo } from '../damage/damage';

/**
 * The Sixt protection offer after a crash in a test drive (shown by the crash close-up, src/damage/). Kept short and
 * light: one line, what this dent would cost with each package, a button to add one. What each package covers is behind
 * "What's covered?".
 *
 * The packages follow SIXT's own three tiers (sixt.com help centre, "which SIXT protection package is right for me"):
 *  - Basic, in every rental: third-party liability and collision damage / theft cover with a deductible
 *  - Smart: the deductible goes to €0
 *  - All Inclusive: €0 deductible plus tyre and glass protection and 24/7 roadside assistance
 * Repair estimates, deductibles and daily prices here are demo numbers scaled by the car's price; in a real rental
 * they are in the rental agreement.
 *
 * The first crash of a test drive shows the full offer; later ones a short note, which reopens the offer when the
 * customer hasn't added protection. The choice is kept for the browser session (sessionStorage).
 */
export type Tier = 'basic' | 'smart' | 'all';

const KEY = 'sixt.protection';
const css = `
.po-wrap { position: fixed; inset: 0; z-index: 60; display: flex; align-items: center; justify-content: flex-end; padding: 24px;
  background: linear-gradient(90deg, rgba(0,0,0,0) 40%, rgba(0,0,0,.4)); opacity: 0; transition: opacity .25s;
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
.po-wrap.open { opacity: 1; }
.po { width: 400px; max-width: 100%; max-height: calc(100vh - 48px); overflow-y: auto; color: #f4f4f4; background: rgba(16,16,18,.95);
  border-radius: 18px; box-shadow: 0 20px 60px rgba(0,0,0,.55); padding: 20px 20px 16px; position: relative;
  transform: translateX(24px) rotate(1.5deg); transition: transform .35s cubic-bezier(.2,1.4,.4,1); }
.po-wrap.open .po { transform: none; }
.po > img { height: 18px; display: block; margin-bottom: 12px; }
.po-x { position: absolute; top: 14px; right: 14px; background: none; border: 0; color: #888; font-size: 22px; cursor: pointer; line-height: 1; }
.po h2 { margin: 0; font-size: 26px; font-weight: 900; letter-spacing: -.02em; line-height: 1.1; }
.po-sub { margin: 6px 0 16px; font-size: 15px; color: #cfcfcf; }
.po-sub b { color: #6fdc8c; }
.po-t { display: flex; align-items: center; gap: 12px; padding: 11px 12px; border-radius: 12px; border: 1px solid rgba(255,255,255,.1); margin-bottom: 8px; }
.po-t.rec { border-color: #ff5f00; box-shadow: 0 0 0 1px #ff5f00 inset; }
.po-t .n { flex: 1; font-size: 14px; font-weight: 800; }
.po-t .n small { display: block; font-size: 10px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: #ff5f00; }
.po-t .pay { text-align: right; font-size: 18px; font-weight: 900; min-width: 64px; }
.po-t .pay.bad { color: #ff6b5a; } .po-t .pay.ok { color: #6fdc8c; }
.po-t .pay span { display: block; font-size: 9px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: #8a8a8a; }
.po-t button { border: 0; border-radius: 9px; padding: 9px 10px; min-width: 92px; font-size: 12px; font-weight: 800; cursor: pointer; background: #ff5f00; color: #111; }
.po-t button:hover { background: #ff7a26; }
.po-t .incl { min-width: 92px; text-align: center; font-size: 11px; color: #8a8a8a; }
.po-row { display: flex; justify-content: space-between; align-items: center; margin-top: 10px; }
.po-link { background: none; border: 0; padding: 4px 0; color: #ff8a3d; font-size: 13px; font-weight: 700; cursor: pointer; }
.po-skip { background: none; border: 0; padding: 4px 0; color: #9a9a9a; font-size: 13px; font-weight: 700; cursor: pointer; }
.po-skip:hover, .po-link:hover { text-decoration: underline; }
.po-more { display: none; margin-top: 10px; padding-top: 10px; border-top: 1px solid rgba(255,255,255,.08); font-size: 12px; line-height: 1.5; color: #bdbdbd; }
.po-more.on { display: block; }
.po-more p { margin: 0 0 6px; } .po-more b { color: #eee; }
.po-more small { display: block; margin-top: 8px; font-size: 10.5px; color: #777; }
.po-done { text-align: center; padding: 6px 0 2px; }
.po-done .big { font-size: 44px; line-height: 1; margin-bottom: 6px; }
.po-done button { width: 100%; margin-top: 14px; border: 0; border-radius: 12px; padding: 14px; font-size: 16px; font-weight: 800; cursor: pointer; background: #ff5f00; color: #111; }
.po-note { position: fixed; left: 50%; bottom: 96px; z-index: 55; transform: translateX(-50%); max-width: calc(100% - 32px); display: flex; gap: 10px; align-items: center;
  padding: 11px 16px; border-radius: 12px; background: rgba(16,16,18,.92); color: #eee; font: 600 13px system-ui, sans-serif;
  box-shadow: 0 10px 30px rgba(0,0,0,.4); opacity: 0; transition: opacity .25s; }
.po-note.on { opacity: 1; }
.po-note i { font-style: normal; color: #ff5f00; } .po-note.ok i { color: #6fdc8c; }
.po-note button { border: 0; border-radius: 8px; padding: 7px 10px; font-weight: 800; background: #ff5f00; color: #111; cursor: pointer; }
@media (max-width: 700px) {
  .po-wrap { align-items: flex-end; justify-content: center; padding: 0; background: linear-gradient(180deg, rgba(0,0,0,0) 40%, rgba(0,0,0,.45)); }
  .po { width: 100%; border-radius: 18px 18px 0 0; max-height: 80vh; transform: translateY(40px); }
}`;

const eur = (n: number) => '€' + Math.round(n).toLocaleString('en-US');
const round50 = (n: number) => Math.round(n / 50) * 50;

/** Demo numbers for a car: what a crash costs, the Basic deductible, the daily price of the upgrades. */
function pricing(file: CarFile | null) {
  const day = file?.product.pricePerDayEur ?? 70, big = file?.category === 'van' || file?.category === 'truck';
  return {
    deductible: big ? 1500 : day < 100 ? 1100 : day < 200 ? 1500 : 2500,
    smart: Math.round(day * 0.12 + 8),
    all: Math.round(day * 0.2 + 13),
    repair: (c: CrashInfo) => round50((350 + c.kmh * c.kmh * 2.2 + c.lampsBroken * 450) * (0.7 + day / 150)),
  };
}

const NAME: Record<Tier, string> = { basic: 'Basic protection', smart: 'Smart protection', all: 'All Inclusive protection' };
const SHORT: Record<Tier, string> = { basic: 'Basic', smart: 'Smart', all: 'All Inclusive' };

export function chosenTier(): Tier | null {
  try { const t = sessionStorage.getItem(KEY); return t === 'smart' || t === 'all' ? t : null; } catch { return null; }
}

/** The hook for the damage system: (crash) => a promise that settles when the customer is done with it. */
export function protectionOffer(file: CarFile | null): (crash: CrashInfo) => Promise<void> {
  const style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);
  const p = pricing(file);
  let offered = false;
  let last: CrashInfo | null = null;
  return (crash) => {
    last = crash;
    if (!offered) { offered = true; return showOffer(crash, p); }
    return showNote(crash, p, () => last && showOffer(last, p));
  };
}

/** a line to start with, picked at random: short, a little funny, no blame */
const OOPS = ['Oops! That’ll leave a mark.', 'Ouch. The car felt that one.', 'Well, that’s a new dent.', 'Bump! Happens to the best of us.'];

function showOffer(crash: CrashInfo, p: ReturnType<typeof pricing>): Promise<void> {
  document.exitPointerLock?.();
  const own = Math.min(p.repair(crash), p.deductible), chosen = chosenTier();
  const wrap = document.createElement('div');
  wrap.className = 'po-wrap';
  const row = (t: Tier, pay: number, price: string | null, rec = false) => `
    <div class="po-t${rec ? ' rec' : ''}">
      <div class="n">${rec ? '<small>Best cover</small>' : ''}${SHORT[t]}</div>
      <div class="pay ${pay ? 'bad' : 'ok'}"><span>You pay</span>${eur(pay)}</div>
      ${price ? `<button data-tier="${t}">${chosen === t ? 'Added ✓' : `+${price}/day`}</button>` : '<div class="incl">Included</div>'}
    </div>`;
  wrap.innerHTML = `<div class="po" role="dialog" aria-modal="true" aria-label="SIXT protection">
    <img src="${import.meta.env.BASE_URL}assets/livery/sixt_white.webp" alt="SIXT">
    <button class="po-x" aria-label="Close">×</button>
    <h2>${OOPS[Math.floor(Math.random() * OOPS.length)]}</h2>
    <p class="po-sub">With SIXT protection, you’d pay <b>€0</b> for this.</p>
    ${row('all', 0, eur(p.all), true)}
    ${row('smart', 0, eur(p.smart))}
    ${row('basic', own, null)}
    <div class="po-row"><button class="po-link">What’s covered?</button><button class="po-skip">No thanks, keep driving</button></div>
    <div class="po-more">
      <p><b>Basic</b> (in every rental): third-party liability, collision damage and theft, with a deductible of up to ${eur(p.deductible)}.</p>
      <p><b>Smart</b>: the same, with a €0 deductible.</p>
      <p><b>All Inclusive</b>: €0 deductible, plus tyre and glass protection and 24/7 roadside assistance.</p>
      <small>Demo prices and amounts. In a real rental, the deductible and what is covered are in your rental agreement. No protection covers intentional damage, gross negligence or driving under the influence.</small>
    </div>
  </div>`;
  document.body.appendChild(wrap);
  requestAnimationFrame(() => wrap.classList.add('open'));
  return new Promise((resolve) => {
    const close = () => {
      window.removeEventListener('keydown', onKey, true);
      wrap.classList.remove('open');
      setTimeout(() => wrap.remove(), 250);
      resolve();
    };
    const onKey = (e: KeyboardEvent) => { if (e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    window.addEventListener('keydown', onKey, true);
    wrap.querySelector('.po-x')!.addEventListener('click', close);
    wrap.querySelector('.po-skip')!.addEventListener('click', close);
    const more = wrap.querySelector('.po-more')!, link = wrap.querySelector<HTMLButtonElement>('.po-link')!;
    link.addEventListener('click', () => { link.textContent = more.classList.toggle('on') ? 'Hide details' : 'What’s covered?'; });
    wrap.querySelectorAll<HTMLButtonElement>('[data-tier]').forEach((b) => b.addEventListener('click', () => {
      const t = b.dataset.tier as Tier;
      try { sessionStorage.setItem(KEY, t); } catch { /* private mode: the choice lasts this page */ }
      const po = wrap.querySelector('.po')!;
      po.innerHTML = `<img src="${import.meta.env.BASE_URL}assets/livery/sixt_white.webp" alt="SIXT">
        <div class="po-done"><div class="big">🛡️</div><h2>You’re covered!</h2>
        <p class="po-sub">${SHORT[t]} is in your booking. This dent: <b>€0</b>.</p>
        <button>Keep driving</button></div>`;
      po.querySelector('.po-done button')!.addEventListener('click', close);
    }));
  });
}

/** A later crash: a short note at the bottom for 3 s. Covered: "you pay €0"; not covered: what it would cost, and a
 *  button to see the protection again. */
function showNote(crash: CrashInfo, p: ReturnType<typeof pricing>, reopen: () => Promise<void> | null): Promise<void> {
  const chosen = chosenTier(), own = Math.min(p.repair(crash), p.deductible);
  const el = document.createElement('div');
  el.className = 'po-note' + (chosen ? ' ok' : '');
  el.innerHTML = chosen
    ? `<i>✓</i> Covered by ${NAME[chosen]}: you pay €0`
    : `<i>!</i> That one: ${eur(own)} without protection <button>Get covered</button>`;
  document.body.appendChild(el);
  if (!chosen) document.exitPointerLock?.(); // the button needs the mouse
  requestAnimationFrame(() => el.classList.add('on'));
  return new Promise((resolve) => {
    let reopened: Promise<void> | null = null;
    el.querySelector('button')?.addEventListener('click', () => { document.exitPointerLock?.(); el.remove(); reopened = reopen(); reopened?.then(resolve); });
    setTimeout(() => {
      if (reopened) return;
      el.classList.remove('on');
      setTimeout(() => el.remove(), 250);
      resolve();
    }, 3000);
  });
}
