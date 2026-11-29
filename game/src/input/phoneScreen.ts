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
  blockPageZoom();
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

  showHomeScreenHint(start);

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

/**
 * iPhone Safari ignores `user-scalable=no`: two fingers on screen (stick + gas) or a quick double tap zoomed the whole
 * page in, which left the game unplayable until a reload. Pinch gestures and multi-finger page moves are cancelled
 * (the controls read pointer events, which this doesn't touch), double-tap zoom is off, and if the page still ends up
 * zoomed it is snapped back.
 */
function blockPageZoom(): void {
  const stop = (e: Event) => e.preventDefault();
  for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, stop, { passive: false });
  document.addEventListener('touchmove', (e) => {
    if (e.touches.length > 1 || ((e as TouchEvent & { scale?: number }).scale ?? 1) !== 1) e.preventDefault();
  }, { passive: false });
  document.documentElement.style.touchAction = 'manipulation';
  document.body.style.touchAction = 'manipulation';

  // the way back: rewriting the viewport tag makes Safari reset the zoom to 1
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  const vv = window.visualViewport;
  if (!meta || !vv) return;
  const content = meta.content;
  vv.addEventListener('resize', () => {
    if (vv.scale <= 1.01) return;
    meta.content = content + ', minimum-scale=1.0';
    requestAnimationFrame(() => { meta.content = content; });
  });
}

/**
 * The bars at the bottom of iPhone Safari (address and tab bar) can't be hidden by a web page, because iPhone
 * Safari has no fullscreen API. Only the home screen app runs without them (meta tags and manifest in
 * index.html), so the start screen tells iPhone players how to get it. The hint isn't shown in the home screen
 * app or on Android, where the tap goes fullscreen.
 */
function showHomeScreenHint(start: HTMLElement): void {
  const ios = /iPhone|iPod/.test(navigator.userAgent);
  const standalone = matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (!ios || standalone) return;
  const sub = start.querySelector('.start-sub');
  if (sub) sub.innerHTML = 'Sound on · for fullscreen: <b>Share</b> → <b>Add to Home Screen</b>';
}
