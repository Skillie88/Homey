import { describe, expect, it } from 'vitest';
import {
  DomainError,
  MIGRATIONS,
  SCHEMA_VERSION,
  acct,
  changeExpenseTax,
  checkIn,
  checkOut,
  createBooking,
  dashboard,
  getFolio,
  listAccounts,
  payExpense,
  payTaxes,
  profitAndLoss,
  recordExpense,
  setGuestTax,
  setInputTax,
  switchOffGuestTax,
  takePayment,
  taxInside,
  taxSetup,
  taxSummary,
  taxesOwed,
  voidExpense,
} from '../src';
import { openNodeDb } from '../src/drivers/node';
import { type World, USD, balance, expectBalanced, guest, revenue, world } from './helpers';

const DEC = { from: '2026-12-01', to: '2026-12-31' };

/** Both switches on: guests pay 18 % on top, tax on purchases is taken off. */
function taxedWorld(): World {
  const w = world('2026-12-01');
  setGuestTax(w.ctx, { rateBps: 1800, inclusive: false, name: 'VAT' });
  setInputTax(w.ctx, true);
  return w;
}

const costs = (w: World) => profitAndLoss(w.ctx, DEC.from, DEC.to).totalExpenses;

/** A two-night LKR stay at `rate` a night, checked in, paid in full and checked out. */
function taxedStay(w: World, rate: number): string {
  const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-12-01', checkOut: '2026-12-03', rateMinor: rate });
  checkIn(w.ctx, id);
  const due = getFolio(w.ctx, id).charges.find((c) => c.currency === 'LKR')?.amount ?? 0;
  takePayment(w.ctx, { bookingId: id, tenders: [{ amountMinor: due, currency: 'LKR', method: 'cash' }] });
  w.setDate('2026-12-03');
  checkOut(w.ctx, id);
  return id;
}

describe('tax on purchases (input tax)', () => {
  it('a cost of 11,800 with 1,800 tax, paid at once: 10,000 cost and 1,800 tax to reclaim', () => {
    const w = taxedWorld();
    const id = recordExpense(w.ctx, { date: '2026-12-05', accountId: acct(w.ctx, 'exp_repairs'), amountMinor: 1_180_000, taxMinor: 180_000, paid: 'cash' });
    expect(costs(w)).toBe(1_000_000);
    expect(balance(w.ctx, 'exp_repairs')).toBe(1_000_000);
    expect(balance(w.ctx, 'tax_reclaim')).toBe(180_000);
    expect(balance(w.ctx, 'cash_lkr')).toBe(-1_180_000);
    expect(taxSummary(w.ctx, DEC.from, DEC.to)).toMatchObject({ show: true, charged: 0, onPurchases: 180_000, toPay: -180_000 });
    expectBalanced(w.ctx);

    voidExpense(w.ctx, id, 'wrong bill');
    for (const key of ['exp_repairs', 'tax_reclaim', 'cash_lkr', 'supplier_payable']) expect(balance(w.ctx, key)).toBe(0);
    expect(taxSummary(w.ctx, DEC.from, DEC.to)).toMatchObject({ charged: 0, onPurchases: 0, toPay: 0 });
    expectBalanced(w.ctx);
  });

  it('paid later: the bill is 11,800 owed; paying it clears the supplier, the split stays', () => {
    const w = taxedWorld();
    const id = recordExpense(w.ctx, { date: '2026-12-05', accountId: acct(w.ctx, 'exp_repairs'), amountMinor: 1_180_000, taxMinor: 180_000, paid: null });
    expect(balance(w.ctx, 'supplier_payable')).toBe(-1_180_000);
    expect(balance(w.ctx, 'exp_repairs')).toBe(1_000_000);
    expect(balance(w.ctx, 'tax_reclaim')).toBe(180_000);
    expectBalanced(w.ctx);

    w.setDate('2026-12-10');
    payExpense(w.ctx, id, { method: 'cash' });
    expect(balance(w.ctx, 'supplier_payable')).toBe(0);
    expect(balance(w.ctx, 'cash_lkr')).toBe(-1_180_000);
    expect(costs(w)).toBe(1_000_000);
    expect(balance(w.ctx, 'tax_reclaim')).toBe(180_000);
    expectBalanced(w.ctx);

    // Correct the tax, then reverse the whole cost: nothing is left on any account.
    changeExpenseTax(w.ctx, id, 150_000);
    expect(balance(w.ctx, 'exp_repairs')).toBe(1_030_000);
    expect(balance(w.ctx, 'tax_reclaim')).toBe(150_000);
    expect(changeExpenseTax(w.ctx, id, 150_000)).toBeNull();
    expectBalanced(w.ctx);
    voidExpense(w.ctx, id, 'wrong bill');
    for (const key of ['exp_repairs', 'tax_reclaim', 'cash_lkr', 'supplier_payable']) expect(balance(w.ctx, key)).toBe(0);
    expect(taxSummary(w.ctx, DEC.from, DEC.to).onPurchases).toBe(0);
    expectBalanced(w.ctx);
  });

  it('a USD cost: the tax is an LKR claim at the cost rate, the cost is the rest', () => {
    const w = taxedWorld();
    recordExpense(w.ctx, { date: '2026-12-05', accountId: acct(w.ctx, 'exp_repairs'), amountMinor: 11_800, currency: 'USD', rateE6: USD, taxMinor: 1_800, paid: null });
    expect(balance(w.ctx, 'exp_repairs')).toBe(3_000_000); // USD 100 × 300
    expect(balance(w.ctx, 'tax_reclaim')).toBe(540_000); // USD 18 × 300
    expect(balance(w.ctx, 'supplier_payable')).toBe(-3_540_000);
    expectBalanced(w.ctx);
  });

  it('refuses a tax that is not smaller than the amount, and any tax while the switch is off', () => {
    const w = taxedWorld();
    const repairs = acct(w.ctx, 'exp_repairs');
    expect(() => recordExpense(w.ctx, { accountId: repairs, amountMinor: 1_000, taxMinor: 1_000, paid: 'cash' })).toThrow(DomainError);
    setInputTax(w.ctx, false);
    expect(() => recordExpense(w.ctx, { accountId: repairs, amountMinor: 1_180_000, taxMinor: 180_000, paid: 'cash' })).toThrow(/input_tax_off/);
    // Zero tax is the same as no tax.
    recordExpense(w.ctx, { date: '2026-12-05', accountId: repairs, amountMinor: 1_180_000, taxMinor: 0, paid: 'cash' });
    expect(costs(w)).toBe(1_180_000);
    expectBalanced(w.ctx);
  });
});

describe('tax charged to guests', () => {
  it('tax on top and tax included book the same net earnings', () => {
    // On top: 10,000 a night, the guest pays 11,800.
    const top = world('2026-12-01');
    setGuestTax(top.ctx, { rateBps: 1800, inclusive: false, name: 'VAT' });
    taxedStay(top, 1_000_000);
    // Included: 11,800 a night, the guest pays 11,800.
    const incl = world('2026-12-01');
    setGuestTax(incl.ctx, { rateBps: 1800, inclusive: true, name: 'VAT' });
    taxedStay(incl, 1_180_000);

    for (const w of [top, incl]) {
      expect(revenue(w.ctx, DEC.from, DEC.to)).toBe(2_000_000);
      expect(balance(w.ctx, 'taxes_payable')).toBe(-360_000);
      expect(balance(w.ctx, 'cash_lkr')).toBe(2_360_000);
      expect(balance(w.ctx, 'guest_receivable')).toBe(0);
      expect(profitAndLoss(w.ctx, DEC.from, DEC.to).net).toBe(2_000_000);
      expectBalanced(w.ctx);
    }
  });

  it('tax to pay for the month = charged − tax on purchases; paying it clears both accounts', () => {
    const w = taxedWorld();
    taxedStay(w, 1_000_000); // 2 nights: tax charged 3,600
    recordExpense(w.ctx, { date: '2026-12-05', accountId: acct(w.ctx, 'exp_repairs'), amountMinor: 1_180_000, taxMinor: 180_000, paid: 'cash' });
    const month = taxSummary(w.ctx, DEC.from, DEC.to);
    expect(month).toEqual({ ...DEC, show: true, charged: 360_000, onPurchases: 180_000, toPay: 180_000 });
    w.setDate('2026-12-31');
    expect(dashboard(w.ctx, '2026-12').tax).toEqual(month);
    expect(dashboard(w.ctx, '2026-12').netProfit).toBe(2_000_000 - 1_000_000);
    expect(taxesOwed(w.ctx)).toBe(180_000);
    expectBalanced(w.ctx);

    // Paying the 1,800 takes the 1,800 on purchases off in the same entry.
    w.setDate('2027-01-10');
    payTaxes(w.ctx, { amountMinor: 180_000, method: 'bank' });
    expect(balance(w.ctx, 'taxes_payable')).toBe(0);
    expect(balance(w.ctx, 'tax_reclaim')).toBe(0);
    expect(balance(w.ctx, 'bank')).toBe(-180_000);
    expect(taxesOwed(w.ctx)).toBe(0);
    // The December figures do not change, and the payment is not "tax" in January.
    expect(taxSummary(w.ctx, DEC.from, DEC.to)).toEqual(month);
    expect(taxSummary(w.ctx, '2027-01-01', '2027-01-31')).toMatchObject({ charged: 0, onPurchases: 0, toPay: 0 });
    expectBalanced(w.ctx);
  });
});

describe('the one-screen tax setup', () => {
  it('prefills the tax inside a cost from the percentage', () => {
    expect(taxInside(1_180_000, 1800)).toBe(180_000);
    expect(taxInside(1_000, 1800)).toBe(153);
    expect(taxInside(1_180_000, 0)).toBe(0);
  });

  it('both switches off: no tax account, nothing to show, the cost is the whole amount', () => {
    const w = world('2026-12-01');
    expect(taxSetup(w.ctx)).toEqual({ guestTax: false, main: null, enabledCount: 0, inputTax: false });
    expect(listAccounts(w.ctx).some((a) => a.key === 'tax_reclaim')).toBe(false);
    expect(() => setInputTax(w.ctx, true)).toThrow(/guest_tax_off/);
    recordExpense(w.ctx, { date: '2026-12-05', accountId: acct(w.ctx, 'exp_repairs'), amountMinor: 1_180_000, paid: 'cash' });
    expect(costs(w)).toBe(1_180_000);
    expect(taxSummary(w.ctx, DEC.from, DEC.to)).toMatchObject({ show: false, charged: 0, onPurchases: 0, toPay: 0 });
    expectBalanced(w.ctx);
  });

  it('switching on edits the main tax only; switching off keeps every tax and turns the purchase tax off', () => {
    const w = world('2026-12-01');
    const first = setGuestTax(w.ctx, { rateBps: 1800, inclusive: false, name: 'VAT' });
    setInputTax(w.ctx, true);
    expect(listAccounts(w.ctx).some((a) => a.key === 'tax_reclaim')).toBe(true);
    expect(setGuestTax(w.ctx, { rateBps: 1500, inclusive: true, name: 'ignored' })).toBe(first);
    expect(taxSetup(w.ctx)).toMatchObject({ guestTax: true, enabledCount: 1, inputTax: true, main: { id: first, rate_bps: 1500, inclusive: 1, name: 'VAT' } });
    switchOffGuestTax(w.ctx);
    expect(taxSetup(w.ctx)).toMatchObject({ guestTax: false, enabledCount: 0, inputTax: false, main: { id: first, enabled: 0 } });
  });
});

describe('local database from an older app', () => {
  it('adds the new columns to a schema-1 database and keeps its data', () => {
    const w = world('2026-12-01');
    recordExpense(w.ctx, { date: '2026-12-05', accountId: acct(w.ctx, 'exp_repairs'), amountMinor: 500_000, paid: 'cash' });
    // Turn it back into what the previous app left on the phone.
    for (const step of MIGRATIONS) for (const [table, column] of step.addColumns) w.db.run(`ALTER TABLE ${table} DROP COLUMN ${column}`);
    w.db.run("UPDATE meta SET value = '1' WHERE key = 'schema_version'");

    w.db.migrate();
    expect(w.db.getMeta('schema_version')).toBe(String(SCHEMA_VERSION));
    expect(w.db.all<{ name: string }>('PRAGMA table_info(expenses)').map((c) => c.name)).toContain('tax_minor');
    expect(w.db.all<{ input_tax: number | null }>('SELECT input_tax FROM property')).toEqual([{ input_tax: null }]);
    w.db.migrate(); // a second start changes nothing
    expect(costs(w)).toBe(500_000);

    setGuestTax(w.ctx, { rateBps: 1800, inclusive: false, name: 'VAT' });
    setInputTax(w.ctx, true);
    recordExpense(w.ctx, { date: '2026-12-06', accountId: acct(w.ctx, 'exp_repairs'), amountMinor: 1_180_000, taxMinor: 180_000, paid: 'cash' });
    expect(costs(w)).toBe(1_500_000);
    expectBalanced(w.ctx);
  });

  it('a fresh database starts at the current schema version', () => {
    const db = openNodeDb();
    expect(db.getMeta('schema_version')).toBe(String(SCHEMA_VERSION));
  });
});
