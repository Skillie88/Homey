import { describe, expect, it } from 'vitest';
import { accountantFigures, checkIn, createBooking, dashboard, monthSummary, acct, addRecurringExpense, addRide, collectPartnerCommission, driverBalances, payPartner, confirmDraft, countCash, draftDate, getProperty, updateProperty, ensureRecurringDrafts, listExpenses, updateRecurringExpense, drawerShortfall, expenseOpen, getRate, payExpense, recordExpense, moneyBalances, openingCashGiven, ownerContribution, previewCount, setOpeningCash, trialBalance } from '../src';
import { balance, balanceIn, expectBalanced, guest, world } from './helpers';

const drawer = (w: ReturnType<typeof world>, currency = 'LKR') => moneyBalances(w.ctx).find((b) => b.key === `cash_${currency.toLowerCase()}`)!;

describe('cash count: a large difference is asked once', () => {
  it('asks for a whole drawer missing, a 5,000 note, a tenth of the drawer and a first count; not for loose change', () => {
    const w = world('2026-11-01');
    ownerContribution(w.ctx, { amountMinor: 105_765_000, currency: 'LKR' });
    const id = drawer(w).accountId;
    // The tester's slip: the field left empty, read as zero.
    expect(previewCount(w.ctx, { accountId: id, countedMinor: 0 })).toEqual({ expectedMinor: 105_765_000, diffMinor: -105_765_000, ask: true });
    expect(previewCount(w.ctx, { accountId: id, countedMinor: 105_765_000 - 500_000 }).ask).toBe(true);
    expect(previewCount(w.ctx, { accountId: id, countedMinor: 105_765_000 - 30_000 }).ask).toBe(false);
    expect(previewCount(w.ctx, { accountId: id, countedMinor: 105_765_000 }).ask).toBe(false);

    const small = world('2026-11-01');
    ownerContribution(small.ctx, { amountMinor: 800_000, currency: 'LKR' });
    const sid = drawer(small).accountId;
    expect(previewCount(small.ctx, { accountId: sid, countedMinor: 650_000 }).ask).toBe(true); // 1,500 of 8,000
    expect(previewCount(small.ctx, { accountId: sid, countedMinor: 750_000 }).ask).toBe(false); // 500: loose change

    // No starting cash given: the books expect nothing, so the whole drawer would be a surplus.
    const first = world('2026-11-01');
    expect(previewCount(first.ctx, { accountId: drawer(first).accountId, countedMinor: 2_450_000 }).ask).toBe(true);
    // A dollar drawer is valued in rupees: USD 20 at 300 is 6,000.
    ownerContribution(first.ctx, { amountMinor: 50_000, currency: 'USD' });
    expect(previewCount(first.ctx, { accountId: drawer(first, 'USD').accountId, countedMinor: 48_000 }).ask).toBe(true);
    expect(previewCount(first.ctx, { accountId: drawer(first, 'USD').accountId, countedMinor: 49_900 }).ask).toBe(false);

    // The preview books nothing; the count itself still books what it says.
    expect(countCash(w.ctx, { accountId: id, countedMinor: 105_765_000 - 30_000 })).toEqual({ expectedMinor: 105_765_000, diffMinor: -30_000 });
    expectBalanced(w.ctx);
  });
});

describe('starting cash: every combination can be saved', () => {
  it('all zero is "none": nothing booked, remembered so the screens stop asking', () => {
    const w = world('2026-11-01');
    expect(openingCashGiven(w.ctx)).toBe(false);
    expect(setOpeningCash(w.ctx, [{ currency: 'LKR', amountMinor: 0 }, { currency: 'USD', amountMinor: 0 }, { currency: 'LKR', method: 'bank', amountMinor: 0 }])).toBeNull();
    expect(openingCashGiven(w.ctx)).toBe(true);
    expect(trialBalance(w.ctx).totalDebit).toBe(0);
  });

  it('rupees, dollars at the rate typed and the bank in one entry, dated on the first day', () => {
    const w = world('2026-11-01');
    const id = setOpeningCash(
      w.ctx,
      [
        { currency: 'LKR', amountMinor: 2_500_000 },
        { currency: 'USD', amountMinor: 10_000, rateE6: 305_000_000 },
        { currency: 'EUR', amountMinor: 0 },
        { currency: 'LKR', method: 'bank', amountMinor: 5_000_000 },
      ],
      '2026-10-20',
    );
    expect(id).not.toBeNull();
    expect(balance(w.ctx, 'cash_lkr')).toBe(2_500_000);
    expect(balance(w.ctx, 'cash_usd')).toBe(3_050_000);
    expect(balance(w.ctx, 'bank')).toBe(5_000_000);
    expect(balance(w.ctx, 'owner_capital')).toBe(-10_550_000);
    expect(getRate(w.ctx, 'USD', '2026-10-20')).toBe(305_000_000);
    expect(openingCashGiven(w.ctx)).toBe(true);
    expectBalanced(w.ctx);
  });

  it('a foreign amount without a rate of that day is refused, not valued at a later rate', () => {
    const w = world('2026-11-01');
    expect(() => setOpeningCash(w.ctx, [{ currency: 'USD', amountMinor: 10_000 }], '2026-10-20')).toThrow(/rate/);
    expect(() => setOpeningCash(w.ctx, [{ currency: 'USD', method: 'bank', amountMinor: 10_000, rateE6: 300_000_000 }])).toThrow();
    expect(openingCashGiven(w.ctx)).toBe(false);
  });
});

describe('a foreign bill can be paid in rupees; a drawer never goes below zero unasked', () => {
  it('EUR 30 bill paid later in rupees cash at 340: drawer EUR untouched, FX loss booked', () => {
    const w = world('2026-11-01');
    ownerContribution(w.ctx, { amountMinor: 2_000_000, currency: 'LKR' });
    const gas = acct(w.ctx, 'exp_gas');
    const id = recordExpense(w.ctx, { accountId: gas, amountMinor: 3_000, currency: 'EUR', paid: null }); // at 330 = 9,900
    const eur = drawer(w, 'EUR').accountId;
    expect(drawerShortfall(w.ctx, eur, 3_000)).toEqual({ currency: 'EUR', balanceMinor: 0 });
    payExpense(w.ctx, id, { method: 'cash', payCurrency: 'LKR', rateE6: 340_000_000 });
    expect(balanceIn(w.ctx, 'cash_eur', 'EUR')).toBe(0);
    expect(balance(w.ctx, 'cash_lkr')).toBe(2_000_000 - 1_020_000);
    expect(balance(w.ctx, 'supplier_payable')).toBe(0);
    expect(expenseOpen(w.ctx, id, 'EUR').txn === 0).toBe(true);
    expect(balance(w.ctx, 'exp_fx')).toBe(30_000);
    expectBalanced(w.ctx);
  });

  it('from the bank in rupees too; a foreign drawer cannot be paid from by bank', () => {
    const w = world('2026-11-01');
    const id = recordExpense(w.ctx, { accountId: acct(w.ctx, 'exp_gas'), amountMinor: 3_000, currency: 'EUR', paid: null });
    expect(() => payExpense(w.ctx, id, { method: 'bank', payCurrency: 'EUR' })).toThrow();
    payExpense(w.ctx, id, { method: 'bank', payCurrency: 'LKR' }); // today's rate 330
    expect(balance(w.ctx, 'bank')).toBe(-990_000);
    expect(balance(w.ctx, 'exp_fx')).toBe(0);
    // The bank may be overdrawn; only cash drawers are asked about.
    expect(drawerShortfall(w.ctx, acct(w.ctx, 'bank'), 100)).toBeNull();
    expect(drawerShortfall(w.ctx, drawer(w).accountId, 100)).toEqual({ currency: 'LKR', balanceMinor: 0 });
    expectBalanced(w.ctx);
  });
});

describe('monthly costs: the waiting draft follows a change', () => {
  it('amount, day and category change the draft not yet confirmed; stopping takes it away; a confirmed one stays', () => {
    const w = world('2026-11-10');
    const id = addRecurringExpense(w.ctx, { name: 'Licences', accountId: acct(w.ctx, 'exp_licences'), amountMinor: 400_000, dayOfMonth: 15 });
    ensureRecurringDrafts(w.ctx);
    const draft = () => listExpenses(w.ctx).find((e) => e.recurring_id === id && e.period === '2026-11')!;
    updateRecurringExpense(w.ctx, id, { amount_minor: 450_000, day_of_month: 20, account_id: acct(w.ctx, 'exp_other'), name: 'Licences and fees' });
    expect(draft()).toMatchObject({ status: 'draft', amount_minor: 450_000, expense_date: '2026-11-20', account_id: acct(w.ctx, 'exp_other'), memo: 'Licences and fees' });
    confirmDraft(w.ctx, draft().id, { paid: null });
    updateRecurringExpense(w.ctx, id, { amount_minor: 500_000 });
    expect(draft()).toMatchObject({ status: 'posted', amount_minor: 450_000 });

    const other = addRecurringExpense(w.ctx, { name: 'Internet', accountId: acct(w.ctx, 'exp_internet'), amountMinor: 300_000, dayOfMonth: 1 });
    ensureRecurringDrafts(w.ctx);
    updateRecurringExpense(w.ctx, other, { active: 0 });
    expect(listExpenses(w.ctx, { status: 'draft' })).toEqual([]);
    expectBalanced(w.ctx);
  });
});

describe('a monthly cost dated in a closed month', () => {
  it('is confirmed on the first open day, or dropped', () => {
    const w = world('2026-11-30');
    const id = addRecurringExpense(w.ctx, { name: 'Rent', accountId: acct(w.ctx, 'exp_rent'), amountMinor: 3_000_000, dayOfMonth: 5 });
    ensureRecurringDrafts(w.ctx);
    updateProperty(w.ctx, { locked_through: '2026-11-20' });
    const draft = listExpenses(w.ctx, { status: 'draft' }).find((e) => e.recurring_id === id)!;
    expect(draftDate(w.ctx, draft.expense_date)).toBe('2026-11-21');
    expect(draftDate(w.ctx, '2026-11-25')).toBe('2026-11-25');
    confirmDraft(w.ctx, draft.id, { paid: null });
    expect(listExpenses(w.ctx).find((e) => e.id === draft.id)).toMatchObject({ status: 'posted', expense_date: '2026-11-21' });
    expect(balance(w.ctx, 'exp_rent')).toBe(3_000_000);
    expectBalanced(w.ctx);
  });
});

describe('closing date', () => {
  it('cannot be after today; today and earlier are fine', () => {
    const w = world('2026-12-03');
    expect(() => updateProperty(w.ctx, { locked_through: '2026-12-31' })).toThrow(/lock_in_future/);
    updateProperty(w.ctx, { locked_through: '2026-11-30' });
    updateProperty(w.ctx, { locked_through: '2026-12-03' });
    expect(getProperty(w.ctx).locked_through).toBe('2026-12-03');
  });
});

describe('drivers: commission owed to us and fares we hold are told apart', () => {
  it('a driver can hand over only commission still owed; a fare held can be paid in full', () => {
    const none = world('2026-11-01');
    ownerContribution(none.ctx, { amountMinor: 1_000_000, currency: 'LKR' });
    expect(() => collectPartnerCommission(none.ctx, { amountMinor: 50_000 })).toThrow(/owes/);
    expect(driverBalances(none.ctx)).toEqual({ owedToUs: 0, weOwe: 0 });

    const w = world('2026-11-01');
    addRide(w.ctx, { fareMinor: 300_000, commissionMinor: 50_000, mode: 'pass_through', commissionVia: 'owed' });
    addRide(w.ctx, { fareMinor: 500_000, commissionMinor: 100_000, mode: 'we_collect', paidNow: { method: 'cash' } });
    expect(driverBalances(w.ctx)).toEqual({ owedToUs: 50_000, weOwe: 400_000 });
    // Netted the account says 3,500 to give; the driver who drove is owed the full 4,000.
    payPartner(w.ctx, { amountMinor: 400_000, method: 'cash' });
    expect(() => collectPartnerCommission(w.ctx, { amountMinor: 60_000 })).toThrow(/owes/);
    collectPartnerCommission(w.ctx, { amountMinor: 50_000 });
    expect(driverBalances(w.ctx)).toEqual({ owedToUs: 0, weOwe: 0 });
    expect(balance(w.ctx, 'partner_payable')).toBe(0);
    expectBalanced(w.ctx);
  });
});

describe('nights not slept yet: one rule for screens, reports and exports', () => {
  it('on 3 December a guest checked in for 4 nights counts 9,000 everywhere, and no file holds entries after today', () => {
    const w = world('2026-12-03');
    const g = guest(w);
    const b = createBooking(w.ctx, { guestId: g, roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-12-03', checkOut: '2026-12-07', rateMinor: 900_000 });
    checkIn(w.ctx, b);
    const files = accountantFigures(w.ctx, '2026-12', { entries: true });
    const screen = dashboard(w.ctx, '2026-12');
    const rooms = (rows: Array<{ key: string; amount?: number; credit?: number }>) => rows.find((r) => r.key === 'rev_rooms');
    expect(files.to).toBe('2026-12-03');
    expect(files.pnl.totalRevenue).toBe(900_000);
    expect(files.pnl.totalRevenue).toBe(screen.earned);
    expect(files.pnl.net).toBe(screen.netProfit);
    expect(files.pnl.net).toBe(monthSummary(w.ctx, '2026-12', { through: w.ctx.today() }).netProfit);
    expect(rooms(files.trial.rows)?.credit).toBe(900_000);
    expect(files.cash.received).toBe(screen.received);
    expect(files.entries.every((e) => e.date <= '2026-12-03')).toBe(true);
    // The nights ahead are in the books and count from their own day on.
    w.setDate('2026-12-06');
    expect(accountantFigures(w.ctx, '2026-12').pnl.totalRevenue).toBe(3_600_000);
    w.setDate('2027-01-02');
    expect(accountantFigures(w.ctx, '2026-12').pnl.totalRevenue).toBe(3_600_000);
    expectBalanced(w.ctx);
  });
});
