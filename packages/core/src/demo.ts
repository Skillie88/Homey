import { acct } from './accounts';
import type { Ctx, CtxOptions, Db } from './db';
import { addDays, businessDate } from './dates';
import { addGuest, checkIn, checkOut, createBooking } from './events/bookings';
import { addRecurringExpense, confirmDraft, ensureRecurringDrafts, listExpenses, recordExpense } from './events/expenses';
import { addExtra, getFolio } from './events/folio';
import { takePayment } from './events/payments';
import { addRoom, createProperty, getProperty, listRooms, openSession, seedExtras, setOpeningCash, setRate, updateProperty, updateRoom } from './events/setup';
import { markBackupDone } from './appstate';
import { DICTS, type Lang } from './i18n';
import { issueReceipt } from './receipts';
import { stableId } from './ids';

/**
 * An example guesthouse with about eleven weeks behind it, built by running the ordinary events
 * day by day under a clock set in the past. Used by the browser demo, so that the dashboard, the
 * profit per guest, the forecast and the tips have something real to show. Every figure in it is
 * the result of the same bookkeeping as in a real property.
 */

type Host = Pick<CtxOptions, 'random' | 'clock' | 'tzOffsetMin'>;

const USD = 300_000_000;
const EUR = 330_000_000;

const ROOMS: Array<{ name: Record<Lang, string>; rate: number; currency: 'LKR' | 'USD' }> = [
  { name: { en: 'Garden room', si: 'උද්‍යාන කාමරය', ta: 'தோட்ட அறை' }, rate: 900_000, currency: 'LKR' },
  { name: { en: 'Sea view', si: 'මුහුදු දර්ශන කාමරය', ta: 'கடல் காட்சி அறை' }, rate: 3_500, currency: 'USD' },
  { name: { en: 'Family room', si: 'පවුල් කාමරය', ta: 'குடும்ப அறை' }, rate: 1_400_000, currency: 'LKR' },
  { name: { en: 'Budget room', si: 'අරපිරිමැසුම් කාමරය', ta: 'சிக்கன அறை' }, rate: 650_000, currency: 'LKR' },
];

const REGULARS: Array<[string, string]> = [
  ['Anna Schmidt', 'DE'],
  ['Nimal Perera', 'LK'],
  ['Sophie Martin', 'FR'],
];
const GUESTS: Array<[string, string]> = [
  ['Ben Carter', 'GB'], ['Lena Fischer', 'DE'], ['Tom de Vries', 'NL'], ['Priya Nair', 'IN'], ['Marco Rossi', 'IT'], ['Emma Wilson', 'AU'],
  ['Kasun Silva', 'LK'], ['Julia Novak', 'CZ'], ['Liam Murphy', 'IE'], ['Sara Lindqvist', 'SE'], ['Arjun Mehta', 'IN'], ['Chloé Dubois', 'FR'],
  ['Hannah Becker', 'DE'], ['Daniel Kim', 'KR'], ['Olivia Brown', 'US'], ['Ravi Kumar', 'IN'], ['Mia Jansen', 'NL'], ['Lucas Meyer', 'CH'],
  ['Ishara Fernando', 'LK'], ['Noah Hansen', 'DK'], ['Elena Petrova', 'BG'], ['James Taylor', 'GB'], ['Yuki Tanaka', 'JP'], ['Amelia Clarke', 'NZ'],
];

/** Small repeatable generator: the example looks the same every time it is built. */
function generator(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const weekday = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay();

/**
 * The visitor came to the demo from the website in another language: the example follows. The
 * property's own language (receipts) changes, and the example rooms that still carry their
 * example name get that name in the new language. Anything the visitor renamed is left alone.
 */
export function relabelDemo(ctx: Ctx, lang: Lang): void {
  ctx.db.tx(() => {
    if (getProperty(ctx).default_language !== lang) updateProperty(ctx, { default_language: lang });
    for (const room of listRooms(ctx)) {
      const example = ROOMS.find((r) => Object.values(r.name).includes(room.name));
      if (example && example.name[lang] !== room.name) updateRoom(ctx, room.id, { name: example.name[lang] });
    }
  });
}

export interface DemoOptions {
  language?: Lang;
  /** Days of history before today. */
  days?: number;
}

/** Builds the example on an empty database and returns the session, with the clock back on real time. */
export function seedDemo(db: Db, host: Host, opts: DemoOptions = {}): Ctx {
  const lang = opts.language ?? 'en';
  const days = opts.days ?? 75;
  const realNow = host.clock ?? (() => new Date());
  const tz = host.tzOffsetMin ?? 330;
  const today = businessDate(realNow().toISOString(), tz);
  const start = addDays(today, -days);
  const rnd = generator(20261128);

  // 10:30 in the morning, Sri Lanka time, on the day being played.
  let at = new Date(`${start}T05:00:00Z`);
  const play = (date: string) => {
    at = new Date(`${date}T05:00:00Z`);
  };

  db.tx(() => {
    const ctx = createProperty(db, { random: host.random, tzOffsetMin: tz, clock: () => at }, { name: 'Palm Rest', language: lang, ownerName: 'Demo' });
    const rooms = ROOMS.map((r) => ({ ...r, id: addRoom(ctx, { name: r.name[lang], baseRateMinor: r.rate, currency: r.currency }), freeFrom: start }));
    seedExtras(ctx, DICTS[lang].extras as Record<string, string>);
    setRate(ctx, 'USD', USD, undefined, 'example');
    setRate(ctx, 'EUR', EUR, undefined, 'example');
    setOpeningCash(ctx, [{ currency: 'LKR', amountMinor: 15_000_000 }]);
    const accounts = DICTS[lang].accounts as Record<string, string>;
    addRecurringExpense(ctx, { name: accounts.exp_wages ?? 'Wages', accountId: acct(ctx, 'exp_wages'), amountMinor: 12_000_000 });
    addRecurringExpense(ctx, { name: accounts.exp_internet ?? 'Internet', accountId: acct(ctx, 'exp_internet'), amountMinor: 600_000 });

    const channel = (key: string) => stableId(ctx.propertyId, 'channel', key);
    const extra = (key: string) => stableId(ctx.propertyId, 'extra', key);
    const regulars = REGULARS.map(([name, country]) => addGuest(ctx, { name, country }));
    let nextGuest = 0;
    const pickGuest = (): string => {
      if (rnd() < 0.22) return regulars[Math.floor(rnd() * regulars.length)];
      const [name, country] = GUESTS[nextGuest++ % GUESTS.length];
      return addGuest(ctx, { name, country });
    };
    const pickChannel = (): string => {
      const r = rnd();
      return channel(r < 0.4 ? 'booking_com' : r < 0.75 ? 'direct' : r < 0.9 ? 'whatsapp' : 'walk_in');
    };

    const inHouse: Array<{ id: string; checkOut: string; breakfast: boolean }> = [];
    let confirmedMonth = '';
    let openArrivals = 0;

    for (let date = start; date <= today; date = addDays(date, 1)) {
      play(date);
      const dom = Number(date.slice(8));
      const isToday = date === today;

      // Monthly costs: confirm the recurring drafts once a month, pay the utility bills when they come.
      if (date.slice(0, 7) !== confirmedMonth && (dom >= 2 || date === start)) {
        confirmedMonth = date.slice(0, 7);
        ensureRecurringDrafts(ctx);
        for (const draft of listExpenses(ctx, { status: 'draft' })) confirmDraft(ctx, draft.id, { paid: 'cash' });
      }
      if (dom === 6) recordExpense(ctx, { accountId: acct(ctx, 'exp_electricity'), amountMinor: 780_000 + Math.floor(rnd() * 20) * 10_000, paid: 'cash' });
      if (dom === 14) recordExpense(ctx, { accountId: acct(ctx, 'exp_water'), amountMinor: 190_000, paid: 'cash' });
      if (dom === 21) recordExpense(ctx, { accountId: acct(ctx, 'exp_gas'), amountMinor: 340_000, paid: 'cash' });
      if (weekday(date) === 1) recordExpense(ctx, { accountId: acct(ctx, 'exp_cogs_food'), amountMinor: 550_000 + Math.floor(rnd() * 30) * 10_000, paid: 'cash' });

      // Departures: the guest pays what is open, mostly in cash, sometimes by card; then the receipt.
      // Guests leaving today stay in the house, so the Today screen has departures to handle.
      for (let i = inHouse.length - 1; i >= 0; i--) {
        const stay = inHouse[i];
        if (stay.checkOut !== date || isToday) continue;
        const method = rnd() < 0.3 ? 'card' : 'cash';
        const tenders = getFolio(ctx, stay.id)
          .balances.filter((b) => b.txn > 0)
          .map((b) => ({ amountMinor: b.txn, currency: b.currency, method: b.currency === 'LKR' ? (method as 'card' | 'cash') : ('cash' as const) })); // cards are taken in rupees
        if (tenders.length) takePayment(ctx, { bookingId: stay.id, tenders });
        checkOut(ctx, stay.id);
        issueReceipt(ctx, stay.id);
        inHouse.splice(i, 1);
      }

      // Arrivals: weekends fill better, Tuesdays worse.
      for (const room of rooms) {
        if (room.freeFrom > date) continue;
        const day = weekday(date);
        const chance = day === 5 || day === 6 ? 0.52 : day === 2 ? 0.1 : 0.3;
        if (rnd() >= chance) continue;
        const nights = 1 + Math.floor(rnd() * 4);
        const out = addDays(date, nights);
        const id = createBooking(ctx, { guestId: pickGuest(), roomId: room.id, channelId: pickChannel(), checkIn: date, checkOut: out, adults: 2 });
        room.freeFrom = out;
        // One arrival of today is left for the visitor to check in.
        if (isToday && openArrivals === 0) {
          openArrivals++;
          continue;
        }
        checkIn(ctx, id);
        inHouse.push({ id, checkOut: out, breakfast: rnd() < 0.65 });
      }

      // What guests in the house order today.
      for (const stay of inHouse) {
        if (stay.checkOut === date) continue;
        if (stay.breakfast) addExtra(ctx, { bookingId: stay.id, extraItemId: extra('breakfast'), qty: 2 });
        if (rnd() < 0.5) addExtra(ctx, { bookingId: stay.id, extraItemId: extra('water'), qty: 1 + Math.floor(rnd() * 3) });
        if (rnd() < 0.22) addExtra(ctx, { bookingId: stay.id, extraItemId: extra('beer'), qty: 2 });
        if (rnd() < 0.2) addExtra(ctx, { bookingId: stay.id, extraItemId: extra('meal'), qty: 2 });
        if (rnd() < 0.08) addExtra(ctx, { bookingId: stay.id, extraItemId: extra('laundry'), qty: 1 });
      }
    }

    // This month's electricity bill has come but is not paid yet.
    recordExpense(ctx, { accountId: acct(ctx, 'exp_electricity'), amountMinor: 845_000, paid: null, memo: 'CEB' });
    ensureRecurringDrafts(ctx);

    // The weeks ahead: bookings already in the calendar, two of them from guests who came before.
    rooms.forEach((room, i) => {
      let from = room.freeFrom > today ? room.freeFrom : addDays(today, 1);
      for (let n = 0; n < 3; n++) {
        from = addDays(from, 1 + Math.floor(rnd() * 6));
        const nights = 2 + Math.floor(rnd() * 4);
        const guestId = n === 0 && i < 2 ? regulars[i] : pickGuest();
        createBooking(ctx, { guestId, roomId: room.id, channelId: pickChannel(), checkIn: from, checkOut: addDays(from, nights), adults: 2 });
        from = addDays(from, nights);
      }
    });
  });

  // From here on the clock is the real one again.
  const session = openSession(db, host);
  if (!session) throw new Error('demo property was not created');
  // No "make a backup" reminder on day one of a demo.
  markBackupDone(db, realNow().toISOString());
  return session;
}
