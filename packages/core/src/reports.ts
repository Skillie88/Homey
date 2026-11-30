import { type AccountRow, type AccountType, acct, listAccounts } from './accounts';
import type { Ctx, SqlValue } from './db';
import { type MonthStr, addDays, addMonths, diffDays, minDate, monthEnd, monthOf, monthStart } from './dates';
import { type MoneyBalance, moneyBalances } from './events/cash';
import { HELD_CATEGORIES, PAID_CATEGORIES, RECEIVED_CATEGORIES } from './ledger';
import { mulDiv, toBase } from './money';
import { utilityAccounts, utilityShares } from './utilities';

/** Negate without producing -0. */
const neg = (n: number): number => (n === 0 ? 0 : -n);

const LIVE_LINE = "NOT EXISTS (SELECT 1 FROM voids v WHERE v.target_table = 'folio_lines' AND v.target_id = f.id)";
/**
 * The sale took nothing from stock, so its cost is the estimate. Decided per sale, not by the product's
 * link today: linking or unlinking stock later never counts a sold piece twice or not at all.
 */
const NO_STOCK_TAKEN = "NOT EXISTS (SELECT 1 FROM stock_movements m WHERE m.ref_table = 'folio_lines' AND m.ref_id = f.id AND m.reason = 'sale')";

// ------------------------------------------------------------ trial balance

export interface TrialBalanceRow {
  accountId: string;
  code: number;
  key: string;
  name: string | null;
  type: AccountType;
  debit: number;
  credit: number;
  /** Signed LKR balance (+ debit). */
  balance: number;
}

export interface TrialBalance {
  asOf: string | null;
  rows: TrialBalanceRow[];
  totalDebit: number;
  totalCredit: number;
  /** totalDebit − totalCredit; must be 0. */
  difference: number;
}

export function trialBalance(ctx: Ctx, asOf?: string): TrialBalance {
  const rows = ctx.db
    .all<{ accountId: string; code: number; key: string; name: string | null; type: AccountType; balance: number }>(
      `SELECT a.id AS accountId, a.code, a.key, a.name, a.type, COALESCE(SUM(l.base_minor), 0) AS balance
         FROM accounts a LEFT JOIN journal_lines l ON l.account_id = a.id ${asOf ? 'AND l.entry_date <= ?' : ''}
        WHERE a.property_id = ? GROUP BY a.id ORDER BY a.code`,
      asOf ? [asOf, ctx.propertyId] : [ctx.propertyId],
    )
    .filter((r) => r.balance !== 0)
    .map((r) => ({ ...r, debit: r.balance > 0 ? r.balance : 0, credit: r.balance < 0 ? -r.balance : 0 }));
  const totalDebit = rows.reduce((s, r) => s + r.debit, 0);
  const totalCredit = rows.reduce((s, r) => s + r.credit, 0);
  return { asOf: asOf ?? null, rows, totalDebit, totalCredit, difference: totalDebit - totalCredit };
}

// ----------------------------------------------------------- profit & loss

export interface PnlRow {
  accountId: string;
  code: number;
  key: string;
  name: string | null;
  behavior: 'fixed' | 'variable' | null;
  /** Positive = income for revenue rows, cost for expense rows. */
  amount: number;
}

export interface ProfitAndLoss {
  from: string;
  to: string;
  revenue: PnlRow[];
  expenses: PnlRow[];
  totalRevenue: number;
  totalExpenses: number;
  fixedCosts: number;
  variableCosts: number;
  otherCosts: number;
  net: number;
}

/** Accrual basis ("earned"): revenue and cost by the date they were earned / incurred. */
export function profitAndLoss(ctx: Ctx, from: string, to: string): ProfitAndLoss {
  const rows = ctx.db.all<{ accountId: string; code: number; key: string; name: string | null; type: AccountType; behavior: 'fixed' | 'variable' | null; total: number }>(
    `SELECT a.id AS accountId, a.code, a.key, a.name, a.type, a.cost_behavior AS behavior, SUM(l.base_minor) AS total
       FROM journal_lines l JOIN accounts a ON a.id = l.account_id
      WHERE l.property_id = ? AND l.entry_date BETWEEN ? AND ? AND a.type IN ('revenue', 'expense')
      GROUP BY a.id HAVING SUM(l.base_minor) <> 0 ORDER BY a.code`,
    [ctx.propertyId, from, to],
  );
  const revenue = rows.filter((r) => r.type === 'revenue').map(({ total, type: _t, ...r }) => ({ ...r, amount: neg(total) }));
  const expenses = rows.filter((r) => r.type === 'expense').map(({ total, type: _t, ...r }) => ({ ...r, amount: total }));
  const sum = (xs: PnlRow[], f: (r: PnlRow) => boolean = () => true) => xs.filter(f).reduce((s, r) => s + r.amount, 0);
  const totalRevenue = sum(revenue);
  const totalExpenses = sum(expenses);
  return {
    from,
    to,
    revenue,
    expenses,
    totalRevenue,
    totalExpenses,
    fixedCosts: sum(expenses, (r) => r.behavior === 'fixed'),
    variableCosts: sum(expenses, (r) => r.behavior === 'variable'),
    otherCosts: sum(expenses, (r) => r.behavior === null),
    net: totalRevenue - totalExpenses,
  };
}

// ------------------------------------------------------------- cash basis

export interface CashSummary {
  from: string;
  to: string;
  /** Money in from guests and platforms (deposits, payments, payouts) less refunds. */
  received: number;
  /** Money out for costs: expenses, bills, stock, commission invoices. */
  paid: number;
  /** Net movement of money that is not ours: tips, service charge, driver fares, taxes. */
  heldForOthers: number;
  /** Net owner money: put in minus taken out (opening balances included). */
  owner: number;
  byCategory: Record<string, number>;
  /** Paid amounts broken down by the cost category they settle. */
  paidByAccount: Array<{ accountId: string; amount: number }>;
}

/** Cash basis ("received / paid"): money that actually moved, by the date it moved. */
export function cashSummary(ctx: Ctx, from: string, to: string): CashSummary {
  const cats = ctx.db.all<{ cat: string; total: number }>(
    `SELECT l.cash_category AS cat, SUM(l.base_minor) AS total
       FROM journal_lines l JOIN accounts a ON a.id = l.account_id
      WHERE l.property_id = ? AND a.is_money = 1 AND l.cash_category IS NOT NULL AND l.entry_date BETWEEN ? AND ?
      GROUP BY l.cash_category`,
    [ctx.propertyId, from, to],
  );
  const byCategory: Record<string, number> = {};
  for (const c of cats) byCategory[c.cat] = c.total;
  const sum = (keys: string[]) => keys.reduce((s, k) => s + (byCategory[k] ?? 0), 0);
  const paidByAccount = ctx.db
    .all<{ accountId: string; amount: number }>(
      `SELECT l.cash_ref_account_id AS accountId, -SUM(l.base_minor) AS amount
         FROM journal_lines l JOIN accounts a ON a.id = l.account_id
        WHERE l.property_id = ? AND a.is_money = 1 AND l.cash_ref_account_id IS NOT NULL AND l.entry_date BETWEEN ? AND ?
          AND l.cash_category IN (${PAID_CATEGORIES.map(() => '?').join(', ')})
        GROUP BY l.cash_ref_account_id`,
      [ctx.propertyId, from, to, ...PAID_CATEGORIES],
    )
    .filter((r) => r.amount !== 0);
  return {
    from,
    to,
    received: sum(RECEIVED_CATEGORIES),
    paid: neg(sum(PAID_CATEGORIES)),
    heldForOthers: sum(HELD_CATEGORIES),
    owner: sum(['owner_capital', 'owner_drawing', 'opening']),
    byCategory,
    paidByAccount,
  };
}

// ------------------------------------------------------------------- tax

export interface TaxSummary {
  from: string;
  to: string;
  /** True while a tax is switched on, or when the period has tax figures (shown even after switching off). */
  show: boolean;
  /** Tax charged to guests on what they were charged in the period (by service date). */
  charged: number;
  /** Tax inside the costs of the period that is taken off ("tax to reclaim"), by bill date. */
  onPurchases: number;
  /** charged − onPurchases: positive = tax to pay, negative = tax to get back. */
  toPay: number;
}

/**
 * Tax figures for a stretch of days, on the same "earned" basis as profit: guest tax by the day it was
 * charged, purchase tax by the bill date. Payments of tax to the authority do not change them.
 */
export function taxSummary(ctx: Ctx, from: string, to: string): TaxSummary {
  const sum = (key: string, extra = '') =>
    ctx.db.scalar<number>(
      `SELECT COALESCE(SUM(l.base_minor), 0) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
        WHERE l.property_id = ? AND l.account_id = ? AND l.entry_date BETWEEN ? AND ? ${extra}`,
      [ctx.propertyId, acct(ctx, key), from, to],
      0,
    );
  // A tax payment clears both accounts; it is not tax charged or tax on purchases.
  const notPayment = "AND e.event_type NOT IN ('tax_payment', 'tax_payment_reversal')";
  const charged = neg(sum('taxes_payable', notPayment));
  const onPurchases = sum('tax_reclaim', notPayment);
  const enabled = ctx.db.scalar<number>('SELECT COUNT(*) FROM taxes WHERE property_id = ? AND enabled = 1', [ctx.propertyId], 0) > 0;
  return { from, to, show: enabled || charged !== 0 || onPurchases !== 0, charged, onPurchases, toPay: charged - onPurchases };
}

// ---------------------------------------------------------- balance sheet

export interface BalanceSheet {
  asOf: string;
  assets: TrialBalanceRow[];
  liabilities: TrialBalanceRow[];
  equity: TrialBalanceRow[];
  /** Profit since the start, not yet moved to owner capital. */
  retainedEarnings: number;
  totalAssets: number;
  totalLiabilities: number;
  totalEquity: number;
}

export function balanceSheet(ctx: Ctx, asOf: string): BalanceSheet {
  const tb = trialBalance(ctx, asOf);
  const of = (type: AccountType) => tb.rows.filter((r) => r.type === type);
  const pnl = neg(tb.rows.filter((r) => r.type === 'revenue' || r.type === 'expense')  .reduce((s, r) => s + r.balance, 0));
  const assets = of('asset');
  const liabilities = of('liability');
  const equity = of('equity');
  return {
    asOf,
    assets,
    liabilities,
    equity,
    retainedEarnings: pnl,
    totalAssets: assets.reduce((s, r) => s + r.balance, 0),
    totalLiabilities: neg(liabilities.reduce((s, r) => s + r.balance, 0)),
    totalEquity: neg(equity.reduce((s, r) => s + r.balance, 0)) + pnl,
  };
}

// --------------------------------------------------------- journal views

export interface JournalLineView {
  lineNo: number;
  accountId: string;
  code: number;
  key: string;
  name: string | null;
  base: number;
  currency: string;
  txn: number;
  rateE6: number;
}

export interface JournalEntryView {
  id: string;
  date: string;
  createdAt: string;
  eventType: string;
  memo: string | null;
  reversesEntryId: string | null;
  userId: string;
  lines: JournalLineView[];
}

export function journal(ctx: Ctx, opts: { from?: string; to?: string; limit?: number; offset?: number } = {}): JournalEntryView[] {
  const where = ['e.property_id = ?'];
  const params: SqlValue[] = [ctx.propertyId];
  if (opts.from) (where.push('e.entry_date >= ?'), params.push(opts.from));
  if (opts.to) (where.push('e.entry_date <= ?'), params.push(opts.to));
  const entries = ctx.db.all<Omit<JournalEntryView, 'lines'>>(
    `SELECT e.id, e.entry_date AS date, e.created_at AS createdAt, e.event_type AS eventType, e.memo, e.reverses_entry_id AS reversesEntryId, e.user_id AS userId
       FROM journal_entries e WHERE ${where.join(' AND ')} ORDER BY e.entry_date DESC, e.created_at DESC, e.id LIMIT ? OFFSET ?`,
    [...params, opts.limit ?? 200, opts.offset ?? 0],
  );
  return entries.map((e) => ({
    ...e,
    lines: ctx.db.all<JournalLineView>(
      `SELECT l.line_no AS lineNo, l.account_id AS accountId, a.code, a.key, a.name, l.base_minor AS base, l.currency, l.txn_minor AS txn, l.fx_rate_e6 AS rateE6
         FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE l.entry_id = ? ORDER BY l.line_no`,
      [e.id],
    ),
  }));
}

export interface LedgerLine {
  entryId: string;
  date: string;
  eventType: string;
  memo: string | null;
  base: number;
  currency: string;
  txn: number;
  running: number;
}

export function generalLedger(ctx: Ctx, accountId: string, from: string, to: string): { opening: number; lines: LedgerLine[]; closing: number } {
  const opening = ctx.db.scalar<number>('SELECT COALESCE(SUM(base_minor), 0) FROM journal_lines WHERE account_id = ? AND entry_date < ?', [accountId, from], 0);
  let running = opening;
  const lines = ctx.db
    .all<Omit<LedgerLine, 'running'>>(
      `SELECT l.entry_id AS entryId, l.entry_date AS date, e.event_type AS eventType, e.memo, l.base_minor AS base, l.currency, l.txn_minor AS txn
         FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
        WHERE l.account_id = ? AND l.entry_date BETWEEN ? AND ? ORDER BY l.entry_date, e.created_at, l.line_no`,
      [accountId, from, to],
    )
    .map((l) => ({ ...l, running: (running += l.base) }));
  return { opening, lines, closing: running };
}

// --------------------------------------------------------------- dashboard

export interface ExtraPerformance {
  extraItemId: string;
  key: string | null;
  name: string;
  icon: string;
  qtyMilli: number;
  revenue: number;
  /** Cost booked in the ledger (stock-linked items). */
  cost: number;
  /** Estimated cost for items without stock link (owner's estimate × quantity). */
  estimatedCost: number;
  margin: number;
}

export interface ChannelPerformance {
  channelId: string;
  key: string;
  name: string;
  kind: string;
  nights: number;
  revenue: number;
  commission: number;
  /** Revenue after commission. */
  net: number;
}

export interface MonthSummary {
  month: MonthStr;
  /** Accrual: revenue for services delivered in the month. */
  earned: number;
  /** Cash: money that arrived from guests and platforms in the month. */
  received: number;
  paid: number;
  fixedCosts: number;
  variableCosts: number;
  otherCosts: number;
  totalCosts: number;
  netProfit: number;
  roomNights: number;
  availableNights: number;
  /** Occupancy in basis points (6250 = 62.5 %). */
  occupancyBps: number;
  roomsRevenue: number;
  /** Paid above the bill by guests and walk-ins (its own income line, inside `earned`). */
  tips: number;
  /** Average rate per sold night. */
  adr: number;
  /** Rooms revenue per available room night. */
  revpar: number;
}

export interface Dashboard extends MonthSummary {
  /** Running month only: revenue already posted for the days after today (guests in house). */
  upcoming: number;
  previous: MonthSummary;
  lastYear: MonthSummary;
  /** Date balances are measured at: month end, or today for the current month. */
  asOf: string;
  /** What guests still owe on their bills (never negative: advances are shown separately). */
  outstandingGuests: number;
  /** Deposits for future stays and credits in guests' favour: money received but not yet earned. */
  advancesFromGuests: number;
  outstandingPlatforms: Array<{ channelId: string; name: string; amount: number }>;
  /** Bills recorded but not yet paid. */
  unpaidBills: number;
  /** Tips, service charge, driver fares and taxes sitting in the drawer that belong to someone else. */
  heldForOthers: number;
  extras: ExtraPerformance[];
  channels: ChannelPerformance[];
  breakEven: {
    /** Fixed costs this month, including fixed-cost drafts not confirmed yet. */
    fixedCosts: number;
    contributionPerNight: number;
    nightsNeeded: number | null;
    nightsSold: number;
  };
  cash: MoneyBalance[];
  /** Tax charged, tax on purchases and the difference for the same days as `earned`. */
  tax: TaxSummary;
}

function activeRooms(ctx: Ctx): number {
  return ctx.db.scalar<number>('SELECT COUNT(*) FROM rooms WHERE property_id = ? AND archived = 0', [ctx.propertyId], 0);
}

function roomNights(ctx: Ctx, from: string, to: string): number {
  return ctx.db.scalar<number>(
    `SELECT COUNT(*) FROM folio_lines f WHERE f.property_id = ? AND f.kind = 'night' AND f.service_date BETWEEN ? AND ? AND ${LIVE_LINE}`,
    [ctx.propertyId, from, to],
    0,
  );
}

/**
 * Figures for one month. `through` cuts the month off at a date (the dashboard passes today for the
 * running month, so nights that are booked but not yet slept do not count as earned).
 */
export function monthSummary(ctx: Ctx, month: MonthStr, opts: { through?: string } = {}): MonthSummary {
  const from = monthStart(month);
  const to = opts.through ? minDate(monthEnd(month), opts.through) : monthEnd(month);
  const days = to < from ? 0 : diffDays(from, to) + 1;
  const pnl = profitAndLoss(ctx, from, to);
  const cash = cashSummary(ctx, from, to);
  const nights = roomNights(ctx, from, to);
  const available = activeRooms(ctx) * days;
  const roomsRevenue = pnl.revenue.find((r) => r.accountId === acct(ctx, 'rev_rooms'))?.amount ?? 0;
  const tips = pnl.revenue.find((r) => r.accountId === acct(ctx, 'rev_tips'))?.amount ?? 0;
  return {
    month,
    earned: pnl.totalRevenue,
    received: cash.received,
    paid: cash.paid,
    fixedCosts: pnl.fixedCosts,
    variableCosts: pnl.variableCosts,
    otherCosts: pnl.otherCosts,
    totalCosts: pnl.totalExpenses,
    netProfit: pnl.net,
    roomNights: nights,
    availableNights: available,
    occupancyBps: available > 0 ? mulDiv(nights, 10_000, available) : 0,
    roomsRevenue,
    tips,
    adr: nights > 0 ? mulDiv(roomsRevenue, 1, nights) : 0,
    revpar: available > 0 ? mulDiv(roomsRevenue, 1, available) : 0,
  };
}

export function extrasPerformance(ctx: Ctx, from: string, to: string): ExtraPerformance[] {
  const money = ctx.db.all<{ id: string; type: AccountType; total: number }>(
    `SELECT l.extra_item_id AS id, a.type, SUM(l.base_minor) AS total
       FROM journal_lines l JOIN accounts a ON a.id = l.account_id
      WHERE l.property_id = ? AND l.extra_item_id IS NOT NULL AND a.type IN ('revenue', 'expense') AND l.entry_date BETWEEN ? AND ?
      GROUP BY l.extra_item_id, a.type`,
    [ctx.propertyId, from, to],
  );
  const qty = ctx.db.all<{ id: string; qty: number; unstocked: number }>(
    `SELECT f.extra_item_id AS id, SUM(f.qty_milli) AS qty, SUM(CASE WHEN ${NO_STOCK_TAKEN} THEN f.qty_milli ELSE 0 END) AS unstocked FROM folio_lines f
      WHERE f.property_id = ? AND f.extra_item_id IS NOT NULL AND f.service_date BETWEEN ? AND ? AND ${LIVE_LINE} GROUP BY f.extra_item_id`,
    [ctx.propertyId, from, to],
  );
  const items = ctx.db.all<{ id: string; key: string | null; name: string; icon: string; est_cost_minor: number }>(
    // A group ("Soft drinks") is never sold: its products are listed by their own name.
    'SELECT id, key, name, icon, est_cost_minor FROM extra_items WHERE property_id = ? AND COALESCE(is_group, 0) = 0',
    [ctx.propertyId],
  );
  const out: ExtraPerformance[] = [];
  for (const item of items) {
    const revenue = neg(money.find((m) => m.id === item.id && m.type === 'revenue')?.total ?? 0);
    const cost = money.find((m) => m.id === item.id && m.type === 'expense')?.total ?? 0;
    const sold = qty.find((q) => q.id === item.id);
    const qtyMilli = sold?.qty ?? 0;
    if (revenue === 0 && cost === 0 && qtyMilli === 0) continue;
    const estimatedCost = mulDiv(item.est_cost_minor, sold?.unstocked ?? 0, 1000);
    out.push({ extraItemId: item.id, key: item.key, name: item.name, icon: item.icon, qtyMilli, revenue, cost, estimatedCost, margin: revenue - cost - estimatedCost });
  }
  return out.sort((a, b) => b.revenue - a.revenue);
}

export function channelPerformance(ctx: Ctx, from: string, to: string): ChannelPerformance[] {
  const commissionAccount = acct(ctx, 'exp_commission');
  const rows = ctx.db.all<{ channelId: string; key: string; name: string; kind: string; revenue: number; commission: number }>(
    `SELECT c.id AS channelId, c.key, c.name, c.kind,
            -SUM(CASE WHEN a.type = 'revenue' THEN l.base_minor ELSE 0 END) AS revenue,
            SUM(CASE WHEN l.account_id = ? THEN l.base_minor ELSE 0 END) AS commission
       FROM journal_lines l JOIN accounts a ON a.id = l.account_id JOIN channels c ON c.id = l.channel_id
      WHERE l.property_id = ? AND l.entry_date BETWEEN ? AND ? GROUP BY c.id ORDER BY revenue DESC`,
    [commissionAccount, ctx.propertyId, from, to],
  );
  const nights = ctx.db.all<{ channelId: string; n: number }>(
    `SELECT b.channel_id AS channelId, COUNT(*) AS n FROM folio_lines f JOIN bookings b ON b.id = f.booking_id
      WHERE f.property_id = ? AND f.kind = 'night' AND f.service_date BETWEEN ? AND ? AND ${LIVE_LINE} GROUP BY b.channel_id`,
    [ctx.propertyId, from, to],
  );
  return rows
    .map((r) => ({ ...r, nights: nights.find((n) => n.channelId === r.channelId)?.n ?? 0, net: r.revenue - r.commission }))
    .filter((r) => r.revenue !== 0 || r.commission !== 0 || r.nights !== 0);
}

function liabilityBalance(ctx: Ctx, keys: string[], asOf: string): number {
  const ids = keys.map((k) => acct(ctx, k));
  return neg(
    ctx.db.scalar<number>(
      `SELECT COALESCE(SUM(base_minor), 0) FROM journal_lines WHERE account_id IN (${ids.map(() => '?').join(', ')}) AND entry_date <= ?`,
      [...ids, asOf],
      0,
    ),
  );
}

/** Fixed-cost drafts of the month that are not confirmed yet, valued in LKR. */
function pendingFixedDrafts(ctx: Ctx, month: MonthStr): number {
  const rows = ctx.db.all<{ amount_minor: number; currency: string; rate: number | null }>(
    `SELECT e.amount_minor, e.currency,
            (SELECT rate_e6 FROM fx_rates r WHERE r.property_id = e.property_id AND r.currency = e.currency ORDER BY r.rate_date DESC LIMIT 1) AS rate
       FROM expenses e JOIN accounts a ON a.id = e.account_id
      WHERE e.property_id = ? AND e.status = 'draft' AND e.period = ? AND a.cost_behavior = 'fixed'
        -- A draft stops counting once the same cost was recorded by hand for that month (no double count).
        AND NOT EXISTS (SELECT 1 FROM expenses p WHERE p.property_id = e.property_id AND p.account_id = e.account_id
                         AND p.status = 'posted' AND p.expense_date BETWEEN ? AND ?)`,
    [ctx.propertyId, month, monthStart(month), monthEnd(month)],
  );
  return rows.reduce((s, r) => s + (r.currency === 'LKR' ? r.amount_minor : r.rate ? toBase(r.amount_minor, r.currency, r.rate) : 0), 0);
}

/**
 * The one rule for which days of a month the figures count, on every screen, report and export:
 * the running month "so far", through today. Check-in posts every night of the stay, each dated its
 * own night, so the nights not slept yet are in the books ahead of time; they count from their own
 * day on, never earlier. A past month counts whole; a future month shows what is booked for it.
 * `to` is also the day balances (trial balance, balance sheet) are taken on.
 */
export function reportPeriod(ctx: Ctx, month: MonthStr): { from: string; to: string } {
  return { from: monthStart(month), to: monthOf(ctx.today()) === month ? ctx.today() : monthEnd(month) };
}

/**
 * What the accountant view and its files (journal CSV, trial balance CSV, Excel, monthly report)
 * show for one month, all through `reportPeriod`, so a file never says another profit than the screen.
 */
export function accountantFigures(ctx: Ctx, month: MonthStr, opts: { entries?: boolean } = {}) {
  const { from, to } = reportPeriod(ctx, month);
  return {
    from,
    to,
    trial: trialBalance(ctx, to),
    pnl: profitAndLoss(ctx, from, to),
    cash: cashSummary(ctx, from, to),
    tax: taxSummary(ctx, from, to),
    entries: opts.entries ? journal(ctx, { from, to, limit: 100_000 }) : [],
  };
}

/** The owner dashboard for one month, with the previous month and the same month last year. */
export function dashboard(ctx: Ctx, month?: MonthStr): Dashboard {
  const m = month ?? monthOf(ctx.today());
  const today = ctx.today();
  const from = monthStart(m);
  const running = monthOf(today) === m;
  // Running month: figures are "so far". Past months are complete; future months show what is booked.
  const { to } = reportPeriod(ctx, m);
  const asOf = to;
  const summary = monthSummary(ctx, m, { through: to });
  const upcoming = running && today < monthEnd(m) ? profitAndLoss(ctx, addDays(today, 1), monthEnd(m)).totalRevenue : 0;

  // Balances are "right now" for the running (or a future) month and "at month end" for past months.
  // For the running month that includes nights already posted for the rest of a stay, so a guest who
  // paid the whole stay up front does not show as negative money to come.
  const balanceAsOf = running || today < from ? '9999-12-31' : to;
  const perBooking = ctx.db.all<{ total: number }>(
    'SELECT SUM(base_minor) AS total FROM journal_lines WHERE account_id = ? AND entry_date <= ? GROUP BY booking_id',
    [acct(ctx, 'guest_receivable'), balanceAsOf],
  );
  const outstandingGuests = perBooking.reduce((sum, b) => sum + Math.max(b.total, 0), 0);
  const advancesFromGuests = perBooking.reduce((sum, b) => sum + Math.max(-b.total, 0), 0) + liabilityBalance(ctx, ['guest_deposits'], balanceAsOf);
  const outstandingPlatforms = ctx.db
    .all<{ channelId: string; name: string; amount: number }>(
      `SELECT a.channel_id AS channelId, c.name AS name, COALESCE(SUM(l.base_minor), 0) AS amount
         FROM accounts a JOIN channels c ON c.id = a.channel_id LEFT JOIN journal_lines l ON l.account_id = a.id AND l.entry_date <= ?
        WHERE a.property_id = ? AND a.channel_id IS NOT NULL GROUP BY a.id ORDER BY c.sort`,
      [balanceAsOf, ctx.propertyId],
    )
    .filter((p) => p.amount !== 0);

  // Break-even looks at the whole month's fixed costs, including bills dated later this month and unconfirmed drafts.
  const fixedForBreakEven = profitAndLoss(ctx, from, monthEnd(m)).fixedCosts + pendingFixedDrafts(ctx, m);
  let contributionPerNight = summary.roomNights > 0 ? mulDiv(summary.earned - summary.variableCosts, 1, summary.roomNights) : 0;
  if (contributionPerNight <= 0) {
    // No nights yet this month: use the last three months as the yardstick.
    const hFrom = monthStart(addMonths(m, -3));
    const hTo = monthEnd(addMonths(m, -1));
    const hist = profitAndLoss(ctx, hFrom, hTo);
    const hNights = roomNights(ctx, hFrom, hTo);
    contributionPerNight = hNights > 0 ? mulDiv(hist.totalRevenue - hist.variableCosts, 1, hNights) : 0;
  }
  const nightsNeeded = contributionPerNight > 0 ? Math.ceil(fixedForBreakEven / contributionPerNight) : null;

  return {
    ...summary,
    upcoming,
    previous: monthSummary(ctx, addMonths(m, -1)),
    lastYear: monthSummary(ctx, addMonths(m, -12)),
    asOf,
    outstandingGuests,
    advancesFromGuests,
    outstandingPlatforms,
    unpaidBills: liabilityBalance(ctx, ['supplier_payable'], balanceAsOf),
    heldForOthers: liabilityBalance(ctx, ['tips_payable', 'service_charge_payable', 'partner_payable', 'taxes_payable'], balanceAsOf),
    extras: extrasPerformance(ctx, from, to),
    channels: channelPerformance(ctx, from, to),
    breakEven: { fixedCosts: fixedForBreakEven, contributionPerNight, nightsNeeded, nightsSold: summary.roomNights },
    cash: moneyBalances(ctx),
    tax: taxSummary(ctx, from, to),
  };
}

// ------------------------------------------------------ profit per booking

export interface BookingProfit {
  bookingId: string;
  guestName: string;
  roomName: string;
  channelName: string;
  checkIn: string;
  checkOut: string;
  /** Nights of this booking that fall in the period. */
  nights: number;
  revenue: number;
  commission: number;
  /** Cost of extras booked in the ledger plus estimated cost of extras without stock link. */
  extrasCost: number;
  /** Electricity and water, divided over the stays by the rule in utilities.ts. */
  utilities: number;
  contribution: number;
  fixedShare: number;
  profit: number;
}

/**
 * Profit per booking for a month:
 * revenue − direct variable costs (commission, cost of extras, electricity and water) = contribution;
 * contribution − (month's other fixed costs ÷ nights sold × this booking's nights) = profit.
 */
export function bookingProfit(ctx: Ctx, month: MonthStr): BookingProfit[] {
  const { from, to } = reportPeriod(ctx, month);
  return stayProfit(ctx, from, to);
}

interface StayProfit extends BookingProfit {
  guestId: string;
  roomId: string;
}

/** The same sum for any stretch of days: one row per stay that earned or cost something in it. */
function stayProfit(ctx: Ctx, from: string, to: string): StayProfit[] {
  const commissionAccount = acct(ctx, 'exp_commission');
  const rows = ctx.db.all<{ bookingId: string; guestId: string; roomId: string; guestName: string; roomName: string; channelName: string; checkIn: string; checkOut: string; revenue: number; commission: number; direct: number }>(
    `SELECT b.id AS bookingId, b.guest_id AS guestId, b.room_id AS roomId, g.name AS guestName, r.name AS roomName, c.name AS channelName, b.check_in AS checkIn, b.check_out AS checkOut,
            -SUM(CASE WHEN a.type = 'revenue' THEN l.base_minor ELSE 0 END) AS revenue,
            SUM(CASE WHEN l.account_id = ? THEN l.base_minor ELSE 0 END) AS commission,
            SUM(CASE WHEN a.type = 'expense' AND a.cost_behavior = 'variable' AND l.account_id <> ? THEN l.base_minor ELSE 0 END) AS direct
       FROM journal_lines l JOIN accounts a ON a.id = l.account_id JOIN bookings b ON b.id = l.booking_id
       JOIN guests g ON g.id = b.guest_id JOIN rooms r ON r.id = b.room_id JOIN channels c ON c.id = b.channel_id
      WHERE l.property_id = ? AND l.entry_date BETWEEN ? AND ? GROUP BY b.id`,
    [commissionAccount, commissionAccount, ctx.propertyId, from, to],
  );
  const nights = ctx.db.all<{ bookingId: string; n: number }>(
    `SELECT f.booking_id AS bookingId, COUNT(*) AS n FROM folio_lines f
      WHERE f.property_id = ? AND f.kind = 'night' AND f.service_date BETWEEN ? AND ? AND ${LIVE_LINE} GROUP BY f.booking_id`,
    [ctx.propertyId, from, to],
  );
  const estimated = ctx.db.all<{ bookingId: string; est: number }>(
    `SELECT f.booking_id AS bookingId, SUM(x.est_cost_minor * f.qty_milli / 1000) AS est
       FROM folio_lines f JOIN extra_items x ON x.id = f.extra_item_id
      WHERE f.property_id = ? AND f.booking_id IS NOT NULL AND f.service_date BETWEEN ? AND ? AND ${LIVE_LINE} AND ${NO_STOCK_TAKEN}
      GROUP BY f.booking_id`,
    [ctx.propertyId, from, to],
  );
  const totalNights = nights.reduce((s, n) => s + n.n, 0);
  // Electricity and water have their own rule (utilities.ts), also when marked as a fixed cost.
  const utilityIds = utilityAccounts(ctx);
  const fixed = profitAndLoss(ctx, from, to).expenses.filter((e) => e.behavior === 'fixed' && !utilityIds.includes(e.accountId)).reduce((s, e) => s + e.amount, 0);
  const shares = utilityShares(ctx, from, to);
  return rows
    .map((r) => {
      const n = nights.find((x) => x.bookingId === r.bookingId)?.n ?? 0;
      const extrasCost = r.direct + Math.round(estimated.find((x) => x.bookingId === r.bookingId)?.est ?? 0);
      const share = shares.get(r.bookingId);
      const utilities = share ? share.electricity + share.water : 0;
      const contribution = r.revenue - r.commission - extrasCost - utilities;
      const fixedShare = totalNights > 0 ? mulDiv(fixed, n, totalNights) : 0;
      return { bookingId: r.bookingId, guestId: r.guestId, roomId: r.roomId, guestName: r.guestName, roomName: r.roomName, channelName: r.channelName, checkIn: r.checkIn, checkOut: r.checkOut, nights: n, revenue: r.revenue, commission: r.commission, extrasCost, utilities, contribution, fixedShare, profit: contribution - fixedShare };
    })
    .filter((r) => r.revenue !== 0 || r.commission !== 0 || r.nights !== 0)
    .sort((a, b) => b.profit - a.profit);
}

// ------------------------------------------------------------- profit per …

export type ProfitDimension = 'guest' | 'extra' | 'room' | 'month';

export interface ProfitRow {
  id: string;
  /** Guest, room or extra name; for months the month itself (YYYY-MM). */
  label: string;
  /** Default extras carry their key, so the screen can show the name in the user's language. */
  key?: string | null;
  icon?: string;
  /** Nights for guests, rooms and months; pieces sold for extras. */
  count: number;
  revenue: number;
  costs: number;
  profit: number;
}

export interface ProfitReport {
  from: string;
  to: string;
  by: ProfitDimension;
  rows: ProfitRow[];
  total: { revenue: number; costs: number; profit: number };
}

/**
 * Profit over any stretch of days, split one way:
 *  - guest / room: what the stays brought in, minus commission, the cost of their extras, their part of
 *    electricity and water (utilities.ts) and their share of the other fixed costs (by nights);
 *  - extra: what each extra sold for, minus what it cost;
 *  - month: everything earned minus every cost booked in that month.
 * Days after today are left out: a night that is booked but not yet slept has not been earned.
 */
export function profitBy(ctx: Ctx, from: string, to: string, by: ProfitDimension): ProfitReport {
  const end = minDate(to, ctx.today());
  let rows: ProfitRow[] = [];
  if (end >= from) {
    if (by === 'guest' || by === 'room') {
      const grouped = new Map<string, ProfitRow>();
      for (const s of stayProfit(ctx, from, end)) {
        const id = by === 'guest' ? s.guestId : s.roomId;
        const row = grouped.get(id) ?? { id, label: by === 'guest' ? s.guestName : s.roomName, count: 0, revenue: 0, costs: 0, profit: 0 };
        row.count += s.nights;
        row.revenue += s.revenue;
        row.costs += s.commission + s.extrasCost + s.utilities + s.fixedShare;
        row.profit += s.profit;
        grouped.set(id, row);
      }
      rows = [...grouped.values()];
    } else if (by === 'extra') {
      rows = extrasPerformance(ctx, from, end).map((e) => ({ id: e.extraItemId, label: e.name, key: e.key, icon: e.icon, count: Math.round(e.qtyMilli / 1000), revenue: e.revenue, costs: e.cost + e.estimatedCost, profit: e.margin }));
    } else {
      for (let m = monthOf(from); m <= monthOf(end); m = addMonths(m, 1)) {
        const a = from > monthStart(m) ? from : monthStart(m);
        const b = minDate(end, monthEnd(m));
        const pnl = profitAndLoss(ctx, a, b);
        if (pnl.totalRevenue === 0 && pnl.totalExpenses === 0) continue;
        rows.push({ id: m, label: m, count: roomNights(ctx, a, b), revenue: pnl.totalRevenue, costs: pnl.totalExpenses, profit: pnl.net });
      }
    }
  }
  if (by !== 'month') rows.sort((a, b) => b.profit - a.profit);
  return { from, to: end, by, rows, total: { revenue: rows.reduce((s, r) => s + r.revenue, 0), costs: rows.reduce((s, r) => s + r.costs, 0), profit: rows.reduce((s, r) => s + r.profit, 0) } };
}

export interface PeriodSummary {
  from: string;
  to: string;
  /** Earned in the period (by the day of the stay or sale). */
  earned: number;
  /** Money that actually came in during the period. */
  received: number;
  /** Earned minus every cost booked in the period. */
  profit: number;
  nights: number;
  occupancyBps: number;
}

/** The three figures at the top of the dashboard, for any stretch of days (never beyond today). */
export function periodSummary(ctx: Ctx, from: string, to: string): PeriodSummary {
  const end = minDate(to, ctx.today());
  if (end < from) return { from, to: end, earned: 0, received: 0, profit: 0, nights: 0, occupancyBps: 0 };
  const pnl = profitAndLoss(ctx, from, end);
  const nights = roomNights(ctx, from, end);
  const available = activeRooms(ctx) * (diffDays(from, end) + 1);
  return { from, to: end, earned: pnl.totalRevenue, received: cashSummary(ctx, from, end).received, profit: pnl.net, nights, occupancyBps: available > 0 ? mulDiv(nights, 10_000, available) : 0 };
}

// ------------------------------------------------------------------ today

export interface TodayBooking {
  id: string;
  guest_name: string;
  room_name: string;
  channel_name: string;
  check_in: string;
  check_out: string;
  status: string;
  /** LKR value of what the guest still owes (0 when settled). */
  dueBase: number;
}

export interface TodayOverview {
  date: string;
  arrivals: TodayBooking[];
  inHouse: TodayBooking[];
  departures: TodayBooking[];
  /** Checked-out guests who still owe money. */
  unpaid: TodayBooking[];
  draftExpenses: number;
  unpaidBills: number;
  lowStock: number;
}

export function todayOverview(ctx: Ctx): TodayOverview {
  const date = ctx.today();
  const receivable = acct(ctx, 'guest_receivable');
  const rows = ctx.db.all<TodayBooking>(
    `SELECT b.id, g.name AS guest_name, r.name AS room_name, c.name AS channel_name, b.check_in, b.check_out, b.status,
            COALESCE((SELECT SUM(l.base_minor) FROM journal_lines l WHERE l.account_id = ? AND l.booking_id = b.id), 0) AS dueBase
       FROM bookings b JOIN guests g ON g.id = b.guest_id JOIN rooms r ON r.id = b.room_id JOIN channels c ON c.id = b.channel_id
      WHERE b.property_id = ? AND (b.status IN ('confirmed', 'checked_in') OR (b.status = 'checked_out' AND b.check_out >= ?))
      ORDER BY r.sort, b.check_in`,
    [receivable, ctx.propertyId, date],
  );
  const unpaid = ctx.db.all<TodayBooking>(
    `SELECT b.id, g.name AS guest_name, r.name AS room_name, c.name AS channel_name, b.check_in, b.check_out, b.status, SUM(l.base_minor) AS dueBase
       FROM journal_lines l JOIN bookings b ON b.id = l.booking_id JOIN guests g ON g.id = b.guest_id JOIN rooms r ON r.id = b.room_id JOIN channels c ON c.id = b.channel_id
      WHERE l.account_id = ? AND b.status = 'checked_out' GROUP BY b.id HAVING SUM(l.base_minor) > 0 ORDER BY b.check_out`,
    [receivable],
  );
  const lowStock = ctx.db.scalar<number>(
    `SELECT COUNT(*) FROM inventory_items i WHERE i.property_id = ? AND i.archived = 0
        AND COALESCE((SELECT SUM(qty_milli) FROM stock_movements m WHERE m.item_id = i.id), 0) <= i.low_stock_milli`,
    [ctx.propertyId],
    0,
  );
  return {
    date,
    arrivals: rows.filter((b) => b.status === 'confirmed' && b.check_in <= date),
    inHouse: rows.filter((b) => b.status === 'checked_in' && b.check_out > date),
    departures: rows.filter((b) => b.status === 'checked_in' && b.check_out <= date),
    unpaid,
    draftExpenses: ctx.db.scalar<number>("SELECT COUNT(*) FROM expenses WHERE property_id = ? AND status = 'draft' AND expense_date <= ?", [ctx.propertyId, monthEnd(monthOf(date))], 0),
    unpaidBills: liabilityBalance(ctx, ['supplier_payable'], '9999-12-31'),
    lowStock,
  };
}

export function accountsByType(ctx: Ctx, type: AccountType): AccountRow[] {
  return listAccounts(ctx).filter((a) => a.type === type);
}
