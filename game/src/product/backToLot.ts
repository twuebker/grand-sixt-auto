import { isTyping } from '../input/input';

/**
 * Back to the Sixt lot to pick another car: the menu's first item during a test drive (product/visit.ts), and the
 * B key. The lot is where the game opens, so the way back drops what made this a test drive and keeps the settings
 * (?touch, ?quality, …). `pick` opens that car's card on arrival.
 */
export function backToLot(pick?: string): void {
  const q = new URLSearchParams(location.search);
  for (const k of ['car', 'scene', 'env', 'weather', 'traffic', 'damage', 'pick']) q.delete(k);
  if (pick) q.set('pick', pick);
  const rest = q.toString();
  location.assign(`${location.pathname}${rest ? `?${rest}` : ''}`);
}

/** B goes back to the lot (not while typing, and not while `blocked()`, e.g. a dialog is open). */
export function bindBackKey(blocked: () => boolean): void {
  let gone = false;
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyB' || e.repeat || gone || isTyping(e) || blocked()) return;
    gone = true;
    backToLot();
  });
}
