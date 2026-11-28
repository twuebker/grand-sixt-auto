/**
 * Phone screen setup (touch devices only).
 * - A "Tap to start" screen: its tap is the user gesture that lets the page go fullscreen (hides the browser bars on
 *   Android Chrome) and unlocks the sound (the car audio listens for the first pointerdown / touchend on window).
 *   Browsers only grant fullscreen from a finished tap, so it reacts to click, not pointerdown.
 * - Silent fallback: if that request was refused, the next finished tap anywhere tries again until it works once.
 * - iPhone Safari has no fullscreen API: fullscreen comes from "Add to Home Screen" (meta tags and manifest in
 *   index.html). The game plays in any orientation.
 */
export function setupPhoneScreen(): void {
  const start = document.createElement('div');
  start.className = 'start-screen';
  start.innerHTML = `<div class="start-box">
      <div class="start-kicker">Virtual test drive</div>
      <div class="start-title">Tap to start</div>
      <div class="start-sub">Sound on · best in fullscreen</div>
    </div>`;
  document.body.appendChild(start);
  start.addEventListener('click', () => { requestFullscreen(); start.remove(); });

  const events = ['pointerup', 'touchend', 'click'] as const;
  const fallback = () => { if (start.isConnected) return; requestFullscreen(); };
  events.forEach((e) => window.addEventListener(e, fallback, true));
  const stop = () => events.forEach((e) => window.removeEventListener(e, fallback, true));

  let pending = false;
  function requestFullscreen(): void {
    const el = document.documentElement;
    if (!el.requestFullscreen) { stop(); return; }
    if (document.fullscreenElement) { stop(); return; }
    if (pending) return;
    pending = true;
    el.requestFullscreen({ navigationUI: 'hide' })
      .then(stop)
      .catch(() => { /* refused (desktop emulation, user setting): the fallback tries on the next tap */ })
      .finally(() => { pending = false; });
  }
}
