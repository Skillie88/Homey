import { type PayMethod, acct, moneyAccount } from '../accounts';
import { type Ctx, DomainError, audit } from '../db';
import { type Bucket, type LineInput, cr, dr, post } from '../ledger';
import { BASE_CURRENCY, RATE_ONE, assertMinor, mulDiv, toBase } from '../money';
import { type ChargeKind, chargeCredits, loadPricing, priceCharge } from '../pricing';
import { type BookingView, getBooking, receiptedLineIds, settlementRates, voidLineEntries } from './bookings';
import { issueStock, restoreStock } from './inventory';
import { type ExtraItemRow, requireRate } from './setup';
import type { Tender } from './payments';
import { type Source, type Target, allocateSettlement, depositBuckets, receivableBuckets, splitOverpayment, tipNeedsAsk } from './settle';

export type FolioKind = 'night' | 'extra' | 'ride' | 'discount' | 'fee';

function insertLine(
  ctx: Ctx,
  l: {
    id: string;
    bookingId: string | null;
    kind: FolioKind;
    date: string;
    extraItemId?: string | null;
    description?: string | null;
    qtyMilli: number;
    unitPriceMinor: number;
    amountMinor: number;
    scMinor?: number;
    taxMinor?: number;
    grossMinor: number;
    currency: string;
    entryId: string;
  },
): void {
  ctx.db.insert('folio_lines', {
    id: l.id,
    property_id: ctx.propertyId,
    booking_id: l.bookingId,
    kind: l.kind,
    service_date: l.date,
    extra_item_id: l.extraItemId ?? null,
    description: l.description ?? null,
    qty_milli: l.qtyMilli,
    unit_price_minor: l.unitPriceMinor,
    amount_minor: l.amountMinor,
    sc_minor: l.scMinor ?? 0,
    tax_minor: l.taxMinor ?? 0,
    gross_minor: l.grossMinor,
    currency: l.currency,
    entry_id: l.entryId,
    user_id: ctx.userId,
    created_at: ctx.now(),
  });
}

function openBooking(ctx: Ctx, bookingId: string): BookingView {
  const b = getBooking(ctx, bookingId);
  if (b.status === 'cancelled' || b.status === 'no_show') throw new DomainError('invalid_status', `Booking is ${b.status}`);
  return b;
}

function getItem(ctx: Ctx, id: string): ExtraItemRow {
  const item = ctx.db.get<ExtraItemRow>('SELECT * FROM extra_items WHERE id = ?', [id]);
  if (!item) throw new DomainError('extra_not_found');
  return item;
}

export interface AddExtraInput {
  /** Null for a walk-in sale that is paid on the spot. */
  bookingId?: string | null;
  extraItemId: string;
  /** Number of units (1 by default). Use `qtyMilli` for fractions. */
  qty?: number;
  qtyMilli?: number;
  unitPriceMinor?: number;
  date?: string;
  /** Required when there is no booking. */
  paidNow?: { method: PayMethod };
  note?: string;
}

export interface ExtraCharge {
  item: ExtraItemRow;
  lineId: string;
  qtyMilli: number;
  unitPriceMinor: number;
  currency: string;
  rateE6: number;
  /** What the buyer pays for this line (price, plus service charge and tax when those are on). */
  gross: number;
  /** Revenue, service charge and tax credits, plus cost of sales / inventory for stock-linked items. */
  lines: LineInput[];
  /** Writes the folio line and the stock movement once the journal entry exists. */
  record(entryId: string): void;
}

/**
 * The credit side of selling one product: price × quantity on the product's revenue account (split
 * for service charge and tax), and, when it takes from stock, Dr cost of sales / Cr inventory at
 * moving-average cost. Shared by a sale on a guest's bill and a walk-in basket.
 */
export function chargeExtra(
  ctx: Ctx,
  input: { extraItemId: string; qty?: number; qtyMilli?: number; unitPriceMinor?: number; date: string; booking: BookingView | null; note?: string | null },
): ExtraCharge {
  const item = getItem(ctx, input.extraItemId);
  if (item.is_group === 1) throw new DomainError('group_not_sold');
  if (item.kind === 'ride') throw new DomainError('use_add_ride');
  const qtyMilli = input.qtyMilli ?? Math.round((input.qty ?? 1) * 1000);
  if (!(Number.isInteger(qtyMilli) && qtyMilli > 0)) throw new DomainError('invalid_quantity');
  const unit = input.unitPriceMinor ?? item.price_minor;
  assertMinor(unit, 'price');
  if (unit < 0) throw new DomainError('invalid_amount');
  const amount = mulDiv(unit, qtyMilli, 1000);
  const { date, booking } = input;
  const currency = item.currency;
  const rateE6 = requireRate(ctx, currency, null, date);
  const priced = priceCharge(loadPricing(ctx), amount, 'extras');
  const dims = { currency, rateE6, bookingId: booking?.id ?? null, channelId: booking?.channel_id ?? null, extraItemId: item.id };
  const lineId = ctx.newId();
  const stock =
    item.inventory_item_id != null
      ? issueStock(ctx, {
          itemId: item.inventory_item_id,
          qtyMilli: mulDiv(qtyMilli, item.stock_qty_milli, 1000),
          date,
          cogsAccount: item.cogs_account_id ?? acct(ctx, 'exp_cogs_food'),
          dims: { bookingId: dims.bookingId, channelId: dims.channelId, extraItemId: item.id },
        })
      : null;
  return {
    item,
    lineId,
    qtyMilli,
    unitPriceMinor: unit,
    currency,
    rateE6,
    gross: priced.gross,
    lines: [...chargeCredits(ctx, priced, item.revenue_account_id, dims), ...(stock?.lines ?? [])],
    record: (entryId) => {
      insertLine(ctx, {
        id: lineId,
        bookingId: booking?.id ?? null,
        kind: 'extra',
        date,
        extraItemId: item.id,
        description: input.note ?? null,
        qtyMilli,
        unitPriceMinor: unit,
        amountMinor: priced.listed,
        scMinor: priced.serviceCharge,
        taxMinor: priced.taxTotal,
        grossMinor: priced.gross,
        currency,
        entryId,
      });
      stock?.record(entryId, 'folio_lines', lineId);
    },
  };
}

/**
 * Event 3: Dr guest receivable / Cr revenue. Stock-linked items also post
 * Dr cost of sales / Cr inventory at moving-average cost in the same entry.
 */
export function addExtra(ctx: Ctx, input: AddExtraInput): string {
  return ctx.db.tx(() => {
    const booking = input.bookingId ? openBooking(ctx, input.bookingId) : null;
    if (!booking && !input.paidNow) throw new DomainError('payment_required');
    const date = input.date ?? ctx.today();
    const c = chargeExtra(ctx, { ...input, date, booking, note: input.note ?? null });
    const { currency, rateE6, gross, lineId } = c;
    const debit = booking
      ? dr(acct(ctx, 'guest_receivable'), gross, { currency, rateE6, bookingId: booking.id, channelId: booking.channel_id })
      : dr(moneyAccount(ctx, input.paidNow!.method, currency), gross, { currency, rateE6, cash: 'guest_receipt' });
    const entryId = post(ctx, { date, eventType: 'extra', memo: input.note ?? null, sourceTable: 'folio_lines', sourceId: lineId, lines: [debit, ...c.lines] });
    c.record(entryId);
    if (!booking) {
      ctx.db.insert('payments', {
        id: ctx.newId(),
        property_id: ctx.propertyId,
        booking_id: null,
        kind: 'sale',
        pay_date: date,
        method: input.paidNow!.method,
        account_id: moneyAccount(ctx, input.paidNow!.method, currency),
        amount_minor: gross,
        currency,
        fx_rate_e6: rateE6,
        base_minor: toBase(gross, currency, rateE6),
        entry_id: entryId,
        ref_table: 'folio_lines',
        ref_id: lineId,
        user_id: ctx.userId,
        created_at: ctx.now(),
      });
    }
    audit(ctx, 'add_extra', 'folio_line', lineId, { bookingId: booking?.id ?? null, item: c.item.name, qtyMilli: c.qtyMilli, amount: gross, currency });
    return lineId;
  });
}

export type RideMode = 'pass_through' | 'we_collect';

export interface AddRideInput {
  bookingId?: string | null;
  extraItemId?: string | null;
  description?: string;
  fareMinor: number;
  commissionMinor: number;
  mode: RideMode;
  /** Mode A only: commission received in cash now, or still owed to us by the driver. */
  commissionVia?: 'cash' | 'owed';
  /** Mode B without a booking: how the walk-in paid. */
  paidNow?: { method: PayMethod };
  date?: string;
}

/**
 * Event 4.
 * Mode A (pass-through): the guest pays the driver; only our commission is revenue.
 * Mode B (we collect): the fare goes on the bill, fare − commission is owed to the driver.
 */
export function addRide(ctx: Ctx, input: AddRideInput): string {
  assertMinor(input.fareMinor, 'fare');
  assertMinor(input.commissionMinor, 'commission');
  if (input.fareMinor < 0 || input.commissionMinor < 0 || input.commissionMinor > input.fareMinor) throw new DomainError('invalid_amount');
  return ctx.db.tx(() => {
    const booking = input.bookingId ? openBooking(ctx, input.bookingId) : null;
    const item = input.extraItemId ? getItem(ctx, input.extraItemId) : null;
    if (item?.is_group === 1) throw new DomainError('group_not_sold');
    const date = input.date ?? ctx.today();
    const dims = { bookingId: booking?.id ?? null, channelId: booking?.channel_id ?? null, extraItemId: item?.id ?? null };
    const revenue = item?.revenue_account_id ?? acct(ctx, 'rev_rides');
    const partner = acct(ctx, 'partner_payable');
    const lineId = ctx.newId();
    const lines: LineInput[] = [];
    let onBill = 0;

    if (input.mode === 'pass_through') {
      if (input.commissionMinor > 0) {
        lines.push(
          input.commissionVia === 'owed'
            ? dr(partner, input.commissionMinor, { bookingId: dims.bookingId })
            : dr(acct(ctx, 'cash_lkr'), input.commissionMinor, { cash: 'partner_commission' }),
          cr(revenue, input.commissionMinor, dims),
        );
      }
    } else {
      if (!booking && !input.paidNow) throw new DomainError('payment_required');
      onBill = booking ? input.fareMinor : 0;
      lines.push(
        booking
          ? dr(acct(ctx, 'guest_receivable'), input.fareMinor, { bookingId: booking.id, channelId: booking.channel_id })
          : dr(moneyAccount(ctx, input.paidNow!.method, BASE_CURRENCY), input.fareMinor, { cash: 'guest_receipt' }),
        cr(partner, input.fareMinor - input.commissionMinor, { bookingId: dims.bookingId }),
        cr(revenue, input.commissionMinor, dims),
      );
    }

    const entryId =
      lines.length > 0
        ? post(ctx, { date, eventType: input.mode === 'pass_through' ? 'ride_pass_through' : 'ride_collected', sourceTable: 'folio_lines', sourceId: lineId, lines })
        : '';
    insertLine(ctx, {
      id: lineId,
      bookingId: booking?.id ?? null,
      kind: 'ride',
      date,
      extraItemId: item?.id ?? null,
      description: JSON.stringify({ text: input.description ?? item?.name ?? '', mode: input.mode, fare: input.fareMinor, commission: input.commissionMinor }),
      qtyMilli: 1000,
      unitPriceMinor: input.fareMinor,
      amountMinor: onBill,
      grossMinor: onBill,
      currency: BASE_CURRENCY,
      entryId,
    });
    audit(ctx, 'add_ride', 'folio_line', lineId, input);
    return lineId;
  });
}

/**
 * The line a discount puts on the bill: the amount the owner typed comes off the price, and its
 * service charge and tax come off with it (1,000 with 10 % service and 18 % tax on top → −1,280).
 * Shared by `addDiscount` and `previewCheckout`, so the screen shows exactly what is posted.
 */
function discountPricing(ctx: Ctx, b: BookingView, input: { amountMinor: number; currency?: string; appliesTo?: ChargeKind }) {
  const currency = input.currency ?? b.currency;
  const rateE6 = currency === b.currency && b.fx_rate_e6 > 0 ? b.fx_rate_e6 : requireRate(ctx, currency);
  const priced = priceCharge(loadPricing(ctx), -input.amountMinor, input.appliesTo ?? 'rooms');
  return { currency, rateE6, priced };
}

/**
 * The largest discount the bill can take, in `currency` and before service charge and tax, like the
 * amount the owner types: what the charges it is taken off cost before service charge and tax (the
 * nights for a room discount; platform-collected nights are not the guest's), less the discounts
 * already given. Payments do not count: a paid bill can still be discounted, the guest then has credit.
 * A discount up to this (100 % included) never turns into credit beyond what was charged, nor into
 * negative tax or service charge.
 */
export function discountLimit(ctx: Ctx, bookingId: string, opts: { currency?: string; appliesTo?: ChargeKind } = {}): number {
  const b = getBooking(ctx, bookingId);
  const currency = opts.currency ?? b.currency;
  const kinds = (opts.appliesTo ?? 'rooms') === 'rooms' ? ['night'] : ['extra'];
  const platformNights = b.payment_model === 'platform_collects';
  const rows = ctx.db.all<{ kind: FolioKind; amount_minor: number }>(
    `SELECT f.kind, f.amount_minor FROM folio_lines f
      WHERE f.booking_id = ? AND f.currency = ?
        AND NOT EXISTS (SELECT 1 FROM voids v WHERE v.target_table = 'folio_lines' AND v.target_id = f.id)`,
    [bookingId, currency],
  );
  let room = 0;
  for (const r of rows) {
    if (r.kind === 'discount') room += r.amount_minor;
    else if (kinds.includes(r.kind) && !(r.kind === 'night' && platformNights)) room += r.amount_minor;
  }
  return Math.max(0, room);
}

/** Event 12: Dr discounts given (contra-revenue) / Cr guest receivable. Never more than the bill (`discountLimit`). */
export function addDiscount(ctx: Ctx, input: { bookingId: string; amountMinor: number; currency?: string; reason: string; appliesTo?: ChargeKind; date?: string }): string {
  assertMinor(input.amountMinor, 'discount');
  if (!(input.amountMinor > 0)) throw new DomainError('invalid_amount');
  if (!input.reason.trim()) throw new DomainError('reason_required');
  return ctx.db.tx(() => {
    const b = openBooking(ctx, input.bookingId);
    const { currency, rateE6, priced } = discountPricing(ctx, b, input);
    if (input.amountMinor > discountLimit(ctx, b.id, { currency, appliesTo: input.appliesTo })) throw new DomainError('discount_too_large');
    const date = input.date ?? ctx.today();
    const dims = { currency, rateE6, bookingId: b.id, channelId: b.channel_id };
    const lineId = ctx.newId();
    const entryId = post(ctx, {
      date,
      eventType: 'discount',
      memo: input.reason,
      sourceTable: 'folio_lines',
      sourceId: lineId,
      lines: [{ account: acct(ctx, 'guest_receivable'), amount: priced.gross, ...dims }, ...chargeCredits(ctx, priced, acct(ctx, 'rev_discounts'), dims)],
    });
    insertLine(ctx, {
      id: lineId,
      bookingId: b.id,
      kind: 'discount',
      date,
      description: input.reason,
      qtyMilli: 1000,
      unitPriceMinor: -input.amountMinor,
      amountMinor: priced.listed,
      scMinor: priced.serviceCharge,
      taxMinor: priced.taxTotal,
      grossMinor: priced.gross,
      currency,
      entryId,
    });
    audit(ctx, 'add_discount', 'folio_line', lineId, input);
    return lineId;
  });
}

/**
 * Void a charge with a reason: reversing entry, stock put back, original row kept.
 * A charge that is already on an issued receipt can only be corrected by a credit note.
 */
export function voidFolioLine(ctx: Ctx, lineId: string, reason: string, opts: { viaCreditNote?: boolean } = {}): void {
  ctx.db.tx(() => {
    const line = ctx.db.get<{ id: string; booking_id: string | null; kind: FolioKind; service_date: string }>(
      'SELECT id, booking_id, kind, service_date FROM folio_lines WHERE id = ?',
      [lineId],
    );
    if (!line) throw new DomainError('line_not_found');
    if (line.kind === 'night' && !opts.viaCreditNote) throw new DomainError('use_change_stay');
    // A walk-in sale is one entry for the whole basket: it is changed as a whole (correctSale).
    if (!line.booking_id && line.kind === 'extra') throw new DomainError('use_correct_sale');
    if (!opts.viaCreditNote && line.booking_id && receiptedLineIds(ctx, line.booking_id).has(lineId)) {
      throw new DomainError('use_credit_note', 'This charge is on an issued receipt; issue a credit note instead');
    }
    voidLineEntries(ctx, lineId, reason);
    const reversal = ctx.db.scalar<string | null>("SELECT reversal_entry_id FROM voids WHERE target_table = 'folio_lines' AND target_id = ?", [lineId], null);
    restoreStock(ctx, 'folio_lines', lineId, reversal, line.service_date);
    audit(ctx, 'void', 'folio_line', lineId, { reason });
  });
}

export interface FolioLineView {
  id: string;
  kind: FolioKind;
  service_date: string;
  extra_item_id: string | null;
  item_name: string | null;
  item_key: string | null;
  icon: string | null;
  description: string | null;
  qty_milli: number;
  unit_price_minor: number;
  amount_minor: number;
  sc_minor: number;
  tax_minor: number;
  gross_minor: number;
  currency: string;
  created_at: string;
  voided: boolean;
  void_reason: string | null;
  /** Night collected by the platform: shown on the folio but not owed by the guest. */
  platformPaid: boolean;
}

export interface PaymentView {
  id: string;
  kind: string;
  pay_date: string;
  method: PayMethod;
  amount_minor: number;
  currency: string;
  fx_rate_e6: number;
  base_minor: number;
  voided: boolean;
}

export interface Folio {
  booking: BookingView;
  lines: FolioLineView[];
  payments: PaymentView[];
  /** Charges owed by the guest per currency (live lines, excluding platform-collected nights). */
  charges: Array<{ currency: string; amount: number }>;
  /** Open amounts on Guest receivable per currency (+ owed, − credit). */
  balances: Bucket[];
  /** Deposits held and not yet applied. */
  deposits: Array<{ currency: string; amount: number; base: number }>;
  /** True when nothing is owed and nothing is held. */
  settled: boolean;
}

export function getFolio(ctx: Ctx, bookingId: string): Folio {
  const booking = getBooking(ctx, bookingId);
  const raw = ctx.db.all<Omit<FolioLineView, 'voided' | 'platformPaid'> & { void_id: string | null }>(
    `SELECT f.id, f.kind, f.service_date, f.extra_item_id, x.name AS item_name, x.key AS item_key, x.icon AS icon, f.description,
            f.qty_milli, f.unit_price_minor, f.amount_minor, f.sc_minor, f.tax_minor, f.gross_minor, f.currency, f.created_at,
            v.id AS void_id, v.reason AS void_reason
       FROM folio_lines f
       LEFT JOIN extra_items x ON x.id = f.extra_item_id
       LEFT JOIN voids v ON v.target_table = 'folio_lines' AND v.target_id = f.id
      WHERE f.booking_id = ? ORDER BY f.service_date, f.created_at, f.id`,
    [bookingId],
  );
  const lines: FolioLineView[] = raw.map(({ void_id, ...l }) => ({
    ...l,
    voided: void_id != null,
    platformPaid: l.kind === 'night' && booking.payment_model === 'platform_collects',
  }));
  const payments = ctx.db
    .all<Omit<PaymentView, 'voided'> & { void_id: string | null }>(
      `SELECT p.id, p.kind, p.pay_date, p.method, p.amount_minor, p.currency, p.fx_rate_e6, p.base_minor, v.id AS void_id
         FROM payments p LEFT JOIN voids v ON v.target_table = 'payments' AND v.target_id = p.id
        WHERE p.booking_id = ? ORDER BY p.pay_date, p.created_at, p.id`,
      [bookingId],
    )
    .map(({ void_id, ...p }) => ({ ...p, voided: void_id != null }));

  const chargeMap = new Map<string, number>();
  for (const l of lines) {
    if (l.voided || l.platformPaid) continue;
    chargeMap.set(l.currency, (chargeMap.get(l.currency) ?? 0) + l.gross_minor);
  }
  const { owed, credits } = receivableBuckets(ctx, bookingId);
  const balances: Bucket[] = [...owed.map((o) => ({ currency: o.currency, txn: o.txn, base: o.base })), ...credits];
  const deposits = depositBuckets(ctx, bookingId).map((d) => ({ currency: d.currency, amount: d.txn, base: d.value }));
  return {
    booking,
    lines,
    payments,
    charges: [...chargeMap.entries()]
      .map(([currency, amount]) => ({ currency, amount }))
      .filter((c) => c.amount !== 0)
      .sort((a, b) => Number(b.currency === booking.currency) - Number(a.currency === booking.currency) || a.currency.localeCompare(b.currency)),
    balances,
    deposits,
    settled: balances.length === 0 && deposits.length === 0,
  };
}

/**
 * Amount still to collect, expressed in LKR at `rates`. Negative means the property owes the guest.
 * Uses the same allocation as the real settlement (deposits and credits first), so the figure shown
 * on the checkout screen is exactly what a payment of that amount will clear.
 */
export function dueInBase(folio: Pick<Folio, 'balances' | 'deposits'>, rates: Record<string, number>): number {
  const rate = (currency: string) => (currency === BASE_CURRENCY ? RATE_ONE : (rates[currency] ?? 0));
  const owed = folio.balances.filter((b) => b.txn > 0).map((b) => ({ currency: b.currency, txn: b.txn, base: b.base }));
  const sources = [
    ...folio.deposits.map((d) => ({ currency: d.currency, txn: d.amount, value: d.base })),
    ...folio.balances.filter((b) => b.txn < 0).map((b) => ({ currency: b.currency, txn: -b.txn, value: -b.base })),
  ];
  if (owed.some((o) => rate(o.currency) <= 0)) {
    // A rate is missing: value what can be valued; the checkout screen asks for the rate before paying.
    const known = owed.filter((o) => rate(o.currency) > 0).reduce((s, o) => s + toBase(o.txn, o.currency, rate(o.currency)), 0);
    return known - sources.reduce((s, x) => s + x.value, 0);
  }
  const allRates = Object.fromEntries(owed.map((o) => [o.currency, rate(o.currency)]));
  const result = allocateSettlement(sources, owed, allRates);
  const stillOwed = owed.reduce((s, o, i) => s + toBase(o.txn - result.cleared[i].txn, o.currency, rate(o.currency)), 0);
  const unusedCredit = sources.reduce((s, x, i) => s + (x.value - result.used[i].value), 0);
  return stillOwed - unusedCredit;
}

export interface CheckoutPreview {
  /** LKR still to collect before anything is paid, after the discount. Negative = the guest has credit. */
  due: number;
  /** LKR value of the tenders at the payment rates. */
  paid: number;
  /** LKR still owed after the tenders; negative = paid above what is due. */
  remaining: number;
  /** LKR paid above the bill, booked as tip income by the checkout (`overpaidAsTip`). */
  tip: number;
  /** LKR paid above the bill by less than the smallest unit of the foreign money paid in: rounding, not a tip. */
  rounding: number;
  /** The discount as it will stand on the bill, service charge and tax included (negative). */
  discount: { currency: string; gross: number } | null;
  /** The largest discount the bill can take (`discountLimit`), before service charge and tax. */
  discountLimit: number;
  /** The discount typed is more than the bill: "Confirm" is refused (`discount_too_large`). */
  discountTooLarge: boolean;
  /** LKR left in the guest's favour after the discount, deposits and tenders (credit to give back or keep); 0 when none. */
  credit: number;
  /** The tip is larger than the bill and than a 5,000 note: "Confirm" asks once before saving it (`tipNeedsAsk`). */
  askTip: boolean;
}

/**
 * What the checkout will post, worked out without writing anything: the discount (`addDiscount`),
 * deposits and credits applied first (`applyCredits`), then the tenders (`takePayment`), with the same
 * pricing and the same allocation. The checkout screen shows these figures, so what it says is due is
 * exactly what the books and the receipt will say.
 */
export function previewCheckout(ctx: Ctx, bookingId: string, input: { discountMinor?: number; tenders?: Tender[]; rates?: Record<string, number> } = {}): CheckoutPreview {
  const folio = getFolio(ctx, bookingId);
  const b = folio.booking;
  const rates = settlementRates(ctx, b, input.rates);
  const rate = (currency: string) => rates[currency] ?? 0;
  const balances = folio.balances.map((x) => ({ ...x }));

  let discount: CheckoutPreview['discount'] = null;
  const limit = discountLimit(ctx, bookingId);
  const limits = { discountLimit: limit, discountTooLarge: (input.discountMinor ?? 0) > limit };
  if ((input.discountMinor ?? 0) > 0) {
    // Worked out even when it is too large, so the screen shows what it would do (credit, never hidden).
    const d = discountPricing(ctx, b, { amountMinor: input.discountMinor! });
    const base = toBase(d.priced.gross, d.currency, d.rateE6);
    const bucket = balances.find((x) => x.currency === d.currency);
    if (bucket) {
      bucket.txn += d.priced.gross;
      bucket.base += base;
    } else balances.push({ currency: d.currency, txn: d.priced.gross, base });
    discount = { currency: d.currency, gross: d.priced.gross };
  }

  const tenders = input.tenders ?? [];
  const tenderSources: Source[] = tenders.map((t) => ({ currency: t.currency, txn: t.amountMinor, value: rate(t.currency) > 0 ? toBase(t.amountMinor, t.currency, rate(t.currency)) : 0 }));
  const paid = tenderSources.reduce((s, x) => s + x.value, 0);
  const owed: Target[] = balances.filter((x) => x.txn > 0).map((x) => ({ currency: x.currency, txn: x.txn, base: x.base }));
  const credits: Source[] = [
    ...folio.deposits.map((d) => ({ currency: d.currency, txn: d.amount, value: d.base })),
    ...balances.filter((x) => x.txn < 0).map((x) => ({ currency: x.currency, txn: -x.txn, value: -x.base })),
  ];
  const view = { balances, deposits: folio.deposits };
  if (owed.some((o) => rate(o.currency) <= 0) || tenders.some((t) => rate(t.currency) <= 0)) {
    // A rate is missing: the screen asks for it before the payment can be taken.
    const due = dueInBase(view, rates);
    return { due, paid, remaining: due - paid, tip: 0, rounding: 0, discount, ...limits, credit: Math.max(0, paid - due), askTip: false };
  }

  // 1. Deposits and credits first, as `applyCredits` does at the start of `takePayment`.
  let open = owed;
  let unused = credits.reduce((s, x) => s + x.value, 0);
  if (owed.length > 0 && credits.length > 0) {
    const first = allocateSettlement(credits, owed, rates);
    open = owed.map((o, i) => ({ currency: o.currency, txn: o.txn - first.cleared[i].txn, base: o.base - first.cleared[i].base })).filter((o) => o.txn > 0);
    unused -= first.used.reduce((s, u) => s + u.value, 0);
  }
  const valued = (list: Target[]) => list.reduce((s, o) => s + toBase(o.txn, o.currency, rate(o.currency)), 0);
  const due = valued(open) - unused;
  if (tenderSources.length === 0) return { due, paid: 0, remaining: due, tip: 0, rounding: 0, discount, ...limits, credit: open.length === 0 ? unused : 0, askTip: false };

  // 2. The tenders against what is still open, as `takePayment` allocates them.
  const second = allocateSettlement(tenderSources, open, rates);
  const applied = second.used.reduce((s, u) => s + u.value, 0);
  const over = paid - applied;
  const left = open.map((o, i) => ({ currency: o.currency, txn: o.txn - second.cleared[i].txn, base: 0 })).filter((o) => o.txn > 0);
  // Paid above the bill is a tip (the checkout books it so); credit the guest already had stays credit.
  const extra = splitOverpayment(over, tenders, rates);
  return { due, paid, remaining: valued(left) - unused - over, ...extra, discount, ...limits, credit: left.length === 0 ? unused : 0, askTip: tipNeedsAsk(extra.tip, due) };
}
