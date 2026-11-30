import { describe, expect, it } from 'vitest';
import { NUMBER_RULES, type NumberRule, commissionTotal, createBooking, getBooking, moneyRule, parseAmount, rateFromDecimal, readNumber, scaledText, unitsFromText } from '../src';
import { guest, world } from './helpers';

const LKR = moneyRule('LKR');
const USD = moneyRule('USD');
const PRICE = moneyRule('LKR', 'positive');
const { percent: PCT, rate: RATE, quantity: QTY, whole: WHOLE } = NUMBER_RULES;

/** [typed, rule, value (scaled) or the problem]. */
const TABLE: Array<[string, NumberRule, number | string]> = [
  // English convention: comma for thousands, dot for decimals.
  ['1,200', QTY, 1_200_000],
  ['9,500.50', LKR, 950_050],
  ['25,000', LKR, 2_500_000],
  ['1,500.50', LKR, 150_050],
  ['1,250.25', QTY, 1_250_250],
  ['1500', LKR, 150_000],
  ['.5', USD, 50],
  ['12.5', QTY, 12_500],
  ['1,234,567.89', LKR, 123_456_789],
  // Lakh grouping.
  ['1,50,000', LKR, 15_000_000],
  ['12,34,567', LKR, 123_456_700],
  // A single comma with one or two digits and no dot: a decimal comma.
  ['15,5', PCT, 1_550],
  ['12,5', QTY, 12_500],
  ['300,50', RATE, 300_500_000],
  ['9,50', LKR, 950],
  ['1,5', QTY, 1_500],
  ['1,5', WHOLE, 'whole'],
  // Currency and spaces around the number.
  ['Rs. 15000/-', LKR, 1_500_000],
  ['Rs.15,000.00/=', LKR, 1_500_000],
  ['LKR 15,000', LKR, 1_500_000],
  ['රු. 2,500', LKR, 250_000],
  ['ரூ 2500', LKR, 250_000],
  ['15 000', LKR, 1_500_000],
  ['15 000', LKR, 1_500_000],
  ['$ 70', USD, 7_000],
  ['70 USD', USD, 7_000],
  ['USD 70', LKR, 'currency'],
  ['€ 30', USD, 'currency'],
  ['Rs 5', QTY, 'not_number'],
  ['15%', PCT, 1_500],
  ['15%', LKR, 'not_number'],
  ['Rs. 300', RATE, 300_000_000],
  // Cannot be read with certainty: refused, never guessed.
  ['1,2,3', LKR, 'unclear'],
  ['1.200,50', LKR, 'unclear'],
  ['1.200.000', LKR, 'unclear'],
  ['1,2345', QTY, 'unclear'],
  ['15 0', LKR, 'unclear'],
  ['1.200', LKR, 'decimals'],
  ['9,500.505', LKR, 'decimals'],
  ['15.555', PCT, 'decimals'],
  ['1.5', WHOLE, 'whole'],
  ['3', WHOLE, 3],
  ['1,200', WHOLE, 1_200],
  // Not a number at all.
  ['abc', PCT, 'not_number'],
  ['12a', LKR, 'not_number'],
  ['.', LKR, 'not_number'],
  ['--5', LKR, 'not_number'],
  ['', LKR, 'empty'],
  ['   ', LKR, 'empty'],
  // Below zero, zero and too much, per field.
  ['-3', QTY, 'negative'],
  ['-3', WHOLE, 'negative'],
  ['−500', moneyRule('LKR', 'any'), -50_000],
  ['Rs. -500', moneyRule('LKR', 'any'), -50_000],
  ['0', PRICE, 'zero'],
  ['0', LKR, 0],
  ['0', RATE, 'zero'],
  ['150', PCT, 'max'],
  ['100', PCT, 10_000],
  ['99999999999999999', LKR, 'too_large'],
  // A ceiling for every kind of number, far above anything real (the retester's 10,000,000,000,000).
  ['10000000000000', LKR, 'too_large'],
  ['100,000,000', LKR, 10_000_000_000],
  ['100,000,000.01', LKR, 'too_large'],
  ['-100,000,001', moneyRule('LKR', 'any'), 'too_large'],
  ['10000000000000', RATE, 'too_large'],
  ['10000', RATE, 10_000_000_000],
  ['10000000000000', QTY, 'too_large'],
  ['10000000000000', WHOLE, 'too_large'],
  ['10000000000000', NUMBER_RULES.people, 'too_large'],
  ['99', NUMBER_RULES.people, 99],
  ['100', NUMBER_RULES.people, 'too_large'],
  ['366', NUMBER_RULES.nights, 'too_large'],
];

describe('one rule for typed numbers', () => {
  it.each(TABLE)('%j', (typed, rule, expected) => {
    const r = readNumber(typed, rule);
    if (typeof expected === 'number') expect(r).toEqual({ ok: true, value: expected });
    else expect(r).toEqual({ ok: false, problem: expected });
  });

  it('the older readers follow the same rule', () => {
    // These were the tester's findings: "15,5" → NaN, "12,5" kWh → 125, "300,50" refused.
    expect(parseAmount('9,50', 'LKR')).toBe(950);
    expect(parseAmount('Rs. 15000/-', 'LKR')).toBe(1_500_000);
    expect(parseAmount('1.200,50', 'LKR')).toBeNull();
    expect(unitsFromText('12,5')).toBe(12_500);
    expect(unitsFromText('1,200')).toBe(1_200_000);
    expect(() => unitsFromText('1,2,3')).toThrow(/invalid_amount/);
    expect(rateFromDecimal('300,50')).toBe(300_500_000);
    expect(() => rateFromDecimal('abc')).toThrow();
  });

  it('writes a scaled number back as field text', () => {
    expect(scaledText(1_550, 2)).toBe('15.5');
    expect(scaledText(1_500, 2)).toBe('15');
    expect(scaledText(300_500_000, 6)).toBe('300.5');
    expect(scaledText(-50, 2)).toBe('-0.5');
    expect(scaledText(7, 0)).toBe('7');
  });

  it('a commission typed as "15,5" is 15.5 % of the stay', () => {
    const w = world('2026-11-01');
    const r = readNumber('15,5', PCT);
    expect(r).toEqual({ ok: true, value: 1_550 });
    const id = createBooking(w.ctx, {
      guestId: guest(w, 'Noor'),
      roomId: w.rooms.lkr,
      channelId: w.channel('booking_com'),
      checkIn: '2026-11-02',
      checkOut: '2026-11-03',
      rateMinor: parseAmount('10,000', 'LKR')!,
      currency: 'LKR',
      commissionBps: r.ok ? r.value : 0,
    });
    const b = getBooking(w.ctx, id)!;
    expect(b.commission_bps).toBe(1_550);
    expect(commissionTotal(b)).toBe(155_000); // LKR 1,550.00
  });
});
