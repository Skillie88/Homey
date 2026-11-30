import { type PayMethod, acct, ensureAccount, moneyAccount } from '../accounts';
import { type Ctx, DomainError, type Row, audit, stamp } from '../db';
import { type MonthStr, addDays, daysInMonth, monthOf } from '../dates';
import { stableId } from '../ids';
import { bucket, cr, dr, post, relieve, reverse, reversalDate } from '../ledger';
import { BASE_CURRENCY, RATE_ONE, assertMinor, isCurrency, toBase } from '../money';
import { moneyOutBase } from './payments';
import { getProperty, requireRate, taxSetup } from './setup';
import { fxLines } from './settle';

export interface SupplierRow {
  id: string;
  name: string;
  phone: string | null;
}

export function addSupplier(ctx: Ctx, input: { name: string; phone?: string | null }): string {
  if (!input.name.trim()) throw new DomainError('name_required');
  const existing = ctx.db.get<{ id: string }>('SELECT id FROM suppliers WHERE property_id = ? AND LOWER(name) = ? AND archived = 0', [
    ctx.propertyId,
    input.name.trim().toLowerCase(),
  ]);
  if (existing) return existing.id;
  const id = ctx.newId();
  ctx.db.tx(() => {
    ctx.db.insert('suppliers', { id, property_id: ctx.propertyId, name: input.name.trim(), phone: input.phone ?? null, archived: 0, ...stamp(ctx) });
    audit(ctx, 'create', 'supplier', id, input);
  });
  return id;
}

export function listSuppliers(ctx: Ctx): SupplierRow[] {
  return ctx.db.all<SupplierRow>('SELECT id, name, phone FROM suppliers WHERE property_id = ? AND archived = 0 ORDER BY name', [ctx.propertyId]);
}

export type ExpenseStatus = 'draft' | 'posted' | 'void';

export interface ExpenseInput {
  date?: string;
  /** Expense account id (category). */
  accountId: string;
  amountMinor: number;
  currency?: string;
  rateE6?: number;
  supplierId?: string | null;
  memo?: string | null;
  photoUri?: string | null;
  /** Paid now with this method, or null = pay later (supplier payable). */
  paid: PayMethod | null;
  /**
   * Tax inside `amountMinor` that the owner takes off the tax owed ("tax to reclaim"). Only while the
   * tax on purchases is switched on; 0 or left out = the whole amount is the cost.
   */
  taxMinor?: number | null;
}

export interface ExpenseRow {
  id: string;
  expense_date: string;
  account_id: string;
  amount_minor: number;
  currency: string;
  fx_rate_e6: number;
  supplier_id: string | null;
  memo: string | null;
  photo_uri: string | null;
  status: ExpenseStatus;
  recurring_id: string | null;
  period: string | null;
  entry_id: string | null;
  created_at: string;
  /** Reclaimable tax inside amount_minor; null = none recorded. */
  tax_minor: number | null;
}

export interface ExpenseView extends ExpenseRow {
  account_key: string;
  account_name: string | null;
  supplier_name: string | null;
  /** Amount still unpaid in the expense currency. */
  open_minor: number;
}

/** Checks the tax part of a cost: whole minor units, not negative, less than the amount, and only while the tax on purchases is on. */
function checkTax(ctx: Ctx, taxMinor: number | null | undefined, amountMinor: number): number {
  const tax = taxMinor ?? 0;
  assertMinor(tax, 'tax');
  if (tax < 0) throw new DomainError('invalid_amount');
  if (tax === 0) return 0;
  if (tax >= amountMinor) throw new DomainError('tax_too_large');
  if (!taxSetup(ctx).inputTax) throw new DomainError('input_tax_off');
  return tax;
}

/**
 * The debit side of a cost: the cost without the reclaimable tax, and the tax to "tax to reclaim".
 * The tax is a claim in LKR, so that line is in LKR at the expense rate; the cost line is the rest.
 */
function costDebits(ctx: Ctx, e: { accountId: string; amountMinor: number; taxMinor: number; currency: string; rateE6: number; supplierId: string | null }, base: number) {
  const dims = { currency: e.currency, rateE6: e.rateE6, supplierId: e.supplierId };
  if (e.taxMinor === 0) return [dr(e.accountId, e.amountMinor, { ...dims, base })];
  const taxBase = toBase(e.taxMinor, e.currency, e.rateE6);
  return [dr(e.accountId, e.amountMinor - e.taxMinor, { ...dims, base: base - taxBase }), dr(ensureAccount(ctx, 'tax_reclaim'), taxBase, { supplierId: e.supplierId })];
}

function postExpense(
  ctx: Ctx,
  id: string,
  e: Required<Pick<ExpenseInput, 'accountId' | 'amountMinor' | 'paid'>> & { date: string; currency: string; rateE6: number; supplierId: string | null; memo: string | null; taxMinor: number },
): string {
  const account = ctx.db.get<{ type: string }>('SELECT type FROM accounts WHERE id = ?', [e.accountId]);
  if (!account || account.type !== 'expense') throw new DomainError('invalid_category');
  const base = toBase(e.amountMinor, e.currency, e.rateE6);
  const dims = { currency: e.currency, rateE6: e.rateE6, supplierId: e.supplierId };
  const debits = costDebits(ctx, e, base);
  if (e.paid === null) {
    return post(ctx, {
      date: e.date,
      eventType: 'expense',
      memo: e.memo,
      sourceTable: 'expenses',
      sourceId: id,
      lines: [...debits, cr(acct(ctx, 'supplier_payable'), e.amountMinor, { ...dims, base })],
    });
  }
  const money = moneyAccount(ctx, e.paid, e.currency);
  const out = moneyOutBase(ctx, money, e.currency, e.amountMinor, e.rateE6);
  const entryId = post(ctx, {
    date: e.date,
    eventType: 'expense',
    memo: e.memo,
    sourceTable: 'expenses',
    sourceId: id,
    lines: [
      ...debits,
      cr(money, e.amountMinor, { currency: e.currency, base: out, cash: 'expense_payment', cashRef: e.accountId, supplierId: e.supplierId }),
      ...fxLines(ctx, base - out),
    ],
  });
  ctx.db.insert('payments', {
    id: ctx.newId(),
    property_id: ctx.propertyId,
    booking_id: null,
    kind: 'expense',
    pay_date: e.date,
    method: e.paid,
    account_id: money,
    amount_minor: -e.amountMinor,
    currency: e.currency,
    fx_rate_e6: e.rateE6,
    base_minor: -out,
    entry_id: entryId,
    ref_table: 'expenses',
    ref_id: id,
    user_id: ctx.userId,
    created_at: ctx.now(),
  });
  return entryId;
}

function validate(input: ExpenseInput): void {
  assertMinor(input.amountMinor, 'amount');
  if (!(input.amountMinor > 0)) throw new DomainError('invalid_amount');
  if (input.currency && !isCurrency(input.currency)) throw new DomainError('invalid_currency');
  if (input.paid && input.paid !== 'cash' && (input.currency ?? BASE_CURRENCY) !== BASE_CURRENCY) throw new DomainError('card_bank_lkr_only');
}

/**
 * Event 9. The cost counts on the bill date. Paid now: Dr expense / Cr cash.
 * Pay later: Dr expense / Cr supplier payables, cleared by `payExpense`.
 * With tax on purchases: the tax inside the amount goes to Dr Tax to reclaim, the cost is the rest.
 */
export function recordExpense(ctx: Ctx, input: ExpenseInput): string {
  validate(input);
  const id = ctx.newId();
  ctx.db.tx(() => {
    const date = input.date ?? ctx.today();
    const currency = input.currency ?? BASE_CURRENCY;
    const rateE6 = requireRate(ctx, currency, input.rateE6, date);
    const taxMinor = checkTax(ctx, input.taxMinor, input.amountMinor);
    const entryId = postExpense(ctx, id, { ...input, date, currency, rateE6, supplierId: input.supplierId ?? null, memo: input.memo ?? null, taxMinor });
    ctx.db.insert('expenses', {
      id,
      property_id: ctx.propertyId,
      expense_date: date,
      account_id: input.accountId,
      amount_minor: input.amountMinor,
      currency,
      fx_rate_e6: rateE6,
      supplier_id: input.supplierId ?? null,
      memo: input.memo ?? null,
      photo_uri: input.photoUri ?? null,
      status: 'posted',
      recurring_id: null,
      period: null,
      entry_id: entryId,
      created_at: ctx.now(),
      tax_minor: input.taxMinor == null ? null : taxMinor,
      ...stamp(ctx),
    });
    audit(ctx, 'create', 'expense', id, { ...input, photoUri: undefined });
  });
  return id;
}

/** Open (unpaid) amount of one expense in its own currency, with its LKR carrying value. */
export function expenseOpen(ctx: Ctx, expenseId: string, currency: string): { txn: number; base: number } {
  const b = bucket(ctx, { account: acct(ctx, 'supplier_payable'), sourceId: expenseId }, currency);
  return { txn: -b.txn, base: -b.base };
}

/**
 * Event 9: pay a bill recorded earlier. Dr supplier payables / Cr cash. Shows as "paid" on the payment date.
 * A dollar or euro bill can be paid from its own drawer, or in rupees (`payCurrency` LKR, cash or bank):
 * the rupees are the bill at `rateE6` (else the rate of the payment day), and the difference with the
 * bill's carrying value is FX gain or loss, as for any foreign money paid out.
 */
export function payExpense(ctx: Ctx, expenseId: string, input: { method: PayMethod; amountMinor?: number; date?: string; rateE6?: number; payCurrency?: string }): string {
  return ctx.db.tx(() => {
    const e = ctx.db.get<ExpenseRow>('SELECT * FROM expenses WHERE id = ?', [expenseId]);
    if (!e) throw new DomainError('expense_not_found');
    if (e.status !== 'posted') throw new DomainError('invalid_status');
    const open = expenseOpen(ctx, expenseId, e.currency);
    const amount = input.amountMinor ?? open.txn;
    assertMinor(amount, 'amount');
    if (!(amount > 0) || amount > open.txn) throw new DomainError('exceeds_balance', 'Amount is larger than what is owed');
    const payCurrency = input.payCurrency ?? e.currency;
    if (payCurrency !== e.currency && payCurrency !== BASE_CURRENCY) throw new DomainError('invalid_currency');
    if (input.method !== 'cash' && payCurrency !== BASE_CURRENCY) throw new DomainError('card_bank_lkr_only');
    const date = input.date ?? ctx.today();
    const rateE6 = requireRate(ctx, e.currency, input.rateE6, date);
    const released = Math.abs(relieve({ currency: e.currency, txn: open.txn, base: open.base }, amount));
    const money = moneyAccount(ctx, input.method, payCurrency);
    // Paid in its own currency: that money leaves at its carrying value. In rupees: the bill at the rate.
    const paid = payCurrency === e.currency ? amount : toBase(amount, e.currency, rateE6);
    const out = payCurrency === e.currency ? moneyOutBase(ctx, money, e.currency, amount, rateE6) : paid;
    const entryId = post(ctx, {
      date,
      eventType: 'expense_payment',
      sourceTable: 'expenses',
      sourceId: expenseId,
      lines: [
        dr(acct(ctx, 'supplier_payable'), amount, { currency: e.currency, base: released, supplierId: e.supplier_id }),
        cr(money, paid, { currency: payCurrency, base: out, cash: 'supplier_payment', cashRef: e.account_id, supplierId: e.supplier_id }),
        ...fxLines(ctx, released - out),
      ],
    });
    ctx.db.insert('payments', {
      id: ctx.newId(),
      property_id: ctx.propertyId,
      booking_id: null,
      kind: 'expense',
      pay_date: date,
      method: input.method,
      account_id: money,
      amount_minor: -paid,
      currency: payCurrency,
      fx_rate_e6: payCurrency === BASE_CURRENCY ? RATE_ONE : rateE6,
      base_minor: -out,
      entry_id: entryId,
      ref_table: 'expenses',
      ref_id: expenseId,
      user_id: ctx.userId,
      created_at: ctx.now(),
    });
    audit(ctx, 'pay', 'expense', expenseId, { amount, method: input.method, date, ...(payCurrency === e.currency ? {} : { payCurrency, paid, rateE6 }) });
    return entryId;
  });
}

/**
 * Correct the tax inside a recorded cost (the amount and what was paid stay as they are). Posts the
 * difference between the cost and "tax to reclaim" on the bill date (first open day if that month is
 * locked). Returns the entry id, or null when nothing changes.
 */
export function changeExpenseTax(ctx: Ctx, expenseId: string, taxMinor: number): string | null {
  return ctx.db.tx(() => {
    const e = ctx.db.get<ExpenseRow>('SELECT * FROM expenses WHERE id = ?', [expenseId]);
    if (!e) throw new DomainError('expense_not_found');
    if (e.status !== 'posted') throw new DomainError('invalid_status');
    const tax = checkTax(ctx, taxMinor, e.amount_minor);
    const old = e.tax_minor ?? 0;
    const diff = tax - old;
    if (diff === 0) return null;
    const diffBase = toBase(tax, e.currency, e.fx_rate_e6) - toBase(old, e.currency, e.fx_rate_e6);
    const dims = { currency: e.currency, rateE6: e.fx_rate_e6, supplierId: e.supplier_id };
    const reclaim = ensureAccount(ctx, 'tax_reclaim');
    const entryId = post(ctx, {
      date: reversalDate(ctx, e.expense_date),
      eventType: 'expense_tax_change',
      memo: e.memo,
      sourceTable: 'expenses',
      sourceId: expenseId,
      lines: diff > 0 ? [dr(reclaim, diffBase, { supplierId: e.supplier_id }), cr(e.account_id, diff, { ...dims, base: diffBase })] : [dr(e.account_id, diff, { ...dims, base: diffBase }), cr(reclaim, diffBase, { supplierId: e.supplier_id })],
    });
    ctx.db.update('expenses', expenseId, { tax_minor: tax, ...stamp(ctx) });
    audit(ctx, 'change_tax', 'expense', expenseId, { before: old, after: tax });
    return entryId;
  });
}

/** Void a posted expense (and its payments) with a reason. Reversing entries; the rows stay. */
export function voidExpense(ctx: Ctx, expenseId: string, reason: string): void {
  if (!reason.trim()) throw new DomainError('reason_required');
  ctx.db.tx(() => {
    const e = ctx.db.get<ExpenseRow>('SELECT * FROM expenses WHERE id = ?', [expenseId]);
    if (!e) throw new DomainError('expense_not_found');
    if (e.status === 'void') throw new DomainError('already_void');
    let lastReversal: string | null = null;
    if (e.status === 'posted') {
      const entries = ctx.db.all<{ id: string }>(
        `SELECT e.id FROM journal_entries e WHERE e.source_table = 'expenses' AND e.source_id = ? AND e.reverses_entry_id IS NULL
            AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.reverses_entry_id = e.id) ORDER BY e.created_at DESC`,
        [expenseId],
      );
      for (const en of entries) lastReversal = reverse(ctx, en.id, { memo: reason });
    }
    ctx.db.insert('voids', {
      id: ctx.newId(),
      property_id: ctx.propertyId,
      target_table: 'expenses',
      target_id: expenseId,
      reason: reason.trim(),
      reversal_entry_id: lastReversal,
      user_id: ctx.userId,
      created_at: ctx.now(),
    });
    ctx.db.update('expenses', expenseId, { status: 'void', ...stamp(ctx) });
    audit(ctx, 'void', 'expense', expenseId, { reason });
  });
}

const EXPENSE_VIEW = `SELECT e.*, a.key AS account_key, a.name AS account_name, s.name AS supplier_name,
    COALESCE((SELECT -SUM(l.txn_minor) FROM journal_lines l JOIN journal_entries je ON je.id = l.entry_id
               WHERE je.source_table = 'expenses' AND je.source_id = e.id AND l.account_id = ?), 0) AS open_minor
  FROM expenses e JOIN accounts a ON a.id = e.account_id LEFT JOIN suppliers s ON s.id = e.supplier_id`;

export function listExpenses(ctx: Ctx, opts: { status?: ExpenseStatus; unpaidOnly?: boolean; from?: string; to?: string; limit?: number } = {}): ExpenseView[] {
  const where = ['e.property_id = ?'];
  const params: Array<string | number> = [acct(ctx, 'supplier_payable'), ctx.propertyId];
  if (opts.status) (where.push('e.status = ?'), params.push(opts.status));
  if (opts.from) (where.push('e.expense_date >= ?'), params.push(opts.from));
  if (opts.to) (where.push('e.expense_date <= ?'), params.push(opts.to));
  const rows = ctx.db.all<ExpenseView>(
    `${EXPENSE_VIEW} WHERE ${where.join(' AND ')} ORDER BY e.expense_date DESC, e.created_at DESC LIMIT ?`,
    [...params, opts.limit ?? 500],
  );
  return opts.unpaidOnly ? rows.filter((r) => r.status === 'posted' && r.open_minor > 0) : rows;
}

// ------------------------------------------------- recurring fixed costs

export interface RecurringRow {
  id: string;
  name: string;
  account_id: string;
  amount_minor: number;
  currency: string;
  day_of_month: number;
  active: number;
}

export function addRecurringExpense(ctx: Ctx, input: { name: string; accountId: string; amountMinor: number; currency?: string; dayOfMonth?: number }): string {
  if (!input.name.trim()) throw new DomainError('name_required');
  assertMinor(input.amountMinor, 'amount');
  const id = ctx.newId();
  ctx.db.tx(() => {
    ctx.db.insert('recurring_expenses', {
      id,
      property_id: ctx.propertyId,
      name: input.name.trim(),
      account_id: input.accountId,
      amount_minor: input.amountMinor,
      currency: input.currency ?? BASE_CURRENCY,
      day_of_month: Math.min(28, Math.max(1, input.dayOfMonth ?? 1)),
      active: 1,
      ...stamp(ctx),
    });
    audit(ctx, 'create', 'recurring_expense', id, input);
  });
  return id;
}

/**
 * Change a monthly cost. A draft of it that is still waiting to be confirmed follows the change
 * (amount, category, name, day within its month); a stopped cost takes its waiting drafts away.
 * Confirmed costs stay as they were.
 */
export function updateRecurringExpense(ctx: Ctx, id: string, patch: Partial<Pick<RecurringRow, 'name' | 'account_id' | 'amount_minor' | 'day_of_month' | 'active'>>): void {
  ctx.db.tx(() => {
    if (patch.day_of_month !== undefined) patch = { ...patch, day_of_month: Math.min(28, Math.max(1, patch.day_of_month)) };
    ctx.db.update('recurring_expenses', id, { ...patch, ...stamp(ctx) });
    audit(ctx, 'update', 'recurring_expense', id, patch);
    const waiting = ctx.db.all<{ id: string; period: string | null }>("SELECT id, period FROM expenses WHERE recurring_id = ? AND status = 'draft'", [id]);
    for (const d of waiting) {
      if (patch.active === 0) {
        ctx.db.update('expenses', d.id, { status: 'void', ...stamp(ctx) });
        audit(ctx, 'discard_draft', 'expense', d.id);
        continue;
      }
      const follow: Row = {};
      if (patch.amount_minor !== undefined) follow.amount_minor = patch.amount_minor;
      if (patch.account_id !== undefined) follow.account_id = patch.account_id;
      if (patch.name !== undefined) follow.memo = patch.name;
      if (patch.day_of_month !== undefined && d.period) follow.expense_date = `${d.period}-${String(Math.min(patch.day_of_month, daysInMonth(d.period as MonthStr))).padStart(2, '0')}`;
      if (Object.keys(follow).length > 0) ctx.db.update('expenses', d.id, { ...follow, ...stamp(ctx) });
    }
  });
}

export function listRecurringExpenses(ctx: Ctx): RecurringRow[] {
  return ctx.db.all<RecurringRow>('SELECT * FROM recurring_expenses WHERE property_id = ? AND active = 1 ORDER BY name', [ctx.propertyId]);
}

/**
 * Create this month's draft for every active fixed cost that does not have one yet.
 * Drafts post nothing; the owner confirms each one (amount editable) to turn it into a real expense.
 */
export function ensureRecurringDrafts(ctx: Ctx, month?: MonthStr): number {
  const m = month ?? monthOf(ctx.today());
  return ctx.db.tx(() => {
    let created = 0;
    for (const r of listRecurringExpenses(ctx)) {
      const id = stableId(r.id, 'draft', m);
      if (ctx.db.get('SELECT id FROM expenses WHERE id = ?', [id])) continue;
      const day = Math.min(r.day_of_month, daysInMonth(m));
      ctx.db.insert('expenses', {
        id,
        property_id: ctx.propertyId,
        expense_date: `${m}-${String(day).padStart(2, '0')}`,
        account_id: r.account_id,
        amount_minor: r.amount_minor,
        currency: r.currency,
        fx_rate_e6: 0,
        supplier_id: null,
        memo: r.name,
        photo_uri: null,
        status: 'draft',
        recurring_id: r.id,
        period: m,
        entry_id: null,
        created_at: ctx.now(),
        ...stamp(ctx),
      });
      created++;
    }
    return created;
  });
}

/**
 * The day a draft is booked on when confirmed: its own day, or the first open day (the day after the
 * closing date) when that day is closed, so the cost stays as near its own day, and month, as it can.
 */
export function draftDate(ctx: Ctx, expenseDate: string): string {
  const lock = getProperty(ctx).locked_through;
  return lock && expenseDate <= lock ? addDays(lock, 1) : expenseDate;
}

/** Turn a draft into a posted expense, optionally correcting amount or date (default: `draftDate`). */
export function confirmDraft(ctx: Ctx, expenseId: string, input: { amountMinor?: number; date?: string; paid: PayMethod | null; rateE6?: number; taxMinor?: number | null }): void {
  ctx.db.tx(() => {
    const e = ctx.db.get<ExpenseRow>('SELECT * FROM expenses WHERE id = ?', [expenseId]);
    if (!e) throw new DomainError('expense_not_found');
    if (e.status !== 'draft') throw new DomainError('invalid_status');
    const amountMinor = input.amountMinor ?? e.amount_minor;
    validate({ accountId: e.account_id, amountMinor, currency: e.currency, paid: input.paid });
    const date = input.date ?? draftDate(ctx, e.expense_date);
    const rateE6 = requireRate(ctx, e.currency, input.rateE6, date);
    const taxMinor = checkTax(ctx, input.taxMinor, amountMinor);
    const entryId = postExpense(ctx, expenseId, { accountId: e.account_id, amountMinor, paid: input.paid, date, currency: e.currency, rateE6, supplierId: e.supplier_id, memo: e.memo, taxMinor });
    const tax: Row = input.taxMinor == null ? {} : { tax_minor: taxMinor };
    ctx.db.update('expenses', expenseId, { status: 'posted', amount_minor: amountMinor, expense_date: date, fx_rate_e6: rateE6, entry_id: entryId, ...tax, ...stamp(ctx) });
    audit(ctx, 'confirm_draft', 'expense', expenseId, { amountMinor, date, paid: input.paid, ...(input.taxMinor == null ? {} : { taxMinor }) });
  });
}

/** Discard a draft (nothing was posted, so nothing to reverse). */
export function discardDraft(ctx: Ctx, expenseId: string): void {
  ctx.db.tx(() => {
    const e = ctx.db.get<ExpenseRow>('SELECT status FROM expenses WHERE id = ?', [expenseId]);
    if (!e || e.status !== 'draft') throw new DomainError('invalid_status');
    ctx.db.update('expenses', expenseId, { status: 'void', ...stamp(ctx) });
    audit(ctx, 'discard_draft', 'expense', expenseId);
  });
}
