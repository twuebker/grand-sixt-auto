/**
 * Phone screen setup (touch devices only): hide the browser bars.
 * - Android Chrome: the first tap anywhere (joystick, buttons, lot UI) asks for fullscreen. Browsers only allow it
 *   from a finished tap (pointerup / touchend / click, not pointerdown), so listen on those, in the capture phase so
 *   UI that stops propagation can't swallow it. Keeps trying on later taps until it works once; failures are ignored.
 * - iPhone Safari has no fullscreen API: fullscreen comes from "Add to Home Screen" (meta tags and manifest in
 *   index.html). The game plays in any orientation.
 */
export function setupPhoneScreen(): void {
  const el = document.documentElement;
  if (!el.requestFullscreen) return;
  const events = ['pointerup', 'touchend', 'click'] as const;
  const stop = () => events.forEach((e) => window.removeEventListener(e, tryFullscreen, true));
  let pending = false;
  function tryFullscreen(): void {
    if (document.fullscreenElement) { stop(); return; }
    if (pending) return;
    pending = true;
    el.requestFullscreen({ navigationUI: 'hide' })
      .then(stop)
      .catch(() => { /* not allowed here (desktop emulation, user setting): try again on the next tap */ })
      .finally(() => { pending = false; });
  }
  events.forEach((e) => window.addEventListener(e, tryFullscreen, true));
}
