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

  blockSafariZoom();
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
 * iPhone Safari ignores user-scalable=no and sometimes touch-action too, so a quick second tap zooms the page.
 * - Double tap: a second finished tap within 350 ms has its default (the zoom) cancelled, and gets its click
 *   dispatched by hand so a quick second tap on a menu button still counts. Pedal and joystick buttons work on
 *   pointerdown, so nothing changes for them.
 * - Pinch: Safari's own gesture events are cancelled, but only while the page is not zoomed. If it is zoomed in
 *   anyway, the player can still pinch back out.
 */
function blockSafariZoom(): void {
  let lastTap = 0;
  let startX = 0, startY = 0;
  document.addEventListener('touchstart', (e) => { startX = e.touches[0].clientX; startY = e.touches[0].clientY; }, { passive: true });
  document.addEventListener('touchend', (e) => {
    if (e.touches.length > 0 || e.changedTouches.length !== 1) { lastTap = 0; return; }
    // a swipe (scrolling a menu) is not a tap: it neither counts nor gets a click
    const end = e.changedTouches[0];
    if (Math.hypot(end.clientX - startX, end.clientY - startY) > 10) { lastTap = 0; return; }
    const now = performance.now();
    const quick = now - lastTap < 350;
    lastTap = now;
    const t = e.target as HTMLElement | null;
    if (!quick || !t || t.closest('input, textarea, select, [contenteditable]')) return;
    e.preventDefault();
    t.click();
  }, { passive: false });

  const notZoomed = () => (window.visualViewport?.scale ?? 1) <= 1.01;
  const onGesture = (e: Event) => { if (notZoomed()) e.preventDefault(); };
  for (const type of ['gesturestart', 'gesturechange']) document.addEventListener(type, onGesture, { passive: false });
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
