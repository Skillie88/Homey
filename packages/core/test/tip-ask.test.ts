import { describe, expect, it } from 'vitest';
import { TIP_ASK_FLOOR, checkIn, createBooking, previewCheckout, previewSale, restInCurrency, setGuestTax, tipNeedsAsk } from '../src';
import { USD, guest, world } from './helpers';

describe('a tip larger than the bill is asked about once', () => {
  it("the retester's slip: a walk-in basket of LKR 850, the line switched to USD with 850 still in it", () => {
    const w = world('2026-11-30');
    const lines = [{ extraItemId: w.extra('water') }];
    const due = previewSale(w.ctx, { lines, tenders: [] }).dueBase;
    const slip = previewSale(w.ctx, { lines, tenders: [{ amountMinor: due, currency: 'USD', method: 'cash' }], rates: { USD } });
    expect(slip.tip).toBe(due * 300 - due);
    expect(slip.askTip).toBe(true);
    // "Keep the change": a 1,000 note for this basket, or a generous tip below the bill: not asked.
    expect(previewSale(w.ctx, { lines, tenders: [{ amountMinor: due + 100_000, currency: 'LKR', method: 'cash' }] }).askTip).toBe(false);
    expect(previewSale(w.ctx, { lines, tenders: [{ amountMinor: due, currency: 'LKR', method: 'cash' }] })).toMatchObject({ tip: 0, askTip: false });
  });

  it('at the checkout: bill 9,440; paid 20,000 (tip 10,560) asks, paid 12,000 (tip 2,560) does not', () => {
    const w = world('2026-11-30');
    setGuestTax(w.ctx, { rateBps: 1800, inclusive: false, name: 'VAT' });
    const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-11-30', checkOut: '2026-12-01', rateMinor: 800_000 });
    checkIn(w.ctx, id);
    const cash = (n: number) => [{ amountMinor: n, currency: 'LKR', method: 'cash' as const }];
    expect(previewCheckout(w.ctx, id, { tenders: cash(2_000_000) })).toMatchObject({ tip: 1_056_000, askTip: true });
    expect(previewCheckout(w.ctx, id, { tenders: cash(1_200_000) })).toMatchObject({ tip: 256_000, askTip: false });
    // The checkout slip: USD typed with the rupee figure.
    expect(previewCheckout(w.ctx, id, { tenders: [{ amountMinor: 944_000, currency: 'USD', method: 'cash' }], rates: { USD } }).askTip).toBe(true);
  });

  it('the rule: at least one 5,000 note and more than the bill', () => {
    expect(TIP_ASK_FLOOR).toBe(500_000);
    expect(tipNeedsAsk(499_999, 0)).toBe(false);
    expect(tipNeedsAsk(500_000, 0)).toBe(true);
    expect(tipNeedsAsk(1_000_000, 1_000_000)).toBe(false);
    expect(tipNeedsAsk(1_000_001, 1_000_000)).toBe(true);
  });
});

describe('switching the currency of a line the app filled in fills the rest in the new currency', () => {
  it('LKR 850 filled in, switched to USD at 300: USD 2.84 (the smallest amount that covers it), not USD 850', () => {
    // remaining with the line counted is 0 (it pays the bill exactly).
    expect(restInCurrency(0, { amountMinor: 85_000, currency: 'LKR' }, 'USD', { USD })).toBe(284);
    expect(restInCurrency(0, { amountMinor: 284, currency: 'USD' }, 'LKR', { USD })).toBe(85_200);
    // No rate for the new currency yet: emptied, not kept.
    expect(restInCurrency(0, { amountMinor: 85_000, currency: 'LKR' }, 'EUR', { USD })).toBeNull();
    // Another line already pays everything: nothing left for this one.
    expect(restInCurrency(-85_000, { amountMinor: 85_000, currency: 'LKR' }, 'USD', { USD })).toBe(0);
  });
});
