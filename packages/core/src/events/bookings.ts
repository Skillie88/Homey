import { acct, ensurePlatformReceivable, platformReceivableKey } from '../accounts';
import { type Ctx, DomainError, audit, stamp } from '../db';
import { addDays, assertDate, diffDays, nightsOf } from '../dates';
import { type BlockKind, type BookingSpan, type IcalBlockRow, LONG_STAY_NIGHTS, blockKind, explainIcalBlocks, matchBlocks } from '../ical';
import { stableId } from '../ids';
import { cr, dr, post, reverse } from '../ledger';
import { BASE_CURRENCY, MAX_AMOUNT_MINOR, NUMBER_RULES, RATE_ONE, allocate, assertMinor, bps, formatMoney, fromBase, isCurrency, toBase } from '../money';
import { chargeCredits, loadPricing, priceCharge } from '../pricing';
import { type PaymentModel, getRate, rateFor, requireRate, setRate } from './setup';
import { applyCredits, depositBuckets, fxLines } from './settle';

// ------------------------------------------------------------------ guests

export interface GuestInput {
  name: string;
  country?: string | null;
  phone?: string | null;
  email?: string | null;
  notes?: string | null;
  language?: string | null;
}

export interface GuestRow {
  id: string;
  name: string;
  country: string | null;
  phone: string | null;
  email: string | null;
  notes: string | null;
  language: string | null;
  passport_enc: string | null;
  passport_photo_uri: string | null;
  consent_at: string | null;
  sensitive_purge_after: string | null;
  archived: number;
  created_at: string;
}

const normPhone = (p?: string | null) => (p ?? '').replace(/[^\d]/g, '').replace(/^0+/, '');

export function addGuest(ctx: Ctx, input: GuestInput): string {
  if (!input.name.trim()) throw new DomainError('name_required');
  const id = ctx.newId();
  ctx.db.tx(() => {
    ctx.db.insert('guests', {
      id,
      property_id: ctx.propertyId,
      name: input.name.trim(),
      country: input.country ?? null,
      phone: input.phone?.trim() || null,
      email: input.email?.trim() || null,
      notes: input.notes ?? null,
      language: input.language ?? null,
      passport_enc: null,
      passport_photo_uri: null,
      consent_at: null,
      sensitive_purge_after: null,
      archived: 0,
      created_at: ctx.now(),
      ...stamp(ctx),
    });
    audit(ctx, 'create', 'guest', id, { name: input.name });
  });
  return id;
}

export function updateGuest(ctx: Ctx, id: string, patch: Partial<GuestInput>): void {
  ctx.db.tx(() => {
    ctx.db.update('guests', id, { ...patch, ...stamp(ctx) });
    audit(ctx, 'update', 'guest', id, { fields: Object.keys(patch) });
  });
}

export function getGuest(ctx: Ctx, id: string): GuestRow {
  const g = ctx.db.get<GuestRow>('SELECT * FROM guests WHERE id = ?', [id]);
  if (!g) throw new DomainError('guest_not_found');
  return g;
}

export function searchGuests(ctx: Ctx, query: string, limit = 30): GuestRow[] {
  const q = `%${query.trim().toLowerCase()}%`;
  return ctx.db.all<GuestRow>(
    `SELECT * FROM guests WHERE property_id = ? AND archived = 0
        AND (LOWER(name) LIKE ? OR COALESCE(phone, '') LIKE ? OR LOWER(COALESCE(email, '')) LIKE ?)
      ORDER BY name LIMIT ?`,
    [ctx.propertyId, q, q, q, limit],
  );
}

/** Repeat-guest detection: same phone (digits only), same e-mail, or same name and country. */
export function findRepeatGuest(ctx: Ctx, input: GuestInput): GuestRow | null {
  const phone = normPhone(input.phone);
  const email = input.email?.trim().toLowerCase();
  const all = ctx.db.all<GuestRow>('SELECT * FROM guests WHERE property_id = ? AND archived = 0', [ctx.propertyId]);
  return (
    all.find((g) => phone.length >= 7 && normPhone(g.phone).endsWith(phone.slice(-9))) ??
    all.find((g) => !!email && g.email?.toLowerCase() === email) ??
    all.find(
      (g) =>
        g.name.trim().toLowerCase() === input.name.trim().toLowerCase() &&
        !!input.country &&
        g.country?.toLowerCase() === input.country.toLowerCase(),
    ) ??
    null
  );
}

export function guestStayCount(ctx: Ctx, guestId: string): number {
  return ctx.db.scalar<number>(
    "SELECT COUNT(*) FROM bookings WHERE guest_id = ? AND status IN ('checked_in', 'checked_out')",
    [guestId],
    0,
  );
}

/**
 * Passport details are sensitive: stored only with consent, as ciphertext produced by the host
 * (`encrypted`), and purged automatically after the property's retention period.
 */
export function setPassport(ctx: Ctx, guestId: string, data: { encrypted: string | null; photoUri?: string | null; consent: boolean; purgeAfter?: string }): void {
  if (!data.consent) throw new DomainError('consent_required');
  ctx.db.tx(() => {
    const days = ctx.db.scalar<number>('SELECT passport_retention_days FROM property WHERE id = ?', [ctx.propertyId], 90);
    ctx.db.update('guests', guestId, {
      passport_enc: data.encrypted,
      passport_photo_uri: data.photoUri ?? null,
      consent_at: ctx.now(),
      sensitive_purge_after: data.purgeAfter ?? addDays(ctx.today(), days),
      ...stamp(ctx),
    });
    audit(ctx, 'set_sensitive', 'guest', guestId, { hasNumber: !!data.encrypted, hasPhoto: !!data.photoUri });
  });
}

/** Deletes passport data whose retention period has passed. Returns the photo files the host must delete. */
export function purgeSensitive(ctx: Ctx, opts: { guestId?: string } = {}): string[] {
  return ctx.db.tx(() => {
    const rows = opts.guestId
      ? ctx.db.all<{ id: string; passport_photo_uri: string | null }>('SELECT id, passport_photo_uri FROM guests WHERE id = ?', [opts.guestId])
      : ctx.db.all<{ id: string; passport_photo_uri: string | null }>(
          `SELECT id, passport_photo_uri FROM guests
            WHERE property_id = ? AND sensitive_purge_after IS NOT NULL AND sensitive_purge_after <= ?
              AND (passport_enc IS NOT NULL OR passport_photo_uri IS NOT NULL)`,
          [ctx.propertyId, ctx.today()],
        );
    const files: string[] = [];
    for (const r of rows) {
      if (r.passport_photo_uri) files.push(r.passport_photo_uri);
      ctx.db.update('guests', r.id, { passport_enc: null, passport_photo_uri: null, sensitive_purge_after: null, ...stamp(ctx) });
      audit(ctx, 'purge_sensitive', 'guest', r.id);
    }
    return files;
  });
}

// ---------------------------------------------------------------- bookings

export type BookingStatus = 'confirmed' | 'checked_in' | 'checked_out' | 'cancelled' | 'no_show';

export interface BookingInput {
  guestId: string;
  roomId: string;
  channelId: string;
  bookingRef?: string | null;
  checkIn: string;
  checkOut: string;
  /**
   * One price for every night (a price the owner typed). Left out: each night is priced by its own
   * date (`nightPrices`: season of the room, season of all rooms, the room's price).
   */
  rateMinor?: number;
  /** The price of each night, one per night (the prices the booking form showed). Wins over `rateMinor`. */
  nightRates?: number[];
  currency?: string;
  adults?: number;
  children?: number;
  /** Commission as basis points of the room total… */
  commissionBps?: number;
  /** …or as a fixed amount in the booking currency (takes precedence). */
  commissionMinor?: number | null;
  paymentModel?: PaymentModel;
  expectedPayoutDate?: string | null;
  notes?: string | null;
}

export interface BookingRow {
  id: string;
  guest_id: string;
  room_id: string;
  channel_id: string;
  booking_ref: string | null;
  check_in: string;
  check_out: string;
  rate_minor: number;
  currency: string;
  fx_rate_e6: number;
  adults: number;
  children: number;
  commission_bps: number;
  commission_minor: number | null;
  payment_model: PaymentModel;
  expected_payout_date: string | null;
  status: BookingStatus;
  stay_rev: number;
  notes: string | null;
  created_at: string;
  /** Electricity and water this stay used, in thousandths of a unit (see `setStayUsage`). Null = not entered. */
  elec_used_milli: number | null;
  water_used_milli: number | null;
  /** JSON list of the price of each night; null = `rate_minor` for every night. Read with `nightRatesOf`. Schema 5. */
  night_rates: string | null;
}

export interface BookingView extends BookingRow {
  guest_name: string;
  room_name: string;
  channel_name: string;
  channel_kind: string;
}

const VIEW_SQL = `SELECT b.*, g.name AS guest_name, r.name AS room_name, c.name AS channel_name, c.kind AS channel_kind
  FROM bookings b JOIN guests g ON g.id = b.guest_id JOIN rooms r ON r.id = b.room_id JOIN channels c ON c.id = b.channel_id`;

export function getBooking(ctx: Ctx, id: string): BookingView {
  const b = ctx.db.get<BookingView>(`${VIEW_SQL} WHERE b.id = ?`, [id]);
  if (!b) throw new DomainError('booking_not_found');
  return b;
}

export function listBookings(ctx: Ctx, opts: { from?: string; to?: string; status?: BookingStatus[]; guestId?: string } = {}): BookingView[] {
  const where = ['b.property_id = ?'];
  const params: Array<string | number> = [ctx.propertyId];
  if (opts.from) (where.push('b.check_out > ?'), params.push(opts.from));
  if (opts.to) (where.push('b.check_in <= ?'), params.push(opts.to));
  if (opts.guestId) (where.push('b.guest_id = ?'), params.push(opts.guestId));
  if (opts.status?.length) (where.push(`b.status IN (${opts.status.map(() => '?').join(', ')})`), params.push(...opts.status));
  return ctx.db.all<BookingView>(`${VIEW_SQL} WHERE ${where.join(' AND ')} ORDER BY b.check_in, r.sort`, params);
}

/** Bookings that occupy the same room on overlapping nights (cancelled / no-show do not block). */
export function findOverlaps(ctx: Ctx, roomId: string, checkIn: string, checkOut: string, excludeId?: string): BookingView[] {
  return ctx.db.all<BookingView>(
    `${VIEW_SQL} WHERE b.property_id = ? AND b.room_id = ? AND b.status IN ('confirmed', 'checked_in', 'checked_out')
        AND b.check_in < ? AND b.check_out > ? AND b.id <> ? ORDER BY b.check_in`,
    [ctx.propertyId, roomId, checkOut, checkIn, excludeId ?? ''],
  );
}

function validateStay(checkIn: string, checkOut: string): void {
  assertDate(checkIn, 'check-in');
  assertDate(checkOut, 'check-out');
  if (diffDays(checkIn, checkOut) < 1) throw new DomainError('invalid_dates', 'Check-out must be after check-in');
  if (diffDays(checkIn, checkOut) > NUMBER_RULES.nights.ceiling) throw new DomainError('stay_too_long', 'Stay is too long');
}

/** People in a room: a whole number, at most `NUMBER_RULES.people` (99). */
function checkPeople(n: number | undefined): void {
  if (n === undefined) return;
  if (!Number.isInteger(n) || n < 0) throw new DomainError('invalid_amount');
  if (n > NUMBER_RULES.people.ceiling) throw new DomainError('number_too_large');
}

/**
 * Create a booking. No journal entry yet: revenue is earned night by night once the guest is checked in.
 * Overlaps are reported by `findOverlaps` as a warning and never block (owners do overbook knowingly).
 */
export function createBooking(ctx: Ctx, input: BookingInput): string {
  validateStay(input.checkIn, input.checkOut);
  checkPeople(input.adults);
  checkPeople(input.children);
  const id = ctx.newId();
  ctx.db.tx(() => {
    const channel = ctx.db.get<{ default_commission_bps: number; default_payment_model: PaymentModel; payout_delay_days: number; kind: string }>(
      'SELECT default_commission_bps, default_payment_model, payout_delay_days, kind FROM channels WHERE id = ?',
      [input.channelId],
    );
    if (!channel) throw new DomainError('channel_not_found');
    const calendar = input.nightRates || input.rateMinor !== undefined ? null : nightPrices(ctx, input.roomId, input.checkIn, input.checkOut);
    const currency = input.currency ?? calendar?.currency ?? rateFor(ctx, input.roomId, input.checkIn).currency;
    if (!isCurrency(currency)) throw new DomainError('invalid_currency');
    const priced = stayPricing(input.nightRates ?? calendar?.rates ?? null, input.rateMinor ?? 0, diffDays(input.checkIn, input.checkOut));
    const paymentModel = input.paymentModel ?? channel.default_payment_model;
    if (paymentModel === 'platform_collects' && channel.kind !== 'ota') throw new DomainError('platform_needs_ota');
    ctx.db.insert('bookings', {
      id,
      property_id: ctx.propertyId,
      guest_id: input.guestId,
      room_id: input.roomId,
      channel_id: input.channelId,
      booking_ref: input.bookingRef?.trim() || null,
      check_in: input.checkIn,
      check_out: input.checkOut,
      rate_minor: priced.rate_minor,
      night_rates: priced.night_rates,
      currency,
      fx_rate_e6: currency === BASE_CURRENCY ? RATE_ONE : (getRate(ctx, currency) ?? 0),
      adults: input.adults ?? 2,
      children: input.children ?? 0,
      commission_bps: input.commissionBps ?? channel.default_commission_bps,
      commission_minor: input.commissionMinor ?? null,
      payment_model: paymentModel,
      expected_payout_date:
        input.expectedPayoutDate ?? (paymentModel === 'platform_collects' ? addDays(input.checkOut, channel.payout_delay_days) : null),
      status: 'confirmed',
      stay_rev: 1,
      notes: input.notes ?? null,
      created_at: ctx.now(),
      ...stamp(ctx),
    });
    audit(ctx, 'create', 'booking', id, input);
    explainIcalBlocks(ctx, { id, roomId: input.roomId, checkIn: input.checkIn, checkOut: input.checkOut });
  });
  return id;
}

/** What "Add as booking" would make of a platform calendar block, shown to the owner before saving. */
export interface BlockOffer {
  nights: number;
  rateMinor: number;
  currency: string;
  /** What the booking would cost the guest, priced like a new booking: each night at its own price (a season),
   *  service charge and tax added as the booking form shows its total. */
  totalMinor: number;
  kind: BlockKind;
  /** May be added without a question: a reservation (`stay`) of at most LONG_STAY_NIGHTS nights. */
  plain: boolean;
}

function loadBlock(ctx: Ctx, blockId: string) {
  const block = ctx.db.get<IcalBlockRow & { channel_name: string; channel_key: string }>(
    'SELECT b.*, c.name AS channel_name, c.key AS channel_key FROM ical_blocks b JOIN channels c ON c.id = b.channel_id WHERE b.id = ? AND b.property_id = ? AND b.archived = 0',
    [blockId, ctx.propertyId],
  );
  if (!block) throw new DomainError('block_not_found');
  return block;
}

export function blockOffer(ctx: Ctx, blockId: string): BlockOffer {
  const block = loadBlock(ctx, blockId);
  const nights = diffDays(block.start_date, block.end_date);
  // The same prices `createBooking` gives a booking made from it (`nightPrices`), and the same total as the form.
  const prices = nightPrices(ctx, block.room_id, block.start_date, block.end_date);
  const kind = blockKind(block.summary, block.channel_key);
  return { nights, rateMinor: prices.rates[0] ?? 0, currency: prices.currency, totalMinor: stayGrossOf(ctx, prices.rates), kind, plain: kind === 'stay' && nights <= LONG_STAY_NIGHTS };
}

/**
 * From a platform calendar night to a booking: that room, those dates, that platform as the channel
 * (its commission and payment model) and the room's own rate, for a guest named after the platform.
 * A calendar carries no name and no price, so both stay editable like any booking.
 * Without `deliberate` only a plain reservation is booked (`BlockOffer.plain`); nights the platform
 * closed, nights it does not say anything about and very long stays need the owner's own yes
 * (`deliberate: true`, after showing `blockOffer`), so "Add all" never turns them into income.
 * Safe to call twice: when a booking with exactly these dates is already there it is returned, and
 * when another booking overlaps these nights nothing is made (`stay_overlaps`).
 */
export function bookingFromBlock(ctx: Ctx, blockId: string, opts: { guestName?: string; deliberate?: boolean } = {}): string {
  return ctx.db.tx(() => {
    const block = loadBlock(ctx, blockId);
    const spans = ctx.db.all<BookingSpan>('SELECT id, room_id, check_in, check_out, status FROM bookings WHERE property_id = ? AND room_id = ?', [ctx.propertyId, block.room_id]);
    const match = matchBlocks([{ uid: block.uid, start: block.start_date, end: block.end_date, summary: block.summary }], spans, block.room_id);
    const stay = { roomId: block.room_id, checkIn: block.start_date, checkOut: block.end_date };
    if (match.matched.length > 0) {
      const id = match.matched[0].bookingId;
      explainIcalBlocks(ctx, { id, ...stay });
      return id;
    }
    if (match.conflicts.length > 0) throw new DomainError('stay_overlaps', 'Another booking already has some of these nights');
    if (!opts.deliberate && !blockOffer(ctx, blockId).plain) throw new DomainError('block_needs_owner', 'These nights may not be a reservation; add them one by one');
    const guestId = addGuest(ctx, { name: opts.guestName?.trim() || `${block.channel_name} guest` });
    return createBooking(ctx, { guestId, channelId: block.channel_id, ...stay });
  });
}

/** The most recent booking, used to prefill the form ("same as last booking"). */
export function lastBooking(ctx: Ctx): BookingRow | null {
  return ctx.db.get<BookingRow>('SELECT * FROM bookings WHERE property_id = ? ORDER BY created_at DESC LIMIT 1', [ctx.propertyId]) ?? null;
}

export type BookingPatch = Partial<
  Pick<BookingInput, 'guestId' | 'roomId' | 'channelId' | 'bookingRef' | 'adults' | 'children' | 'expectedPayoutDate' | 'notes'>
>;

/** Edit details that do not touch money. Dates, rate and commission go through `changeStay`. */
export function updateBooking(ctx: Ctx, id: string, patch: BookingPatch): void {
  checkPeople(patch.adults);
  checkPeople(patch.children);
  ctx.db.tx(() => {
    const row: Record<string, string | number | null> = {};
    if (patch.guestId !== undefined) row.guest_id = patch.guestId;
    if (patch.roomId !== undefined) row.room_id = patch.roomId;
    if (patch.channelId !== undefined) {
      const b = getBooking(ctx, id);
      if (b.status !== 'confirmed' && b.channel_id !== patch.channelId) throw new DomainError('channel_locked_after_checkin');
      row.channel_id = patch.channelId;
    }
    if (patch.bookingRef !== undefined) row.booking_ref = patch.bookingRef;
    if (patch.adults !== undefined) row.adults = patch.adults;
    if (patch.children !== undefined) row.children = patch.children;
    if (patch.expectedPayoutDate !== undefined) row.expected_payout_date = patch.expectedPayoutDate;
    if (patch.notes !== undefined) row.notes = patch.notes;
    ctx.db.update('bookings', id, { ...row, ...stamp(ctx) });
    audit(ctx, 'update', 'booking', id, patch);
  });
}

/** Total commission for the stay in the booking currency: a percentage of what its nights cost. */
export function commissionTotal(b: Pick<BookingRow, 'commission_bps' | 'commission_minor' | 'rate_minor' | 'check_in' | 'check_out'> & { night_rates?: string | null }): number {
  if (b.commission_minor != null) return b.commission_minor;
  return bps(sum(stayRates(b)), b.commission_bps);
}

// ------------------------------------------------------- price per night

type Priced = Pick<BookingRow, 'rate_minor' | 'check_in' | 'check_out'> & { night_rates?: string | null };
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
/** The one price an app without `night_rates` posts for every night: the rounded average, so the stay's total stays right within a cent a night. */
const averageRate = (rates: number[]) => (rates.length === 0 ? 0 : Math.round(sum(rates) / rates.length));

/**
 * The price of one night in `currency` by its own date (`rateFor`). A season priced in another
 * currency is converted at the latest rates; without them, null (the caller keeps its own price).
 */
function priceOn(ctx: Ctx, roomId: string, date: string, currency: string): number | null {
  const r = rateFor(ctx, roomId, date);
  if (r.currency === currency) return r.rateMinor;
  const from = getRate(ctx, r.currency);
  const to = getRate(ctx, currency);
  return from && to ? fromBase(toBase(r.rateMinor, r.currency, from), currency, to) : null;
}

/**
 * The price of each night of a stay, each by its own date: a season of the room, else a season of
 * all rooms, else the room's own price. In the currency of the first night ("New bookings on those
 * dates use it": a season that starts or ends during the stay prices only its own nights).
 */
export function nightPrices(ctx: Ctx, roomId: string, checkIn: string, checkOut: string): { currency: string; rates: number[] } {
  const first = rateFor(ctx, roomId, checkIn);
  return { currency: first.currency, rates: nightsOf(checkIn, checkOut).map((d) => priceOn(ctx, roomId, d, first.currency) ?? first.rateMinor) };
}

/**
 * A booking's own price per night, read strictly: a JSON list of whole minor units ≥ 0, one per night,
 * whose rounded average is `rate_minor`. Anything else is null (one price for every night), never an
 * error: an app without the column that changed the price or the dates leaves a list that no longer fits.
 */
export function nightRatesOf(b: Priced): number[] | null {
  if (!b.night_rates) return null;
  let v: unknown;
  try {
    v = JSON.parse(b.night_rates);
  } catch {
    return null;
  }
  if (!Array.isArray(v) || v.length !== diffDays(b.check_in, b.check_out)) return null;
  if (!v.every((x) => Number.isSafeInteger(x) && (x as number) >= 0)) return null;
  const rates = v as number[];
  return averageRate(rates) === b.rate_minor ? rates : null;
}

/** The price of every night of the stay, in order. */
export function stayRates(b: Priced): number[] {
  return nightRatesOf(b) ?? nightsOf(b.check_in, b.check_out).map(() => b.rate_minor);
}

/**
 * The columns for a stay's prices. Priced night by night (`rates`, also when they happen to be equal,
 * so a night added later is priced by its own date too): the list and its rounded average. One price
 * (typed by the owner, or a booking from before schema 5): that price, no list.
 */
function stayPricing(rates: number[] | null, oneRate: number, nights: number): { rate_minor: number; night_rates: string | null } {
  const list = rates ?? Array.from({ length: nights }, () => oneRate);
  if (list.length !== nights) throw new DomainError('invalid_amount', 'One price per night');
  for (const r of list) {
    assertMinor(r, 'rate');
    if (r < 0) throw new DomainError('invalid_amount');
    if (r > MAX_AMOUNT_MINOR) throw new DomainError('number_too_large');
  }
  return rates ? { rate_minor: averageRate(list), night_rates: JSON.stringify(list) } : { rate_minor: oneRate, night_rates: null };
}

function receivableFor(ctx: Ctx, b: BookingRow): string {
  if (b.payment_model !== 'platform_collects') return acct(ctx, 'guest_receivable');
  const id = acct(ctx, platformReceivableKey(b.channel_id));
  if (!ctx.db.get('SELECT id FROM accounts WHERE id = ?', [id])) {
    const name = ctx.db.scalar<string>('SELECT name FROM channels WHERE id = ?', [b.channel_id], 'Platform');
    ensurePlatformReceivable(ctx, b.channel_id, name);
  }
  return id;
}

/**
 * Event 2 + 5. One entry per night dated the service date, plus that night's share of the commission.
 * Ids derive from (booking, date, stay_rev), so posting the same stay twice is a no-op.
 */
function postNights(ctx: Ctx, b: BookingRow, opts: { skip?: Set<string>; commission?: number[] } = {}): void {
  const nights = nightsOf(b.check_in, b.check_out);
  const rates = stayRates(b);
  const pricing = loadPricing(ctx);
  const receivable = receivableFor(ctx, b);
  // The commission follows what each night costs (equal shares when all nights cost the same).
  const commission =
    opts.commission ??
    allocate(
      commissionTotal(b),
      sum(rates) > 0 ? rates : nights.map(() => 1),
    );
  const dims = { currency: b.currency, rateE6: b.fx_rate_e6, bookingId: b.id, channelId: b.channel_id };

  nights.forEach((date, i) => {
    // A night that stays on the bill as it is (on a receipt already given) is not posted again.
    if (opts.skip?.has(date)) return;
    const lineId = stableId(b.id, 'night', date, b.stay_rev);
    if (ctx.db.get('SELECT id FROM folio_lines WHERE id = ?', [lineId])) return;
    const priced = priceCharge(pricing, rates[i], 'rooms');
    const entryId = stableId(b.id, 'night-entry', date, b.stay_rev);
    if (priced.gross !== 0) {
      post(ctx, {
        id: entryId,
        date,
        eventType: 'night',
        sourceTable: 'folio_lines',
        sourceId: lineId,
        lines: [dr(receivable, priced.gross, dims), ...chargeCredits(ctx, priced, acct(ctx, 'rev_rooms'), dims)],
      });
    }
    ctx.db.insert('folio_lines', {
      id: lineId,
      property_id: ctx.propertyId,
      booking_id: b.id,
      kind: 'night',
      service_date: date,
      extra_item_id: null,
      description: null,
      qty_milli: 1000,
      unit_price_minor: rates[i],
      amount_minor: priced.listed,
      sc_minor: priced.serviceCharge,
      tax_minor: priced.taxTotal,
      gross_minor: priced.gross,
      currency: b.currency,
      entry_id: entryId,
      user_id: ctx.userId,
      created_at: ctx.now(),
    });
    if (commission[i] > 0) {
      const payable = b.payment_model === 'platform_collects' ? receivable : acct(ctx, 'commission_payable');
      post(ctx, {
        id: stableId(b.id, 'commission-entry', date, b.stay_rev),
        date,
        eventType: 'commission',
        sourceTable: 'folio_lines',
        sourceId: lineId,
        lines: [dr(acct(ctx, 'exp_commission'), commission[i], dims), cr(payable, commission[i], dims)],
      });
    }
  });
}

/** What the nights of a stay will cost the guest, service charge and tax added when on: what check-in posts. */
export function stayGross(ctx: Ctx, rateMinor: number, nights: number): number {
  return priceCharge(loadPricing(ctx), rateMinor, 'rooms').gross * Math.max(nights, 0);
}

/** The same for nights with their own prices (`nightPrices`, `stayRates`): each night as check-in posts it. */
export function stayGrossOf(ctx: Ctx, rates: number[]): number {
  const pricing = loadPricing(ctx);
  return sum(rates.map((r) => priceCharge(pricing, r, 'rooms').gross));
}

/** Reverse every live entry that belongs to a folio line and mark the line void. */
export function voidLineEntries(ctx: Ctx, lineId: string, reason: string): void {
  if (!reason.trim()) throw new DomainError('reason_required');
  if (ctx.db.get('SELECT id FROM voids WHERE target_table = ? AND target_id = ?', ['folio_lines', lineId])) {
    throw new DomainError('already_void');
  }
  const entries = ctx.db.all<{ id: string }>(
    `SELECT e.id FROM journal_entries e
      WHERE e.source_table = 'folio_lines' AND e.source_id = ? AND e.reverses_entry_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.reverses_entry_id = e.id)`,
    [lineId],
  );
  let last: string | null = null;
  for (const e of entries) last = reverse(ctx, e.id, { memo: reason, id: stableId(e.id, 'reversal') });
  ctx.db.insert('voids', {
    id: stableId(lineId, 'void'),
    property_id: ctx.propertyId,
    target_table: 'folio_lines',
    target_id: lineId,
    reason: reason.trim(),
    reversal_entry_id: last,
    user_id: ctx.userId,
    created_at: ctx.now(),
  });
}

/** Ids of folio lines that appear on an issued receipt and have not been credited since. */
export function receiptedLineIds(ctx: Ctx, bookingId: string): Set<string> {
  const rows = ctx.db.all<{ kind: string; payload_json: string }>('SELECT kind, payload_json FROM receipts WHERE booking_id = ? ORDER BY number', [bookingId]);
  const ids = new Set<string>();
  for (const r of rows) {
    const p = JSON.parse(r.payload_json) as { lineIds?: string[]; creditedLineIds?: string[] };
    if (r.kind === 'receipt') for (const id of p.lineIds ?? []) ids.add(id);
    else for (const id of p.creditedLineIds ?? []) ids.delete(id);
  }
  return ids;
}

function liveNightLines(ctx: Ctx, bookingId: string): Array<{ id: string; service_date: string; unit_price_minor: number }> {
  return ctx.db.all<{ id: string; service_date: string; unit_price_minor: number }>(
    `SELECT f.id, f.service_date, f.unit_price_minor FROM folio_lines f
      WHERE f.booking_id = ? AND f.kind = 'night'
        AND NOT EXISTS (SELECT 1 FROM voids v WHERE v.target_table = 'folio_lines' AND v.target_id = f.id)`,
    [bookingId],
  );
}

/** Rates to value cross-currency settlement of a booking: today's rate, else the booking's own. */
export function settlementRates(ctx: Ctx, b: Pick<BookingRow, 'currency' | 'fx_rate_e6'>, given: Record<string, number> = {}): Record<string, number> {
  const rates: Record<string, number> = { LKR: RATE_ONE };
  for (const c of ['USD', 'EUR']) {
    const r = given[c] ?? getRate(ctx, c) ?? (b.currency === c ? b.fx_rate_e6 : 0);
    if (r > 0) rates[c] = r;
  }
  return rates;
}

/**
 * Checking in on another day than the first night, or the morning after it (a late arrival), is
 * most likely the wrong booking: a stay months ahead would be "staying now" and its nights booked.
 * The screen asks once before it calls `checkIn`.
 */
export function checkInIsOffDay(ctx: Ctx, b: Pick<BookingRow, 'check_in'>): boolean {
  const today = ctx.today();
  return b.check_in !== today && addDays(b.check_in, 1) !== today;
}

/**
 * Check the guest in: posts every night of the stay (event 2), the commission per night (event 5)
 * and applies any deposit to the bill.
 */
export function checkIn(ctx: Ctx, bookingId: string, opts: { rateE6?: number } = {}): void {
  ctx.db.tx(() => {
    const b = getBooking(ctx, bookingId);
    if (b.status === 'checked_in') return;
    if (b.status !== 'confirmed') throw new DomainError('invalid_status', `Booking is ${b.status}`);
    const fx = requireRate(ctx, b.currency, opts.rateE6 ?? (b.fx_rate_e6 > 0 ? b.fx_rate_e6 : null));
    if (opts.rateE6 && b.currency !== BASE_CURRENCY) setRate(ctx, b.currency, opts.rateE6);
    ctx.db.update('bookings', bookingId, { status: 'checked_in', fx_rate_e6: fx, ...stamp(ctx) });
    const row = { ...b, fx_rate_e6: fx };
    postNights(ctx, row);
    applyCredits(ctx, bookingId, settlementRates(ctx, row), ctx.today() > b.check_in ? ctx.today() : b.check_in);
    audit(ctx, 'check_in', 'booking', bookingId, { fxRateE6: fx });
  });
}

export interface StayChange {
  checkIn?: string;
  checkOut?: string;
  /** A price the owner typed: from now on one price for every night. Left out: the prices stay as they are. */
  rateMinor?: number;
  roomId?: string;
  commissionBps?: number;
  commissionMinor?: number | null;
  reason?: string;
}

/**
 * Change dates, rate or commission. Before check-in this is a plain edit. After check-in the posted
 * nights are reversed and the new stay is posted under a new revision; nothing is edited in place.
 * A booking with a price per night (`night_rates`) keeps the price of every night it keeps, and a night
 * added is priced by its own date; a booking with one price keeps it for added nights too. A typed
 * `rateMinor` makes it one price for every night.
 */
export function changeStay(ctx: Ctx, bookingId: string, change: StayChange): void {
  ctx.db.tx(() => {
    const b = getBooking(ctx, bookingId);
    if (b.status === 'cancelled' || b.status === 'no_show') throw new DomainError('invalid_status');
    const next: BookingRow = {
      ...b,
      check_in: change.checkIn ?? b.check_in,
      check_out: change.checkOut ?? b.check_out,
      rate_minor: change.rateMinor ?? b.rate_minor,
      room_id: change.roomId ?? b.room_id,
      commission_bps: change.commissionBps ?? b.commission_bps,
      commission_minor: change.commissionMinor === undefined ? b.commission_minor : change.commissionMinor,
    };
    validateStay(next.check_in, next.check_out);
    assertMinor(next.rate_minor, 'rate');
    const before = nightRatesOf(b);
    if (change.rateMinor === undefined && before) {
      const kept = new Map(nightsOf(b.check_in, b.check_out).map((d, i) => [d, before[i]]));
      const rates = nightsOf(next.check_in, next.check_out).map((d) => kept.get(d) ?? priceOn(ctx, next.room_id, d, b.currency) ?? b.rate_minor);
      Object.assign(next, stayPricing(rates, b.rate_minor, rates.length));
    } else {
      next.night_rates = null;
    }
    const patch = {
      check_in: next.check_in,
      check_out: next.check_out,
      rate_minor: next.rate_minor,
      night_rates: next.night_rates,
      room_id: next.room_id,
      commission_bps: next.commission_bps,
      commission_minor: next.commission_minor,
    };
    if (b.status === 'confirmed') {
      ctx.db.update('bookings', bookingId, { ...patch, ...stamp(ctx) });
    } else {
      const reason = change.reason?.trim() || 'Stay changed';
      const nights = liveNightLines(ctx, bookingId);
      // After the guest has left, a night on a receipt already given is corrected by a credit note
      // first, never just taken off or repriced: it stays as it is, and only the rest of the stay
      // changes (nights credited put back, nights added or taken off that are on no receipt). In house
      // the stay is still open: shortening or extending it is the normal way to change it.
      const given = b.status === 'checked_out' ? receiptedLineIds(ctx, bookingId) : new Set<string>();
      const kept = nights.filter((l) => given.has(l.id));
      const newDates = nightsOf(next.check_in, next.check_out);
      const newRates = stayRates(next);
      for (const l of kept) {
        const i = newDates.indexOf(l.service_date);
        if (i < 0 || newRates[i] !== l.unit_price_minor) throw new DomainError('use_credit_note', 'These nights are on an issued receipt; issue a credit note first');
      }
      for (const l of nights) if (!given.has(l.id)) voidLineEntries(ctx, l.id, reason);
      next.stay_rev = b.stay_rev + 1;
      ctx.db.update('bookings', bookingId, { ...patch, stay_rev: next.stay_rev, ...stamp(ctx) });
      postNights(ctx, next, { skip: new Set(kept.map((l) => l.service_date)) });
    }
    audit(ctx, 'change_stay', 'booking', bookingId, { before: { check_in: b.check_in, check_out: b.check_out, rate_minor: b.rate_minor, night_rates: b.night_rates }, after: patch });
  });
}

/**
 * Nights of the stay that are not on the bill any more (taken off by a credit note), each with the price
 * it would be put back at: its own price on the booking (a season price, for a stay priced night by
 * night), else the booking's one price.
 */
export function nightsToPutBack(ctx: Ctx, bookingId: string): Array<{ date: string; rateMinor: number; currency: string }> {
  const b = getBooking(ctx, bookingId);
  if (b.status !== 'checked_in' && b.status !== 'checked_out') return [];
  const onBill = new Set(liveNightLines(ctx, bookingId).map((l) => l.service_date));
  const rates = stayRates(b);
  return nightsOf(b.check_in, b.check_out)
    .map((date, i) => ({ date, rateMinor: rates[i], currency: b.currency }))
    .filter((n) => !onBill.has(n.date));
}

/**
 * Put one night back on the bill after a credit note took it off, at its own price (`nightsToPutBack`)
 * or at `rateMinor` typed for that night (the booking keeps that price for that date). Only that night is
 * posted, with its share of the commission; the nights still on a receipt given are not touched. A new
 * receipt then shows the bill as it stands.
 */
export function putNightBack(ctx: Ctx, bookingId: string, date: string, opts: { rateMinor?: number; reason?: string } = {}): string {
  return ctx.db.tx(() => {
    const b = getBooking(ctx, bookingId);
    if (b.status !== 'checked_in' && b.status !== 'checked_out') throw new DomainError('invalid_status');
    const dates = nightsOf(b.check_in, b.check_out);
    const i = dates.indexOf(date);
    if (i < 0) throw new DomainError('invalid_dates', 'That night is not part of the stay');
    if (liveNightLines(ctx, bookingId).some((l) => l.service_date === date)) throw new DomainError('night_on_bill');
    const before = stayRates(b);
    const price = opts.rateMinor ?? before[i];
    assertMinor(price, 'rate');
    if (price < 0) throw new DomainError('invalid_amount');
    const rates = before.map((r, j) => (j === i ? price : r));
    const columns = nightRatesOf(b) || price !== b.rate_minor ? stayPricing(rates, b.rate_minor, rates.length) : { rate_minor: b.rate_minor, night_rates: b.night_rates };
    const next: BookingRow = { ...b, ...columns, stay_rev: b.stay_rev + 1 };
    ctx.db.update('bookings', bookingId, { rate_minor: next.rate_minor, night_rates: next.night_rates, stay_rev: next.stay_rev, ...stamp(ctx) });
    // A fixed commission keeps the share this night had; a percentage follows the night's price.
    const commission = b.commission_minor != null ? allocate(b.commission_minor, sum(before) > 0 ? before : before.map(() => 1)) : undefined;
    postNights(ctx, next, { skip: new Set(dates.filter((d) => d !== date)), commission });
    const lineId = stableId(b.id, 'night', date, next.stay_rev);
    audit(ctx, 'put_night_back', 'booking', bookingId, { date, rateMinor: price, before: before[i], reason: opts.reason ?? null });
    return lineId;
  });
}

/** Mark the stay finished. An unpaid balance is not written off; it stays outstanding. */
export function checkOut(ctx: Ctx, bookingId: string): void {
  ctx.db.tx(() => {
    const b = getBooking(ctx, bookingId);
    if (b.status === 'checked_out') return;
    if (b.status !== 'checked_in') throw new DomainError('invalid_status', `Booking is ${b.status}`);
    ctx.db.update('bookings', bookingId, { status: 'checked_out', ...stamp(ctx) });
    audit(ctx, 'check_out', 'booking', bookingId);
  });
}

export interface CancelInput {
  reason: string;
  /** Part of the deposit kept as a cancellation fee, per currency. The rest stays refundable. */
  keepDeposit?: Array<{ currency: string; amountMinor: number }>;
  /**
   * Fee the guest owes for not arriving (no-show): booked to the guest or, if the platform collects,
   * the platform. A deposit pays it first; only what is left of the deposit can still be kept.
   */
  feeMinor?: number;
  noShow?: boolean;
}

/**
 * Event 12: cancellation / no-show before check-in. Unposted nights never post.
 * A kept deposit moves from Guest deposits to Cancellation & no-show fees.
 */
export function cancelBooking(ctx: Ctx, bookingId: string, input: CancelInput): void {
  if (!input.reason.trim()) throw new DomainError('reason_required');
  ctx.db.tx(() => {
    const b = getBooking(ctx, bookingId);
    if (b.status !== 'confirmed') throw new DomainError('cancel_after_checkin', 'Shorten the stay instead of cancelling a checked-in booking');
    const date = ctx.today();
    const fees = acct(ctx, 'rev_fees');
    const depositBefore = depositBuckets(ctx, bookingId);

    if (input.feeMinor && input.feeMinor > 0) {
      const fx = requireRate(ctx, b.currency, b.fx_rate_e6 > 0 ? b.fx_rate_e6 : null);
      const dims = { currency: b.currency, rateE6: fx, bookingId, channelId: b.channel_id };
      const lineId = ctx.newId();
      const entryId = post(ctx, {
        date,
        eventType: input.noShow ? 'no_show_fee' : 'cancellation_fee',
        sourceTable: 'folio_lines',
        sourceId: lineId,
        lines: [dr(receivableFor(ctx, b), input.feeMinor, dims), cr(fees, input.feeMinor, dims)],
      });
      ctx.db.insert('folio_lines', {
        id: lineId,
        property_id: ctx.propertyId,
        booking_id: bookingId,
        kind: 'fee',
        service_date: date,
        extra_item_id: null,
        description: input.noShow ? 'no_show_fee' : 'cancellation_fee',
        qty_milli: 1000,
        unit_price_minor: input.feeMinor,
        amount_minor: input.feeMinor,
        sc_minor: 0,
        tax_minor: 0,
        gross_minor: input.feeMinor,
        currency: b.currency,
        entry_id: entryId,
        user_id: ctx.userId,
        created_at: ctx.now(),
      });
      applyCredits(ctx, bookingId, settlementRates(ctx, b), date);
    }

    for (const keep of input.keepDeposit ?? []) {
      if (keep.amountMinor <= 0) continue;
      const held = depositBuckets(ctx, bookingId).find((d) => d.currency === keep.currency);
      if (!held || held.txn < keep.amountMinor) {
        // The fee is paid from the deposit first: keeping more of it would be a second fee on top.
        const usedByFee = (input.feeMinor ?? 0) > 0 && depositBefore.some((d) => d.currency === keep.currency && d.txn > (held?.txn ?? 0));
        if (usedByFee) throw new DomainError('deposit_used_by_fee', 'The fee is already paid from the deposit', { amount: formatMoney(held?.txn ?? 0, keep.currency, { compact: true }) });
        throw new DomainError('deposit_too_small');
      }
      const base = keep.amountMinor === held.txn ? held.value : Math.round((held.value * keep.amountMinor) / held.txn);
      post(ctx, {
        date,
        eventType: 'deposit_forfeited',
        sourceTable: 'bookings',
        sourceId: bookingId,
        memo: input.reason,
        lines: [
          dr(acct(ctx, 'guest_deposits'), keep.amountMinor, { currency: keep.currency, base, bookingId }),
          cr(fees, keep.amountMinor, { currency: keep.currency, base, bookingId, channelId: b.channel_id }),
          ...fxLines(ctx, 0),
        ],
      });
    }

    ctx.db.update('bookings', bookingId, { status: input.noShow ? 'no_show' : 'cancelled', ...stamp(ctx) });
    audit(ctx, input.noShow ? 'no_show' : 'cancel', 'booking', bookingId, input);
  });
}
