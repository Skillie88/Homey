import { describe, expect, it } from 'vitest';
import { LANGS, addMonths, allKeys, allocate, businessDate, daysInMonth, formatMoney, fromBase, monthEnd, mulDiv, nightsOf, parseAmount, rateFromDecimal, stableId, toBase, allocateSettlement } from '../src';

describe('money', () => {
  it('converts with exact integer maths, half away from zero', () => {
    expect(toBase(7_000, 'USD', 300_000_000)).toBe(2_100_000);
    expect(toBase(1, 'USD', 300_255_000)).toBe(300);
    expect(toBase(333, 'USD', 301_505_000)).toBe(100_401); // 3.33 × 301.505 = 1004.01165
    expect(toBase(-333, 'USD', 301_505_000)).toBe(-100_401);
    expect(fromBase(2_100_000, 'USD', 300_000_000)).toBe(7_000);
    expect(toBase(9_007_199_254, 'USD', 399_999_999)).toBe(3_602_879_692_593);
    expect(mulDiv(5, 1, 2)).toBe(3);
    expect(mulDiv(-5, 1, 2)).toBe(-3);
    expect(() => toBase(100, 'USD', 0)).toThrow();
    expect(() => toBase(1.5, 'LKR', 1)).toThrow();
  });

  it('parses and formats amounts', () => {
    expect(parseAmount('1,500.50', 'LKR')).toBe(150_050);
    expect(parseAmount('70', 'USD')).toBe(7_000);
    expect(parseAmount('0.005', 'USD')).toBeNull(); // more decimals than cents: refused, not rounded (see numbers.test.ts)
    expect(parseAmount('.5', 'USD')).toBe(50);
    expect(parseAmount('abc', 'USD')).toBeNull();
    expect(parseAmount('', 'USD')).toBeNull();
    expect(formatMoney(2_160_000, 'LKR')).toBe('LKR 21,600.00');
    expect(formatMoney(2_160_000, 'LKR', { compact: true })).toBe('LKR 21,600');
    expect(formatMoney(-50, 'USD')).toBe('USD -0.50');
    expect(rateFromDecimal('301.50')).toBe(301_500_000);
  });

  it('allocates without losing a cent', () => {
    expect(allocate(1_350, [1, 1, 1])).toEqual([450, 450, 450]);
    expect(allocate(100, [1, 1, 1])).toEqual([33, 33, 34]);
    expect(allocate(100, [0, 0])).toEqual([0, 0]);
  });

  it('settlement allocation: own currency first, then by value, never rounding a debt away', () => {
    const r = allocateSettlement(
      [{ currency: 'USD', txn: 7_000, value: 2_065_000 }, { currency: 'LKR', txn: 60_000, value: 60_000 }],
      [{ currency: 'LKR', txn: 2_160_000, base: 2_160_000 }],
      { LKR: 1_000_000, USD: 295_000_000 },
    );
    expect(r.cleared).toEqual([{ currency: 'LKR', txn: 2_125_000, base: 2_125_000 }]);
    expect(r.fx).toBe(0);
    expect(r.used).toEqual([{ txn: 7_000, value: 2_065_000 }, { txn: 60_000, value: 60_000 }]);
  });
});

describe('dates and ids', () => {
  it('business dates follow Sri Lanka time, months roll over correctly', () => {
    expect(businessDate('2026-11-30T19:00:00Z', 330)).toBe('2026-12-01');
    expect(businessDate('2026-11-30T18:29:00Z', 330)).toBe('2026-11-30');
    expect(nightsOf('2026-11-30', '2026-12-03')).toEqual(['2026-11-30', '2026-12-01', '2026-12-02']);
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-12', -12)).toBe('2025-12');
    expect(monthEnd('2028-02')).toBe('2028-02-29');
    expect(daysInMonth('2026-12')).toBe(31);
  });

  it('stable ids are deterministic UUIDv5', () => {
    expect(stableId('a', 'b')).toBe(stableId('a', 'b'));
    expect(stableId('a', 'b')).not.toBe(stableId('a', 'c'));
    expect(stableId('x')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('i18n', () => {
  it('every language has exactly the same keys and placeholders as English', () => {
    const en = allKeys('en');
    for (const lang of LANGS) expect(allKeys(lang)).toEqual(en);
  });
});
