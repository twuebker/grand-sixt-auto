import type { CarFile } from '../car/carFile';
import type { CrashInfo } from '../damage/damage';
import { booking, eur, prices, saveBooking, TIER_NAME, type Tier } from './booking';

/**
 * The Sixt protection offer after a crash in a test drive (shown by the crash close-up, src/damage/). Kept short and
 * light: one line, what this dent would cost with each package, a button to add one. What each package covers is behind
 * "What's covered?".
 *
 * The packages follow SIXT's own three tiers (sixt.com help centre, "which SIXT protection package is right for me"):
 *  - Basic, in every rental: third-party liability and collision damage / theft cover with a deductible
 *  - Smart: a much lower deductible
 *  - All Inclusive: €0 deductible plus tyre and glass protection and 24/7 roadside assistance
 * Repair estimates, deductibles and daily prices here are demo numbers scaled by the car's price (booking.ts); in a
 * real rental they are in the rental agreement.
 *
 * Every real crash shows the offer until the customer adds protection, each time a little more pointed, with what the
 * dents so far would cost them. Once covered, a crash gets a one-line "you pay €0". The choice is part of the booking
 * (booking.ts), so checkout shows it too.
 */
const css = `
.po-wrap { position: fixed; inset: 0; z-index: 60; display: flex; align-items: center; justify-content: flex-end; padding: 24px;
  background: linear-gradient(90deg, rgba(0,0,0,0) 40%, rgba(0,0,0,.4)); opacity: 0; transition: opacity .25s;
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
.po-wrap.open { opacity: 1; }
.po { width: 400px; max-width: 100%; max-height: calc(100dvh - 48px); overflow-y: auto; overscroll-behavior: contain; box-sizing: border-box; color: #f4f4f4; background: rgba(16,16,18,.95);
  border-radius: 18px; box-shadow: 0 20px 60px rgba(0,0,0,.55); padding: 20px 20px 16px; position: relative;
  transform: translateX(24px) rotate(1.5deg); transition: transform .35s cubic-bezier(.2,1.4,.4,1); }
.po-wrap.open .po { transform: none; }
.po > img { height: 18px; display: block; margin-bottom: 12px; }
.po-x { position: absolute; top: 14px; right: 14px; background: none; border: 0; color: #888; font-size: 22px; cursor: pointer; line-height: 1; }
.po h2 { margin: 0; font-size: 26px; font-weight: 900; letter-spacing: -.02em; line-height: 1.1; }
.po-sub { margin: 6px 0 16px; font-size: 15px; color: #cfcfcf; }
.po-sub b { color: #6fdc8c; } .po-sub b.bad { color: #ff6b5a; }
.po-wrap.hot .po { box-shadow: 0 0 0 2px #ff6b5a, 0 20px 60px rgba(0,0,0,.55); }
.po-wrap.hot.open .po { animation: po-shake .45s; }
@keyframes po-shake { 20% { transform: translateX(-8px) rotate(-1deg); } 45% { transform: translateX(7px) rotate(1deg); } 70% { transform: translateX(-4px); } }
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
  .po { width: 100%; border-radius: 18px 18px 0 0; max-height: 85dvh; transform: translateY(40px);
    padding-bottom: calc(16px + env(safe-area-inset-bottom, 0px)); }
}`;

type Prices = ReturnType<typeof prices>;

/** The hook for the damage system: (crash) => a promise that settles when the customer is done with it. */
export function protectionOffer(file: CarFile | null): (crash: CrashInfo) => Promise<void> {
  const style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);
  const p = prices(file);
  return (crash) => {
    const covered = booking().protection;
    const repair = p.repair(crash.kmh, crash.lampsBroken);
    if (covered === 'all') return showNote('all', 0);
    if (covered === 'smart') {
      const pay = Math.min(repair, p.smartDeductible);
      saveBooking({ owed: booking().owed + pay });
      return showNote('smart', pay);
    }
    const own = Math.min(repair, p.deductible);
    const b = saveBooking({ owed: booking().owed + own });
    return showOffer(own, Math.min(repair, p.smartDeductible), b.owed, b.declined, p);
  };
}

/** the open offer's close, so a total loss can put it away (only one card on screen at a time) */
let closeOpen: (() => void) | null = null;

/** Close an open offer or note at once (a total loss takes over the screen). */
export function closeProtectionOffer(): void {
  closeOpen?.();
  document.querySelectorAll('.po-note').forEach((el) => el.remove());
}

/** The opening line, sharper with every offer turned down: short, a little funny, no blame. */
const FIRST = ['Oops! That’ll leave a mark.', 'Ouch. The car felt that one.', 'Well, that’s a new dent.', 'Bump! Happens to the best of us.'];
function headline(declined: number, owed: number): { h: string; sub: string } {
  if (declined === 0) return { h: FIRST[Math.floor(Math.random() * FIRST.length)], sub: 'Without extra insurance, this one’s on you. With SIXT All Inclusive insurance, you’d pay <b>€0</b>.' };
  if (declined === 1) return { h: 'Again? Your wallet just flinched.', sub: `That’s <b class="bad">${eur(owed)}</b> so far without insurance. All Inclusive: <b>€0</b>.` };
  if (declined === 2) return { h: 'Okay, this is getting expensive.', sub: `<b class="bad">${eur(owed)}</b> and counting. One click on insurance and it’s <b>€0</b>.` };
  return { h: `Seriously. ${eur(owed)}. 😬`, sub: 'We’re not judging. Just saying: <b>€0</b> with SIXT insurance.' };
}

function showOffer(own: number, smartPay: number, owed: number, declined: number, p: Prices): Promise<void> {
  document.exitPointerLock?.();
  const wrap = document.createElement('div');
  wrap.className = 'po-wrap' + (declined >= 2 ? ' hot' : '');
  const row = (t: Tier, pay: number, rec = false) => `
    <div class="po-t${rec ? ' rec' : ''}">
      <div class="n">${rec ? '<small>Best cover</small>' : ''}${TIER_NAME[t]}</div>
      <div class="pay ${pay ? 'bad' : 'ok'}"><span>You pay</span>${eur(pay)}</div>
      ${t !== 'basic' ? `<button data-tier="${t}">+${eur(p.tier[t])}/day</button>` : '<div class="incl">Included</div>'}
    </div>`;
  const { h, sub } = headline(declined, owed);
  wrap.innerHTML = `<div class="po" role="dialog" aria-modal="true" aria-label="SIXT insurance">
    <img src="${import.meta.env.BASE_URL}assets/livery/sixt_white.webp" alt="SIXT">
    <button class="po-x" aria-label="Close">×</button>
    <h2>${h}</h2>
    <p class="po-sub">${sub}</p>
    ${row('all', 0, true)}
    ${row('smart', smartPay)}
    ${row('basic', own)}
    <div class="po-row"><button class="po-link">What’s covered?</button><button class="po-skip">${declined ? 'Still no, thanks' : 'No thanks, keep driving'}</button></div>
    <div class="po-more">
      <p><b>Basic</b> (in every rental): third-party liability, collision damage and theft, with a deductible of up to ${eur(p.deductible)} per damage.</p>
      <p><b>Smart</b>: the same, with the deductible cut to ${eur(p.smartDeductible)}.</p>
      <p><b>All Inclusive</b>: €0 deductible, plus tyre and glass protection and 24/7 roadside assistance.</p>
      <small>Demo prices and amounts. In a real rental, the deductible and what is covered are in your rental agreement. No protection covers intentional damage, gross negligence or driving under the influence.</small>
    </div>
  </div>`;
  document.body.appendChild(wrap);
  requestAnimationFrame(() => wrap.classList.add('open'));
  return new Promise((resolve) => {
    let chose = false;
    const close = () => {
      if (closeOpen !== close) return; // already closed
      closeOpen = null;
      window.removeEventListener('keydown', onKey, true);
      if (!chose) saveBooking({ declined: booking().declined + 1 }); // closing it is a "no" too
      wrap.classList.remove('open');
      setTimeout(() => wrap.remove(), 250);
      resolve();
    };
    closeOpen = close;
    const onKey = (e: KeyboardEvent) => { if (e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    window.addEventListener('keydown', onKey, true);
    wrap.querySelector('.po-x')!.addEventListener('click', close);
    wrap.querySelector('.po-skip')!.addEventListener('click', close);
    const more = wrap.querySelector('.po-more')!, link = wrap.querySelector<HTMLButtonElement>('.po-link')!;
    link.addEventListener('click', () => { link.textContent = more.classList.toggle('on') ? 'Hide details' : 'What’s covered?'; });
    wrap.querySelectorAll<HTMLButtonElement>('[data-tier]').forEach((b) => b.addEventListener('click', () => {
      const t = b.dataset.tier as Tier;
      chose = true;
      const pay = t === 'all' ? 0 : smartPay;
      saveBooking({ protection: t, owed: booking().owed - own + pay });
      const po = wrap.querySelector('.po')!;
      po.innerHTML = `<img src="${import.meta.env.BASE_URL}assets/livery/sixt_white.webp" alt="SIXT">
        <div class="po-done"><div class="big">🛡️</div><h2>You’re covered!</h2>
        <p class="po-sub">${TIER_NAME[t]} insurance is in your booking. This dent: <b>${eur(pay)}</b> instead of ${eur(own)}.</p>
        <button>Keep driving</button></div>`;
      po.querySelector('.po-done button')!.addEventListener('click', close);
    }));
  });
}

/** A crash while covered: a one-line note at the bottom for 3 s. */
function showNote(tier: Tier, pay: number): Promise<void> {
  const el = document.createElement('div');
  el.className = 'po-note ok';
  el.innerHTML = `<i>✓</i> Covered by ${TIER_NAME[tier]} insurance: you pay ${eur(pay)}`;
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add('on'));
  return new Promise((resolve) => setTimeout(() => {
    el.classList.remove('on');
    setTimeout(() => el.remove(), 250);
    resolve();
  }, 3000));
}
