import { isTouch } from '../core/config';

/**
 * The hello on the Sixt lot, once per visit (sessionStorage): what this is and what to do, in three short lines,
 * then "Let's go" or straight to the AI advisor. Bottom sheet on a phone.
 */
const KEY = 'sixt.welcomed';
const CSS = `
.wl-wrap { position: fixed; inset: 0; z-index: 65; display: flex; align-items: center; justify-content: center; padding: 20px;
  background: radial-gradient(circle at 50% 40%, rgba(0,0,0,.15), rgba(0,0,0,.55)); opacity: 0; transition: opacity .3s;
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
.wl-wrap.open { opacity: 1; }
.wl { width: 420px; max-width: 100%; color: #f4f4f4; background: rgba(16,16,18,.95); border-radius: 20px; padding: 24px 24px 20px;
  box-shadow: 0 24px 70px rgba(0,0,0,.55); transform: translateY(18px) scale(.97); transition: transform .4s cubic-bezier(.2,1.4,.4,1); }
.wl-wrap.open .wl { transform: none; }
.wl img { height: 22px; display: block; margin-bottom: 16px; }
.wl h1 { margin: 0 0 6px; font-size: 30px; font-weight: 900; letter-spacing: -.02em; line-height: 1.05; }
.wl p { margin: 0 0 16px; font-size: 15px; color: #cfcfcf; line-height: 1.45; }
.wl ul { list-style: none; margin: 0 0 20px; padding: 0; display: grid; gap: 10px; }
.wl li { display: flex; gap: 12px; align-items: center; font-size: 14px; color: #e6e6e6; }
.wl li i { font-style: normal; width: 34px; height: 34px; border-radius: 10px; background: rgba(255,95,0,.16); display: grid; place-items: center; font-size: 17px; flex: none; }
.wl kbd { font: 700 12px system-ui, sans-serif; padding: 2px 7px; border-radius: 5px; background: rgba(255,255,255,.14); }
.wl-row { display: flex; gap: 10px; }
.wl-row button { flex: 1; border: 0; border-radius: 12px; padding: 13px 10px; font: 800 15px system-ui, sans-serif; cursor: pointer; }
.wl-go { background: #ff5f00; color: #111; } .wl-go:hover { background: #ff7a26; }
.wl-ai { background: rgba(255,255,255,.09); color: #f2f2f2; } .wl-ai:hover { background: rgba(255,255,255,.16); }
@media (max-width: 700px) {
  .wl-wrap { align-items: flex-end; padding: 0; }
  .wl { width: 100%; border-radius: 20px 20px 0 0; }
}`;

let open = false;
/** the welcome card is open (the game takes no movement meanwhile) */
export const welcomeOpen = () => open;

export function showWelcome(actions: { chat(): void }): void {
  try { if (sessionStorage.getItem(KEY)) return; sessionStorage.setItem(KEY, '1'); } catch { /* private mode: show it */ }
  const st = document.createElement('style');
  st.textContent = CSS;
  document.head.appendChild(st);
  const wrap = document.createElement('div');
  wrap.className = 'wl-wrap';
  const e = isTouch ? 'tap <kbd>E</kbd>' : 'press <kbd>E</kbd>';
  wrap.innerHTML = `<div class="wl" role="dialog" aria-modal="true" aria-label="Welcome">
    <img src="${import.meta.env.BASE_URL}assets/livery/sixt_white.webp" alt="SIXT">
    <h1>Welcome to SIXT 👋</h1>
    <p>Pick a car, take it for a spin. No paperwork, no rush.</p>
    <ul>
      <li><i>🚗</i><span>Walk up to a car and ${e} to see it${isTouch ? '' : ', <kbd>←</kbd><kbd>→</kbd> for the next one'}</span></li>
      <li><i>🛣️</i><span>Like it? Test-drive it in the city, the mountains or by the sea</span></li>
      <li><i>💬</i><span>Not sure? Our AI knows a thing or two</span></li>
    </ul>
    <div class="wl-row"><button class="wl-ai">Ask the AI</button><button class="wl-go">Let’s go</button></div>
  </div>`;
  document.body.appendChild(wrap);
  open = true;
  requestAnimationFrame(() => wrap.classList.add('open'));
  const close = (then?: () => void) => {
    open = false;
    window.removeEventListener('keydown', onKey, true);
    wrap.classList.remove('open');
    wrap.style.pointerEvents = 'none'; // the fading card must not eat the next tap
    setTimeout(() => { wrap.remove(); then?.(); }, 250);
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.code === 'Escape' || ev.code === 'Enter' || ev.code === 'Space') { ev.preventDefault(); ev.stopPropagation(); close(); }
  };
  window.addEventListener('keydown', onKey, true);
  wrap.querySelector('.wl-go')!.addEventListener('click', () => close());
  wrap.querySelector('.wl-ai')!.addEventListener('click', () => close(actions.chat));
}
