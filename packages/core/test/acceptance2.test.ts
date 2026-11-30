import { describe, expect, it } from 'vitest';
import {
  type CheckoutDraft,
  type Ctx,
  type Db,
  MemorySyncServer,
  TABLES,
  acct,
  addDiscount,
  addExtra,
  addUser,
  backupAgeDays,
  checkIn,
  checkOut,
  createBooking,
  enableSync,
  exportBackup,
  getFolio,
  getUiLanguage,
  importBackup,
  issueReceipt,
  joinProperty,
  loadCheckoutDraft,
  openSession,
  pendingCount,
  readBackupHeader,
  recordExpense,
  renderReceiptHtml,
  renderReceiptText,
  saveCheckoutDraft,
  setUiLanguage,
  syncConflicts,
  syncOnce,
  t,
  takePayment,
  trialBalance,
  verifyLedger,
} from '../src';
import type { ReceiptPayload } from '../src';
import { nodeRandom, openNodeDb } from '../src/drivers/node';
import { expectBalanced, guest, stockWater, world } from './helpers';

function counts(db: Db): Record<string, number> {
  return Object.fromEntries(TABLES.map((d) => [d.name, db.scalar<number>(`SELECT COUNT(*) FROM ${d.name}`, [], 0)]));
}

function fingerprint(ctx: Ctx): string {
  return JSON.stringify(trialBalance(ctx).rows.map((r) => [r.code, r.balance]));
}

describe('acceptance', () => {
  it('7. switching language mid-checkout loses nothing; receipt stays in the guest language', () => {
    const w = world('2026-12-01');
    const bookingId = createBooking(w.ctx, { guestId: guest(w, 'Nimal Perera', 'si'), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-12-01', checkOut: '2026-12-03' });
    checkIn(w.ctx, bookingId);
    addExtra(w.ctx, { bookingId, extraItemId: w.extra('breakfast'), qty: 2 });

    // Half-way through checkout: amounts typed, nothing posted yet.
    const draft: CheckoutDraft = {
      tenders: [
        { amount: '50', currency: 'USD', method: 'cash' },
        { amount: '6,0', currency: 'LKR', method: 'cash' },
      ],
      rates: { USD: '301.50' },
      tip: '500',
      tipCurrency: 'LKR',
      discount: '',
      discountReason: '',
      receiptLanguage: 'si',
    };
    saveCheckoutDraft(w.db, bookingId, draft);
    const folioBefore = JSON.stringify(getFolio(w.ctx, bookingId));
    const entriesBefore = w.db.scalar<number>('SELECT COUNT(*) FROM journal_entries', [], 0);

    setUiLanguage(w.db, 'si');
    expect(getUiLanguage(w.db)).toBe('si');
    setUiLanguage(w.db, 'ta');
    setUiLanguage(w.db, 'en');

    expect(loadCheckoutDraft(w.db, bookingId)).toEqual(draft);
    expect(JSON.stringify(getFolio(w.ctx, bookingId))).toBe(folioBefore);
    expect(w.db.scalar<number>('SELECT COUNT(*) FROM journal_entries', [], 0)).toBe(entriesBefore);

    // App is in English, guest's language is Sinhala: the receipt is Sinhala.
    takePayment(w.ctx, { bookingId, tenders: [{ amountMinor: 2_100_000, currency: 'LKR', method: 'cash' }] });
    const receipt = issueReceipt(w.ctx, bookingId);
    expect(getUiLanguage(w.db)).toBe('en');
    expect(receipt.language).toBe('si');
    const payload = JSON.parse(receipt.payload_json) as ReceiptPayload;
    const text = renderReceiptText(payload);
    expect(t('si', 'receipt.title')).not.toBe(t('en', 'receipt.title'));
    expect(text).toContain(t('si', 'receipt.title'));
    expect(text).toContain(t('si', 'extras.breakfast'));
    expect(text).toContain(t('si', 'receipt.paid_in_full'));
    expect(text).not.toContain('Breakfast');
    expect(renderReceiptHtml(payload)).toContain(`lang="si"`);
    // Switching the app language afterwards does not change what was issued.
    setUiLanguage(w.db, 'ta');
    expect(renderReceiptText(JSON.parse(issueReceipt(w.ctx, bookingId).payload_json))).toContain(t('si', 'receipt.title'));
    expectBalanced(w.ctx);
  });

  it('8. a full offline day on two devices, then sync: nothing lost, nothing duplicated', async () => {
    const server = new MemorySyncServer();
    // Device A sets the property up and turns Cloud on.
    const a = world('2026-12-01');
    stockWater(a);
    enableSync(a.db);
    const staffId = addUser(a.ctx, { name: 'Kumari', role: 'manager' });
    const shared = createBooking(a.ctx, { guestId: guest(a, 'Shared Guest'), roomId: a.rooms.third, channelId: a.channel('direct'), checkIn: '2026-12-02', checkOut: '2026-12-05' });
    await syncOnce(a.ctx, server);

    // Device B joins and downloads everything.
    let nowB = new Date('2026-12-01T08:00:00Z');
    const dbB = openNodeDb();
    const b = joinProperty(dbB, { random: nodeRandom, clock: () => nowB }, { propertyId: a.ctx.propertyId, userId: staffId, series: 'B', deviceName: 'Reception' });
    enableSync(dbB);
    await syncOnce(b, server);
    expect(counts(dbB).rooms).toBe(3);
    expect(fingerprint(b)).toBe(fingerprint(a.ctx));

    // ---- Airplane mode: a full day of work on both devices ----
    a.setDate('2026-12-02');
    nowB = new Date('2026-12-02T07:00:00Z');

    // Both devices check the same guest in (each thinks it was first).
    checkIn(a.ctx, shared);
    checkIn(b, shared);

    // Device A: walk-in, extras, payment in two currencies, receipt A-1.
    const bookingA = createBooking(a.ctx, { guestId: guest(a, 'Guest A'), roomId: a.rooms.lkr, channelId: a.channel('walk_in'), checkIn: '2026-12-02', checkOut: '2026-12-03' });
    checkIn(a.ctx, bookingA);
    addExtra(a.ctx, { bookingId: bookingA, extraItemId: a.extra('water'), qty: 3 });
    takePayment(a.ctx, { bookingId: bookingA, rates: { USD: 300_000_000 }, tenders: [{ amountMinor: 2_000, currency: 'USD', method: 'cash' }, { amountMinor: 345_000, currency: 'LKR', method: 'cash' }] });
    checkOut(a.ctx, bookingA);
    const receiptA = issueReceipt(a.ctx, bookingA);

    // Device B: another guest, extras on the shared booking, an expense, receipt B-1.
    const guestB = (await import('../src')).addGuest(b, { name: 'Guest B' });
    const bookingB = createBooking(b, { guestId: guestB, roomId: a.rooms.usd, channelId: a.channel('direct'), checkIn: '2026-12-02', checkOut: '2026-12-04' });
    checkIn(b, bookingB);
    addExtra(b, { bookingId: shared, extraItemId: a.extra('breakfast'), qty: 2 });
    recordExpense(b, { accountId: acct(b, 'exp_gas'), amountMinor: 450_000, paid: 'cash' });
    takePayment(b, { bookingId: bookingB, rates: { USD: 300_000_000 }, tenders: [{ amountMinor: 6_000, currency: 'USD', method: 'cash' }] });
    const receiptB = issueReceipt(b, bookingB);

    expect([receiptA.series, receiptA.number, receiptB.series, receiptB.number]).toEqual(['A', 1, 'B', 1]);
    expect(pendingCount(a.db)).toBeGreaterThan(0);
    expect(pendingCount(dbB)).toBeGreaterThan(0);

    // ---- Back online. Device B's first push is cut off half-way and retried. ----
    await syncOnce(a.ctx, server);
    server.failAfter = 10;
    await expect(syncOnce(b, server)).rejects.toThrow('connection lost');
    await syncOnce(b, server);
    await syncOnce(a.ctx, server);

    // Identical data everywhere.
    const ca = counts(a.db);
    const cb = counts(dbB);
    expect(cb).toEqual(ca);
    for (const def of TABLES) expect([def.name, server.count(def.name)]).toEqual([def.name, ca[def.name]]);
    expect(fingerprint(b)).toBe(fingerprint(a.ctx));
    expect(server.sumBase()).toBe(0);
    expectBalanced(a.ctx);
    expectBalanced(b);

    // The booking checked in on both devices has each night exactly once.
    for (const db of [a.db, dbB]) {
      expect(db.scalar<number>("SELECT COUNT(*) FROM folio_lines WHERE booking_id = ? AND kind = 'night'", [shared], 0)).toBe(3);
      expect(db.scalar<number>("SELECT COUNT(*) FROM journal_entries WHERE event_type = 'night' AND source_id IN (SELECT id FROM folio_lines WHERE booking_id = ?)", [shared], 0)).toBe(3);
    }
    expect(getFolio(a.ctx, shared).charges).toEqual([{ currency: 'LKR', amount: 3 * 1_200_000 + 2 * 150_000 }]);
    expect(JSON.stringify(getFolio(b, shared).charges)).toBe(JSON.stringify(getFolio(a.ctx, shared).charges));

    // Nothing lost: both receipts and the expense exist on both devices.
    for (const db of [a.db, dbB]) {
      expect(db.all<{ series: string; number: number }>('SELECT series, number FROM receipts ORDER BY series')).toEqual([{ series: 'A', number: 1 }, { series: 'B', number: 1 }]);
      expect(db.scalar<number>('SELECT COUNT(*) FROM expenses', [], 0)).toBe(1);
    }

    expect(syncConflicts(a.db)).toEqual([]);
    expect(syncConflicts(dbB)).toEqual([]);

    // Syncing again is a no-op.
    const seq = server.lastSeq;
    const again = [await syncOnce(a.ctx, server), await syncOnce(b, server)];
    expect(again.map((r) => r.pushed + r.applied)).toEqual([0, 0]);
    expect(server.lastSeq).toBe(seq);
    expect(counts(a.db)).toEqual(ca);
  });

  it('9. free plan: reinstall and restore from the backup file gives an identical trial balance', () => {
    const w = world('2026-12-01');
    stockWater(w);
    const bookingId = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.usd, channelId: w.channel('booking_com'), checkIn: '2026-12-01', checkOut: '2026-12-04', paymentModel: 'platform_collects' });
    checkIn(w.ctx, bookingId);
    addExtra(w.ctx, { bookingId, extraItemId: w.extra('water'), qty: 5 });
    takePayment(w.ctx, { bookingId, tenders: [{ amountMinor: 75_000, currency: 'LKR', method: 'cash' }] });
    recordExpense(w.ctx, { accountId: acct(w.ctx, 'exp_wages'), amountMinor: 4_500_000, paid: null });
    const first = issueReceipt(w.ctx, bookingId);
    expectBalanced(w.ctx);

    const file = exportBackup(w.db, { passphrase: 'mango-tree-42', random: nodeRandom, now: w.ctx.now(), logN: 10 });
    expect(readBackupHeader(file).propertyName).toBe('Palm Rest');
    // The file is opaque: no guest name or property data in clear text beyond the header summary.
    expect(Buffer.from(file).includes(Buffer.from('Anna Schmidt'))).toBe(false);

    // "Delete and reinstall": a brand-new empty database.
    const fresh = openNodeDb();
    expect(() => importBackup(fresh, file, 'wrong-passphrase')).toThrow(/passphrase/i);
    const tampered = new Uint8Array(file);
    tampered[tampered.length - 20] ^= 0xff;
    expect(() => importBackup(fresh, tampered, 'mango-tree-42')).toThrow(/passphrase|damaged/i);
    expect(counts(fresh).journal_lines).toBe(0);

    importBackup(fresh, file, 'mango-tree-42');
    const restored = openSession(fresh, { random: nodeRandom, clock: () => new Date('2026-12-02T06:00:00Z') })!;
    expect(restored.propertyId).toBe(w.ctx.propertyId);
    expect(counts(fresh)).toEqual(counts(w.db));
    expect(JSON.stringify(trialBalance(restored))).toBe(JSON.stringify(trialBalance(w.ctx)));
    expect(verifyLedger(restored).ok).toBe(true);
    expectBalanced(restored);

    // The receipt series continues without a gap or a repeat, and the restored app keeps working.
    const next = issueReceipt(restored, bookingId);
    expect([next.series, next.number]).toEqual([first.series, first.number + 1]);
    addExtra(restored, { bookingId, extraItemId: w.extra('breakfast') });
    expectBalanced(restored);
    // Restoring on top of existing data is refused.
    expect(() => importBackup(fresh, file, 'mango-tree-42')).toThrow();
  });

  it('9b. a restore counts as a backup of the date of the file, not of the day of set-up', () => {
    const w = world('2026-12-01');
    // Made weeks after set-up, restored a day later.
    const file = exportBackup(w.db, { passphrase: 'mango-tree-42', random: nodeRandom, now: '2027-02-10T08:00:00.000Z', logN: 10 });
    const fresh = openNodeDb();
    importBackup(fresh, file, 'mango-tree-42');
    expect(backupAgeDays(fresh, '2027-02-11T08:00:00.000Z')).toBe(1);
  });

  it('9c. a discount typed without a reason prints "Discount" once on the receipt', () => {
    const w = world('2026-12-01');
    const bookingId = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-12-01', checkOut: '2026-12-02', paymentModel: 'pay_at_property' });
    checkIn(w.ctx, bookingId);
    // The checkout screen stores the word "Discount" when the owner gives no reason.
    addDiscount(w.ctx, { bookingId, amountMinor: 50_000, reason: 'Discount' });
    const text = renderReceiptText(JSON.parse(issueReceipt(w.ctx, bookingId).payload_json));
    expect(text).toContain('Discount');
    expect(text).not.toContain('Discount (Discount)');
    // A real reason is still printed.
    const other = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.third, channelId: w.channel('direct'), checkIn: '2026-12-01', checkOut: '2026-12-02', paymentModel: 'pay_at_property' });
    checkIn(w.ctx, other);
    addDiscount(w.ctx, { bookingId: other, amountMinor: 50_000, reason: 'Friend of the owner' });
    expect(renderReceiptText(JSON.parse(issueReceipt(w.ctx, other).payload_json))).toContain('Discount (Friend of the owner)');
  });
});
