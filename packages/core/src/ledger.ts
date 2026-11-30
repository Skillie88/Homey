import { type Ctx, DomainError, type SqlValue } from './db';
import { addDays, assertDate, maxDate } from './dates';
import { BASE_CURRENCY, MAX_LINE_MINOR, RATE_ONE, RATE_SCALE, assertMinor, mulDiv, toBase } from './money';

export type CashCategory =
  | 'guest_receipt'
  | 'deposit_received'
  | 'platform_payout'
  | 'partner_commission'
  | 'refund'
  | 'expense_payment'
  | 'supplier_payment'
  | 'stock_purchase'
  | 'commission_payment'
  | 'tip_in'
  | 'tip_payout'
  | 'service_charge_payout'
  | 'pass_through_out'
  | 'tax_payment'
  | 'owner_drawing'
  | 'owner_capital'
  | 'opening'
  | 'transfer'
  | 'card_settlement'
  | 'cash_count';

export const RECEIVED_CATEGORIES: CashCategory[] = [
  'guest_receipt',
  'deposit_received',
  'platform_payout',
  'partner_commission',
  'refund',
];
export const PAID_CATEGORIES: CashCategory[] = ['expense_payment', 'supplier_payment', 'stock_purchase', 'commission_payment'];
export const HELD_CATEGORIES: CashCategory[] = [
  'tip_in',
  'tip_payout',
  'service_charge_payout',
  'pass_through_out',
  'tax_payment',
];

export interface LineInput {
  account: string;
  /** Signed amount in `currency` minor units: positive = debit, negative = credit. */
  amount: number;
  currency?: string;
  /** LKR per unit × 1e6. Required for foreign-currency lines unless `base` is given. */
  rateE6?: number;
  /** Explicit signed LKR value (carrying value); overrides amount × rate. */
  base?: number;
  bookingId?: string | null;
  channelId?: string | null;
  extraItemId?: string | null;
  supplierId?: string | null;
  taxId?: string | null;
  cash?: CashCategory;
  cashRef?: string | null;
}

export interface EntryInput {
  id?: string;
  date: string;
  eventType: string;
  memo?: string | null;
  sourceTable?: string | null;
  sourceId?: string | null;
  reverses?: string | null;
  lines: LineInput[];
}

export const dr = (account: string, amount: number, rest: Omit<LineInput, 'account' | 'amount'> = {}): LineInput => ({
  account,
  amount: Math.abs(amount),
  ...rest,
  base: rest.base === undefined ? undefined : Math.abs(rest.base),
});

export const cr = (account: string, amount: number, rest: Omit<LineInput, 'account' | 'amount'> = {}): LineInput => ({
  account,
  amount: -Math.abs(amount),
  ...rest,
  base: rest.base === undefined ? undefined : -Math.abs(rest.base),
});

function lockedThrough(ctx: Ctx): string | null {
  return ctx.db.scalar<string | null>('SELECT locked_through FROM property WHERE id = ?', [ctx.propertyId], null);
}

/**
 * Post one balanced journal entry. Throws if it does not balance in LKR.
 * This is the only function that writes to journal_entries / journal_lines.
 */
export function post(ctx: Ctx, entry: EntryInput): string {
  assertDate(entry.date, 'entry date');
  const lock = lockedThrough(ctx);
  if (lock && entry.date <= lock) throw new DomainError('period_locked', `Period is locked through ${lock}`, { date: lock });

  interface Resolved extends LineInput {
    currency: string;
    baseMinor: number;
    rate: number;
    explicit: boolean;
  }
  const lines: Resolved[] = [];
  for (const l of entry.lines) {
    const currency = l.currency ?? BASE_CURRENCY;
    assertMinor(l.amount, 'line amount');
    let baseMinor: number;
    let explicit = false;
    if (currency === BASE_CURRENCY) {
      if (l.base !== undefined && l.base !== l.amount) throw new Error('LKR line: base must equal amount');
      baseMinor = l.amount;
      explicit = true;
    } else if (l.base !== undefined) {
      assertMinor(l.base, 'line base');
      baseMinor = l.base;
      explicit = true;
    } else {
      baseMinor = toBase(l.amount, currency, l.rateE6 ?? 0);
    }
    // Each figure is allowed on its own, together beyond what adds up exactly: refused, never posted.
    if (Math.abs(l.amount) > MAX_LINE_MINOR || Math.abs(baseMinor) > MAX_LINE_MINOR) throw new DomainError('number_too_large');
    if (l.amount === 0 && baseMinor === 0) continue;
    if (l.amount !== 0 && baseMinor !== 0 && Math.sign(l.amount) !== Math.sign(baseMinor)) {
      throw new Error('line amount and base must have the same sign');
    }
    const rate =
      currency === BASE_CURRENCY
        ? RATE_ONE
        : (l.rateE6 ?? (l.amount !== 0 ? Math.abs(mulDiv(baseMinor, RATE_SCALE, l.amount)) : 0));
    lines.push({ ...l, currency, baseMinor, rate, explicit });
  }

  // Converting several foreign lines separately can leave the entry a cent out. Put the cent on the
  // largest converted line; anything bigger is a real imbalance.
  let residual = lines.reduce((s, l) => s + l.baseMinor, 0);
  if (residual !== 0) {
    const adjustable = lines.filter((l) => !l.explicit).sort((a, b) => Math.abs(b.baseMinor) - Math.abs(a.baseMinor));
    if (adjustable.length > 0 && Math.abs(residual) <= lines.length) {
      adjustable[0].baseMinor -= residual;
      residual = 0;
    }
  }
  if (residual !== 0) {
    throw new DomainError('unbalanced_entry', `Journal entry ${entry.eventType} is out of balance by ${residual}`);
  }
  if (lines.length < 2) throw new DomainError('empty_entry', `Journal entry ${entry.eventType} has no amounts`);

  const id = entry.id ?? ctx.newId();
  // Deterministic ids make "must happen once" postings idempotent across devices.
  if (entry.id && ctx.db.get('SELECT id FROM journal_entries WHERE id = ?', [id])) return id;
  ctx.db.insert('journal_entries', {
    id,
    property_id: ctx.propertyId,
    entry_date: entry.date,
    created_at: ctx.now(),
    event_type: entry.eventType,
    memo: entry.memo ?? null,
    source_table: entry.sourceTable ?? null,
    source_id: entry.sourceId ?? null,
    reverses_entry_id: entry.reverses ?? null,
    user_id: ctx.userId,
    device_id: ctx.deviceId,
  });
  lines.forEach((l, i) => {
    ctx.db.insert('journal_lines', {
      id: entry.id ? `${id}:${i + 1}` : ctx.newId(),
      property_id: ctx.propertyId,
      entry_id: id,
      entry_date: entry.date,
      line_no: i + 1,
      account_id: l.account,
      base_minor: l.baseMinor,
      currency: l.currency,
      txn_minor: l.amount,
      fx_rate_e6: l.rate,
      booking_id: l.bookingId ?? null,
      channel_id: l.channelId ?? null,
      extra_item_id: l.extraItemId ?? null,
      supplier_id: l.supplierId ?? null,
      tax_id: l.taxId ?? null,
      cash_category: l.cash ?? null,
      cash_ref_account_id: l.cashRef ?? null,
    });
  });
  return id;
}

/** Date a reversal should carry: the original date, or the first open day if that period is locked. */
export function reversalDate(ctx: Ctx, originalDate: string): string {
  const lock = lockedThrough(ctx);
  if (lock && originalDate <= lock) return maxDate(ctx.today(), addDays(lock, 1));
  return originalDate;
}

/** Post the exact opposite of an existing entry. The original is untouched. */
export function reverse(ctx: Ctx, entryId: string, opts: { memo?: string; eventType?: string; id?: string } = {}): string {
  const orig = ctx.db.get<{ entry_date: string; event_type: string; source_table: string | null; source_id: string | null }>(
    'SELECT entry_date, event_type, source_table, source_id FROM journal_entries WHERE id = ?',
    [entryId],
  );
  if (!orig) throw new Error(`Journal entry ${entryId} not found`);
  const already = ctx.db.get('SELECT id FROM journal_entries WHERE reverses_entry_id = ?', [entryId]);
  if (already) throw new DomainError('already_reversed', 'This entry has already been reversed');
  const lines = ctx.db.all<{
    account_id: string;
    base_minor: number;
    currency: string;
    txn_minor: number;
    fx_rate_e6: number;
    booking_id: string | null;
    channel_id: string | null;
    extra_item_id: string | null;
    supplier_id: string | null;
    tax_id: string | null;
    cash_category: CashCategory | null;
    cash_ref_account_id: string | null;
  }>('SELECT * FROM journal_lines WHERE entry_id = ? ORDER BY line_no', [entryId]);
  return post(ctx, {
    id: opts.id,
    date: reversalDate(ctx, orig.entry_date),
    eventType: opts.eventType ?? `${orig.event_type}_reversal`,
    memo: opts.memo ?? null,
    sourceTable: orig.source_table,
    sourceId: orig.source_id,
    reverses: entryId,
    lines: lines.map((l) => ({
      account: l.account_id,
      amount: -l.txn_minor,
      currency: l.currency,
      base: -l.base_minor,
      rateE6: l.fx_rate_e6,
      bookingId: l.booking_id,
      channelId: l.channel_id,
      extraItemId: l.extra_item_id,
      supplierId: l.supplier_id,
      taxId: l.tax_id,
      cash: l.cash_category ?? undefined,
      cashRef: l.cash_ref_account_id,
    })),
  });
}

export interface Bucket {
  currency: string;
  /** Signed balance in the bucket currency (+ debit). */
  txn: number;
  /** Signed LKR carrying value (+ debit). */
  base: number;
}

export interface BucketFilter {
  account: string;
  bookingId?: string;
  channelId?: string;
  supplierId?: string;
  /** Only lines of entries whose source is this row (e.g. one expense). */
  sourceId?: string;
  asOf?: string;
}

/** Balance of an account (optionally one booking / channel / supplier) per currency. */
export function buckets(ctx: Ctx, f: BucketFilter): Bucket[] {
  const where = ['l.property_id = ?', 'l.account_id = ?'];
  const params: SqlValue[] = [ctx.propertyId, f.account];
  if (f.bookingId) (where.push('l.booking_id = ?'), params.push(f.bookingId));
  if (f.channelId) (where.push('l.channel_id = ?'), params.push(f.channelId));
  if (f.supplierId) (where.push('l.supplier_id = ?'), params.push(f.supplierId));
  if (f.asOf) (where.push('l.entry_date <= ?'), params.push(f.asOf));
  let join = '';
  if (f.sourceId) {
    join = 'JOIN journal_entries e ON e.id = l.entry_id';
    where.push('e.source_id = ?');
    params.push(f.sourceId);
  }
  return ctx.db
    .all<Bucket>(
      `SELECT l.currency AS currency, SUM(l.txn_minor) AS txn, SUM(l.base_minor) AS base
         FROM journal_lines l ${join} WHERE ${where.join(' AND ')} GROUP BY l.currency ORDER BY l.currency`,
      params,
    )
    .filter((b) => b.txn !== 0 || b.base !== 0);
}

export function bucket(ctx: Ctx, f: BucketFilter, currency: string): Bucket {
  return buckets(ctx, f).find((b) => b.currency === currency) ?? { currency, txn: 0, base: 0 };
}

/**
 * LKR carrying value to release when `txn` units leave a bucket: the whole
 * carrying value when the bucket is emptied, otherwise pro rata (average rate).
 * Returned with the sign of the bucket.
 */
export function relieve(b: Bucket, txn: number): number {
  if (b.txn === 0) return 0;
  if (Math.abs(txn) >= Math.abs(b.txn)) return b.base;
  return mulDiv(b.base, Math.abs(txn), Math.abs(b.txn));
}

export interface LedgerCheck {
  ok: boolean;
  total: number;
  unbalancedEntries: string[];
  lkrMismatches: number;
}

/** Trial balance must be zero overall and for every single entry. */
export function verifyLedger(ctx: Ctx): LedgerCheck {
  const total = ctx.db.scalar<number>('SELECT COALESCE(SUM(base_minor), 0) FROM journal_lines WHERE property_id = ?', [ctx.propertyId], 0);
  const bad = ctx.db
    .all<{ entry_id: string }>(
      'SELECT entry_id FROM journal_lines WHERE property_id = ? GROUP BY entry_id HAVING SUM(base_minor) <> 0 OR COUNT(*) < 2',
      [ctx.propertyId],
    )
    .map((r) => r.entry_id);
  const orphan = ctx.db
    .all<{ id: string }>(
      'SELECT e.id FROM journal_entries e WHERE e.property_id = ? AND NOT EXISTS (SELECT 1 FROM journal_lines l WHERE l.entry_id = e.id)',
      [ctx.propertyId],
    )
    .map((r) => r.id);
  const lkrMismatches = ctx.db.scalar<number>(
    "SELECT COUNT(*) FROM journal_lines WHERE property_id = ? AND currency = 'LKR' AND txn_minor <> base_minor",
    [ctx.propertyId],
    0,
  );
  const unbalancedEntries = [...bad, ...orphan];
  return { ok: total === 0 && unbalancedEntries.length === 0 && lkrMismatches === 0, total, unbalancedEntries, lkrMismatches };
}
