import { describe, expect, it } from 'vitest';
import { addedOnTop, loadPricing, setGuestTax, stayGrossOf, updateProperty } from '../src';
import { world } from './helpers';

describe('what a price line has added on top, so it adds up to the total next to it', () => {
  it('nothing on a new property; tax on top; tax inside the price is not added; service charge', () => {
    const w = world('2026-11-30');
    expect(addedOnTop(loadPricing(w.ctx), 'rooms')).toEqual({ serviceCharge: false, tax: false });
    setGuestTax(w.ctx, { rateBps: 1800, inclusive: true, name: 'VAT' });
    expect(addedOnTop(loadPricing(w.ctx), 'rooms')).toEqual({ serviceCharge: false, tax: false });
    setGuestTax(w.ctx, { rateBps: 1800, inclusive: false, name: 'VAT' });
    updateProperty(w.ctx, { service_charge_bps: 1000 });
    expect(addedOnTop(loadPricing(w.ctx), 'rooms')).toEqual({ serviceCharge: true, tax: true });
    // The retester's line: 1 × 8,000 + 2 × 15,000 is 38,000 before, 48,640 with them added.
    expect(stayGrossOf(w.ctx, [800_000, 1_500_000, 1_500_000])).toBe(4_864_000);
  });
});
