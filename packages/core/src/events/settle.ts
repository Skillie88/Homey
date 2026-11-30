import { acct } from '../accounts';
import type { Ctx } from '../db';
import { type Bucket, type LineInput, buckets, cr, dr, post } from '../ledger';
import { BASE_CURRENCY, fromBase, mulDiv, toBase } from '../money';

/** Something of value offered against open charges: a tender, a deposit, an existing credit. */
export interface Source {
  currency: string;
  /** Positive amount in `currency`. */
  txn: number;
  /** Positive LKR value of the whole source. */
  value: number;
}

/** An open charge bucket: positive amount owed in `currency`, carried at `base` LKR. */
export interface Target {
  currency: string;
  txn: number;
  base: number;
}

export interface Allocation {
  /** Per target (same order): amount cleared in the target currency and the LKR carrying value released. */
  cleared: Array<{ currency: string; txn: number; base: number }>;
  /** Per source (same order): how much of it was used. */
  used: Array<{ txn: number; value: number }>;
  /** Σ value applied − Σ carrying value released. Positive = FX gain. */
  fx: number;
}

/**
 * Apply sources to targets.
 * Pass 1: a source settles charges in its own currency one-for-one (USD 70 pays USD 70 whatever the rate).
 * Pass 2: what is left settles the other currencies by LKR value at `rates`, LKR charges first.
 * Nothing is rounded away: an unpaid remainder simply stays on the target.
 */
export function allocateSettlement(sources: Source[], targets: Target[], rates: Record<string, number>): Allocation {
  const src = sources.map((s) => ({ ...s, txnLeft: s.txn, valueLeft: s.value }));
  const tgt = targets.map((t) => ({ ...t, txnLeft: t.txn, baseLeft: t.base, clearedTxn: 0, clearedBase: 0 }));
  let fx = 0;

  const take = (s: (typeof src)[number], t: (typeof tgt)[number], txn: number, value: number) => {
    const base = txn >= t.txnLeft ? t.baseLeft : mulDiv(t.baseLeft, txn, t.txnLeft);
    const sTxn = value >= s.valueLeft ? s.txnLeft : s.currency === t.currency ? txn : mulDiv(s.txnLeft, value, s.valueLeft);
    t.txnLeft -= txn;
    t.baseLeft -= base;
    t.clearedTxn += txn;
    t.clearedBase += base;
    s.txnLeft -= sTxn;
    s.valueLeft -= value;
    fx += value - base;
  };

  for (const s of src) {
    for (const t of tgt) {
      if (t.currency !== s.currency || t.txnLeft <= 0 || s.txnLeft <= 0) continue;
      const txn = Math.min(s.txnLeft, t.txnLeft);
      const value = txn >= s.txnLeft ? s.valueLeft : mulDiv(s.valueLeft, txn, s.txnLeft);
      take(s, t, txn, value);
    }
  }

  const order = [...tgt].sort((a, b) => Number(b.currency === BASE_CURRENCY) - Number(a.currency === BASE_CURRENCY));
  for (const s of src) {
    for (const t of order) {
      if (s.valueLeft <= 0 || t.txnLeft <= 0) continue;
      const rate = rates[t.currency];
      const due = toBase(t.txnLeft, t.currency, rate ?? 0);
      const value = Math.min(s.valueLeft, due);
      const txn = value >= due ? t.txnLeft : Math.min(t.txnLeft, fromBase(value, t.currency, rate ?? 0));
      if (txn <= 0) continue;
      take(s, t, txn, value);
    }
  }

  return {
    cleared: tgt.map((t) => ({ currency: t.currency, txn: t.clearedTxn, base: t.clearedBase })),
    used: src.map((s) => ({ txn: s.txn - s.txnLeft, value: s.value - s.valueLeft })),
    fx,
  };
}

/**
 * The smallest amount of `currency` worth at least `baseMinor` LKR: what to ask for so the payment
 * never falls short by a rounding (LKR 29,255.00 at 305 → USD 95.92, worth LKR 29,255.60).
 */
export function fromBaseCovering(baseMinor: number, currency: string, rateE6: number): number {
  const minor = fromBase(baseMinor, currency, rateE6);
  return toBase(minor, currency, rateE6) < baseMinor ? minor + 1 : minor;
}

/**
 * Money received above what is due. Less than the smallest unit of the foreign money paid in is
 * rounding, not a tip: USD 95.92 for LKR 29,255.00 at 305 is LKR 0.60 over, less than one US cent
 * (LKR 3.05). It is booked like any other exchange difference (`fxLines`, FX loss / gain); what is
 * bigger is a real overpayment (a tip, or a credit for the guest).
 */
export function splitOverpayment(over: number, tenders: Array<{ currency: string }>, rates: Record<string, number>): { tip: number; rounding: number } {
  if (!(over > 0)) return { tip: 0, rounding: 0 };
  const unit = Math.max(1, ...tenders.filter((t) => t.currency !== BASE_CURRENCY && rates[t.currency] > 0).map((t) => toBase(1, t.currency, rates[t.currency])));
  return over < unit ? { tip: 0, rounding: over } : { tip: over, rounding: 0 };
}

/**
 * A payment line switched to another currency while its amount is still the one the app filled in (the
 * rest of the bill): what it should hold now, so it still pays the rest and not the same figure in the new
 * money. `remaining`: LKR still to pay with this line counted (`previewCheckout().remaining`,
 * `previewSale`); the line's own LKR value is added back. Null when the new currency has no rate yet
 * (the field is then emptied); 0 when nothing is left to pay with it.
 */
export function restInCurrency(remaining: number, line: { amountMinor: number; currency: string }, currency: string, rates: Record<string, number>): number | null {
  const value = line.currency === BASE_CURRENCY ? line.amountMinor : rates[line.currency] > 0 ? toBase(line.amountMinor, line.currency, rates[line.currency]) : 0;
  const rest = remaining + value;
  if (currency !== BASE_CURRENCY && !(rates[currency] > 0)) return null;
  if (rest <= 0) return 0;
  return currency === BASE_CURRENCY ? rest : fromBaseCovering(rest, currency, rates[currency]);
}

/**
 * A tip at least this large (LKR 5,000, the largest Sri Lankan note) that is also more than the bill is
 * asked about once before saving. A real generous tip is a share of the bill (10–20 %) or "keep the
 * change" below one note; a tip larger than the whole bill and than a 5,000 note is almost always money
 * typed in the wrong currency or a slip (LKR 850 left standing after switching to USD: USD 850).
 */
export const TIP_ASK_FLOOR = 500_000;

/** True when a tip of `tipBase` LKR on a bill of `billBase` LKR should be asked about first (`TIP_ASK_FLOOR`). */
export function tipNeedsAsk(tipBase: number, billBase: number): boolean {
  return tipBase >= TIP_ASK_FLOOR && tipBase > Math.max(billBase, 0);
}

/** Dr FX loss or Cr FX gain for a non-zero difference (positive = gain). */
export function fxLines(ctx: Ctx, gain: number, dims: Pick<LineInput, 'bookingId' | 'channelId'> = {}): LineInput[] {
  if (gain === 0) return [];
  return [gain > 0 ? cr(acct(ctx, 'exp_fx'), gain, dims) : dr(acct(ctx, 'exp_fx'), -gain, dims)];
}

/** What the guest owes (positive buckets) and credits in their favour (negative buckets) on Guest receivable. */
export function receivableBuckets(ctx: Ctx, bookingId: string): { owed: Target[]; credits: Bucket[] } {
  const all = buckets(ctx, { account: acct(ctx, 'guest_receivable'), bookingId });
  return {
    owed: all.filter((b) => b.txn > 0).map((b) => ({ currency: b.currency, txn: b.txn, base: b.base })),
    credits: all.filter((b) => b.txn < 0),
  };
}

/** Deposits held for a booking that have not been applied or refunded (returned as positive amounts). */
export function depositBuckets(ctx: Ctx, bookingId: string): Source[] {
  return buckets(ctx, { account: acct(ctx, 'guest_deposits'), bookingId })
    .filter((b) => b.txn < 0)
    .map((b) => ({ currency: b.currency, txn: -b.txn, value: -b.base }));
}

/**
 * Apply deposits held and any credit balance to the guest's open charges.
 * Dr Guest deposits / Cr Guest receivable (± FX). No money moves, so nothing is "received" here.
 */
export function applyCredits(ctx: Ctx, bookingId: string, rates: Record<string, number>, date: string): string | null {
  const { owed, credits } = receivableBuckets(ctx, bookingId);
  if (owed.length === 0) return null;
  const deposits = depositBuckets(ctx, bookingId);
  const creditSources: Source[] = credits.map((b) => ({ currency: b.currency, txn: -b.txn, value: -b.base }));
  const sources = [...deposits, ...creditSources];
  if (sources.length === 0) return null;

  const result = allocateSettlement(sources, owed, rates);
  if (result.used.every((u) => u.value === 0 && u.txn === 0)) return null;

  const receivable = acct(ctx, 'guest_receivable');
  const lines: LineInput[] = [];
  result.used.forEach((u, i) => {
    if (u.txn === 0 && u.value === 0) return;
    const s = sources[i];
    const account = i < deposits.length ? acct(ctx, 'guest_deposits') : receivable;
    lines.push(dr(account, u.txn, { currency: s.currency, base: u.value, bookingId }));
  });
  for (const c of result.cleared) {
    if (c.txn === 0 && c.base === 0) continue;
    lines.push(cr(receivable, c.txn, { currency: c.currency, base: c.base, bookingId }));
  }
  lines.push(...fxLines(ctx, result.fx, { bookingId }));
  return post(ctx, { date, eventType: 'deposit_applied', sourceTable: 'bookings', sourceId: bookingId, lines });
}
