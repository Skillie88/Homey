import { type PayMethod, acct, moneyAccount } from '../accounts';
import { type Ctx, DomainError, audit } from '../db';
import { t } from '../i18n';
import { stableId } from '../ids';
import { type LineInput, dr, post, reverse } from '../ledger';
import { BASE_CURRENCY, RATE_ONE, fromBase, mulDiv, toBase } from '../money';
import { loadPricing, priceCharge } from '../pricing';
import { type ReceiptLine, type ReceiptPayload, type ReceiptRow, formatReceiptNumber, insertReceipt, totalsOf } from '../receipts';
import { chargeExtra } from './folio';
import { restoreStock } from './inventory';
import { type Tender, checkTender, tipIncomeLine } from './payments';
import { fxLines, splitOverpayment, tipNeedsAsk } from './settle';
import { type ExtraItemRow, getProperty, requireRate, setRate } from './setup';

/**
 * A sale to someone who is not staying: a basket of products paid at once. The whole basket is one
 * journal entry (its id is the sale id); its folio lines and payments carry that entry id, so a
 * sale needs no table of its own. Older one-product walk-in sales (`addExtra` with `paidNow`) are
 * sales in the same way.
 */

export interface BasketLine {
  extraItemId: string;
  qty?: number;
  qtyMilli?: number;
  /** Price of one; the product's price when left out. A correction keeps the price of the sale. */
  unitPriceMinor?: number;
}

export interface SellBasketInput {
  lines: BasketLine[];
  tenders: Tender[];
  /** Rates of this payment (LKR per unit × 1e6), as typed on the payment step. Saved as today's rate. */
  rates?: Record<string, number>;
  date?: string;
}

export interface SaleResult {
  saleId: string;
  /** LKR value of the basket. */
  dueBase: number;
  /** LKR value of everything received. */
  paidBase: number;
  /** LKR received above the basket, booked as tip income. */
  tip: number;
  /** LKR above the basket by less than the smallest unit of the foreign money paid in: rounding (FX), not a tip. */
  rounding: number;
}

export interface PricedBasketLine {
  extraItemId: string;
  qtyMilli: number;
  unitPriceMinor: number;
  grossMinor: number;
  currency: string;
  baseMinor: number;
}

/** "HH:MM" on the property's clock for an ISO instant. */
const localTime = (iso: string, tzOffsetMin: number) => new Date(Date.parse(iso) + tzOffsetMin * 60_000).toISOString().slice(11, 16);

const qtyMilliOf = (l: BasketLine) => l.qtyMilli ?? Math.round((l.qty ?? 1) * 1000);

/** What a basket costs the buyer, line by line and in LKR (service charge and tax included when on). */
export function priceBasket(ctx: Ctx, lines: BasketLine[], date = ctx.today()): { lines: PricedBasketLine[]; totalBase: number } {
  const cfg = loadPricing(ctx);
  const out = lines.map((l) => {
    const item = ctx.db.get<ExtraItemRow>('SELECT * FROM extra_items WHERE id = ?', [l.extraItemId]);
    if (!item) throw new DomainError('extra_not_found');
    const qtyMilli = qtyMilliOf(l);
    const unit = l.unitPriceMinor ?? item.price_minor;
    const gross = priceCharge(cfg, mulDiv(unit, qtyMilli, 1000), 'extras').gross;
    const rate = item.currency === BASE_CURRENCY ? RATE_ONE : requireRate(ctx, item.currency, null, date);
    return { extraItemId: item.id, qtyMilli, unitPriceMinor: unit, grossMinor: gross, currency: item.currency, baseMinor: toBase(gross, item.currency, rate) };
  });
  return { lines: out, totalBase: out.reduce((s, l) => s + l.baseMinor, 0) };
}

/** The payment of a sale against `dueBase`: each tender at the rate of the payment, the tip and any rounding. */
function salePayment(ctx: Ctx, dueBase: number, tenders: Tender[], rates: Record<string, number>, date: string) {
  const rateOf = (currency: string) => (currency === BASE_CURRENCY ? RATE_ONE : (rates[currency] ?? requireRate(ctx, currency, null, date)));
  const values = tenders.map((x) => toBase(x.amountMinor, x.currency, rateOf(x.currency)));
  const paidBase = values.reduce((s, v) => s + v, 0);
  const { tip, rounding } = splitOverpayment(paidBase - dueBase, tenders, Object.fromEntries(tenders.map((x) => [x.currency, rateOf(x.currency)])));
  return { rateOf, values, paidBase, tip, rounding };
}

/**
 * What "Confirm sale" will book for this basket and these tenders: the total, what is paid, what is
 * still short, the tip and any rounding. The sale screens show these figures. `askTip`: the tip is larger
 * than the basket and than a 5,000 note, so saving asks once (`tipNeedsAsk`).
 */
export function previewSale(
  ctx: Ctx,
  input: { lines: BasketLine[]; tenders: Tender[]; rates?: Record<string, number>; date?: string },
): { dueBase: number; paidBase: number; short: number; tip: number; rounding: number; askTip: boolean } {
  const date = input.date ?? ctx.today();
  const dueBase = input.lines.length > 0 ? priceBasket(ctx, input.lines, date).totalBase : 0;
  const known = input.tenders.filter((x) => x.currency === BASE_CURRENCY || (input.rates?.[x.currency] ?? 0) > 0);
  const { paidBase, tip, rounding } = salePayment(ctx, dueBase, known, input.rates ?? {}, date);
  return { dueBase, paidBase, short: Math.max(0, dueBase - paidBase), tip, rounding, askTip: tipNeedsAsk(tip, dueBase) };
}

/** Writes one sale: Dr money (each tender) / Cr revenue (each product) + Cr Tips (anything above). */
function postSale(ctx: Ctx, input: { lines: BasketLine[]; tenders: Tender[]; rates: Record<string, number>; date: string }): SaleResult {
  if (input.lines.length === 0) throw new DomainError('empty_basket');
  if (input.tenders.length === 0) throw new DomainError('payment_required');
  input.tenders.forEach(checkTender);
  const { date } = input;
  const saleId = ctx.newId();
  const charges = input.lines.map((l) => chargeExtra(ctx, { ...l, date, booking: null }));
  const dueBase = charges.reduce((s, c) => s + toBase(c.gross, c.currency, c.rateE6), 0);
  const { rateOf, values, paidBase, tip, rounding } = salePayment(ctx, dueBase, input.tenders, input.rates, date);
  // Nothing is left owing on a walk-in sale: there is no bill to carry it.
  if (paidBase < dueBase) throw new DomainError('sale_short', undefined, { amount: dueBase - paidBase });

  const lines: LineInput[] = [
    ...input.tenders.map((x, i) => dr(moneyAccount(ctx, x.method, x.currency), x.amountMinor, { currency: x.currency, rateE6: rateOf(x.currency), base: values[i], cash: 'guest_receipt' })),
    ...charges.flatMap((c) => c.lines),
    ...(tip > 0 ? [tipIncomeLine(ctx, tip)] : []),
    ...fxLines(ctx, rounding),
  ];
  post(ctx, { id: saleId, date, eventType: 'sale', sourceTable: 'sale', sourceId: saleId, lines });
  for (const c of charges) c.record(saleId);
  input.tenders.forEach((x, i) => {
    ctx.db.insert('payments', {
      id: ctx.newId(),
      property_id: ctx.propertyId,
      booking_id: null,
      kind: 'sale',
      pay_date: date,
      method: x.method,
      account_id: moneyAccount(ctx, x.method, x.currency),
      amount_minor: x.amountMinor,
      currency: x.currency,
      fx_rate_e6: rateOf(x.currency),
      base_minor: values[i],
      entry_id: saleId,
      ref_table: 'sale',
      ref_id: saleId,
      user_id: ctx.userId,
      created_at: ctx.now(),
    });
  });
  return { saleId, dueBase, paidBase, tip, rounding };
}

/**
 * Sell a whole basket at once and take the payment for it. The buyer pays at least the total; what
 * is paid above it is a tip (income of its own). Stock-linked products take their stock now.
 */
export function sellBasket(ctx: Ctx, input: SellBasketInput): SaleResult {
  return ctx.db.tx(() => {
    const date = input.date ?? ctx.today();
    for (const [currency, rate] of Object.entries(input.rates ?? {})) if (currency !== BASE_CURRENCY) setRate(ctx, currency, rate, date);
    const result = postSale(ctx, { lines: input.lines, tenders: input.tenders, rates: input.rates ?? {}, date });
    audit(ctx, 'sale', 'sale', result.saleId, { lines: input.lines, tenders: input.tenders, rates: input.rates ?? {}, due: result.dueBase, tip: result.tip });
    return result;
  });
}

export interface SaleLineView {
  id: string;
  extraItemId: string | null;
  key: string | null;
  name: string | null;
  icon: string | null;
  qtyMilli: number;
  unitPriceMinor: number;
  amountMinor: number;
  scMinor: number;
  taxMinor: number;
  grossMinor: number;
  currency: string;
}

export interface SalePaymentView {
  id: string;
  method: PayMethod;
  amountMinor: number;
  currency: string;
  rateE6: number;
  baseMinor: number;
}

export interface SaleView {
  id: string;
  date: string;
  /** "HH:MM" on the property's clock. */
  time: string;
  createdAt: string;
  lines: SaleLineView[];
  payments: SalePaymentView[];
  /** LKR value of what was sold. */
  totalBase: number;
  /** LKR value of what was received. */
  paidBase: number;
  /** LKR received above the total (tip income). */
  tip: number;
  /** LKR received above the total by less than the smallest unit of the foreign money paid: rounding. */
  rounding: number;
  /** False once the sale was changed (replaced by a new one) or cancelled. */
  live: boolean;
  /** The sale falls in a closed period: it cannot be changed any more. */
  locked: boolean;
}

/**
 * When a sale was first made. A changed sale is booked again (a new sale replaces the old one), but
 * for the owner it is still the sale of that moment: it keeps its time, not the time of the change.
 */
function soldAt(ctx: Ctx, saleId: string, createdAt: string): string {
  let at = createdAt;
  let id = saleId;
  for (let hops = 0; hops < 20; hops++) {
    const row = ctx.db.get<{ detail_json: string | null }>("SELECT detail_json FROM audit_log WHERE action = 'correct_sale' AND entity = 'sale' AND entity_id = ?", [id]);
    let from: unknown;
    try {
      from = row?.detail_json ? (JSON.parse(row.detail_json) as { from?: unknown }).from : undefined;
    } catch {
      from = undefined;
    }
    if (typeof from !== 'string') break;
    const first = ctx.db.scalar<string | null>("SELECT MIN(created_at) FROM folio_lines WHERE entry_id = ? AND booking_id IS NULL AND kind = 'extra'", [from], null);
    if (!first) break;
    at = first;
    id = from;
  }
  return at;
}

export function getSale(ctx: Ctx, saleId: string): SaleView {
  const lines = ctx.db.all<SaleLineView & { service_date: string; created_at: string; void_id: string | null }>(
    `SELECT f.id, f.extra_item_id AS extraItemId, x.key, x.name, x.icon, f.qty_milli AS qtyMilli, f.unit_price_minor AS unitPriceMinor,
            f.amount_minor AS amountMinor, f.sc_minor AS scMinor, f.tax_minor AS taxMinor, f.gross_minor AS grossMinor, f.currency,
            f.service_date, f.created_at, v.id AS void_id
       FROM folio_lines f
       LEFT JOIN extra_items x ON x.id = f.extra_item_id
       LEFT JOIN voids v ON v.target_table = 'folio_lines' AND v.target_id = f.id
      WHERE f.property_id = ? AND f.entry_id = ? AND f.booking_id IS NULL AND f.kind = 'extra'
      ORDER BY f.created_at, f.rowid`,
    [ctx.propertyId, saleId],
  );
  if (lines.length === 0) throw new DomainError('sale_not_found');
  const payments = ctx.db.all<SalePaymentView>(
    `SELECT id, method, amount_minor AS amountMinor, currency, fx_rate_e6 AS rateE6, base_minor AS baseMinor
       FROM payments WHERE property_id = ? AND entry_id = ? AND kind = 'sale' ORDER BY created_at, rowid`,
    [ctx.propertyId, saleId],
  );
  const credited = (key: string) => -ctx.db.scalar<number>('SELECT COALESCE(SUM(base_minor), 0) FROM journal_lines WHERE entry_id = ? AND account_id = ?', [saleId, acct(ctx, key)], 0);
  const tip = credited('rev_tips');
  // A walk-in sale has no exchange difference other than rounding of the foreign money paid in.
  const rounding = credited('exp_fx');
  const paidBase = payments.reduce((s, p) => s + p.baseMinor, 0);
  const property = getProperty(ctx);
  const date = lines[0].service_date;
  return {
    id: saleId,
    date,
    time: localTime(soldAt(ctx, saleId, lines[0].created_at), property.tz_offset_min),
    createdAt: lines[0].created_at,
    lines: lines.map(({ service_date: _d, created_at: _c, void_id: _v, ...l }) => l),
    payments,
    totalBase: paidBase - tip - rounding,
    paidBase,
    tip: tip === 0 ? 0 : tip,
    rounding: rounding === 0 ? 0 : rounding,
    live: lines.every((l) => l.void_id === null),
    locked: property.locked_through !== null && date <= property.locked_through,
  };
}

/** The day's walk-in sales that still stand, earliest first. */
export function listSales(ctx: Ctx, date = ctx.today()): SaleView[] {
  const ids = ctx.db.all<{ entry_id: string }>(
    `SELECT f.entry_id, MIN(f.created_at) AS at FROM folio_lines f
      WHERE f.property_id = ? AND f.booking_id IS NULL AND f.kind = 'extra' AND f.service_date = ?
        AND NOT EXISTS (SELECT 1 FROM voids v WHERE v.target_table = 'folio_lines' AND v.target_id = f.id)
      GROUP BY f.entry_id ORDER BY at`,
    [ctx.propertyId, date],
  );
  return ids.map((r) => getSale(ctx, r.entry_id)).sort((a, b) => a.time.localeCompare(b.time));
}

function changeable(ctx: Ctx, saleId: string): SaleView {
  const sale = getSale(ctx, saleId);
  if (!sale.live) throw new DomainError('already_void');
  if (sale.locked) throw new DomainError('period_locked', undefined, { date: getProperty(ctx).locked_through ?? '' });
  return sale;
}

/** Live (not yet credited) receipt of a sale, if one was given. */
export function saleReceipt(ctx: Ctx, saleId: string): ReceiptRow | null {
  return (
    ctx.db.get<ReceiptRow>(
      `SELECT * FROM receipts r WHERE r.property_id = ? AND r.booking_id IS NULL AND r.kind = 'receipt' AND r.payload_json LIKE ?
          AND NOT EXISTS (SELECT 1 FROM receipts c WHERE c.original_receipt_id = r.id)
        ORDER BY r.issued_at DESC LIMIT 1`,
      [ctx.propertyId, `%"saleId":"${saleId}"%`],
    ) ?? null
  );
}

/**
 * Take a sale off the books: the exact reverse of its entry (dated the sale's day), every line and
 * payment marked void, stock put back, and a credit note when a receipt was given.
 */
function undoSale(ctx: Ctx, sale: SaleView, reason: string): void {
  const reversal = reverse(ctx, sale.id, { memo: reason, eventType: 'sale_reversal', id: stableId(sale.id, 'reversal') });
  const voidRow = (table: string, id: string) =>
    ctx.db.insert('voids', {
      id: stableId(id, 'void'),
      property_id: ctx.propertyId,
      target_table: table,
      target_id: id,
      reason,
      reversal_entry_id: reversal,
      user_id: ctx.userId,
      created_at: ctx.now(),
    });
  for (const l of sale.lines) {
    voidRow('folio_lines', l.id);
    restoreStock(ctx, 'folio_lines', l.id, reversal, sale.date);
  }
  for (const p of sale.payments) voidRow('payments', p.id);

  const receipt = saleReceipt(ctx, sale.id);
  if (receipt) {
    const orig = JSON.parse(receipt.payload_json) as ReceiptPayload;
    const negated = orig.lines.map((l) => ({ ...l, amountMinor: -l.amountMinor, scMinor: -l.scMinor, taxMinor: -l.taxMinor, grossMinor: -l.grossMinor }));
    const note = insertReceipt(ctx, 'credit_note', null, receipt.id, (number) => ({
      ...orig,
      kind: 'credit_note',
      number,
      issuedAt: ctx.now(),
      date: ctx.today(),
      lines: negated,
      lineIds: [],
      totals: totalsOf(negated),
      payments: [],
      paymentIds: [],
      balances: [],
      tip: 0,
      originalNumber: orig.number,
      reason,
      creditedLineIds: orig.lineIds,
    }));
    audit(ctx, 'issue', 'credit_note', note.id, { number: formatReceiptNumber(note.series, note.number), original: orig.number, reason });
  }
}

const defaultReason = (ctx: Ctx, key: 'sale_changed' | 'sale_cancelled') => t(getProperty(ctx).default_language, `receipt.${key}`);

/**
 * What the buyer pays after a change, when the screen does not say otherwise: the tip stays what it
 * was and the difference is handed back (or taken) in the sale's own money, LKR first.
 */
export function correctionTenders(ctx: Ctx, saleId: string, lines: BasketLine[]): Tender[] {
  const sale = getSale(ctx, saleId);
  const due = priceBasket(ctx, withSalePrices(sale, lines), sale.date).totalBase;
  let diff = sale.paidBase - (due + sale.tip + sale.rounding);
  const tenders = sale.payments.map((p) => ({ amountMinor: p.amountMinor, currency: p.currency, method: p.method, rateE6: p.rateE6, base: p.baseMinor }));
  if (diff < 0) {
    const lkr = tenders.find((x) => x.currency === BASE_CURRENCY);
    if (lkr) lkr.amountMinor += -diff;
    else tenders.push({ amountMinor: -diff, currency: BASE_CURRENCY, method: 'cash', rateE6: RATE_ONE, base: -diff });
    diff = 0;
  }
  const order = [...tenders].sort((a, b) => Number(b.currency === BASE_CURRENCY) - Number(a.currency === BASE_CURRENCY) || b.base - a.base);
  for (const x of order) {
    if (diff <= 0) break;
    const cut = Math.min(diff, x.base);
    // Foreign money: hand back a little less rather than more, so the payment never falls short.
    let back = x.currency === BASE_CURRENCY ? cut : fromBase(cut, x.currency, x.rateE6);
    if (x.currency !== BASE_CURRENCY && toBase(back, x.currency, x.rateE6) > cut) back -= 1;
    x.amountMinor -= Math.min(back, x.amountMinor);
    diff -= cut;
  }
  return tenders.filter((x) => x.amountMinor > 0).map(({ amountMinor, currency, method }) => ({ amountMinor, currency, method }));
}

/** Products already on the sale keep the price they were sold at. */
function withSalePrices(sale: SaleView, lines: BasketLine[]): BasketLine[] {
  return lines.map((l) => {
    const orig = sale.lines.find((x) => x.extraItemId === l.extraItemId);
    return l.unitPriceMinor === undefined && orig ? { ...l, unitPriceMinor: orig.unitPriceMinor } : l;
  });
}

export interface CorrectSaleInput {
  /** The basket as it should have been (change a quantity, leave a product out). */
  lines: BasketLine[];
  /** How it was paid; when left out, the tip stays and the difference goes back in the same money. */
  tenders?: Tender[];
  /** Rates for foreign money in `tenders`; the sale's own rates are used for currencies left out. */
  rates?: Record<string, number>;
  reason?: string;
}

/**
 * Change a sale afterwards. Money records are never edited: the old sale is reversed in full (stock
 * back, credit note for a given receipt) and the sale as it should be is booked on the same day.
 * Returns the id of the new sale. Not allowed in a closed period.
 */
export function correctSale(ctx: Ctx, saleId: string, input: CorrectSaleInput): string {
  return ctx.db.tx(() => {
    const sale = changeable(ctx, saleId);
    const lines = withSalePrices(sale, input.lines.filter((l) => qtyMilliOf(l) !== 0));
    if (lines.length === 0) throw new DomainError('empty_basket');
    const tenders = input.tenders ?? correctionTenders(ctx, saleId, lines);
    const rates = { ...Object.fromEntries(sale.payments.filter((p) => p.currency !== BASE_CURRENCY).map((p) => [p.currency, p.rateE6])), ...(input.rates ?? {}) };
    const reason = input.reason?.trim() || defaultReason(ctx, 'sale_changed');
    undoSale(ctx, sale, reason);
    const next = postSale(ctx, { lines, tenders, rates, date: sale.date });
    audit(ctx, 'correct_sale', 'sale', next.saleId, { from: saleId, reason, lines, tenders, due: next.dueBase, tip: next.tip });
    return next.saleId;
  });
}

/** Cancel a whole sale: reversed in full, stock back, nothing left on any account. */
export function cancelSale(ctx: Ctx, saleId: string, reason?: string): void {
  ctx.db.tx(() => {
    const sale = changeable(ctx, saleId);
    const why = reason?.trim() || defaultReason(ctx, 'sale_cancelled');
    undoSale(ctx, sale, why);
    audit(ctx, 'cancel_sale', 'sale', saleId, { reason: why });
  });
}

/** Receipt for a sale: every product, the total, the payment and the tip. Given once; asked again, the same one. */
export function issueSaleReceipt(ctx: Ctx, saleId: string, opts: { language?: ReceiptPayload['language'] } = {}): ReceiptRow {
  return ctx.db.tx(() => {
    const existing = saleReceipt(ctx, saleId);
    if (existing) return existing;
    const sale = getSale(ctx, saleId);
    if (!sale.live) throw new DomainError('already_void');
    const property = getProperty(ctx);
    const lines: ReceiptLine[] = sale.lines.map((l) => ({
      id: l.id,
      kind: 'extra',
      date: sale.date,
      itemKey: l.key,
      name: l.name,
      description: null,
      qtyMilli: l.qtyMilli,
      unitPriceMinor: l.unitPriceMinor,
      amountMinor: l.amountMinor,
      scMinor: l.scMinor,
      taxMinor: l.taxMinor,
      grossMinor: l.grossMinor,
      currency: l.currency,
      platformPaid: false,
    }));
    const row = insertReceipt(ctx, 'receipt', null, null, (number) => ({
      v: 1,
      kind: 'receipt',
      number,
      issuedAt: ctx.now(),
      date: sale.date,
      language: opts.language ?? property.default_language,
      property: { name: property.name, footer: property.receipt_footer },
      guest: { name: '', country: null },
      booking: null,
      saleId,
      lines,
      lineIds: lines.map((l) => l.id),
      totals: totalsOf(lines),
      payments: sale.payments.map((p) => ({ id: p.id, kind: 'sale', date: sale.date, method: p.method, amountMinor: p.amountMinor, currency: p.currency, rateE6: p.rateE6 })),
      paymentIds: sale.payments.map((p) => p.id),
      balances: [],
      ...(sale.tip > 0 ? { tip: sale.tip } : {}),
    }));
    audit(ctx, 'issue', 'receipt', row.id, { number: formatReceiptNumber(row.series, row.number), saleId });
    return row;
  });
}
