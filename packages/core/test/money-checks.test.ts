import { describe, expect, it } from 'vitest';
import { countCash, moneyBalances, ownerContribution, previewCount } from '../src';
import { expectBalanced, world } from './helpers';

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
