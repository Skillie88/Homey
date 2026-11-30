import { type PayMethod, acct, moneyAccount, platformReceivableKey } from '../accounts';
import { type Ctx, DomainError, audit } from '../db';
import { type LineInput, bucket, buckets, cr, dr, post, relieve } from '../ledger';
import { BASE_CURRENCY, RATE_ONE, assertMinor, toBase } from '../money';
import { type Tender, moneyOutBase } from './payments';
import { type BasketLine, correctionTenders } from './sales';
import { getRate, requireRate, setRate } from './setup';
import { fxLines } from './settle';

export interface MoneyBalance {
  accountId: string;
  key: string;
  name: string | null;
  currency: string;
  /** Balance in the account's own currency. */
  amount: number;
  /** LKR carrying value. */
  base: number;
}

/** Balance of every money account (cash drawers per currency, bank, card clearing). */
export function moneyBalances(ctx: Ctx, asOf?: string): MoneyBalance[] {
  const accounts = ctx.db.all<{ id: string; key: string; name: string | null; currency: string | null }>(
    'SELECT id, key, name, currency FROM accounts WHERE property_id = ? AND is_money = 1 AND archived = 0 ORDER BY code',
    [ctx.propertyId],
  );
  return accounts.map((a) => {
    const currency = a.currency ?? BASE_CURRENCY;
    const b = buckets(ctx, { account: a.id, asOf }).find((x) => x.currency === currency) ?? { txn: 0, base: 0 };
    return { accountId: a.id, key: a.key, name: a.name, currency, amount: b.txn, base: b.base };
  });
}

function accountCurrency(ctx: Ctx, accountId: string): string {
  const a = ctx.db.get<{ currency: string | null; is_money: number }>('SELECT currency, is_money FROM accounts WHERE id = ?', [accountId]);
  if (!a || !a.is_money) throw new DomainError('not_money_account');
  return a.currency ?? BASE_CURRENCY;
}

export interface TransferInput {
  fromAccountId: string;
  toAccountId: string;
  /** Amount leaving, in the currency of the source account. */
  amountMinor: number;
  /** Amount arriving, in the currency of the destination (defaults to the same amount for same-currency moves). */
  receivedMinor?: number;
  date?: string;
  memo?: string;
}

/**
 * Bank deposit or exchange between drawers. Not income and not a cost.
 * Changing USD cash into LKR realises the difference between the drawer's average rate and the rate obtained.
 */
export function transferMoney(ctx: Ctx, input: TransferInput): string {
  assertMinor(input.amountMinor, 'amount');
  if (!(input.amountMinor > 0)) throw new DomainError('invalid_amount');
  if (input.fromAccountId === input.toAccountId) throw new DomainError('same_account');
  return ctx.db.tx(() => {
    const date = input.date ?? ctx.today();
    const fromCur = accountCurrency(ctx, input.fromAccountId);
    const toCur = accountCurrency(ctx, input.toAccountId);
    const received = input.receivedMinor ?? (fromCur === toCur ? input.amountMinor : 0);
    assertMinor(received, 'received amount');
    if (!(received > 0)) throw new DomainError('invalid_amount');

    let outBase: number;
    let inBase: number;
    if (fromCur === BASE_CURRENCY && toCur === BASE_CURRENCY) {
      outBase = inBase = input.amountMinor;
    } else if (toCur === BASE_CURRENCY) {
      inBase = received;
      outBase = moneyOutBase(ctx, input.fromAccountId, fromCur, input.amountMinor, Math.round((received * 1_000_000) / input.amountMinor));
    } else if (fromCur === BASE_CURRENCY) {
      outBase = inBase = input.amountMinor;
    } else {
      const rate = requireRate(ctx, fromCur, null, date);
      outBase = moneyOutBase(ctx, input.fromAccountId, fromCur, input.amountMinor, rate);
      inBase = fromCur === toCur ? outBase : toBase(received, toCur, requireRate(ctx, toCur, null, date));
    }
    const entryId = post(ctx, {
      date,
      eventType: 'transfer',
      memo: input.memo ?? null,
      lines: [
        dr(input.toAccountId, received, { currency: toCur, base: inBase, cash: 'transfer' }),
        cr(input.fromAccountId, input.amountMinor, { currency: fromCur, base: outBase, cash: 'transfer' }),
        ...fxLines(ctx, inBase - outBase),
      ],
    });
    audit(ctx, 'transfer', 'journal_entry', entryId, input);
    return entryId;
  });
}

/** Card processor pays out: Dr bank + Dr bank & card fees / Cr card clearing. */
export function settleCard(ctx: Ctx, input: { grossMinor: number; feeMinor?: number; date?: string }): string {
  const fee = input.feeMinor ?? 0;
  assertMinor(input.grossMinor, 'amount');
  assertMinor(fee, 'fee');
  if (!(input.grossMinor > 0) || fee < 0 || fee > input.grossMinor) throw new DomainError('invalid_amount');
  return ctx.db.tx(() => {
    const date = input.date ?? ctx.today();
    const lines: LineInput[] = [dr(acct(ctx, 'bank'), input.grossMinor - fee, { cash: 'card_settlement' })];
    if (fee > 0) lines.push(dr(acct(ctx, 'exp_bank_fees'), fee));
    lines.push(cr(acct(ctx, 'card_clearing'), input.grossMinor, { cash: 'card_settlement' }));
    const entryId = post(ctx, { date, eventType: 'card_settlement', lines });
    audit(ctx, 'card_settlement', 'journal_entry', entryId, input);
    return entryId;
  });
}

/**
 * A cash drawer may not go below zero silently: when `amountMinor` leaving `accountId` is more than
 * the drawer holds, this says what it holds, so the screen can ask first. Null for the bank and card
 * clearing (an overdraft or a missing starting balance is not a counting slip) and when there is enough.
 */
export function drawerShortfall(ctx: Ctx, accountId: string, amountMinor: number, asOf?: string): { currency: string; balanceMinor: number } | null {
  const a = ctx.db.get<{ key: string; currency: string | null }>('SELECT key, currency FROM accounts WHERE id = ?', [accountId]);
  if (!a || !a.key.startsWith('cash_')) return null;
  const currency = a.currency ?? BASE_CURRENCY;
  const balance = bucket(ctx, { account: accountId, asOf }, currency).txn;
  return amountMinor > balance ? { currency, balanceMinor: balance } : null;
}

/**
 * What undoing money already received takes back out of each cash drawer, in the drawer's currency,
 * before it is done, so the screen can ask `drawerShortfall` for each (the bank and card are left out:
 * they are never asked about). Every path that hands money back goes through here or asks with its own
 * amount (a refund, a payout, an expense):
 *   `{ sale }`              cancelling a walk-in sale (`cancelSale`): everything it was paid with goes back;
 *   `{ sale, lines, tenders }` changing it (`correctSale`): what it was paid with, less what the sale as it
 *                           should be is paid with (left out: `correctionTenders`, as `correctSale` does);
 *   `{ payment }`           taking a payment off a bill (`voidPayment`): the whole payment entry;
 *   `{ line }`              taking a charge off a bill (`voidFolioLine`), e.g. a ride whose commission came in cash.
 */
export function moneyOutOnUndo(
  ctx: Ctx,
  what: { sale: string; lines?: BasketLine[]; tenders?: Tender[] } | { payment: string } | { line: string },
): Array<{ accountId: string; currency: string; amountMinor: number }> {
  let entries: string[];
  const back = new Map<string, number>();
  if ('sale' in what) {
    entries = [what.sale];
    if (what.lines) {
      const tenders = what.tenders ?? correctionTenders(ctx, what.sale, what.lines);
      for (const x of tenders) {
        const id = moneyAccount(ctx, x.method, x.currency);
        back.set(id, (back.get(id) ?? 0) + x.amountMinor);
      }
    }
  } else if ('payment' in what) {
    entries = ctx.db.all<{ entry_id: string }>('SELECT entry_id FROM payments WHERE id = ?', [what.payment]).map((r) => r.entry_id);
  } else {
    entries = ctx.db
      .all<{ id: string }>(
        `SELECT e.id FROM journal_entries e WHERE e.source_table = 'folio_lines' AND e.source_id = ? AND e.reverses_entry_id IS NULL
            AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.reverses_entry_id = e.id)`,
        [what.line],
      )
      .map((r) => r.id);
  }
  if (entries.length === 0) return [];
  const rows = ctx.db.all<{ account_id: string; currency: string; txn: number }>(
    `SELECT l.account_id, l.currency, SUM(l.txn_minor) AS txn FROM journal_lines l JOIN accounts a ON a.id = l.account_id
      WHERE l.entry_id IN (${entries.map(() => '?').join(', ')}) AND a.key LIKE 'cash\\_%' ESCAPE '\\'
      GROUP BY l.account_id, l.currency`,
    entries,
  );
  return rows
    .map((r) => ({ accountId: r.account_id, currency: r.currency, amountMinor: r.txn - (back.get(r.account_id) ?? 0) }))
    .filter((r) => r.amountMinor > 0);
}

/** A count difference worth at least this many LKR minor units is asked about: a whole 5,000 note is never loose change. */
export const COUNT_ASK_NOTE = 500_000;
/** Below this (LKR 1,000) a difference is loose change, however small the drawer. */
export const COUNT_ASK_FLOOR = 100_000;

/**
 * What a count would book, before it is saved. `ask`: the difference is so large that it is more
 * likely a typing slip or a missing starting cash than a miscount, so the screen asks once:
 * at least a 5,000 note, or more than a tenth of what the books expect (from LKR 1,000; a first
 * count of a drawer the books think is empty always asks).
 */
export function previewCount(ctx: Ctx, input: { accountId: string; countedMinor: number; date?: string }): { expectedMinor: number; diffMinor: number; ask: boolean } {
  assertMinor(input.countedMinor, 'counted amount');
  const currency = accountCurrency(ctx, input.accountId);
  const expected = bucket(ctx, { account: input.accountId }, currency).txn;
  const diff = input.countedMinor - expected;
  if (diff === 0) return { expectedMinor: expected, diffMinor: 0, ask: false };
  const rate = currency === BASE_CURRENCY ? RATE_ONE : getRate(ctx, currency, input.date ?? ctx.today());
  // Without a rate the value in rupees is unknown: the share of the drawer decides alone.
  const baseDiff = rate ? toBase(Math.abs(diff), currency, rate) : null;
  const share = Math.abs(diff) * 10 > Math.abs(expected) && (baseDiff === null || baseDiff >= COUNT_ASK_FLOOR);
  return { expectedMinor: expected, diffMinor: diff, ask: (baseDiff !== null && baseDiff >= COUNT_ASK_NOTE) || share };
}

/** Count a drawer. A difference goes to Cash over/short and is visible, never silently absorbed. */
export function countCash(ctx: Ctx, input: { accountId: string; countedMinor: number; date?: string }): { expectedMinor: number; diffMinor: number } {
  assertMinor(input.countedMinor, 'counted amount');
  if (input.countedMinor < 0) throw new DomainError('invalid_amount');
  return ctx.db.tx(() => {
    const date = input.date ?? ctx.today();
    const currency = accountCurrency(ctx, input.accountId);
    const book = bucket(ctx, { account: input.accountId }, currency);
    const diff = input.countedMinor - book.txn;
    let entryId: string | null = null;
    if (diff !== 0) {
      const rate = requireRate(ctx, currency, null, date);
      const base =
        currency === BASE_CURRENCY ? Math.abs(diff) : diff < 0 ? Math.abs(relieve(book, -diff)) : toBase(diff, currency, rate);
      const short = acct(ctx, 'exp_cash_short');
      if (base > 0) {
        entryId = post(ctx, {
          date,
          eventType: 'cash_count',
          lines:
            diff < 0
              ? [dr(short, base), cr(input.accountId, -diff, { currency, base, cash: 'cash_count' })]
              : [dr(input.accountId, diff, { currency, base, cash: 'cash_count' }), cr(short, base)],
        });
      }
    }
    ctx.db.insert('cash_counts', {
      id: ctx.newId(),
      property_id: ctx.propertyId,
      account_id: input.accountId,
      count_date: date,
      expected_minor: book.txn,
      counted_minor: input.countedMinor,
      entry_id: entryId,
      user_id: ctx.userId,
      created_at: ctx.now(),
    });
    audit(ctx, 'cash_count', 'account', input.accountId, { expected: book.txn, counted: input.countedMinor });
    return { expectedMinor: book.txn, diffMinor: diff };
  });
}

export interface OwnerMoneyInput {
  amountMinor: number;
  currency?: string;
  method?: PayMethod;
  rateE6?: number;
  date?: string;
  memo?: string;
}

/** Event 11: the owner takes money. Dr owner drawings / Cr cash. Not an expense. */
export function ownerDrawing(ctx: Ctx, input: OwnerMoneyInput): string {
  assertMinor(input.amountMinor, 'amount');
  if (!(input.amountMinor > 0)) throw new DomainError('invalid_amount');
  return ctx.db.tx(() => {
    const date = input.date ?? ctx.today();
    const currency = input.currency ?? BASE_CURRENCY;
    const account = moneyAccount(ctx, input.method ?? 'cash', currency);
    const rate = requireRate(ctx, currency, input.rateE6, date);
    const out = moneyOutBase(ctx, account, currency, input.amountMinor, rate);
    const entryId = post(ctx, {
      date,
      eventType: 'owner_drawing',
      memo: input.memo ?? null,
      lines: [dr(acct(ctx, 'owner_drawings'), out), cr(account, input.amountMinor, { currency, base: out, cash: 'owner_drawing' })],
    });
    audit(ctx, 'owner_drawing', 'journal_entry', entryId, input);
    return entryId;
  });
}

/** The owner puts money into the business. Dr cash / Cr owner capital. Not income. */
export function ownerContribution(ctx: Ctx, input: OwnerMoneyInput): string {
  assertMinor(input.amountMinor, 'amount');
  if (!(input.amountMinor > 0)) throw new DomainError('invalid_amount');
  return ctx.db.tx(() => {
    const date = input.date ?? ctx.today();
    const currency = input.currency ?? BASE_CURRENCY;
    const account = moneyAccount(ctx, input.method ?? 'cash', currency);
    const rate = requireRate(ctx, currency, input.rateE6, date);
    if (input.rateE6 && currency !== BASE_CURRENCY) setRate(ctx, currency, input.rateE6, date);
    const base = toBase(input.amountMinor, currency, rate);
    const entryId = post(ctx, {
      date,
      eventType: 'owner_contribution',
      memo: input.memo ?? null,
      lines: [dr(account, input.amountMinor, { currency, base, cash: 'owner_capital' }), cr(acct(ctx, 'owner_capital'), base)],
    });
    audit(ctx, 'owner_contribution', 'journal_entry', entryId, input);
    return entryId;
  });
}

// ------------------------------------------------------------- platforms

export interface PlatformOpenItem {
  bookingId: string;
  guestName: string;
  bookingRef: string | null;
  checkIn: string;
  checkOut: string;
  expectedPayoutDate: string | null;
  currency: string;
  /** Net amount the platform still owes for this booking (room revenue − commission − payouts). */
  open: number;
  base: number;
}

/** What a platform still owes, per booking and currency. */
export function platformOpenItems(ctx: Ctx, channelId: string, asOf?: string): PlatformOpenItem[] {
  const account = acct(ctx, platformReceivableKey(channelId));
  return ctx.db
    .all<PlatformOpenItem>(
      `SELECT l.booking_id AS bookingId, g.name AS guestName, b.booking_ref AS bookingRef, b.check_in AS checkIn, b.check_out AS checkOut,
              b.expected_payout_date AS expectedPayoutDate, l.currency AS currency, SUM(l.txn_minor) AS open, SUM(l.base_minor) AS base
         FROM journal_lines l JOIN bookings b ON b.id = l.booking_id JOIN guests g ON g.id = b.guest_id
        WHERE l.account_id = ? ${asOf ? 'AND l.entry_date <= ?' : ''}
        GROUP BY l.booking_id, l.currency HAVING SUM(l.txn_minor) <> 0 OR SUM(l.base_minor) <> 0
        ORDER BY b.check_out`,
      asOf ? [account, asOf] : [account],
    )
    .filter((i) => i.open !== 0 || i.base !== 0);
}

export interface PayoutInput {
  channelId: string;
  date?: string;
  /** LKR that actually arrived in the bank (or drawer). */
  receivedMinor: number;
  /** LKR kept by the bank / platform as a transfer fee, if known. */
  feeMinor?: number;
  method?: PayMethod;
  /** Bookings covered by this payout; amount defaults to everything open for the booking. */
  items: Array<{ bookingId: string; currency: string; amountMinor?: number }>;
  memo?: string;
}

/**
 * Event 6: platform payout. Dr bank / Cr platform receivable for each booking covered.
 * The receivable is cleared in its own currency; the difference between its LKR carrying value
 * and the LKR received is FX gain or loss.
 */
export function recordPayout(ctx: Ctx, input: PayoutInput): string {
  assertMinor(input.receivedMinor, 'amount');
  const fee = input.feeMinor ?? 0;
  assertMinor(fee, 'fee');
  if (!(input.receivedMinor > 0) || fee < 0) throw new DomainError('invalid_amount');
  if (input.items.length === 0) throw new DomainError('nothing_selected');
  return ctx.db.tx(() => {
    const date = input.date ?? ctx.today();
    const receivable = acct(ctx, platformReceivableKey(input.channelId));
    const money = moneyAccount(ctx, input.method ?? 'bank', BASE_CURRENCY);
    const lines: LineInput[] = [dr(money, input.receivedMinor, { cash: 'platform_payout', channelId: input.channelId })];
    if (fee > 0) lines.push(dr(acct(ctx, 'exp_bank_fees'), fee, { channelId: input.channelId }));
    let released = 0;
    for (const item of input.items) {
      const open = bucket(ctx, { account: receivable, bookingId: item.bookingId }, item.currency);
      const amount = item.amountMinor ?? open.txn;
      if (!(amount > 0) || amount > open.txn) throw new DomainError('exceeds_balance', 'Payout is larger than what the platform owes for this booking');
      const base = relieve(open, amount);
      released += base;
      lines.push(cr(receivable, amount, { currency: item.currency, base, bookingId: item.bookingId, channelId: input.channelId }));
    }
    lines.push(...fxLines(ctx, input.receivedMinor + fee - released, { channelId: input.channelId }));
    const entryId = post(ctx, { date, eventType: 'platform_payout', memo: input.memo ?? null, sourceTable: 'channels', sourceId: input.channelId, lines });
    ctx.db.insert('payments', {
      id: ctx.newId(),
      property_id: ctx.propertyId,
      booking_id: null,
      kind: 'payout',
      pay_date: date,
      method: input.method ?? 'bank',
      account_id: money,
      amount_minor: input.receivedMinor,
      currency: BASE_CURRENCY,
      fx_rate_e6: 1_000_000,
      base_minor: input.receivedMinor,
      entry_id: entryId,
      ref_table: 'channels',
      ref_id: input.channelId,
      user_id: ctx.userId,
      created_at: ctx.now(),
    });
    audit(ctx, 'platform_payout', 'channel', input.channelId, input);
    return entryId;
  });
}

/** Commission the property still owes a pay-at-property platform, per currency. */
export function commissionOwed(ctx: Ctx, channelId: string): Array<{ currency: string; amount: number; base: number }> {
  return buckets(ctx, { account: acct(ctx, 'commission_payable'), channelId })
    .filter((b) => b.txn < 0)
    .map((b) => ({ currency: b.currency, amount: -b.txn, base: -b.base }));
}

/**
 * Event 5: pay the platform's monthly commission invoice. Dr commission payable / Cr bank.
 * `amountMinor` is in the invoice currency; `paidMinor` is the LKR that left the account.
 */
export function payCommission(ctx: Ctx, input: { channelId: string; currency: string; amountMinor: number; paidMinor: number; method?: PayMethod; date?: string }): string {
  assertMinor(input.amountMinor, 'amount');
  assertMinor(input.paidMinor, 'paid amount');
  if (!(input.amountMinor > 0) || !(input.paidMinor > 0)) throw new DomainError('invalid_amount');
  return ctx.db.tx(() => {
    const date = input.date ?? ctx.today();
    const payable = acct(ctx, 'commission_payable');
    const owed = bucket(ctx, { account: payable, channelId: input.channelId }, input.currency);
    if (input.amountMinor > -owed.txn) throw new DomainError('exceeds_balance', 'Amount is larger than the commission owed');
    const released = Math.abs(relieve(owed, input.amountMinor));
    const money = moneyAccount(ctx, input.method ?? 'bank', BASE_CURRENCY);
    const entryId = post(ctx, {
      date,
      eventType: 'commission_payment',
      sourceTable: 'channels',
      sourceId: input.channelId,
      lines: [
        dr(payable, input.amountMinor, { currency: input.currency, base: released, channelId: input.channelId }),
        cr(money, input.paidMinor, { cash: 'commission_payment', cashRef: acct(ctx, 'exp_commission'), channelId: input.channelId }),
        ...fxLines(ctx, released - input.paidMinor, { channelId: input.channelId }),
      ],
    });
    audit(ctx, 'commission_payment', 'channel', input.channelId, input);
    return entryId;
  });
}
