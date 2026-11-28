import { isTyping } from '../input/input';

/**
 * During a test drive of a car picked on the Sixt lot: a button (and the B key) to go back to the lot and pick another
 * car. Keeps the other flags (e.g. ?quality, ?touch) and drops ?car.
 */
export function addBackToLot(): void {
  const st = document.createElement('style');
  st.textContent = `
.btl { position: fixed; left: 16px; bottom: 16px; z-index: 40; display: flex; align-items: center; gap: 8px;
  padding: 10px 14px; border: 0; border-radius: 12px; cursor: pointer; font: 700 14px system-ui, -apple-system, 'Segoe UI', sans-serif;
  color: #111; background: #ff5f00; box-shadow: 0 6px 20px rgba(0,0,0,.35); }
.btl:hover { background: #ff7a26; }
.btl kbd { font: 700 11px system-ui, sans-serif; padding: 2px 6px; border-radius: 5px; background: rgba(0,0,0,.18); }
body.touch .btl { left: 50%; transform: translateX(-50%); bottom: auto; top: 52px; padding: 8px 12px; }
body.touch .btl kbd { display: none; }`;
  document.head.appendChild(st);
  const btn = document.createElement('button');
  btn.className = 'btl';
  btn.innerHTML = '← Sixt lot <kbd>B</kbd>';
  btn.title = 'Back to the Sixt lot to test-drive another car';
  const go = () => {
    btn.disabled = true;
    btn.textContent = 'Back to the lot…';
    // the lot is where the game opens: drop what made this a test drive, keep the settings (?touch, ?quality, …)
    const q = new URLSearchParams(location.search);
    for (const k of ['car', 'scene', 'env', 'weather', 'damage']) q.delete(k);
    const rest = q.toString();
    location.assign(`${location.pathname}${rest ? `?${rest}` : ''}`);
  };
  btn.addEventListener('click', go);
  window.addEventListener('keydown', (e) => { if (e.code === 'KeyB' && !e.repeat && !btn.disabled && !isTyping(e)) go(); });
  document.body.appendChild(btn);
}
