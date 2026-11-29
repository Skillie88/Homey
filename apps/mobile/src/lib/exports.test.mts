// .mts on purpose: the app tsconfig (no Node types) skips it, vitest still picks it up: `npx vitest run --root apps/mobile`.
import {
  acct,
  accountName,
  addExtra,
  addGuest,
  addRoom,
  cashSummary,
  checkIn,
  createBooking,
  createProperty,
  dashboard,
  journal,
  profitAndLoss,
  recordExpense,
  seedExtras,
  stableId,
  takePayment,
  trialBalance,
} from '@homey/core';
import { nodeRandom, openNodeDb } from '@homey/core/node';
import { describe, expect, it } from 'vitest';

import { csvCell, decimal, journalCsv, monthlyReportHtml, periodLabel, toCsv, trialBalanceCsv } from './exports';

function sample() {
  const db = openNodeDb();
  const ctx = createProperty(db, { random: nodeRandom, clock: () => new Date('2026-12-02T06:00:00Z') }, { name: 'Palm "Rest" & Co' });
  const room = addRoom(ctx, { name: 'Room 1', baseRateMinor: 900_000, currency: 'LKR' });
  seedExtras(ctx, { breakfast: 'Breakfast, full' });
  const guest = addGuest(ctx, { name: 'Anna' });
  const booking = createBooking(ctx, { guestId: guest, roomId: room, channelId: stableId(ctx.propertyId, 'channel', 'direct'), checkIn: '2026-12-01', checkOut: '2026-12-03' });
  checkIn(ctx, booking);
  addExtra(ctx, { bookingId: booking, extraItemId: stableId(ctx.propertyId, 'extra', 'breakfast'), qty: 2 });
  takePayment(ctx, { bookingId: booking, tenders: [{ amountMinor: 1_000_000, currency: 'LKR', method: 'cash' }] });
  recordExpense(ctx, { accountId: acct(ctx, 'exp_wages'), amountMinor: 400_000, paid: null, memo: 'Wages, "December"' });
  return ctx;
}

const nameOf = (a: { key: string; name: string | null }) => accountName(a, 'en');

describe('accountant exports', () => {
  it('escapes CSV cells and writes plain decimals', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell(null)).toBe('');
    expect(decimal(2_160_050)).toBe('21600.50');
    expect(toCsv([['x', 1]])).toBe('﻿x,1\r\n');
  });

  it('journal CSV has one row per line and debits equal credits', () => {
    const ctx = sample();
    const entries = journal(ctx, { from: '2026-12-01', to: '2026-12-31', limit: 10_000 });
    const csv = journalCsv(entries, nameOf);
    const rows = csv.trim().split('\r\n');
    expect(rows).toHaveLength(1 + entries.reduce((s, e) => s + e.lines.length, 0));
    expect(rows[0]).toContain('Debit LKR');
    expect(csv).toContain('"Wages, ""December"""');
    // Columns 9 and 10 (0-based 8, 9) are debit / credit; no quoted commas precede them except the memo, so parse from the right.
    let debit = 0;
    let credit = 0;
    for (const r of rows.slice(1)) {
      const cells = r.split(',');
      debit += Number(cells[cells.length - 5] || 0);
      credit += Number(cells[cells.length - 4] || 0);
    }
    expect(debit).toBeGreaterThan(0);
    expect(debit).toBeCloseTo(credit, 2);
  });

  it('trial balance CSV ends with equal totals and a zero difference', () => {
    const ctx = sample();
    const tb = trialBalance(ctx, '2026-12-31');
    const rows = trialBalanceCsv(tb, nameOf).trim().split('\r\n');
    expect(rows[rows.length - 2]).toBe(`,Total,,${decimal(tb.totalDebit)},${decimal(tb.totalCredit)}`);
    expect(rows[rows.length - 1]).toBe(',Difference,,0.00,');
  });

  it('monthly report shows P&L, cash, outstanding and trial balance, with HTML escaped', () => {
    const ctx = sample();
    const t = (key: string, vars?: Record<string, string | number>) => (vars ? `${key}:${Object.values(vars).join('|')}` : key);
    const d = dashboard(ctx, '2026-12');
    const pnl = profitAndLoss(ctx, '2026-12-01', '2026-12-31');
    const html = monthlyReportHtml({
      propertyName: 'Palm "Rest" & Co',
      periodLabel: periodLabel('2026-12', t),
      generatedAt: '2026-12-31',
      lang: 'en',
      pnl,
      cash: cashSummary(ctx, '2026-12-01', '2026-12-31'),
      trialBalance: trialBalance(ctx, '2026-12-31'),
      outstanding: { guests: d.outstandingGuests, platforms: [{ name: 'Booking.com', amount: 123_400 }], unpaidBills: d.unpaidBills, heldForOthers: d.heldForOthers },
      nameOf,
      t,
    });
    expect(html).toContain('Palm &quot;Rest&quot; &amp; Co');
    expect(html).toContain('dash.month_12 2026');
    expect(html).toContain('21,000.00'); // earned: 2 nights + 2 breakfasts
    expect(html).toContain('4,000.00'); // wages
    expect(html).toContain('17,000.00'); // net
    expect(html).toContain('10,000.00'); // received
    expect(html).toContain('dash.from_platform:Booking.com');
    expect(html).toContain('1,234.00');
    expect(html).toContain('dash.tb_difference:0.00');
    expect(html).not.toContain('dash.tax_charged'); // taxes off: no tax section
  });

  it('monthly report lists the tax figures when taxes are on', () => {
    const ctx = sample();
    const t = (key: string) => key;
    const base = { propertyName: 'Palm Rest', periodLabel: 'December 2026', generatedAt: '2026-12-31', lang: 'en', pnl: profitAndLoss(ctx, '2026-12-01', '2026-12-31'), cash: cashSummary(ctx, '2026-12-01', '2026-12-31'), trialBalance: trialBalance(ctx, '2026-12-31'), outstanding: { guests: 0, platforms: [], unpaidBills: 0, heldForOthers: 0 }, nameOf, t };
    const html = monthlyReportHtml({ ...base, tax: { from: '2026-12-01', to: '2026-12-31', show: true, charged: 360_000, onPurchases: 180_000, toPay: 180_000 } });
    expect(html).toMatch(/dash\.tax_charged<\/td><td class="n">3,600\.00/);
    expect(html).toMatch(/dash\.tax_purchases<\/td><td class="n">1,800\.00/);
    expect(html).toMatch(/dash\.tax_to_pay<\/td><td class="n">1,800\.00/);
    const back = monthlyReportHtml({ ...base, tax: { from: '2026-12-01', to: '2026-12-31', show: true, charged: 0, onPurchases: 180_000, toPay: -180_000 } });
    expect(back).toMatch(/dash\.tax_to_get_back<\/td><td class="n">1,800\.00/);
  });
});
