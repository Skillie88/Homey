import { describe, expect, it } from 'vitest';

import {
  MIGRATIONS,
  SCHEMA_VERSION,
  acct,
  bookingProfit,
  checkIn,
  checkOut,
  createBooking,
  getBooking,
  profitAndLoss,
  profitBy,
  recordExpense,
  setStayUsage,
  setUtilityContract,
  updateAccount,
  unitsFromText,
  unitsToText,
  updateProperty,
  utilityContracts,
  utilityShares,
} from '../src';
import { type World, expectBalanced, guest, world } from './helpers';

/**
 * November: Anna 10 nights (1 → 11), Ben 5 nights (1 → 6), Chen 5 nights (10 → 15), 20 nights in all.
 * One electricity bill of LKR 30,000 on 20 November. The clock is then on 1 December.
 */
function november() {
  const w = world('2026-11-01');
  const stay = (name: string, roomId: string, from: string, to: string) => {
    w.setDate(from);
    const id = createBooking(w.ctx, { guestId: guest(w, name), roomId, channelId: w.channel('direct'), checkIn: from, checkOut: to });
    checkIn(w.ctx, id);
    return id;
  };
  const anna = stay('Anna', w.rooms.lkr, '2026-11-01', '2026-11-11');
  const ben = stay('Ben', w.rooms.third, '2026-11-01', '2026-11-06');
  const chen = stay('Chen', w.rooms.usd, '2026-11-10', '2026-11-15');
  w.setDate('2026-11-20');
  recordExpense(w.ctx, { accountId: acct(w.ctx, 'exp_electricity'), amountMinor: 3_000_000, paid: 'cash', memo: 'CEB' });
  w.setDate('2026-12-01');
  return { w, anna, ben, chen };
}

const electricity = (w: World, from = '2026-11-01', to = '2026-11-30') => {
  const shares = utilityShares(w.ctx, from, to);
  return (id: string) => shares.get(id)?.electricity ?? 0;
};
const water = (w: World, from = '2026-11-01', to = '2026-11-30') => {
  const shares = utilityShares(w.ctx, from, to);
  return (id: string) => shares.get(id)?.water ?? 0;
};
const perStay = (w: World, month = '2026-11') => new Map(bookingProfit(w.ctx, month).map((p) => [p.bookingId, p]));
const entries = (w: World) => w.ctx.db.scalar<number>('SELECT COUNT(*) FROM journal_lines', [], 0);

describe('electricity and water in the profit per guest', () => {
  it('(a) nothing set up: the month\'s bill is spread over the stays by nights', () => {
    const { w, anna, ben, chen } = november();
    const e = electricity(w);
    // 30,000 × 10/20, × 5/20, × 5/20.
    expect([e(anna), e(ben), e(chen)]).toEqual([1_500_000, 750_000, 750_000]);
    const p = perStay(w);
    expect(p.get(anna)).toMatchObject({ nights: 10, utilities: 1_500_000, fixedShare: 0 });
    expect(p.get(anna)!.contribution).toBe(p.get(anna)!.revenue - 1_500_000);
    expect(p.get(anna)!.profit).toBe(p.get(anna)!.revenue - 1_500_000);
    // (d) The guests carry exactly the month's bill.
    expect([...p.values()].reduce((s, r) => s + r.utilities, 0)).toBe(3_000_000);

    // Marked as a fixed cost, the bill is not counted a second time in the fixed-cost share.
    updateAccount(w.ctx, acct(w.ctx, 'exp_electricity'), { cost_behavior: 'fixed' });
    expect(perStay(w).get(anna)).toMatchObject({ utilities: 1_500_000, fixedShare: 0 });
    expectBalanced(w.ctx);
  });

  it('(b) a contract and one stay\'s usage: that stay pays its usage, the rest goes to the others by nights', () => {
    const { w, anna, ben, chen } = november();
    setUtilityContract(w.ctx, 'electricity', { fixedMinor: 600_000, unitMinor: 5_000 });
    setStayUsage(w.ctx, anna, { electricityMilli: 200_000 });
    expect(utilityContracts(w.ctx).electricity).toEqual({ fixedMinor: 600_000, unitMinor: 5_000 });

    const e = electricity(w);
    // Anna: 200 kWh × 50 = 10,000, plus 6,000 × 10/20 = 3,000. The rest, 30,000 − 13,000 = 17,000, by nights: 8,500 each.
    expect([e(anna), e(ben), e(chen)]).toEqual([1_300_000, 850_000, 850_000]);
    // (d) Still exactly the month's bill.
    expect(e(anna) + e(ben) + e(chen)).toBe(3_000_000);
    const p = perStay(w);
    expect(p.get(ben)).toMatchObject({ utilities: 850_000 });
    expect([...p.values()].reduce((s, r) => s + r.utilities, 0)).toBe(3_000_000);
    expectBalanced(w.ctx);
  });

  it('(b) before the bill arrives, the contract\'s fixed price stands in for it', () => {
    const w = world('2026-11-01');
    const anna = createBooking(w.ctx, { guestId: guest(w, 'Anna'), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-11-01', checkOut: '2026-11-11' });
    checkIn(w.ctx, anna);
    const ben = createBooking(w.ctx, { guestId: guest(w, 'Ben'), roomId: w.rooms.third, channelId: w.channel('direct'), checkIn: '2026-11-01', checkOut: '2026-11-06' });
    checkIn(w.ctx, ben);
    w.setDate('2026-12-01');
    expect(electricity(w)(anna)).toBe(0); // no bill, no contract: nothing to divide
    setUtilityContract(w.ctx, 'electricity', { fixedMinor: 600_000, unitMinor: null });
    // 6,000 × 10/15 and × 5/15.
    expect([electricity(w)(anna), electricity(w)(ben)]).toEqual([400_000, 200_000]);
    // Usage without a price per unit changes nothing.
    setStayUsage(w.ctx, anna, { electricityMilli: 200_000 });
    expect([electricity(w)(anna), electricity(w)(ben)]).toEqual([400_000, 200_000]);
  });

  it('(c) usage that uses up the bill leaves the other stays at 0, never below', () => {
    const { w, anna, ben, chen } = november();
    setUtilityContract(w.ctx, 'electricity', { fixedMinor: 600_000, unitMinor: 5_000 });
    setStayUsage(w.ctx, anna, { electricityMilli: 600_000 });
    const e = electricity(w);
    // Anna: 600 kWh × 50 = 30,000 + 3,000 = 33,000; the rest would be −3,000.
    expect([e(anna), e(ben), e(chen)]).toEqual([3_300_000, 0, 0]);
  });

  it('(d) the month in the books stays the same: the same money, divided differently', () => {
    const { w, anna } = november();
    const lines = entries(w);
    const pnl = profitAndLoss(w.ctx, '2026-11-01', '2026-11-30');
    const months = profitBy(w.ctx, '2026-11-01', '2026-11-30', 'month');
    const guestsBefore = profitBy(w.ctx, '2026-11-01', '2026-11-30', 'guest');

    setUtilityContract(w.ctx, 'electricity', { fixedMinor: 600_000, unitMinor: 5_000 });
    setStayUsage(w.ctx, anna, { electricityMilli: 200_000 });

    expect(entries(w)).toBe(lines); // nothing booked
    expect(profitAndLoss(w.ctx, '2026-11-01', '2026-11-30')).toEqual(pnl);
    expect(profitBy(w.ctx, '2026-11-01', '2026-11-30', 'month')).toEqual(months);
    const guestsAfter = profitBy(w.ctx, '2026-11-01', '2026-11-30', 'guest');
    expect(guestsAfter.total).toEqual(guestsBefore.total);
    expect(guestsAfter.total.costs).toBe(3_000_000); // only the bill: no commission, no extras
    expect(guestsAfter.rows.find((r) => r.label === 'Anna')!.costs).toBe(1_300_000);
    expect(profitBy(w.ctx, '2026-11-01', '2026-11-30', 'room').total).toEqual(guestsBefore.total);
    expectBalanced(w.ctx);
  });

  it('(e) a stay across two months takes each month\'s part by its nights in that month', () => {
    // Dev 26 Nov → 6 Dec (5 + 5 nights), Eva 1 → 6 Nov (5), Finn 10 → 20 Dec (10).
    // Bills: 30,000 in November, 15,000 in December.
    const w = world('2026-11-01');
    const eva = createBooking(w.ctx, { guestId: guest(w, 'Eva'), roomId: w.rooms.third, channelId: w.channel('direct'), checkIn: '2026-11-01', checkOut: '2026-11-06' });
    checkIn(w.ctx, eva);
    w.setDate('2026-11-26');
    const dev = createBooking(w.ctx, { guestId: guest(w, 'Dev'), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-11-26', checkOut: '2026-12-06' });
    checkIn(w.ctx, dev);
    recordExpense(w.ctx, { accountId: acct(w.ctx, 'exp_electricity'), amountMinor: 3_000_000, paid: 'cash' });
    w.setDate('2026-12-10');
    const finn = createBooking(w.ctx, { guestId: guest(w, 'Finn'), roomId: w.rooms.third, channelId: w.channel('direct'), checkIn: '2026-12-10', checkOut: '2026-12-20' });
    checkIn(w.ctx, finn);
    recordExpense(w.ctx, { accountId: acct(w.ctx, 'exp_electricity'), amountMinor: 1_500_000, paid: 'cash' });
    w.setDate('2027-01-01');

    // Nothing set up. November: 30,000 over Dev 5 and Eva 5. December: 15,000 over Dev 5 and Finn 10.
    expect(perStay(w, '2026-11').get(dev)).toMatchObject({ nights: 5, utilities: 1_500_000 });
    expect(perStay(w, '2026-12').get(dev)).toMatchObject({ nights: 5, utilities: 500_000 });
    const both = profitBy(w.ctx, '2026-11-01', '2026-12-31', 'guest');
    const costs = (name: string) => both.rows.find((r) => r.label === name)!.costs;
    // Per month, not pooled: Dev 15,000 + 5,000 (pooled would have been 45,000 × 10/20 = 22,500).
    expect([costs('Dev'), costs('Eva'), costs('Finn')]).toEqual([2_000_000, 1_500_000, 1_000_000]);
    expect(both.total.costs).toBe(4_500_000);

    // Contract 6,000 + 50 per kWh; Dev used 100 kWh over his 10 nights: 5,000, half in each month.
    setUtilityContract(w.ctx, 'electricity', { fixedMinor: 600_000, unitMinor: 5_000 });
    setStayUsage(w.ctx, dev, { electricityMilli: 100_000 });
    // November: Dev 2,500 + 6,000 × 5/10 = 5,500; Eva gets 30,000 − 5,500 = 24,500.
    expect([electricity(w)(dev), electricity(w)(eva)]).toEqual([550_000, 2_450_000]);
    // December: Dev 2,500 + 6,000 × 5/15 = 4,500; Finn gets 15,000 − 4,500 = 10,500.
    const dec = electricity(w, '2026-12-01', '2026-12-31');
    expect([dec(dev), dec(finn)]).toEqual([450_000, 1_050_000]);
    const after = profitBy(w.ctx, '2026-11-01', '2026-12-31', 'guest');
    expect(after.rows.find((r) => r.label === 'Dev')!.costs).toBe(1_000_000);
    expect(after.total.costs).toBe(4_500_000);

    // For part of a month the fixed price counts for those days: 1–9 December is 6,000 × 9/31 = 1,741.94,
    // and in those days only Dev stayed (5 nights): 2,500 + 1,741.94.
    expect(electricity(w, '2026-12-01', '2026-12-09')(dev)).toBe(250_000 + 174_194);
    expectBalanced(w.ctx);
  });

  it('(f) water is divided by its own contract and usage, independently of electricity', () => {
    const { w, anna, ben, chen } = november();
    w.setDate('2026-11-25');
    recordExpense(w.ctx, { accountId: acct(w.ctx, 'exp_water'), amountMinor: 600_000, paid: 'cash' });
    w.setDate('2026-12-01');
    setUtilityContract(w.ctx, 'electricity', { fixedMinor: 600_000, unitMinor: 5_000 });
    setStayUsage(w.ctx, anna, { electricityMilli: 200_000 });
    setStayUsage(w.ctx, chen, { waterMilli: 10_000 });

    // No water contract: Chen's water usage is not used, the 6,000 is spread by nights.
    expect([water(w)(anna), water(w)(ben), water(w)(chen)]).toEqual([300_000, 150_000, 150_000]);
    // Water at 60 a unit: Chen 10 × 60 = 600; the rest, 5,400, over Anna (10) and Ben (5).
    setUtilityContract(w.ctx, 'water', { fixedMinor: null, unitMinor: 6_000 });
    expect([water(w)(anna), water(w)(ben), water(w)(chen)]).toEqual([360_000, 180_000, 60_000]);
    // Electricity is exactly as in (b).
    expect([electricity(w)(anna), electricity(w)(ben), electricity(w)(chen)]).toEqual([1_300_000, 850_000, 850_000]);
    expect(perStay(w).get(chen)).toMatchObject({ utilities: 850_000 + 60_000 });

    // Clearing the water contract and the usage brings back the plain spread.
    setUtilityContract(w.ctx, 'water', { fixedMinor: null, unitMinor: null });
    setStayUsage(w.ctx, chen, { waterMilli: null });
    expect(getBooking(w.ctx, chen).water_used_milli).toBeNull();
    expect(water(w)(chen)).toBe(150_000);
  });

  it('usage can be entered after checkout, but not for a stay in a closed month', () => {
    const { w, anna } = november();
    w.setDate('2026-12-01');
    checkOut(w.ctx, anna);
    setStayUsage(w.ctx, anna, { electricityMilli: 150_500 });
    expect(getBooking(w.ctx, anna).elec_used_milli).toBe(150_500);
    expect(() => setStayUsage(w.ctx, anna, { electricityMilli: -1 })).toThrow(/invalid_amount/);
    updateProperty(w.ctx, { locked_through: '2026-11-30' });
    expect(() => setStayUsage(w.ctx, anna, { electricityMilli: 100_000 })).toThrow(/locked/i);
    expect(getBooking(w.ctx, anna).elec_used_milli).toBe(150_500);
  });
});

describe('local database from schema version 3', () => {
  it('gets the electricity and water columns, keeps its data, and divides by nights until something is set', () => {
    const { w, anna, ben, chen } = november();
    // Turn it back into what the previous app left on the phone.
    const step4 = MIGRATIONS.find((m) => m.version === 4)!;
    for (const [table, column] of step4.addColumns) w.db.run(`ALTER TABLE ${table} DROP COLUMN ${column}`);
    w.db.run("UPDATE meta SET value = '3' WHERE key = 'schema_version'");
    expect(w.db.all<{ name: string }>('PRAGMA table_info(bookings)').map((c) => c.name)).not.toContain('elec_used_milli');
    const lines = entries(w);

    w.db.migrate();
    expect(w.db.getMeta('schema_version')).toBe(String(SCHEMA_VERSION));
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(4);
    expect(w.db.all<{ name: string }>('PRAGMA table_info(property)').map((c) => c.name)).toEqual(
      expect.arrayContaining(['elec_fixed_minor', 'elec_unit_minor', 'water_fixed_minor', 'water_unit_minor']),
    );
    expect(w.db.all('SELECT DISTINCT elec_used_milli, water_used_milli FROM bookings')).toEqual([{ elec_used_milli: null, water_used_milli: null }]);
    w.db.migrate(); // a second start changes nothing

    // The data is intact and the old result is the default.
    expect(entries(w)).toBe(lines);
    expect(getBooking(w.ctx, anna)).toMatchObject({ check_in: '2026-11-01', check_out: '2026-11-11', status: 'checked_in' });
    expect(utilityContracts(w.ctx).electricity).toEqual({ fixedMinor: null, unitMinor: null });
    expect([electricity(w)(anna), electricity(w)(ben), electricity(w)(chen)]).toEqual([1_500_000, 750_000, 750_000]);

    // And the new rule works on the upgraded database.
    setUtilityContract(w.ctx, 'electricity', { fixedMinor: 600_000, unitMinor: 5_000 });
    setStayUsage(w.ctx, anna, { electricityMilli: 200_000 });
    expect([electricity(w)(anna), electricity(w)(ben), electricity(w)(chen)]).toEqual([1_300_000, 850_000, 850_000]);
    expectBalanced(w.ctx);
  });
});

describe('typed usage', () => {
  it('reads decimals as thousandths of a unit', () => {
    expect(unitsFromText('')).toBeNull();
    expect(unitsFromText('200')).toBe(200_000);
    expect(unitsFromText('12.5')).toBe(12_500);
    expect(unitsFromText('1,250.25')).toBe(1_250_250);
    expect(() => unitsFromText('-3')).toThrow(/invalid_amount/);
    expect(() => unitsFromText('abc')).toThrow(/invalid_amount/);
    expect(unitsToText(12_500)).toBe('12.5');
    expect(unitsToText(200_000)).toBe('200');
  });
});
