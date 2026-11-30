import { type PayMethod, acct, ensureAccount, moneyAccount } from '../accounts';
import { type Ctx, DomainError, audit } from '../db';
import { type Bucket, type CashCategory, type LineInput, bucket, buckets, cr, dr, post, relieve, reverse } from '../ledger';
import { BASE_CURRENCY, RATE_ONE, assertMinor, isCurrency, toBase } from '../money';
import { getBooking, settlementRates } from './bookings';
import { requireRate, setRate } from './setup';
import { type Source, allocateSettlement, applyCredits, fxLines, receivableBuckets, splitOverpayment } from './settle';

export interface Tender {
  amountMinor: number;
  currency: string;
  method: PayMethod;
}

function insertPayment(
  ctx: Ctx,
  p: { bookingId: string | null; kind: string; date: string; method: PayMethod; account: string; amountMinor: number; currency: string; rateE6: number; baseMinor: number; entryId: string; refTable?: string; refId?: string },
): string {
  const id = ctx.newId();
  ctx.db.insert('payments', {
    id,
    property_id: ctx.propertyId,
    booking_id: p.bookingId,
    kind: p.kind,
    pay_date: p.date,
    method: p.method,
    account_id: p.account,
    amount_minor: p.amountMinor,
    currency: p.currency,
    fx_rate_e6: p.rateE6,
    base_minor: p.baseMinor,
    entry_id: p.entryId,
    ref_table: p.refTable ?? null,
    ref_id: p.refId ?? null,
    user_id: ctx.userId,
    created_at: ctx.now(),
  });
  return id;
}

export function checkTender(t: Tender): void {
  assertMinor(t.amountMinor, 'amount');
  if (!(t.amountMinor > 0)) throw new DomainError('invalid_amount');
  if (!isCurrency(t.currency)) throw new DomainError('invalid_currency');
  if (t.method !== 'cash' && t.currency !== BASE_CURRENCY) throw new DomainError('card_bank_lkr_only', 'Card and bank payments are recorded in LKR');
}

/**
 * LKR carrying value of foreign money leaving a drawer: released at the drawer's average rate,
 * so the drawer's LKR value always matches what is physically left in it.
 */
export function moneyOutBase(ctx: Ctx, account: string, currency: string, amountMinor: number, fallbackRateE6: number): number {
  if (currency === BASE_CURRENCY) return amountMinor;
  const b = bucket(ctx, { account }, currency);
  if (b.txn >= amountMinor && b.txn > 0) return relieve(b, amountMinor);
  return toBase(amountMinor, currency, fallbackRateE6);
}

export interface DepositInput extends Tender {
  bookingId: string;
  rateE6?: number;
  date?: string;
}

/** Event 1: deposit before arrival. Dr cash / Cr guest deposits. Not revenue. */
export function receiveDeposit(ctx: Ctx, input: DepositInput): string {
  checkTender(input);
  return ctx.db.tx(() => {
    const b = getBooking(ctx, input.bookingId);
    if (b.status === 'cancelled' || b.status === 'no_show') throw new DomainError('invalid_status');
    if (b.status !== 'confirmed') {
      // Guest is already in house: money received is a payment on the bill, not a deposit.
      return takePayment(ctx, {
        bookingId: input.bookingId,
        tenders: [input],
        rates: input.rateE6 ? { [input.currency]: input.rateE6 } : undefined,
        date: input.date,
      }).entryId;
    }
    const date = input.date ?? ctx.today();
    const rateE6 = requireRate(ctx, input.currency, input.rateE6, date);
    if (input.rateE6 && input.currency !== BASE_CURRENCY) setRate(ctx, input.currency, input.rateE6, date);
    const base = toBase(input.amountMinor, input.currency, rateE6);
    const account = moneyAccount(ctx, input.method, input.currency);
    const entryId = post(ctx, {
      date,
      eventType: 'deposit_received',
      sourceTable: 'bookings',
      sourceId: b.id,
      lines: [
        dr(account, input.amountMinor, { currency: input.currency, rateE6, base, cash: 'deposit_received', bookingId: b.id }),
        cr(acct(ctx, 'guest_deposits'), input.amountMinor, { currency: input.currency, rateE6, base, bookingId: b.id }),
      ],
    });
    insertPayment(ctx, { bookingId: b.id, kind: 'deposit', date, method: input.method, account, amountMinor: input.amountMinor, currency: input.currency, rateE6, baseMinor: base, entryId });
    audit(ctx, 'deposit', 'booking', b.id, { amountMinor: input.amountMinor, currency: input.currency, method: input.method, rateE6 });
    return entryId;
  });
}

export interface TakePaymentInput {
  bookingId: string;
  tenders: Tender[];
  /** Today's rates (LKR per unit × 1e6), as shown and possibly edited on the checkout screen. */
  rates?: Record<string, number>;
  /** LKR cash handed back to the guest as change. */
  changeMinor?: number;
  tip?: Tender;
  /**
   * Everything paid above what is due (less any change handed back) is a tip: income of its own
   * (`rev_tips`) instead of a credit in the guest's favour. The checkout screen sets this.
   */
  overpaidAsTip?: boolean;
  date?: string;
}

/** Cr Tips (income) for money received above the bill, in LKR. */
export function tipIncomeLine(ctx: Ctx, amountBase: number, dims: Pick<LineInput, 'bookingId'> = {}): LineInput {
  return cr(ensureAccount(ctx, 'rev_tips'), amountBase, dims);
}

export interface PaymentResult {
  entryId: string;
  /** LKR value of everything tendered (before change). */
  paidBase: number;
  /** Positive = FX gain, negative = FX loss booked by this payment. */
  fx: number;
  /** Open amounts after the payment (+ still owed, − credit). Empty = settled. */
  balances: Bucket[];
  /** LKR booked as tip income (only with `overpaidAsTip`). */
  tip: number;
  /** LKR paid above the bill by less than the smallest unit of the foreign money paid in: booked as FX, not as a tip. */
  rounding: number;
}

/**
 * Event 7: checkout payment split across currencies and methods.
 * A shortfall stays on Guest receivable as balance due. It is never written off.
 */
export function takePayment(ctx: Ctx, input: TakePaymentInput): PaymentResult {
  if (input.tenders.length === 0 && !input.tip) throw new DomainError('invalid_amount');
  input.tenders.forEach(checkTender);
  const change = input.changeMinor ?? 0;
  assertMinor(change, 'change');
  if (change < 0) throw new DomainError('invalid_amount');

  return ctx.db.tx(() => {
    const b = getBooking(ctx, input.bookingId);
    const date = input.date ?? ctx.today();
    const rates = settlementRates(ctx, b, input.rates);
    for (const [currency, rate] of Object.entries(input.rates ?? {})) {
      if (currency !== BASE_CURRENCY) setRate(ctx, currency, rate, date);
    }
    for (const t of input.tenders) {
      if (!rates[t.currency]) throw new DomainError('missing_rate', `No exchange rate for ${t.currency}`, { currency: t.currency });
    }

    applyCredits(ctx, b.id, rates, date);
    const { owed } = receivableBuckets(ctx, b.id);
    for (const o of owed) {
      if (!rates[o.currency]) throw new DomainError('missing_rate', `No exchange rate for ${o.currency}`, { currency: o.currency });
    }

    let entryId = '';
    let paidBase = 0;
    let fx = 0;
    let tip = 0;
    let rounding = 0;
    if (input.tenders.length > 0) {
      const sources: Source[] = input.tenders.map((t) => ({ currency: t.currency, txn: t.amountMinor, value: toBase(t.amountMinor, t.currency, rates[t.currency]) }));
      paidBase = sources.reduce((s, x) => s + x.value, 0);
      const result = allocateSettlement(sources, owed, rates);
      fx = result.fx;
      const applied = result.used.reduce((s, u) => s + u.value, 0);
      const over = paidBase - applied;
      if (change > over) throw new DomainError('change_exceeds_overpayment');

      const receivable = acct(ctx, 'guest_receivable');
      const lines: LineInput[] = [];
      input.tenders.forEach((t, i) => {
        lines.push(
          dr(moneyAccount(ctx, t.method, t.currency), t.amountMinor, {
            currency: t.currency,
            rateE6: rates[t.currency],
            base: sources[i].value,
            cash: 'guest_receipt',
            bookingId: b.id,
          }),
        );
      });
      for (const c of result.cleared) {
        if (c.txn === 0 && c.base === 0) continue;
        lines.push(cr(receivable, c.txn, { currency: c.currency, base: c.base, bookingId: b.id, channelId: b.channel_id }));
      }
      if (change > 0) lines.push(cr(acct(ctx, 'cash_lkr'), change, { cash: 'guest_receipt', bookingId: b.id }));
      // Anything paid beyond the bill and not handed back is a tip, or else a credit in the guest's favour;
      // less than the smallest unit of the foreign money paid in is rounding (an exchange difference).
      const extra = splitOverpayment(over - change, input.tenders, rates);
      rounding = extra.rounding;
      if (extra.tip > 0 && input.overpaidAsTip) {
        tip = extra.tip;
        lines.push(tipIncomeLine(ctx, tip, { bookingId: b.id }));
      } else if (extra.tip > 0) lines.push(cr(receivable, extra.tip, { bookingId: b.id, channelId: b.channel_id }));
      lines.push(...fxLines(ctx, result.fx + rounding, { bookingId: b.id }));

      entryId = post(ctx, { date, eventType: 'guest_payment', sourceTable: 'bookings', sourceId: b.id, lines });
      input.tenders.forEach((t, i) => {
        insertPayment(ctx, {
          bookingId: b.id,
          kind: 'settlement',
          date,
          method: t.method,
          account: moneyAccount(ctx, t.method, t.currency),
          amountMinor: t.amountMinor,
          currency: t.currency,
          rateE6: rates[t.currency],
          baseMinor: sources[i].value,
          entryId,
        });
      });
      if (change > 0) {
        insertPayment(ctx, { bookingId: b.id, kind: 'change', date, method: 'cash', account: acct(ctx, 'cash_lkr'), amountMinor: -change, currency: BASE_CURRENCY, rateE6: RATE_ONE, baseMinor: -change, entryId });
      }
    }

    if (input.tip) addTip(ctx, { ...input.tip, bookingId: b.id, rateE6: rates[input.tip.currency], date });

    const after = receivableBuckets(ctx, b.id);
    const balances: Bucket[] = [...after.owed.map((o) => ({ currency: o.currency, txn: o.txn, base: o.base })), ...after.credits];
    audit(ctx, 'payment', 'booking', b.id, { tenders: input.tenders, rates, change, paidBase, fx, tip, rounding });
    return { entryId, paidBase, fx, balances, tip, rounding };
  });
}

export interface RefundInput extends Tender {
  bookingId: string;
  /** Refund an unused deposit, or a credit balance on the bill (overpayment, credit note). */
  from: 'deposit' | 'credit';
  rateE6?: number;
  reason: string;
  date?: string;
}

/** Event 12: money back to the guest. Dr guest deposits | guest receivable / Cr cash. */
export function refund(ctx: Ctx, input: RefundInput): string {
  checkTender(input);
  if (!input.reason.trim()) throw new DomainError('reason_required');
  return ctx.db.tx(() => {
    const b = getBooking(ctx, input.bookingId);
    const date = input.date ?? ctx.today();
    const liability = acct(ctx, input.from === 'deposit' ? 'guest_deposits' : 'guest_receivable');
    const held = bucket(ctx, { account: liability, bookingId: b.id }, input.currency);
    if (-held.txn < input.amountMinor) throw new DomainError('refund_exceeds', 'Refund is larger than the amount held in this currency');
    const rateE6 = requireRate(ctx, input.currency, input.rateE6, date);
    const released = Math.abs(relieve(held, input.amountMinor));
    const account = moneyAccount(ctx, input.method, input.currency);
    const out = moneyOutBase(ctx, account, input.currency, input.amountMinor, rateE6);
    const entryId = post(ctx, {
      date,
      eventType: 'refund',
      memo: input.reason,
      sourceTable: 'bookings',
      sourceId: b.id,
      lines: [
        dr(liability, input.amountMinor, { currency: input.currency, base: released, bookingId: b.id }),
        cr(account, input.amountMinor, { currency: input.currency, base: out, cash: 'refund', bookingId: b.id }),
        ...fxLines(ctx, released - out, { bookingId: b.id }),
      ],
    });
    insertPayment(ctx, { bookingId: b.id, kind: 'refund', date, method: input.method, account, amountMinor: -input.amountMinor, currency: input.currency, rateE6, baseMinor: -out, entryId });
    audit(ctx, 'refund', 'booking', b.id, input);
    return entryId;
  });
}

export interface TipInput extends Tender {
  bookingId?: string | null;
  rateE6?: number;
  date?: string;
}

/** Event 8: Dr cash / Cr tips payable to staff. Never revenue. */
export function addTip(ctx: Ctx, input: TipInput): string {
  checkTender(input);
  return ctx.db.tx(() => {
    const date = input.date ?? ctx.today();
    const rateE6 = requireRate(ctx, input.currency, input.rateE6, date);
    const base = toBase(input.amountMinor, input.currency, rateE6);
    const account = moneyAccount(ctx, input.method, input.currency);
    const entryId = post(ctx, {
      date,
      eventType: 'tip',
      sourceTable: input.bookingId ? 'bookings' : null,
      sourceId: input.bookingId ?? null,
      lines: [
        dr(account, input.amountMinor, { currency: input.currency, rateE6, base, cash: 'tip_in', bookingId: input.bookingId ?? null }),
        cr(acct(ctx, 'tips_payable'), base, { bookingId: input.bookingId ?? null }),
      ],
    });
    insertPayment(ctx, { bookingId: input.bookingId ?? null, kind: 'tip', date, method: input.method, account, amountMinor: input.amountMinor, currency: input.currency, rateE6, baseMinor: base, entryId });
    audit(ctx, 'tip', 'booking', input.bookingId ?? null, { amountMinor: input.amountMinor, currency: input.currency });
    return entryId;
  });
}

interface PayoutInput {
  amountMinor: number;
  method?: PayMethod;
  currency?: string;
  rateE6?: number;
  date?: string;
  memo?: string;
}

/**
 * `offsetKey`: an asset that is taken off what is owed in the same entry (tax on purchases against the
 * tax charged), as far as the liability still has room after the payment.
 */
function payLiability(ctx: Ctx, key: string, cash: CashCategory, eventType: string, input: PayoutInput, offsetKey?: string, owedOf?: () => number): string {
  assertMinor(input.amountMinor, 'amount');
  if (!(input.amountMinor > 0)) throw new DomainError('invalid_amount');
  return ctx.db.tx(() => {
    const date = input.date ?? ctx.today();
    const currency = input.currency ?? BASE_CURRENCY;
    const method = input.method ?? 'cash';
    const rateE6 = requireRate(ctx, currency, input.rateE6, date);
    const value = toBase(input.amountMinor, currency, rateE6);
    const liability = acct(ctx, key);
    const owed = owedOf ? owedOf() : -buckets(ctx, { account: liability }).reduce((s, b) => s + b.base, 0);
    if (value > owed) throw new DomainError('exceeds_balance', 'Amount is larger than what is owed');
    const account = moneyAccount(ctx, method, currency);
    const out = moneyOutBase(ctx, account, currency, input.amountMinor, rateE6);
    const offsetAccount = offsetKey ? acct(ctx, offsetKey) : null;
    const available = offsetAccount ? buckets(ctx, { account: offsetAccount }).reduce((s, b) => s + b.base, 0) : 0;
    const offset = Math.max(0, Math.min(available, owed - value));
    const entryId = post(ctx, {
      date,
      eventType,
      memo: input.memo ?? null,
      lines: [
        dr(liability, value + offset),
        ...(offsetAccount && offset > 0 ? [cr(offsetAccount, offset)] : []),
        cr(account, input.amountMinor, { currency, base: out, cash }),
        ...fxLines(ctx, value - out),
      ],
    });
    insertPayment(ctx, { bookingId: null, kind: eventType, date, method, account, amountMinor: -input.amountMinor, currency, rateE6, baseMinor: -out, entryId });
    audit(ctx, eventType, 'account', liability, input);
    return entryId;
  });
}

/** Event 8: staff payout clears tips payable. */
export const payOutTips = (ctx: Ctx, input: PayoutInput) => payLiability(ctx, 'tips_payable', 'tip_payout', 'tip_payout', input);

/** Event 8: staff payout clears service charge payable. */
export const payOutServiceCharge = (ctx: Ctx, input: PayoutInput) =>
  payLiability(ctx, 'service_charge_payable', 'service_charge_payout', 'service_charge_payout', input);

/** Entries on the driver account that are commission a driver owes us (event 4, mode A "still owed") and its collection. */
const OWED_TO_US = ['ride_pass_through', 'ride_pass_through_reversal', 'partner_commission_received', 'partner_commission_received_reversal'];

/**
 * The one driver account (`partner_payable`) holds both directions: fares we collected for drivers
 * (event 4, mode B, a credit) and commission a driver still owes us (mode A "owed", a debit). Netted,
 * one hides the other, so they are told apart by the entries: `owedToUs` is commission recorded as owed
 * and not yet handed over, `weOwe` the rest (fares not yet given to the driver). Both LKR, never below 0.
 */
export function driverBalances(ctx: Ctx): { owedToUs: number; weOwe: number } {
  const partner = acct(ctx, 'partner_payable');
  const net = buckets(ctx, { account: partner }).reduce((s, b) => s + b.base, 0);
  const ours = ctx.db.scalar<number>(
    `SELECT COALESCE(SUM(l.base_minor), 0) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
      WHERE l.account_id = ? AND e.event_type IN (${OWED_TO_US.map(() => '?').join(', ')})`,
    [partner, ...OWED_TO_US],
    0,
  );
  return { owedToUs: Math.max(0, ours), weOwe: Math.max(0, ours - net) };
}

/** Event 4, mode B: hand the driver their share (at most the fares we hold for drivers). */
export const payPartner = (ctx: Ctx, input: PayoutInput) => payLiability(ctx, 'partner_payable', 'pass_through_out', 'partner_payout', input, undefined, () => driverBalances(ctx).weOwe);

/**
 * Pay collected taxes to the authority. Tax on purchases booked to "tax to reclaim" is taken off in the
 * same entry: `Dr Taxes payable (paid + taken off) / Cr Tax to reclaim / Cr Bank`.
 */
export const payTaxes = (ctx: Ctx, input: PayoutInput) => payLiability(ctx, 'taxes_payable', 'tax_payment', 'tax_payment', input, 'tax_reclaim');

/** Tax still to hand over: tax charged and not paid, less tax on purchases not yet taken off. Negative = to get back. */
export function taxesOwed(ctx: Ctx): number {
  const sum = (key: string) => buckets(ctx, { account: acct(ctx, key) }).reduce((s, b) => s + b.base, 0);
  const owed = -sum('taxes_payable') - sum('tax_reclaim');
  return owed === 0 ? 0 : owed;
}

/**
 * Event 4, mode A: the driver hands over commission that was recorded as owed. Only what is still owed
 * can be handed over: more would turn into money "to give to drivers" (`exceeds_balance`). Commission
 * received in cash on the day of the ride is entered with the ride itself.
 */
export function collectPartnerCommission(ctx: Ctx, input: { amountMinor: number; method?: PayMethod; date?: string }): string {
  assertMinor(input.amountMinor, 'amount');
  if (!(input.amountMinor > 0)) throw new DomainError('invalid_amount');
  return ctx.db.tx(() => {
    if (input.amountMinor > driverBalances(ctx).owedToUs) throw new DomainError('exceeds_balance', 'No driver owes this much commission');
    const account = moneyAccount(ctx, input.method ?? 'cash', BASE_CURRENCY);
    const entryId = post(ctx, {
      date: input.date ?? ctx.today(),
      eventType: 'partner_commission_received',
      lines: [dr(account, input.amountMinor, { cash: 'partner_commission' }), cr(acct(ctx, 'partner_payable'), input.amountMinor)],
    });
    audit(ctx, 'partner_commission_received', 'account', acct(ctx, 'partner_payable'), input);
    return entryId;
  });
}

/**
 * Void a payment entered by mistake (all tenders of that checkout entry). Reversing entry, original kept.
 * A payment printed on a receipt needs a credit note for that receipt first.
 */
/**
 * True when this payment (or another tender of the same checkout) is printed on a receipt that has no
 * credit note: it can only be taken off after one (`voidPayment` refuses with `use_credit_note`). The
 * bill asks this first, before any question about the drawer or the reason.
 */
export function paymentOnReceipt(ctx: Ctx, paymentId: string): boolean {
  const p = ctx.db.get<{ entry_id: string; booking_id: string | null }>('SELECT entry_id, booking_id FROM payments WHERE id = ?', [paymentId]);
  if (!p?.booking_id) return false;
  const group = ctx.db.all<{ id: string }>('SELECT id FROM payments WHERE entry_id = ?', [p.entry_id]);
  const receipts = ctx.db.all<{ id: string; payload_json: string }>("SELECT id, payload_json FROM receipts WHERE booking_id = ? AND kind = 'receipt'", [p.booking_id]);
  return receipts.some((r) => {
    const ids = (JSON.parse(r.payload_json) as { paymentIds?: string[] }).paymentIds ?? [];
    const credited = ctx.db.get('SELECT id FROM receipts WHERE original_receipt_id = ?', [r.id]);
    return !credited && group.some((g) => ids.includes(g.id));
  });
}

export function voidPayment(ctx: Ctx, paymentId: string, reason: string): void {
  if (!reason.trim()) throw new DomainError('reason_required');
  ctx.db.tx(() => {
    const p = ctx.db.get<{ entry_id: string; booking_id: string | null }>('SELECT entry_id, booking_id FROM payments WHERE id = ?', [paymentId]);
    if (!p) throw new DomainError('payment_not_found');
    const group = ctx.db.all<{ id: string }>('SELECT id FROM payments WHERE entry_id = ?', [p.entry_id]);
    if (ctx.db.get("SELECT id FROM voids WHERE target_table = 'payments' AND target_id = ?", [paymentId])) throw new DomainError('already_void');
    if (paymentOnReceipt(ctx, paymentId)) throw new DomainError('use_credit_note');
    const reversal = reverse(ctx, p.entry_id, { memo: reason });
    for (const g of group) {
      ctx.db.insert('voids', {
        id: ctx.newId(),
        property_id: ctx.propertyId,
        target_table: 'payments',
        target_id: g.id,
        reason: reason.trim(),
        reversal_entry_id: reversal,
        user_id: ctx.userId,
        created_at: ctx.now(),
      });
    }
    audit(ctx, 'void', 'payment', paymentId, { reason });
  });
}
