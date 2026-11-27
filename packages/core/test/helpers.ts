import { expect } from 'vitest';
import {
  type Ctx,
  type Db,
  DICTS,
  acct,
  addExtraItem,
  addGuest,
  addInventoryItem,
  addRoom,
  buckets,
  createProperty,
  profitAndLoss,
  purchaseStock,
  seedExtras,
  setRate,
  stableId,
  trialBalance,
  updateExtraItem,
  verifyLedger,
} from '../src';
import { nodeRandom, openNodeDb } from '../src/drivers/node';

export interface World {
  db: Db;
  ctx: Ctx;
  /** Move the clock to 11:30 Sri Lanka time on this business date. */
  setDate(date: string): void;
  rooms: { lkr: string; usd: string; third: string };
  channel(key: string): string;
  extra(key: string): string;
}

export const USD = 300_000_000; // LKR 300.00 per USD
export const EUR = 330_000_000;

/** A fresh property: three rooms, default extras, USD 300 / EUR 330, starting on `date`. */
export function world(date = '2026-11-01', opts: { series?: string; db?: Db } = {}): World {
  const db = opts.db ?? openNodeDb();
  let now = new Date(`${date}T06:00:00Z`);
  const ctx = createProperty(db, { random: nodeRandom, clock: () => now }, { name: 'Palm Rest', series: opts.series });
  const rooms = {
    lkr: addRoom(ctx, { name: 'Room 1', baseRateMinor: 900_000, currency: 'LKR' }),
    usd: addRoom(ctx, { name: 'Room 2', baseRateMinor: 3_000, currency: 'USD' }),
    third: addRoom(ctx, { name: 'Room 3', baseRateMinor: 1_200_000, currency: 'LKR' }),
  };
  seedExtras(ctx, DICTS.en.extras as Record<string, string>);
  setRate(ctx, 'USD', USD);
  setRate(ctx, 'EUR', EUR);
  return {
    db,
    ctx,
    setDate: (d) => {
      now = new Date(`${d}T06:00:00Z`);
    },
    rooms,
    channel: (key) => stableId(ctx.propertyId, 'channel', key),
    extra: (key) => stableId(ctx.propertyId, 'extra', key),
  };
}

export function guest(w: World, name = 'Anna Schmidt', language?: string): string {
  return addGuest(w.ctx, { name, country: 'DE', phone: '+49 151 1234567', language });
}

/** Links the default "water" extra to a stock item bought at LKR 80 a bottle. */
export function stockWater(w: World, bottles = 24, costEach = 8_000): string {
  const itemId = addInventoryItem(w.ctx, { name: 'Water 1L', unit: 'bottle', lowStockMilli: 6_000 });
  purchaseStock(w.ctx, { itemId, qtyMilli: bottles * 1000, totalCostMinor: bottles * costEach, paid: 'cash' });
  updateExtraItem(w.ctx, w.extra('water'), { inventory_item_id: itemId, stock_qty_milli: 1000 });
  return itemId;
}

/** Signed LKR balance of an account (+ debit). */
export function balance(ctx: Ctx, key: string, filter: { bookingId?: string; channelId?: string } = {}): number {
  return buckets(ctx, { account: acct(ctx, key), ...filter }).reduce((s, b) => s + b.base, 0);
}

/** Signed balance in the account's transaction currency. */
export function balanceIn(ctx: Ctx, key: string, currency: string, filter: { bookingId?: string; channelId?: string } = {}): number {
  return buckets(ctx, { account: acct(ctx, key), ...filter }).find((b) => b.currency === currency)?.txn ?? 0;
}

export function revenue(ctx: Ctx, from = '2000-01-01', to = '2999-12-31'): number {
  return profitAndLoss(ctx, from, to).totalRevenue;
}

/** Every acceptance test ends here: trial balance = 0, overall and per entry. */
export function expectBalanced(ctx: Ctx): void {
  const check = verifyLedger(ctx);
  expect(check.unbalancedEntries).toEqual([]);
  expect(check.total).toBe(0);
  expect(check.lkrMismatches).toBe(0);
  const tb = trialBalance(ctx);
  expect(tb.difference).toBe(0);
  expect(tb.totalDebit).toBe(tb.totalCredit);
}

export { addExtraItem };
