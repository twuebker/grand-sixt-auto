import type { CarFile } from '../car/carFile';
import type { CrashInfo } from '../damage/damage';
import { booking, eur, prices, saveBooking } from './booking';

/**
 * The Sixt Protection offer after a crash in a test drive (shown by the crash close-up, src/damage/). Plain and short:
 * the speed, the repair cost, what the customer pays, and one button to add Sixt Protection (€0 deductible). Without
 * it, the customer pays up to the deductible. Repair estimates, deductibles and daily prices are demo numbers scaled by
 * the car's price (booking.ts); in a real rental they are in the rental agreement.
 *
 * Every crash without protection shows the offer; once covered, a crash gets a one-line "you pay €0" note. The choice
 * is part of the booking (booking.ts), so checkout shows it too.
 */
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
.po-sub b { color: #6fdc8c; } .po-sub b.bad { color: #ff6b5a; }
.po-wrap.hot .po { box-shadow: 0 0 0 2px #ff6b5a, 0 20px 60px rgba(0,0,0,.55); }
.po-wrap.hot.open .po { animation: po-shake .45s; }
@keyframes po-shake { 20% { transform: translateX(-8px) rotate(-1deg); } 45% { transform: translateX(7px) rotate(1deg); } 70% { transform: translateX(-4px); } }
.po-cost { display: flex; gap: 10px; margin-bottom: 12px; }
.po-cost > div { flex: 1; padding: 10px 12px; border-radius: 12px; background: rgba(255,255,255,.06); }
.po-cost span { display: block; font-size: 11px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; color: #9a9a9a; }
.po-cost b { display: block; font-size: 30px; font-weight: 900; line-height: 1.15; }
.po-cost b.bad { color: #ff6b5a; } .po-cost b.ok { color: #6fdc8c; }
.po-cost small { display: block; font-size: 12px; color: #bdbdbd; }
.po-add { width: 100%; border: 0; border-radius: 12px; padding: 14px; font-size: 16px; font-weight: 800; cursor: pointer; background: #ff5f00; color: #111; }
.po-add:hover { background: #ff7a26; }
.po-skip { display: block; width: 100%; margin-top: 8px; background: none; border: 1px solid rgba(255,255,255,.18); border-radius: 12px; padding: 12px; color: #ddd; font-size: 14px; font-weight: 700; cursor: pointer; }
.po-skip:hover { background: rgba(255,255,255,.06); }
.po-legal { margin: 10px 0 0; font-size: 10.5px; color: #777; }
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

type Prices = ReturnType<typeof prices>;

/** The hook for the damage system: (crash) => a promise that settles when the customer is done with it. */
export function protectionOffer(file: CarFile | null): (crash: CrashInfo) => Promise<void> {
  const style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);
  const p = prices(file);
  return (crash) => {
    const kmh = Math.round(crash.kmh), repair = p.repair(crash.kmh, crash.lampsBroken);
    if (booking().protection) return showNote(`Crash at ${kmh} km/h. Repair: ${eur(repair)}. You’re protected: you pay €0.`);
    const own = Math.min(repair, p.deductible);
    const b = saveBooking({ owed: booking().owed + own });
    return showOffer(kmh, repair, own, b.owed, b.declined, p);
  };
}

/** the open offer's close, so a total loss can put it away (only one card on screen at a time) */
let closeOpen: (() => void) | null = null;

/** Close an open offer or note at once (a total loss takes over the screen). */
export function closeProtectionOffer(): void {
  closeOpen?.();
  document.querySelectorAll('.po-note').forEach((el) => el.remove());
}

function showOffer(kmh: number, repair: number, own: number, owed: number, declined: number, p: Prices): Promise<void> {
  document.exitPointerLock?.();
  const wrap = document.createElement('div');
  wrap.className = 'po-wrap' + (declined >= 2 ? ' hot' : '');
  const logo = `<img src="${import.meta.env.BASE_URL}assets/livery/sixt_white.webp" alt="SIXT">`;
  wrap.innerHTML = `<div class="po" role="dialog" aria-modal="true" aria-label="Sixt Protection">
    ${logo}
    <button class="po-x" aria-label="Close">×</button>
    <h2>Crash at ${kmh} km/h</h2>
    <p class="po-sub">${owed > own ? `Dents so far: <b class="bad">${eur(owed)}</b>.` : 'Here is what it costs.'}</p>
    <div class="po-cost">
      <div><span>Repair</span><b>${eur(repair)}</b></div>
      <div><span>You pay</span><b class="bad">${eur(own)}</b>${own === p.deductible ? '<small>your deductible</small>' : ''}</div>
    </div>
    <p class="po-sub">With Sixt Protection you’d pay <b>€0</b> for +${eur(p.protection)}/day.</p>
    <button class="po-add">Add Sixt Protection · +${eur(p.protection)}/day</button>
    <button class="po-skip">Continue without</button>
    <p class="po-legal">Demo prices. In a real rental, the deductible and what is covered are in your rental agreement. No protection covers intentional damage, gross negligence or driving under the influence.</p>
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
    wrap.querySelector('.po-add')!.addEventListener('click', () => {
      chose = true;
      saveBooking({ protection: true });
      const po = wrap.querySelector('.po')!;
      po.innerHTML = `${logo}
        <div class="po-done"><div class="big">🛡️</div><h2>You’re protected</h2>
        <p class="po-sub">${owed > own ? `All ${eur(owed)} of dents` : 'This crash'}: you pay <b>€0</b>.</p>
        <button>Keep driving</button></div>`;
      po.querySelector('.po-done button')!.addEventListener('click', close);
    });
  });
}

/** A crash while covered: a one-line note at the bottom for 3 s. */
function showNote(text: string): Promise<void> {
  const el = document.createElement('div');
  el.className = 'po-note ok';
  el.innerHTML = `<i>✓</i> ${text}`;
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add('on'));
  return new Promise((resolve) => setTimeout(() => {
    el.classList.remove('on');
    setTimeout(() => el.remove(), 250);
    resolve();
  }, 3000));
}
