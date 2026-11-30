import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { acct } from './accounts';
import { type Ctx, DomainError, audit } from './db';
import { getFolio, voidFolioLine } from './events/folio';
import { getProperty } from './events/setup';
import { LANGS, type Lang, defaultExtraName, t } from './i18n';
import { formatAmount, rateToDecimal } from './money';

export interface ReceiptLine {
  id: string;
  kind: string;
  date: string;
  itemKey: string | null;
  name: string | null;
  description: string | null;
  qtyMilli: number;
  unitPriceMinor: number;
  amountMinor: number;
  scMinor: number;
  taxMinor: number;
  grossMinor: number;
  currency: string;
  platformPaid: boolean;
}

export interface ReceiptPayload {
  v: 1;
  kind: 'receipt' | 'credit_note';
  number: string;
  issuedAt: string;
  date: string;
  language: Lang;
  property: { name: string; footer: string | null };
  guest: { name: string; country: string | null };
  /** Null on a receipt for a walk-in sale. */
  booking: { id: string; ref: string | null; room: string; checkIn: string; checkOut: string; channel: string } | null;
  /** Walk-in sale this receipt is for (the sale's journal entry id). */
  saleId?: string;
  /** LKR paid above the bill, booked as tip income. Absent or 0 = no tip. */
  tip?: number;
  lines: ReceiptLine[];
  lineIds: string[];
  totals: Array<{ currency: string; subtotal: number; serviceCharge: number; tax: number; total: number }>;
  payments: Array<{ id: string; kind: string; date: string; method: string; amountMinor: number; currency: string; rateE6: number }>;
  paymentIds: string[];
  balances: Array<{ currency: string; amount: number }>;
  /** Credit notes only. */
  originalNumber?: string;
  reason?: string;
  creditedLineIds?: string[];
}

export interface ReceiptRow {
  id: string;
  series: string;
  number: number;
  kind: 'receipt' | 'credit_note';
  booking_id: string | null;
  original_receipt_id: string | null;
  language: Lang;
  issued_at: string;
  payload_json: string;
  sha256: string;
}

export function formatReceiptNumber(series: string, n: number): string {
  return `${series}-${String(n).padStart(6, '0')}`;
}

function deviceSeries(ctx: Ctx): string {
  return ctx.db.scalar<string>('SELECT series FROM devices WHERE id = ?', [ctx.deviceId], 'A');
}

/**
 * Next number of this device's series. Runs inside the issuing transaction, so if anything after it
 * fails the increment rolls back too and no number is ever skipped.
 */
function nextNumber(ctx: Ctx, series: string): number {
  const name = `receipt:${series}`;
  const current = ctx.db.scalar<number>('SELECT next_value FROM sequences WHERE name = ?', [name], 0);
  const fromRows = ctx.db.scalar<number>('SELECT COALESCE(MAX(number), 0) FROM receipts WHERE property_id = ? AND series = ?', [ctx.propertyId, series], 0);
  const n = Math.max(current, fromRows + 1);
  ctx.db.run('INSERT INTO sequences (name, next_value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET next_value = excluded.next_value', [name, n + 1]);
  return n;
}

export function totalsOf(lines: ReceiptLine[]): ReceiptPayload['totals'] {
  const map = new Map<string, { subtotal: number; serviceCharge: number; tax: number; total: number }>();
  for (const l of lines) {
    if (l.platformPaid) continue;
    const tot = map.get(l.currency) ?? { subtotal: 0, serviceCharge: 0, tax: 0, total: 0 };
    tot.subtotal += l.grossMinor - l.scMinor - exclusiveTax(l);
    tot.serviceCharge += l.scMinor;
    tot.tax += exclusiveTax(l);
    tot.total += l.grossMinor;
    map.set(l.currency, tot);
  }
  return [...map.entries()].map(([currency, v]) => ({ currency, ...v }));
}

/** Tax added on top of the listed price (inclusive tax is already inside the price shown). */
function exclusiveTax(l: ReceiptLine): number {
  return l.grossMinor - l.amountMinor - l.scMinor;
}

export function insertReceipt(ctx: Ctx, kind: 'receipt' | 'credit_note', bookingId: string | null, originalId: string | null, build: (number: string) => ReceiptPayload): ReceiptRow {
  const series = deviceSeries(ctx);
  const number = nextNumber(ctx, series);
  const payload = build(formatReceiptNumber(series, number));
  const json = JSON.stringify(payload);
  const row: ReceiptRow = {
    id: ctx.newId(),
    series,
    number,
    kind,
    booking_id: bookingId,
    original_receipt_id: originalId,
    language: payload.language,
    issued_at: payload.issuedAt,
    payload_json: json,
    sha256: bytesToHex(sha256(utf8ToBytes(json))),
  };
  ctx.db.insert('receipts', { ...row, property_id: ctx.propertyId, user_id: ctx.userId });
  return row;
}

/**
 * Issue a receipt: an immutable snapshot of the folio with the next gapless number.
 * The language is the guest's (or the one chosen here), independent of the app language.
 */
export function issueReceipt(ctx: Ctx, bookingId: string, opts: { language?: Lang } = {}): ReceiptRow {
  return ctx.db.tx(() => {
    const folio = getFolio(ctx, bookingId);
    const property = getProperty(ctx);
    const guest = ctx.db.get<{ name: string; country: string | null; language: Lang | null }>('SELECT name, country, language FROM guests WHERE id = ?', [folio.booking.guest_id]);
    const language = opts.language ?? guest?.language ?? property.default_language;
    const lines: ReceiptLine[] = folio.lines
      .filter((l) => !l.voided)
      .map((l) => ({
        id: l.id,
        kind: l.kind,
        date: l.service_date,
        itemKey: l.item_key,
        name: l.item_name,
        description: l.description,
        qtyMilli: l.qty_milli,
        unitPriceMinor: l.unit_price_minor,
        amountMinor: l.amount_minor,
        scMinor: l.sc_minor,
        taxMinor: l.tax_minor,
        grossMinor: l.gross_minor,
        currency: l.currency,
        platformPaid: l.platformPaid,
      }));
    if (lines.length === 0) throw new DomainError('nothing_to_receipt');
    const payments = folio.payments.filter((p) => !p.voided && p.kind !== 'tip');
    // Paid above the bill at checkout: tip income on this booking (tips for staff are not shown).
    const tip = -ctx.db.scalar<number>('SELECT COALESCE(SUM(base_minor), 0) FROM journal_lines WHERE account_id = ? AND booking_id = ?', [acct(ctx, 'rev_tips'), bookingId], 0);
    const row = insertReceipt(ctx, 'receipt', bookingId, null, (number) => ({
      v: 1,
      kind: 'receipt',
      number,
      issuedAt: ctx.now(),
      date: ctx.today(),
      language,
      property: { name: property.name, footer: property.receipt_footer },
      guest: { name: guest?.name ?? '', country: guest?.country ?? null },
      booking: {
        id: bookingId,
        ref: folio.booking.booking_ref,
        room: folio.booking.room_name,
        checkIn: folio.booking.check_in,
        checkOut: folio.booking.check_out,
        channel: folio.booking.channel_name,
      },
      lines,
      lineIds: lines.map((l) => l.id),
      totals: totalsOf(lines),
      payments: payments.map((p) => ({ id: p.id, kind: p.kind, date: p.pay_date, method: p.method, amountMinor: p.amount_minor, currency: p.currency, rateE6: p.fx_rate_e6 })),
      paymentIds: payments.map((p) => p.id),
      balances: [...folio.balances.map((b) => ({ currency: b.currency, amount: b.txn })), ...folio.deposits.map((d) => ({ currency: d.currency, amount: -d.amount }))],
      ...(tip > 0 ? { tip } : {}),
    }));
    audit(ctx, 'issue', 'receipt', row.id, { number: formatReceiptNumber(row.series, row.number), bookingId });
    return row;
  });
}

/** Lines of `orig` that are still on the books (not voided by an earlier credit note or a change). */
function liveLines(ctx: Ctx, orig: ReceiptPayload): ReceiptLine[] {
  return orig.lines.filter((l) => !ctx.db.get("SELECT id FROM voids WHERE target_table = 'folio_lines' AND target_id = ?", [l.id]));
}

/** The newest receipt (not credit note) of a stay: the one that shows the bill as it stands. */
function latestReceiptId(ctx: Ctx, bookingId: string): string | null {
  return ctx.db.scalar<string | null>("SELECT id FROM receipts WHERE booking_id = ? AND kind = 'receipt' ORDER BY issued_at DESC, number DESC LIMIT 1", [bookingId], null);
}

/**
 * The lines a credit note can still take off this receipt: a stay's newest receipt (an older one was
 * replaced by it), and only lines that are still on the books. Empty for a walk-in sale (changed on
 * the sale itself), a credit note, or a receipt whose every line was credited.
 */
export function creditableLines(ctx: Ctx, receiptId: string): ReceiptLine[] {
  const row = getReceipt(ctx, receiptId);
  if (row.kind !== 'receipt' || !row.booking_id || latestReceiptId(ctx, row.booking_id) !== row.id) return [];
  return liveLines(ctx, JSON.parse(row.payload_json) as ReceiptPayload);
}

export interface CreditNotePreview {
  /** The chosen lines, as they stand on the receipt. */
  lines: ReceiptLine[];
  /** What comes off the guest's bill per currency (positive; platform-paid nights are not the guest's). */
  credited: Array<{ currency: string; amount: number }>;
  /** The guest's bill afterwards per currency: + still owed, − credit for the guest. Empty = nothing either way. */
  balances: Array<{ currency: string; amount: number }>;
}

/** What a credit note for these lines would do to the guest's bill, before the owner confirms it. */
export function previewCreditNote(ctx: Ctx, receiptId: string, lineIds: string[]): CreditNotePreview {
  const wanted = new Set(lineIds);
  const lines = creditableLines(ctx, receiptId).filter((l) => wanted.has(l.id));
  const row = getReceipt(ctx, receiptId);
  const off = new Map<string, number>();
  for (const l of lines) if (!l.platformPaid) off.set(l.currency, (off.get(l.currency) ?? 0) + l.grossMinor);
  const after = new Map<string, number>();
  for (const b of row.booking_id ? getFolio(ctx, row.booking_id).balances : []) after.set(b.currency, (after.get(b.currency) ?? 0) + b.txn);
  for (const [currency, amount] of off) after.set(currency, (after.get(currency) ?? 0) - amount);
  return {
    lines,
    credited: [...off.entries()].filter(([, a]) => a !== 0).map(([currency, amount]) => ({ currency, amount })),
    balances: [...after.entries()].filter(([, a]) => a !== 0).map(([currency, amount]) => ({ currency, amount })),
  };
}

/**
 * Correct an issued receipt. The original row is never touched: the charges the owner chose as wrong
 * are reversed in the ledger and a credit note with the next number in the same series documents
 * them; the rest of the stay stays in the books. `lineIds` left out means the whole receipt.
 */
export function issueCreditNote(ctx: Ctx, receiptId: string, input: { reason: string; lineIds?: string[] }): ReceiptRow {
  if (!input.reason.trim()) throw new DomainError('reason_required');
  if (input.lineIds && input.lineIds.length === 0) throw new DomainError('choose_lines');
  return ctx.db.tx(() => {
    const original = getReceipt(ctx, receiptId);
    if (original.kind !== 'receipt') throw new DomainError('not_a_receipt');
    const orig = JSON.parse(original.payload_json) as ReceiptPayload;
    // A walk-in sale is corrected on the sale itself, which also issues the credit note.
    if (!orig.booking) throw new DomainError('use_correct_sale');
    const booking = orig.booking;
    const wanted = new Set(input.lineIds ?? orig.lineIds);
    const live = creditableLines(ctx, receiptId).filter((l) => wanted.has(l.id));
    if (live.length === 0) throw new DomainError('already_credited');
    for (const l of live) voidFolioLine(ctx, l.id, input.reason, { viaCreditNote: true });

    const negated = live.map((l) => ({ ...l, amountMinor: -l.amountMinor, scMinor: -l.scMinor, taxMinor: -l.taxMinor, grossMinor: -l.grossMinor }));
    const folio = getFolio(ctx, booking.id);
    const row = insertReceipt(ctx, 'credit_note', booking.id, receiptId, (number) => ({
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
      balances: folio.balances.map((b) => ({ currency: b.currency, amount: b.txn })),
      originalNumber: orig.number,
      reason: input.reason.trim(),
      creditedLineIds: live.map((l) => l.id),
    }));
    audit(ctx, 'issue', 'credit_note', row.id, { number: formatReceiptNumber(row.series, row.number), original: orig.number, reason: input.reason, lines: live.length, of: orig.lines.length });
    return row;
  });
}

/**
 * A stay whose newest document is a credit note is being corrected: whatever was right must be put
 * back on the bill (nights, extras) and a new receipt given, also after the guest has left.
 * Null when there is nothing to finish. Credit notes of every version count, also whole receipts.
 */
export function bookingCorrection(ctx: Ctx, bookingId: string): { creditNoteId: string; number: string; originalNumber: string | null } | null {
  const last = ctx.db.get<ReceiptRow>('SELECT * FROM receipts WHERE booking_id = ? ORDER BY issued_at DESC, number DESC LIMIT 1', [bookingId]);
  if (!last || last.kind !== 'credit_note') return null;
  const p = JSON.parse(last.payload_json) as ReceiptPayload;
  return { creditNoteId: last.id, number: p.number, originalNumber: p.originalNumber ?? null };
}

export function getReceipt(ctx: Ctx, id: string): ReceiptRow {
  const r = ctx.db.get<ReceiptRow>('SELECT * FROM receipts WHERE id = ?', [id]);
  if (!r) throw new DomainError('receipt_not_found');
  return r;
}

export function listReceipts(ctx: Ctx, opts: { bookingId?: string; limit?: number } = {}): ReceiptRow[] {
  return opts.bookingId
    ? ctx.db.all<ReceiptRow>('SELECT * FROM receipts WHERE booking_id = ? ORDER BY series, number', [opts.bookingId])
    : ctx.db.all<ReceiptRow>('SELECT * FROM receipts WHERE property_id = ? ORDER BY issued_at DESC LIMIT ?', [ctx.propertyId, opts.limit ?? 200]);
}

/** True when the stored payload still matches its hash (tamper / corruption check). */
export function verifyReceipt(row: Pick<ReceiptRow, 'payload_json' | 'sha256'>): boolean {
  return bytesToHex(sha256(utf8ToBytes(row.payload_json))) === row.sha256;
}

// ---------------------------------------------------------------- rendering

/**
 * The reason of a discount line, or null when it has none of its own: a discount typed without a reason is
 * stored under the word "Discount" (in the app's language), which the bill and the receipt say once.
 */
export function discountReason(description: string | null | undefined): string | null {
  const text = description?.trim();
  return !text || LANGS.some((x) => t(x, 'receipt.discount') === text) ? null : text;
}

/** The name of a receipt line as the receipt prints it ("Room night", "Breakfast", "Discount (reason)"). */
export function receiptLineLabel(l: ReceiptLine, lang: Lang): string {
  if (l.kind === 'night') return t(lang, 'receipt.night');
  if (l.kind === 'discount') {
    const reason = discountReason(l.description);
    return `${t(lang, 'receipt.discount')}${reason ? ` (${reason})` : ''}`;
  }
  if (l.kind === 'fee') return t(lang, `receipt.${l.description === 'no_show_fee' ? 'no_show_fee' : 'cancellation_fee'}`);
  if (l.kind === 'ride') {
    try {
      const meta = JSON.parse(l.description ?? '{}') as { text?: string };
      return defaultExtraName(l.itemKey, l.name, lang) ?? meta.text ?? t(lang, 'receipt.ride');
    } catch {
      return t(lang, 'receipt.ride');
    }
  }
  return defaultExtraName(l.itemKey, l.name, lang) ?? l.name ?? '';
}

const qty = (milli: number) => (milli % 1000 === 0 ? String(milli / 1000) : (milli / 1000).toFixed(2));
const money = (minor: number, currency: string) => `${currency} ${formatAmount(minor, currency)}`;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

interface Group {
  label: string;
  qtyMilli: number;
  unit: number;
  gross: number;
  currency: string;
  platformPaid: boolean;
}

/** Collapse identical lines (3 nights at the same rate, 4 waters) into one row with a quantity. */
function groupLines(p: ReceiptPayload): Group[] {
  const groups = new Map<string, Group>();
  for (const l of p.lines) {
    if (l.kind === 'ride' && l.grossMinor === 0) continue;
    const label = receiptLineLabel(l, p.language);
    const key = [l.kind, label, l.unitPriceMinor, l.currency, l.platformPaid].join('|');
    const g = groups.get(key) ?? { label, qtyMilli: 0, unit: l.unitPriceMinor, gross: 0, currency: l.currency, platformPaid: l.platformPaid };
    g.qtyMilli += l.kind === 'discount' ? 0 : l.qtyMilli;
    g.gross += l.amountMinor;
    groups.set(key, g);
  }
  const rank: Record<string, number> = { night: 0, extra: 1, ride: 2, fee: 3, discount: 4 };
  return [...groups.entries()]
    .sort(([a], [b]) => (rank[a.split('|')[0]] ?? 9) - (rank[b.split('|')[0]] ?? 9))
    .map(([, g]) => g);
}

/** Plain-text receipt: WhatsApp message body and 58 mm thermal printing (32 characters wide). */
export function renderReceiptText(p: ReceiptPayload, width = 32): string {
  const L = p.language;
  const rule = '-'.repeat(width);
  const pair = (a: string, b: string) => (a.length + b.length + 1 > width ? `${a}\n${b.padStart(width)}` : a + b.padStart(width - a.length));
  const out: string[] = [];
  out.push(p.property.name, t(L, p.kind === 'credit_note' ? 'receipt.credit_note' : 'receipt.title'), `${t(L, 'receipt.number')}: ${p.number}`, `${t(L, 'receipt.date')}: ${p.date}`);
  if (p.originalNumber) out.push(`${t(L, 'receipt.corrects')}: ${p.originalNumber}`);
  if (p.reason) out.push(`${t(L, 'receipt.reason')}: ${p.reason}`);
  if (p.booking) {
    out.push(rule, `${t(L, 'receipt.guest')}: ${p.guest.name}`, `${t(L, 'receipt.room')}: ${p.booking.room}`, `${t(L, 'receipt.stay')}: ${p.booking.checkIn} - ${p.booking.checkOut}`);
    if (p.booking.ref) out.push(`${t(L, 'receipt.ref')}: ${p.booking.ref}`);
  } else out.push(t(L, 'receipt.sale'));
  out.push(rule);
  for (const g of groupLines(p)) {
    const head = g.qtyMilli > 1000 ? `${qty(g.qtyMilli)} x ${g.label}` : g.label;
    out.push(pair(head, g.platformPaid ? t(L, 'receipt.paid_via', { channel: p.booking?.channel ?? '' }) : money(g.gross, g.currency)));
  }
  out.push(rule);
  for (const tot of p.totals) {
    if (tot.serviceCharge !== 0) out.push(pair(t(L, 'receipt.service_charge'), money(tot.serviceCharge, tot.currency)));
    if (tot.tax !== 0) out.push(pair(t(L, 'receipt.tax'), money(tot.tax, tot.currency)));
    out.push(pair(t(L, 'receipt.total'), money(tot.total, tot.currency)));
  }
  if (p.payments.length > 0) {
    out.push(rule);
    for (const pay of p.payments) {
      const label = `${t(L, `receipt.pay_${pay.kind}`)} (${t(L, `methods.${pay.method}`)})`;
      out.push(pair(label, money(pay.amountMinor, pay.currency)));
      if (pay.currency !== 'LKR') out.push(`  @ ${rateToDecimal(pay.rateE6).toFixed(2)}`);
    }
    if (p.tip) out.push(pair(t(L, 'receipt.tip'), money(p.tip, 'LKR')));
  }
  if (p.kind === 'receipt') {
    out.push(rule);
    const open = p.balances.filter((b) => b.amount !== 0);
    if (open.length === 0) out.push(pair(t(L, 'receipt.balance'), t(L, 'receipt.paid_in_full')));
    for (const b of open) out.push(pair(t(L, b.amount > 0 ? 'receipt.balance_due' : 'receipt.credit'), money(Math.abs(b.amount), b.currency)));
  }
  if (p.property.footer) out.push(rule, p.property.footer);
  out.push('', t(L, p.booking ? 'receipt.thanks' : 'receipt.thanks_sale'));
  return out.join('\n');
}

/** HTML receipt for PDF / image sharing. Fonts are supplied by the host (Noto Sans Sinhala / Tamil). */
export function renderReceiptHtml(p: ReceiptPayload, opts: { fontFamily?: string; fontFaceCss?: string } = {}): string {
  const L = p.language;
  const rows = groupLines(p)
    .map(
      (g) =>
        `<tr><td>${esc(g.label)}</td><td class="n">${g.qtyMilli > 0 ? qty(g.qtyMilli) : ''}</td><td class="n">${g.qtyMilli > 0 ? formatAmount(g.unit, g.currency) : ''}</td><td class="n">${
          g.platformPaid ? esc(t(L, 'receipt.paid_via', { channel: p.booking?.channel ?? '' })) : esc(money(g.gross, g.currency))
        }</td></tr>`,
    )
    .join('');
  const totals = p.totals
    .map(
      (tot) =>
        (tot.serviceCharge !== 0 ? `<tr><td colspan="3">${esc(t(L, 'receipt.service_charge'))}</td><td class="n">${esc(money(tot.serviceCharge, tot.currency))}</td></tr>` : '') +
        (tot.tax !== 0 ? `<tr><td colspan="3">${esc(t(L, 'receipt.tax'))}</td><td class="n">${esc(money(tot.tax, tot.currency))}</td></tr>` : '') +
        `<tr class="total"><td colspan="3">${esc(t(L, 'receipt.total'))}</td><td class="n">${esc(money(tot.total, tot.currency))}</td></tr>`,
    )
    .join('');
  const payments = p.payments
    .map(
      (pay) =>
        `<tr><td colspan="3">${esc(t(L, `receipt.pay_${pay.kind}`))} · ${esc(t(L, `methods.${pay.method}`))} · ${esc(pay.date)}${
          pay.currency !== 'LKR' ? ` · @ ${rateToDecimal(pay.rateE6).toFixed(2)}` : ''
        }</td><td class="n">${esc(money(pay.amountMinor, pay.currency))}</td></tr>`,
    )
    .join('') + (p.tip && p.payments.length > 0 ? `<tr><td colspan="3">${esc(t(L, 'receipt.tip'))}</td><td class="n">${esc(money(p.tip, 'LKR'))}</td></tr>` : '');
  const open = p.balances.filter((b) => b.amount !== 0);
  const balance =
    p.kind !== 'receipt'
      ? ''
      : open.length === 0
        ? `<tr class="total"><td colspan="3">${esc(t(L, 'receipt.balance'))}</td><td class="n">${esc(t(L, 'receipt.paid_in_full'))}</td></tr>`
        : open
            .map(
              (b) =>
                `<tr class="total"><td colspan="3">${esc(t(L, b.amount > 0 ? 'receipt.balance_due' : 'receipt.credit'))}</td><td class="n">${esc(money(Math.abs(b.amount), b.currency))}</td></tr>`,
            )
            .join('');
  const family = opts.fontFamily ?? "'Noto Sans Sinhala', 'Noto Sans Tamil', 'Noto Sans', sans-serif";
  return `<!doctype html><html lang="${L}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>${opts.fontFaceCss ?? ''}
body{font-family:${family};color:#1a1a1a;margin:24px;font-size:14px;line-height:1.5}
h1{font-size:22px;margin:0}h2{font-size:15px;margin:2px 0 14px;font-weight:600;color:#555}
.meta{display:flex;justify-content:space-between;gap:16px;margin-bottom:14px}.meta div{flex:1}
table{width:100%;border-collapse:collapse}td,th{padding:6px 4px;border-bottom:1px solid #e3e3e3;text-align:left;vertical-align:top}
th{font-size:12px;color:#666;font-weight:600}.n{text-align:right;white-space:nowrap}.total td{font-weight:700;border-bottom:2px solid #1a1a1a}
.foot{margin-top:18px;color:#555;font-size:12px;white-space:pre-wrap}
</style></head><body>
<h1>${esc(p.property.name)}</h1>
<h2>${esc(t(L, p.kind === 'credit_note' ? 'receipt.credit_note' : 'receipt.title'))} ${esc(p.number)}</h2>
<div class="meta"><div>${
    p.booking
      ? `${esc(t(L, 'receipt.guest'))}: <b>${esc(p.guest.name)}</b><br>${esc(t(L, 'receipt.room'))}: ${esc(p.booking.room)}<br>${esc(t(L, 'receipt.stay'))}: ${esc(p.booking.checkIn)} – ${esc(p.booking.checkOut)}${
          p.booking.ref ? `<br>${esc(t(L, 'receipt.ref'))}: ${esc(p.booking.ref)}` : ''
        }`
      : esc(t(L, 'receipt.sale'))
  }</div><div class="n">${esc(t(L, 'receipt.date'))}: ${esc(p.date)}${p.originalNumber ? `<br>${esc(t(L, 'receipt.corrects'))}: ${esc(p.originalNumber)}` : ''}${
    p.reason ? `<br>${esc(t(L, 'receipt.reason'))}: ${esc(p.reason)}` : ''
  }</div></div>
<table><thead><tr><th>${esc(t(L, 'receipt.item'))}</th><th class="n">${esc(t(L, 'receipt.qty'))}</th><th class="n">${esc(t(L, 'receipt.price'))}</th><th class="n">${esc(t(L, 'receipt.amount'))}</th></tr></thead>
<tbody>${rows}${totals}${payments}${balance}</tbody></table>
<div class="foot">${p.property.footer ? `${esc(p.property.footer)}\n` : ''}${esc(t(L, p.booking ? 'receipt.thanks' : 'receipt.thanks_sale'))}</div>
</body></html>`;
}
