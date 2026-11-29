import { type PayMethod, acct, moneyAccount } from '../accounts';
import { type Ctx, DomainError, audit, stamp } from '../db';
import { type LineInput, cr, dr, post } from '../ledger';
import { assertMinor, mulDiv } from '../money';

export interface InventoryItemRow {
  id: string;
  name: string;
  unit: string;
  low_stock_milli: number;
  archived: number;
}

export interface StockLevel {
  /** Quantity on hand × 1000. */
  qtyMilli: number;
  /** Book value in LKR minor units. */
  valueMinor: number;
  /** Moving average cost of one unit in LKR minor units. */
  avgCostMinor: number;
}

export function addInventoryItem(ctx: Ctx, input: { name: string; unit?: string; lowStockMilli?: number }): string {
  if (!input.name.trim()) throw new DomainError('name_required');
  const id = ctx.newId();
  ctx.db.tx(() => {
    ctx.db.insert('inventory_items', {
      id,
      property_id: ctx.propertyId,
      name: input.name.trim(),
      unit: input.unit ?? 'pcs',
      low_stock_milli: input.lowStockMilli ?? 0,
      archived: 0,
      ...stamp(ctx),
    });
    audit(ctx, 'create', 'inventory_item', id, input);
  });
  return id;
}

export function updateInventoryItem(ctx: Ctx, id: string, patch: Partial<Pick<InventoryItemRow, 'name' | 'unit' | 'low_stock_milli' | 'archived'>>): void {
  ctx.db.tx(() => {
    ctx.db.update('inventory_items', id, { ...patch, ...stamp(ctx) });
    audit(ctx, 'update', 'inventory_item', id, patch);
  });
}

export function stockLevel(ctx: Ctx, itemId: string): StockLevel {
  const row = ctx.db.get<{ q: number; v: number }>(
    'SELECT COALESCE(SUM(qty_milli), 0) AS q, COALESCE(SUM(value_minor), 0) AS v FROM stock_movements WHERE item_id = ?',
    [itemId],
  ) ?? { q: 0, v: 0 };
  let avg = row.q > 0 && row.v > 0 ? mulDiv(row.v, 1000, row.q) : 0;
  if (avg === 0) {
    // Nothing on hand (or sold into negative): fall back to the last purchase price.
    const last = ctx.db.get<{ qty_milli: number; value_minor: number }>(
      "SELECT qty_milli, value_minor FROM stock_movements WHERE item_id = ? AND reason IN ('purchase', 'opening') AND qty_milli > 0 ORDER BY move_date DESC, created_at DESC LIMIT 1",
      [itemId],
    );
    if (last) avg = mulDiv(last.value_minor, 1000, last.qty_milli);
  }
  return { qtyMilli: row.q, valueMinor: row.v, avgCostMinor: avg };
}

/**
 * Quantity right after the most recent refill (a purchase or the starting stock), × 1000: everything
 * that moved up to and including that refill. Null when there has been no refill yet. Derived from
 * the stock movements, never stored.
 */
export function stockAtLastRefill(ctx: Ctx, itemId: string): number | null {
  // Same day and same instant (several rows in one action) keep the order they were written in.
  const moves = ctx.db.all<{ qty_milli: number; reason: string }>(
    'SELECT qty_milli, reason FROM stock_movements WHERE item_id = ? ORDER BY move_date, created_at, rowid',
    [itemId],
  );
  let running = 0;
  let atRefill: number | null = null;
  for (const m of moves) {
    running += m.qty_milli;
    if ((m.reason === 'purchase' || m.reason === 'opening') && m.qty_milli > 0) atRefill = running;
  }
  return atRefill;
}

const qtyText = (milli: number): string => (milli % 1000 === 0 ? String(milli / 1000) : (milli / 1000).toFixed(2));

/** "17 / 24": on hand now / right after the last refill. Just "17" before the first refill. */
export function stockFigure(s: { qtyMilli: number; refillMilli: number | null }): string {
  return s.refillMilli === null ? qtyText(s.qtyMilli) : `${qtyText(s.qtyMilli)} / ${qtyText(s.refillMilli)}`;
}

export interface InventoryView extends InventoryItemRow, StockLevel {
  low: boolean;
  /** Quantity right after the last refill (× 1000), null before the first one. */
  refillMilli: number | null;
}

export function listInventory(ctx: Ctx): InventoryView[] {
  return ctx.db
    .all<InventoryItemRow>('SELECT * FROM inventory_items WHERE property_id = ? AND archived = 0 ORDER BY name', [ctx.propertyId])
    .map((i) => {
      const level = stockLevel(ctx, i.id);
      return { ...i, ...level, low: level.qtyMilli <= i.low_stock_milli, refillMilli: stockAtLastRefill(ctx, i.id) };
    });
}

function move(ctx: Ctx, m: { itemId: string; date: string; qtyMilli: number; valueMinor: number; reason: string; entryId: string | null; refTable?: string; refId?: string }): void {
  ctx.db.insert('stock_movements', {
    id: ctx.newId(),
    property_id: ctx.propertyId,
    item_id: m.itemId,
    move_date: m.date,
    qty_milli: m.qtyMilli,
    value_minor: m.valueMinor,
    reason: m.reason,
    entry_id: m.entryId,
    ref_table: m.refTable ?? null,
    ref_id: m.refId ?? null,
    created_at: ctx.now(),
  });
}

/**
 * Cost of `qtyMilli` units leaving stock at moving-average cost. Emptying the shelf releases the
 * whole book value, so rounding never leaves cents behind on an empty item.
 */
export function costOfIssue(level: StockLevel, qtyMilli: number): number {
  if (level.qtyMilli > 0 && qtyMilli >= level.qtyMilli && level.valueMinor > 0) {
    const extra = qtyMilli - level.qtyMilli;
    return level.valueMinor + mulDiv(level.avgCostMinor, extra, 1000);
  }
  return mulDiv(level.avgCostMinor, qtyMilli, 1000);
}

/**
 * Used by `addExtra`: returns the Dr cost of sales / Cr inventory lines for a stock-linked sale and
 * a callback that records the stock movement once the entry id is known.
 */
export function issueStock(
  ctx: Ctx,
  o: { itemId: string; qtyMilli: number; date: string; cogsAccount: string; dims: Pick<LineInput, 'bookingId' | 'channelId' | 'extraItemId'> },
): { lines: LineInput[]; record: (entryId: string, refTable: string, refId: string) => void } {
  const cost = costOfIssue(stockLevel(ctx, o.itemId), o.qtyMilli);
  const lines = cost > 0 ? [dr(o.cogsAccount, cost, o.dims), cr(acct(ctx, 'inventory'), cost, { extraItemId: o.dims.extraItemId })] : [];
  return {
    lines,
    record: (entryId, refTable, refId) =>
      move(ctx, { itemId: o.itemId, date: o.date, qtyMilli: -o.qtyMilli, valueMinor: -cost, reason: 'sale', entryId, refTable, refId }),
  };
}

/** Put back what a voided sale took out (same quantity and value). */
export function restoreStock(ctx: Ctx, refTable: string, refId: string, entryId: string | null, date: string): void {
  const moves = ctx.db.all<{ item_id: string; qty_milli: number; value_minor: number }>(
    "SELECT item_id, qty_milli, value_minor FROM stock_movements WHERE ref_table = ? AND ref_id = ? AND reason = 'sale'",
    [refTable, refId],
  );
  for (const m of moves) {
    move(ctx, { itemId: m.item_id, date, qtyMilli: -m.qty_milli, valueMinor: -m.value_minor, reason: 'void', entryId, refTable, refId });
  }
}

export interface PurchaseInput {
  itemId: string;
  qtyMilli: number;
  /** Total cost of the purchase in LKR minor units. */
  totalCostMinor: number;
  date?: string;
  /** How it was paid; null = on credit (supplier payable). 'opening' = stock already owned at setup. */
  paid: PayMethod | 'opening' | null;
  supplierId?: string | null;
  memo?: string;
}

/** Event 10: Dr inventory / Cr cash, bank or supplier payables. */
export function purchaseStock(ctx: Ctx, input: PurchaseInput): string {
  assertMinor(input.totalCostMinor, 'cost');
  if (!(input.qtyMilli > 0)) throw new DomainError('invalid_quantity');
  if (input.totalCostMinor < 0) throw new DomainError('invalid_amount');
  return ctx.db.tx(() => {
    const date = input.date ?? ctx.today();
    let credit: LineInput;
    if (input.paid === 'opening') credit = cr(acct(ctx, 'owner_capital'), input.totalCostMinor);
    else if (input.paid === null) credit = cr(acct(ctx, 'supplier_payable'), input.totalCostMinor, { supplierId: input.supplierId ?? null });
    else credit = cr(moneyAccount(ctx, input.paid, 'LKR'), input.totalCostMinor, { cash: 'stock_purchase', cashRef: acct(ctx, 'inventory') });
    const moveId = ctx.newId();
    const entryId =
      input.totalCostMinor > 0
        ? post(ctx, {
            date,
            eventType: input.paid === 'opening' ? 'opening_stock' : 'stock_purchase',
            memo: input.memo ?? null,
            sourceTable: 'stock_movements',
            sourceId: moveId,
            lines: [dr(acct(ctx, 'inventory'), input.totalCostMinor), credit],
          })
        : null;
    ctx.db.insert('stock_movements', {
      id: moveId,
      property_id: ctx.propertyId,
      item_id: input.itemId,
      move_date: date,
      qty_milli: input.qtyMilli,
      value_minor: input.totalCostMinor,
      reason: input.paid === 'opening' ? 'opening' : 'purchase',
      entry_id: entryId,
      ref_table: null,
      ref_id: null,
      created_at: ctx.now(),
    });
    audit(ctx, 'stock_purchase', 'inventory_item', input.itemId, input);
    return moveId;
  });
}

/** Event 10: stock count. A shortfall is shrinkage expense at average cost; a surplus reverses it. */
export function countStock(ctx: Ctx, input: { itemId: string; countedMilli: number; date?: string }): { diffMilli: number; valueMinor: number } {
  if (input.countedMilli < 0) throw new DomainError('invalid_quantity');
  return ctx.db.tx(() => {
    const date = input.date ?? ctx.today();
    const level = stockLevel(ctx, input.itemId);
    const diff = input.countedMilli - level.qtyMilli;
    if (diff === 0) return { diffMilli: 0, valueMinor: 0 };
    // Counting down to zero clears the whole book value; otherwise value the difference at average cost.
    const value = input.countedMilli === 0 && level.valueMinor > 0 ? -level.valueMinor : mulDiv(level.avgCostMinor, diff, 1000);
    const moveId = ctx.newId();
    let entryId: string | null = null;
    if (value !== 0) {
      const inv = acct(ctx, 'inventory');
      const shrink = acct(ctx, 'exp_shrinkage');
      entryId = post(ctx, {
        date,
        eventType: 'stock_count',
        sourceTable: 'stock_movements',
        sourceId: moveId,
        lines: value < 0 ? [dr(shrink, -value), cr(inv, -value)] : [dr(inv, value), cr(shrink, value)],
      });
    }
    ctx.db.insert('stock_movements', {
      id: moveId,
      property_id: ctx.propertyId,
      item_id: input.itemId,
      move_date: date,
      qty_milli: diff,
      value_minor: value,
      reason: 'count',
      entry_id: entryId,
      ref_table: null,
      ref_id: null,
      created_at: ctx.now(),
    });
    audit(ctx, 'stock_count', 'inventory_item', input.itemId, { counted: input.countedMilli, book: level.qtyMilli });
    return { diffMilli: diff, valueMinor: value };
  });
}
