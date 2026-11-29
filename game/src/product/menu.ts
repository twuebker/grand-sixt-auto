import { isTyping } from '../input/input';

/**
 * The one menu button: bottom right on a computer (above the speedometer), top centre on a phone (the bottom right
 * is the GAS button there). It holds what the customer may want any time: back to the lot to pick another car, the
 * SIXT advisor chat, checkout. Each item is given by whoever knows how (main.ts, the lot); an item without an action
 * is left out.
 */
/** `items`: a list of its own that the item opens (with a way back); `on`: ticked (the route driven now) */
export interface MenuItem { id: string; icon: string; label: string; hint?: string; run?: () => void; items?: MenuItem[]; on?: boolean }

const CSS = `
.mn-btn { position: fixed; right: 20px; bottom: 86px; z-index: 45; display: flex; align-items: center; gap: 8px; padding: 10px 14px;
  border: 0; border-radius: 12px; background: rgba(16,16,18,.82); color: #fff; font: 800 14px system-ui, sans-serif; cursor: pointer;
  box-shadow: 0 6px 20px rgba(0,0,0,.3); }
@media (hover: hover) { .mn-btn:hover { background: #ff5f00; color: #111; } }
.mn-btn i { font-style: normal; font-size: 16px; line-height: 1; }
.mn-btn kbd { font: 700 11px system-ui, sans-serif; padding: 2px 6px; border-radius: 5px; background: rgba(255,255,255,.15); }
.mn { position: fixed; right: 20px; bottom: 136px; z-index: 46; width: 260px; padding: 8px; border-radius: 16px; background: rgba(16,16,18,.95);
  box-shadow: 0 18px 50px rgba(0,0,0,.5); opacity: 0; transform: translateY(10px) scale(.97); transform-origin: bottom right; pointer-events: none;
  transition: opacity .18s, transform .2s cubic-bezier(.2,1.3,.4,1); font-family: system-ui, sans-serif; }
.mn.open { opacity: 1; transform: none; pointer-events: auto; }
.mn button { width: 100%; display: flex; align-items: center; gap: 12px; padding: 11px 12px; border: 0; border-radius: 11px; background: none;
  color: #f2f2f2; text-align: left; cursor: pointer; }
.mn button:hover, .mn button:focus-visible { background: rgba(255,255,255,.08); outline: none; }
.mn button i { font-style: normal; font-size: 22px; width: 28px; text-align: center; }
.mn button b { display: block; font-size: 15px; } .mn button small { color: #999; font-size: 12px; }
.mn button.co b { color: #ff7a26; }
.mn button.on b::after { content: ' ✓'; color: #ff7a26; }
.mn button.back { color: #aaa; } .mn button.back b { font-size: 13px; }
.mn h4 { margin: 6px 12px 4px; color: #888; font: 700 11px system-ui, sans-serif; letter-spacing: .08em; text-transform: uppercase; }
body.touch .mn-btn { right: auto; left: 50%; transform: translateX(-50%); bottom: auto; top: 52px; padding: 8px 12px; }
body.touch .mn-btn kbd { display: none; }
body.touch .mn { right: auto; left: 50%; bottom: auto; top: 98px; transform: translate(-50%, -8px) scale(.97); transform-origin: top center; }
body.touch .mn.open { transform: translate(-50%, 0); }
/* never taller than the screen: scroll inside it (a phone held sideways has little height) */
.mn { box-sizing: border-box; max-height: calc(100vh - 148px); max-height: calc(100dvh - 148px); overflow-y: auto; overscroll-behavior: contain; touch-action: pan-y; }
body.touch .mn { max-height: calc(100vh - 106px); max-height: calc(100dvh - 106px - env(safe-area-inset-bottom)); }
/* short screens (phone sideways): two columns, tighter rows, so the whole list fits */
@media (max-height: 520px) {
  body.touch .mn { width: min(540px, calc(100vw - 32px)); display: grid; grid-template-columns: 1fr 1fr; gap: 2px; }
  body.touch .mn button { padding: 7px 10px; }
  body.touch .mn button.back, body.touch .mn h4 { grid-column: 1 / -1; }
}
/* phones: the advisor is in the menu, so the lot's own launcher (same spot) steps aside */
body.touch .adv-launch { display: none; }`;

let open = false;
let el: HTMLDivElement | null = null;

/** the menu is open (the game takes no driving input) */
export const menuOpen = () => open;
let reopen: (() => void) | null = null;
/** open the menu again (a panel it opened, e.g. the time of day, goes back to it) */
export const openMenu = () => reopen?.();

export function addMenu(items: MenuItem[]): void {
  const st = document.createElement('style');
  st.textContent = CSS;
  document.head.appendChild(st);
  const btn = document.createElement('button');
  btn.className = 'mn-btn';
  btn.innerHTML = '<i>☰</i> Menu <kbd>Tab</kbd>';
  el = document.createElement('div');
  el.className = 'mn';
  el.setAttribute('role', 'menu');
  document.body.append(btn, el);
  const button = (it: MenuItem) => `<button data-id="${it.id}" class="${it.id === 'checkout' ? 'co' : ''}${it.on ? ' on' : ''}"><i>${it.icon}</i><span><b>${it.label}</b>${it.hint ? `<small>${it.hint}</small>` : ''}</span></button>`;
  /** the top list, or an item's own list with a way back */
  const render = (list: MenuItem[], parent?: MenuItem) => {
    el!.innerHTML = (parent ? `<button data-id="_back" class="back"><i>‹</i><span><b>Back</b></span></button><h4>${parent.label}</h4>` : '') + list.map(button).join('');
    el!.querySelector('[data-id="_back"]')?.addEventListener('click', () => { render(items); el!.querySelector<HTMLButtonElement>('button')?.focus(); });
    for (const it of list) el!.querySelector(`[data-id="${it.id}"]`)!.addEventListener('click', () => {
      if (it.items) { render(it.items, it); el!.querySelector<HTMLButtonElement>('button')?.focus(); return; }
      show(false); it.run?.();
    });
  };
  const show = (on: boolean) => {
    open = on;
    if (on) render(items);
    el!.classList.toggle('open', on);
    if (on) { document.exitPointerLock?.(); el!.querySelector<HTMLButtonElement>('button')?.focus(); }
  };
  render(items);
  reopen = () => show(true);
  // a finger toggles on pointerup, not click: a phone can drop the click of the first tap after another card closed
  // (or after the fullscreen fallback, input/phoneScreen.ts, resizes the page on that tap). The click that follows is skipped.
  let tapAt = -1e9;
  btn.addEventListener('pointerup', (e) => { if (e.pointerType === 'mouse') return; tapAt = performance.now(); show(!open); });
  btn.addEventListener('click', () => { if (performance.now() - tapAt > 700) show(!open); });
  window.addEventListener('keydown', (e) => {
    if (isTyping(e)) return;
    if (e.code === 'Tab') { e.preventDefault(); show(!open); }
    else if (open && e.code === 'Escape') { e.preventDefault(); show(false); }
  });
  // a click anywhere else closes it
  window.addEventListener('pointerdown', (e) => { if (open && !el!.contains(e.target as Node) && e.target !== btn && !btn.contains(e.target as Node)) show(false); });
}
