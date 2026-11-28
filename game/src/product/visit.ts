import { isTouch } from '../core/config';
import { fetchCarFile } from '../car/carFile';
import { AdvisorChat } from '../advisor/chat';
import { MockAdvisor } from '../advisor/advisor';
import { LlmAdvisor } from '../advisor/llmAdvisor';
import { LINEUP } from './fleet';
import { addMenu, menuOpen, type MenuItem } from './menu';
import { checkoutOpen, openCheckout } from './checkout';
import { backToLot, bindBackKey } from './backToLot';
import { currentRoute, ROUTES, testDriveIn } from './carCard';
import { booking, saveBooking } from './booking';

/**
 * The customer's visit around the game: one menu (pick another car, ask the SIXT advisor, checkout), the same on the
 * lot and on a test drive. On the lot the advisor chat is the lot's own (registerLotChat); on a test drive it is made
 * here when first asked for, without the lot's launcher button. main.ts calls startVisit once.
 */
let lotChat: (() => void) | null = null;
let driveChat: AdvisorChat | null = null;

/** the lot hands over how to open its chat */
export function registerLotChat(open: () => void): void { lotChat = open; }

/** a dialog of the visit is open: the game takes no driving input */
export const visitBusy = (): boolean => menuOpen() || checkoutOpen() || (driveChat?.blocking ?? false);

/** `extra`: more menu entries from elsewhere in the game (e.g. the time of day, sky/settings.ts), before checkout */
export function startVisit(site: string, carId: string | null, extra: MenuItem[] = []): void {
  if (carId) saveBooking({ car: carId });
  const onLot = site === 'lot';
  const chat = () => {
    if (lotChat) return lotChat();
    if (!driveChat) {
      const cars = () => Promise.all(LINEUP.map((l) => fetchCarFile(l.car)));
      const mock = new MockAdvisor(cars);
      const advisor = new URLSearchParams(location.search).get('advisor') === 'mock' ? mock : new LlmAdvisor(cars, mock);
      driveChat = new AdvisorChat(advisor, {
        show: (id) => backToLot(id), // "Show me": the car's card on the lot
        testDrive: (id, env) => testDriveIn(id, env),
      }, { launcher: false });
    }
    driveChat.open();
  };
  const items: MenuItem[] = [
    ...(onLot ? [] : [{ id: 'lot', icon: '🚗', label: 'Pick another car', hint: isTouch ? 'Back to the SIXT lot' : 'Back to the SIXT lot · B', run: () => backToLot() }]),
    // the routes: the car of this test drive (on the lot: the one picked last, else the premium sedan)
    { id: 'route', icon: '🗺️', label: 'Test-drive route', hint: ROUTES.find((r) => r.env === currentRoute())?.label ?? 'City, highway, mountain pass',
      items: ROUTES.map((r) => ({ id: `route-${r.env}`, icon: r.icon, label: r.label, hint: r.hint, on: r.env === currentRoute(),
        run: () => testDriveIn(carId ?? booking().car ?? 'premium', r.env) })) },
    { id: 'chat', icon: '💬', label: 'Ask SIXT AI', hint: 'Trips, dates, the right car', run: chat },
    ...extra,
    { id: 'checkout', icon: '🛒', label: 'Checkout', hint: carId ? 'Book this one' : 'Book your pick', run: () => void openCheckout({ current: carId ?? undefined, testDrive: (id) => testDriveIn(id, 'city'), toLot: () => backToLot() }) },
  ];
  addMenu(items);
  if (!onLot) bindBackKey(visitBusy);
}
