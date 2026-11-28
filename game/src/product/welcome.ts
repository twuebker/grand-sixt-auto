import { isTouch } from '../core/config';

/**
 * The hello on the Sixt lot, once per visit (sessionStorage): a small speech bubble from the advisor's button ("Ask
 * the Sixt advisor"; on a phone the menu button), the advisor talking: pick a car, or ask. It doesn't stop the game; it waits until the
 * opening logo, the loading screen and the phone's start screen are gone, and leaves by itself after a while, on
 * its ×, or as soon as the player does something with the cars (E, ←/→, T).
 */
const KEY = 'sixt.welcomed';
/** shown for this long (ms) */
const STAY = 11000;
const CSS = `
.wb { position: fixed; z-index: 45; width: max-content; max-width: min(290px, calc(100vw - 32px)); padding: 13px 34px 13px 16px;
  background: #fff; color: #161616; border-radius: 18px; box-shadow: 0 10px 34px rgba(0,0,0,.35);
  font: 500 14px/1.4 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  opacity: 0; transform: translateY(var(--wb-dy, 10px)) scale(.6); transform-origin: var(--wb-ox, 30px) var(--wb-oy, 100%);
  transition: opacity .25s ease, transform .45s cubic-bezier(.2,1.6,.4,1); }
.wb.open { opacity: 1; transform: none; }
.wb.bye { opacity: 0; transform: scale(.85); transition: opacity .2s ease, transform .2s ease; }
.wb b { display: block; font-size: 16px; font-weight: 900; letter-spacing: -.01em; margin-bottom: 3px; }
.wb kbd { font: 800 12px system-ui, sans-serif; padding: 1px 6px; border-radius: 5px; background: #ff5f00; color: #fff; }
.wb a { color: #e35500; font-weight: 800; text-decoration: none; cursor: pointer; }
.wb a:hover { text-decoration: underline; }
.wb-x { position: absolute; top: 6px; right: 8px; border: 0; background: none; font: 400 20px/1 system-ui, sans-serif; color: #999; cursor: pointer; padding: 2px 4px; }
.wb-x:hover { color: #333; }
/* the tail, toward the button */
.wb::after { content: ''; position: absolute; left: var(--wb-tail, 30px); width: 16px; height: 16px; background: #fff; transform: translateX(-50%) rotate(45deg); border-radius: 3px; }
.wb.below::after { top: -6px; } .wb:not(.below)::after { bottom: -6px; }
.wb.wiggle { animation: wb-wiggle .5s ease 1; }
@keyframes wb-wiggle { 30% { transform: rotate(-3deg); } 60% { transform: rotate(2deg); } }`;

export function showWelcome(actions: { chat(): void }): void {
  try { if (sessionStorage.getItem(KEY)) return; sessionStorage.setItem(KEY, '1'); } catch { /* private mode: show it */ }
  // after the opening logo, the loading screen and the phone's "Tap to start"
  const wait = setInterval(() => {
    if (document.getElementById('intro') || document.getElementById('loading') || document.querySelector('.start-screen')) return;
    clearInterval(wait);
    setTimeout(() => bubble(actions), 700);
  }, 200);
}

function bubble(actions: { chat(): void }): void {
  if (!document.getElementById('wb-css')) {
    const st = document.createElement('style');
    st.id = 'wb-css';
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  const el = document.createElement('div');
  el.className = 'wb';
  el.setAttribute('role', 'status');
  const e = isTouch ? 'tap <kbd>E</kbd>' : 'press <kbd>E</kbd>';
  el.innerHTML = `<button class="wb-x" aria-label="Close">×</button>
    <b>Which one's yours today? 🔑</b>
    Walk up to a car and ${e}${isTouch ? '' : ', <kbd>←</kbd><kbd>→</kbd> to browse'}.<br>Can't decide? <a>Ask me!</a>`;
  document.body.appendChild(el);

  // next to the advisor's button: above it (desktop, bottom left), or below it (phones, top centre)
  const place = () => {
    // phones: under the menu button at the top (the advisor is in the menu there), clear of the stick and buttons
    const b = document.querySelector(isTouch ? '.mn-btn' : '.adv-launch:not(.hidden)')?.getBoundingClientRect();
    const w = el.offsetWidth, vw = innerWidth, vh = innerHeight;
    const r = b && b.width > 0 ? b : { left: vw / 2 - 60, right: vw / 2 + 60, top: vh - 70, bottom: vh - 20, width: 120 };
    const below = r.top < vh / 2;
    const cx = (r.left + r.right) / 2;
    const left = Math.min(Math.max(16, below ? cx - w / 2 : r.left), vw - w - 16);
    el.classList.toggle('below', below);
    el.style.left = `${left}px`;
    el.style.top = below ? `${r.bottom + 14}px` : '';
    el.style.bottom = below ? '' : `${vh - r.top + 14}px`;
    const tail = Math.min(Math.max(cx - left, 22), w - 22);
    el.style.setProperty('--wb-tail', `${tail}px`);
    el.style.setProperty('--wb-ox', `${tail}px`);
    el.style.setProperty('--wb-oy', below ? '0%' : '100%');
    el.style.setProperty('--wb-dy', below ? '-10px' : '10px');
  };
  place();
  addEventListener('resize', place);
  requestAnimationFrame(() => el.classList.add('open'));
  const wiggle = setTimeout(() => { el.classList.add('wiggle'); }, 4500);

  const close = () => {
    clearTimeout(timer); clearTimeout(wiggle);
    removeEventListener('resize', place);
    removeEventListener('keydown', onKey, true);
    document.querySelector('.adv-launch')?.removeEventListener('click', close);
    el.classList.add('bye');
    setTimeout(() => el.remove(), 250);
  };
  const timer = setTimeout(close, STAY);
  const onKey = (ev: KeyboardEvent) => {
    if (['KeyE', 'KeyT', 'ArrowLeft', 'ArrowRight', 'Escape', 'Enter'].includes(ev.code)) close();
  };
  addEventListener('keydown', onKey, true);
  document.querySelector('.adv-launch')?.addEventListener('click', close);
  el.querySelector('.wb-x')!.addEventListener('click', close);
  el.querySelector('a')!.addEventListener('click', () => { close(); actions.chat(); });
}
