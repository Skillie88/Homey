import { describe, expect, it } from 'vitest';
import {
  acct,
  addRide,
  cancelSale,
  checkIn,
  correctSale,
  createBooking,
  drawerShortfall,
  moneyBalances,
  moneyOutOnUndo,
  sellBasket,
  takePayment,
  transferMoney,
  voidFolioLine,
  voidPayment,
} from '../src';
import { type World, expectBalanced, guest, world } from './helpers';

const drawer = (w: World, currency = 'LKR') => moneyBalances(w.ctx).find((b) => b.key === `cash_${currency.toLowerCase()}`)!;
/** What the screen asks before the undo: one question per drawer that holds less than goes out. */
const questions = (w: World, outs: Array<{ accountId: string; amountMinor: number }>) => outs.map((o) => drawerShortfall(w.ctx, o.accountId, o.amountMinor)).filter(Boolean);

describe('money going back out of a drawer is asked about first', () => {
  it("the retester's steps: no starting cash, breakfast 1,500 cash, 1,500 moved to the bank, then cancel the sale", () => {
    const w = world('2026-11-30');
    const sale = sellBasket(w.ctx, { lines: [{ extraItemId: w.extra('breakfast') }], tenders: [{ amountMinor: 150_000, currency: 'LKR', method: 'cash' }] });
    transferMoney(w.ctx, { fromAccountId: drawer(w).accountId, toAccountId: acct(w.ctx, 'bank'), amountMinor: 150_000 });
    const outs = moneyOutOnUndo(w.ctx, { sale: sale.saleId });
    expect(outs).toEqual([{ accountId: drawer(w).accountId, currency: 'LKR', amountMinor: 150_000 }]);
    expect(questions(w, outs)).toEqual([{ currency: 'LKR', balanceMinor: 0 }]);
    // Asked, and the owner went ahead: the drawer goes below zero knowingly, the books balance.
    cancelSale(w.ctx, sale.saleId);
    expect(drawer(w).amount).toBe(-150_000);
    expectBalanced(w.ctx);
  });

  it('changing a sale to less hands the difference back from the drawer; paid more, nothing goes out', () => {
    const w = world('2026-11-30');
    const sale = sellBasket(w.ctx, { lines: [{ extraItemId: w.extra('breakfast'), qty: 2 }], tenders: [{ amountMinor: 300_000, currency: 'LKR', method: 'cash' }] });
    transferMoney(w.ctx, { fromAccountId: drawer(w).accountId, toAccountId: acct(w.ctx, 'bank'), amountMinor: 300_000 });
    const one = [{ extraItemId: w.extra('breakfast'), qty: 1 }];
    // The screen's own tenders (the rest handed back), and the core's default for them: the same 1,500 out.
    expect(moneyOutOnUndo(w.ctx, { sale: sale.saleId, lines: one, tenders: [{ amountMinor: 150_000, currency: 'LKR', method: 'cash' }] })).toEqual([{ accountId: drawer(w).accountId, currency: 'LKR', amountMinor: 150_000 }]);
    expect(moneyOutOnUndo(w.ctx, { sale: sale.saleId, lines: one })).toEqual([{ accountId: drawer(w).accountId, currency: 'LKR', amountMinor: 150_000 }]);
    expect(moneyOutOnUndo(w.ctx, { sale: sale.saleId, lines: [{ extraItemId: w.extra('breakfast'), qty: 3 }] })).toEqual([]);
    expect(questions(w, moneyOutOnUndo(w.ctx, { sale: sale.saleId, lines: one }))).toEqual([{ currency: 'LKR', balanceMinor: 0 }]);
    correctSale(w.ctx, sale.saleId, { lines: one });
    expect(drawer(w).amount).toBe(-150_000);
    expectBalanced(w.ctx);
  });

  it('taking a cash payment off a bill, and a ride whose commission came in cash, take it out of the drawer', () => {
    const w = world('2026-11-30');
    const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-11-30', checkOut: '2026-12-01', rateMinor: 900_000 });
    checkIn(w.ctx, id);
    const paid = takePayment(w.ctx, { bookingId: id, tenders: [{ amountMinor: 900_000, currency: 'LKR', method: 'cash' }, { amountMinor: 1_000, currency: 'USD', method: 'cash' }] });
    const ride = addRide(w.ctx, { bookingId: id, fareMinor: 400_000, commissionMinor: 50_000, mode: 'pass_through', commissionVia: 'cash' });
    transferMoney(w.ctx, { fromAccountId: drawer(w).accountId, toAccountId: acct(w.ctx, 'bank'), amountMinor: 950_000 });
    const payment = w.db.get<{ id: string }>('SELECT id FROM payments WHERE entry_id = ? LIMIT 1', [paid.entryId])!.id;
    const outs = moneyOutOnUndo(w.ctx, { payment });
    expect(outs).toEqual(expect.arrayContaining([
      { accountId: drawer(w).accountId, currency: 'LKR', amountMinor: 900_000 },
      { accountId: drawer(w, 'USD').accountId, currency: 'USD', amountMinor: 1_000 },
    ]));
    // The dollars are still in their drawer: only the rupee drawer is asked about.
    expect(questions(w, outs)).toEqual([{ currency: 'LKR', balanceMinor: 0 }]);
    expect(moneyOutOnUndo(w.ctx, { line: ride })).toEqual([{ accountId: drawer(w).accountId, currency: 'LKR', amountMinor: 50_000 }]);
    voidPayment(w.ctx, payment, 'Typed twice');
    voidFolioLine(w.ctx, ride, 'No ride');
    // Nothing left to take out once undone.
    expect(moneyOutOnUndo(w.ctx, { line: ride })).toEqual([]);
    expectBalanced(w.ctx);
  });
});

describe('a payment on a receipt given is said first', () => {
  it('paymentOnReceipt is what voidPayment refuses; after a credit note for the receipt it can be taken off', async () => {
    const { checkOut, issueReceipt, issueCreditNote, paymentOnReceipt, DomainError } = await import('../src');
    const w = world('2026-11-30');
    const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-11-30', checkOut: '2026-12-01', rateMinor: 900_000 });
    checkIn(w.ctx, id);
    const paid = takePayment(w.ctx, { bookingId: id, tenders: [{ amountMinor: 900_000, currency: 'LKR', method: 'cash' }] });
    const payment = w.db.get<{ id: string }>('SELECT id FROM payments WHERE entry_id = ?', [paid.entryId])!.id;
    expect(paymentOnReceipt(w.ctx, payment)).toBe(false);
    checkOut(w.ctx, id);
    const receipt = issueReceipt(w.ctx, id);
    expect(paymentOnReceipt(w.ctx, payment)).toBe(true);
    expect(() => voidPayment(w.ctx, payment, 'x')).toThrow(DomainError);
    issueCreditNote(w.ctx, receipt.id, { reason: 'Wrong guest' });
    expect(paymentOnReceipt(w.ctx, payment)).toBe(false);
    voidPayment(w.ctx, payment, 'Typed twice');
    expectBalanced(w.ctx);
  });
});
