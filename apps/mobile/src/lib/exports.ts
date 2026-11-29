import { type CashSummary, type JournalEntryView, type ProfitAndLoss, type TaxSummary, type TrialBalance, type XlsxSheet, formatAmount } from '@homey/core';

/** Pure builders for the accountant exports (CSV and the monthly HTML/PDF report). No I/O here. */

type Cell = string | number | null | undefined;

export function csvCell(value: Cell): string {
  if (value === null || value === undefined) return '';
  const s = String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** RFC 4180 CSV with a BOM so Excel opens Sinhala / Tamil account names correctly. */
export function toCsv(rows: Cell[][]): string {
  return `﻿${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

/** Plain decimal without thousands separators: spreadsheets parse it as a number. */
export function decimal(minor: number, currency = 'LKR'): string {
  return formatAmount(minor, currency).replace(/,/g, '');
}

export interface NamedAccount {
  key: string;
  name: string | null;
}
export type NameOf = (account: NamedAccount) => string;
export type Translate = (key: string, vars?: Record<string, string | number>) => string;

export function journalCsv(entries: JournalEntryView[], nameOf: NameOf, eventLabel: (eventType: string) => string = (e) => e): string {
  const rows: Cell[][] = [['Date', 'Entry', 'Event', 'Memo', 'Reverses', 'Line', 'Account code', 'Account', 'Debit LKR', 'Credit LKR', 'Currency', 'Amount', 'Rate']];
  const ordered = [...entries].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  for (const e of ordered) {
    for (const l of e.lines) {
      rows.push([
        e.date,
        e.id,
        eventLabel(e.eventType),
        e.memo,
        e.reversesEntryId,
        l.lineNo,
        l.code,
        nameOf(l),
        l.base > 0 ? decimal(l.base) : '',
        l.base < 0 ? decimal(-l.base) : '',
        l.currency,
        decimal(l.txn, l.currency),
        (l.rateE6 / 1_000_000).toFixed(4),
      ]);
    }
  }
  return toCsv(rows);
}

export function trialBalanceCsv(tb: TrialBalance, nameOf: NameOf): string {
  const rows: Cell[][] = [['Code', 'Account', 'Type', 'Debit LKR', 'Credit LKR']];
  for (const r of tb.rows) rows.push([r.code, nameOf(r), r.type, r.debit ? decimal(r.debit) : '', r.credit ? decimal(r.credit) : '']);
  rows.push(['', 'Total', '', decimal(tb.totalDebit), decimal(tb.totalCredit)]);
  rows.push(['', 'Difference', '', decimal(tb.difference), '']);
  return toCsv(rows);
}

/**
 * The same figures as the CSV files, as sheets of one Excel workbook with amounts as real numbers
 * (LKR with two decimals), so an accountant can sum and filter straight away.
 */
export function accountantSheets(input: { entries: JournalEntryView[]; trial: TrialBalance; pnl: ProfitAndLoss; nameOf: NameOf; eventLabel?: (eventType: string) => string }): XlsxSheet[] {
  const num = (minor: number) => minor / 100;
  const label = input.eventLabel ?? ((e: string) => e);
  const journal: XlsxSheet = { name: 'Journal', rows: [['Date', 'Entry', 'Event', 'Memo', 'Reverses', 'Line', 'Account code', 'Account', 'Debit LKR', 'Credit LKR', 'Currency', 'Amount', 'Rate']] };
  const ordered = [...input.entries].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  for (const e of ordered) {
    for (const l of e.lines) {
      journal.rows.push([e.date, e.id, label(e.eventType), e.memo, e.reversesEntryId, l.lineNo, l.code, input.nameOf(l), l.base > 0 ? num(l.base) : null, l.base < 0 ? num(-l.base) : null, l.currency, num(l.txn), l.rateE6 / 1_000_000]);
    }
  }
  const trial: XlsxSheet = { name: 'Trial balance', rows: [['Code', 'Account', 'Type', 'Debit LKR', 'Credit LKR']] };
  for (const r of input.trial.rows) trial.rows.push([r.code, input.nameOf(r), r.type, r.debit ? num(r.debit) : null, r.credit ? num(r.credit) : null]);
  trial.rows.push([null, 'Total', null, num(input.trial.totalDebit), num(input.trial.totalCredit)], [null, 'Difference', null, num(input.trial.difference)]);
  const pnl: XlsxSheet = { name: 'Profit and loss', rows: [['Code', 'Account', 'Type', 'Fixed / variable', 'Amount LKR']] };
  for (const r of input.pnl.revenue) pnl.rows.push([r.code, input.nameOf(r), 'revenue', null, num(r.amount)]);
  for (const r of input.pnl.expenses) pnl.rows.push([r.code, input.nameOf(r), 'expense', r.behavior, num(r.amount)]);
  pnl.rows.push([null, 'Total revenue', null, null, num(input.pnl.totalRevenue)], [null, 'Total costs', null, null, num(input.pnl.totalExpenses)], [null, 'Net profit', null, null, num(input.pnl.net)]);
  return [journal, trial, pnl];
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const lkr = (minor: number) => formatAmount(minor, 'LKR');

export interface MonthlyReportInput {
  propertyName: string;
  /** Already formatted period title, e.g. "December 2026". */
  periodLabel: string;
  generatedAt: string;
  lang: string;
  pnl: ProfitAndLoss;
  cash: CashSummary;
  trialBalance: TrialBalance;
  outstanding: { guests: number; platforms: Array<{ name: string; amount: number }>; unpaidBills: number; heldForOthers: number };
  /** Tax charged, tax on purchases and the difference for the same days as the P&L; left out while taxes are off. */
  tax?: TaxSummary;
  nameOf: NameOf;
  /** Looks up `dash.*` / `settings.*` labels in the report language. */
  t: Translate;
}

/** Monthly report for the accountant: P&L, cash summary, outstanding amounts, trial balance. */
export function monthlyReportHtml(r: MonthlyReportInput): string {
  const { t } = r;
  const row = (label: string, amount: string, cls = '') => `<tr class="${cls}"><td>${esc(label)}</td><td class="n">${esc(amount)}</td></tr>`;
  const behaviour = (b: 'fixed' | 'variable' | null) => (b === 'fixed' ? ` (${t('common.fixed')})` : b === 'variable' ? ` (${t('common.variable')})` : '');
  const revenue = r.pnl.revenue.map((x) => row(`${x.code} ${r.nameOf(x)}`, lkr(x.amount))).join('');
  const expenses = r.pnl.expenses.map((x) => row(`${x.code} ${r.nameOf(x)}${behaviour(x.behavior)}`, lkr(x.amount))).join('');
  const tb = r.trialBalance.rows
    .map((x) => `<tr><td>${x.code}</td><td>${esc(r.nameOf(x))}</td><td class="n">${x.debit ? lkr(x.debit) : ''}</td><td class="n">${x.credit ? lkr(x.credit) : ''}</td></tr>`)
    .join('');
  const platforms = r.outstanding.platforms.map((p) => row(t('dash.from_platform', { name: p.name }), lkr(p.amount))).join('');
  const tax = r.tax?.show
    ? `<h2>${esc(t('dash.tax'))}</h2>
<table><tbody>
${row(t('dash.tax_charged'), lkr(r.tax.charged))}${row(t('dash.tax_purchases'), lkr(r.tax.onPurchases))}${row(r.tax.toPay < 0 ? t('dash.tax_to_get_back') : t('dash.tax_to_pay'), lkr(Math.abs(r.tax.toPay)), 'total')}
</tbody></table>
<p class="note">${esc(t('dash.tax_hint'))}</p>
`
    : '';
  return `<!doctype html><html lang="${esc(r.lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>
body{font-family:'Noto Sans Sinhala','Noto Sans Tamil','Noto Sans',sans-serif;color:#1a1a1a;margin:28px;font-size:12px;line-height:1.45}
h1{font-size:20px;margin:0}h2{font-size:14px;margin:22px 0 6px;border-bottom:2px solid #1a1a1a;padding-bottom:3px}
.sub{color:#555;margin:2px 0 0}table{width:100%;border-collapse:collapse}td,th{padding:4px 3px;border-bottom:1px solid #e3e3e3;text-align:left;vertical-align:top}
th{font-size:11px;color:#555}.n{text-align:right;white-space:nowrap}.total td{font-weight:700;border-bottom:1px solid #1a1a1a}.note{color:#555;font-size:11px;margin-top:4px}
</style></head><body>
<h1>${esc(r.propertyName)}</h1>
<p class="sub">${esc(t('dash.report_title'))} · ${esc(r.periodLabel)} · ${esc(r.pnl.from)} – ${esc(r.pnl.to)}</p>
<p class="sub">${esc(t('dash.report_generated', { date: r.generatedAt }))} · LKR</p>

<h2>${esc(t('dash.acc_pnl'))}</h2>
<table><tbody>
${revenue}${row(t('dash.total_earned'), lkr(r.pnl.totalRevenue), 'total')}
${expenses}${row(t('dash.costs_fixed'), lkr(r.pnl.fixedCosts))}${row(t('dash.costs_variable'), lkr(r.pnl.variableCosts))}${row(t('dash.costs_other'), lkr(r.pnl.otherCosts))}
${row(t('dash.costs_total'), lkr(r.pnl.totalExpenses), 'total')}
${row(t('dash.net_profit'), lkr(r.pnl.net), 'total')}
</tbody></table>

<h2>${esc(t('dash.report_cash'))}</h2>
<table><tbody>
${row(t('dash.received'), lkr(r.cash.received))}${row(t('dash.paid'), lkr(r.cash.paid))}${row(t('dash.held_total'), lkr(r.cash.heldForOthers))}${row(t('dash.owner_money'), lkr(r.cash.owner))}
</tbody></table>
<p class="note">${esc(t('dash.report_basis_note'))}</p>

${tax}<h2>${esc(t('dash.outstanding'))}</h2>
<table><tbody>
${row(t('dash.from_guests'), lkr(r.outstanding.guests))}${platforms}${row(t('dash.unpaid_bills'), lkr(r.outstanding.unpaidBills))}${row(t('dash.held_total'), lkr(r.outstanding.heldForOthers))}
</tbody></table>

<h2>${esc(t('dash.acc_trial'))} · ${esc(r.trialBalance.asOf ?? '')}</h2>
<table><thead><tr><th>${esc(t('dash.col_code'))}</th><th>${esc(t('dash.col_account'))}</th><th class="n">${esc(t('dash.col_debit'))}</th><th class="n">${esc(t('dash.col_credit'))}</th></tr></thead><tbody>
${tb}<tr class="total"><td></td><td>${esc(t('common.total'))}</td><td class="n">${lkr(r.trialBalance.totalDebit)}</td><td class="n">${lkr(r.trialBalance.totalCredit)}</td></tr>
</tbody></table>
<p class="note">${esc(t('dash.tb_difference', { amount: lkr(r.trialBalance.difference) }))}</p>
</body></html>`;
}

/** "2026-12" → "December 2026" using the dash.month_N labels of the current language. */
export function periodLabel(month: string, t: Translate): string {
  const [year, m] = month.split('-');
  return `${t(`dash.month_${Number(m)}`)} ${year}`;
}
