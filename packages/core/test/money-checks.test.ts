import { describe, expect, it } from 'vitest';
import { countCash, getRate, moneyBalances, openingCashGiven, ownerContribution, previewCount, setOpeningCash, trialBalance } from '../src';
import { balance, expectBalanced, world } from './helpers';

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
