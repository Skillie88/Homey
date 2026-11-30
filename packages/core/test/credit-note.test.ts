import { describe, expect, it } from 'vitest';
import {
  DomainError,
  type ReceiptPayload,
  addExtra,
  bookingCorrection,
  changeStay,
  checkIn,
  checkOut,
  createBooking,
  creditableLines,
  dashboard,
  getFolio,
  issueCreditNote,
  issueReceipt,
  previewCreditNote,
  refund,
  renderReceiptText,
  takePayment,
  verifyReceipt,
} from '../src';
import { type World, expectBalanced, guest, revenue, world } from './helpers';

/** The tester's stay: 1 night LKR 9,000 + breakfast 1,500, paid 10,500, left, receipt given. */
function leftWithReceipt(w: World) {
  const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-11-01', checkOut: '2026-11-02', rateMinor: 900_000 });
  checkIn(w.ctx, id);
  const breakfast = addExtra(w.ctx, { bookingId: id, extraItemId: w.extra('breakfast') });
  takePayment(w.ctx, { bookingId: id, tenders: [{ amountMinor: 1_050_000, currency: 'LKR', method: 'cash' }] });
  w.setDate('2026-11-02');
  checkOut(w.ctx, id);
  const receipt = issueReceipt(w.ctx, id);
  const night = getFolio(w.ctx, id).lines.find((l) => l.kind === 'night')!.id;
  return { id, receipt, breakfast, night };
}

const code = (fn: () => void) => {
  try {
    fn();
  } catch (e) {
    return e instanceof DomainError ? e.code : String(e);
  }
  return null;
};

describe('correcting a receipt with a credit note', () => {
  it('"Breakfast was free": only the breakfast is credited, the night stays in the books', () => {
    const w = world('2026-11-01');
    const { id, receipt, breakfast, night } = leftWithReceipt(w);
    expect(creditableLines(w.ctx, receipt.id).map((l) => l.id).sort()).toEqual([breakfast, night].sort());

    // Shown before confirming: LKR 1,500 comes off, the guest then has LKR 1,500 credit.
    expect(previewCreditNote(w.ctx, receipt.id, [breakfast])).toMatchObject({ credited: [{ currency: 'LKR', amount: 150_000 }], balances: [{ currency: 'LKR', amount: -150_000 }] });

    const note = issueCreditNote(w.ctx, receipt.id, { reason: 'Breakfast was free', lineIds: [breakfast] });
    const p = JSON.parse(note.payload_json) as ReceiptPayload;
    expect(p.lines.map((l) => l.id)).toEqual([breakfast]);
    expect(p.totals).toEqual([expect.objectContaining({ currency: 'LKR', total: -150_000 })]);
    const f = getFolio(w.ctx, id);
    expect(f.lines.find((l) => l.id === night)?.voided).toBe(false);
    expect(f.lines.find((l) => l.id === breakfast)?.voided).toBe(true);
    expect(f.balances).toEqual([{ currency: 'LKR', txn: -150_000, base: -150_000 }]);
    expect(revenue(w.ctx)).toBe(900_000);
    expect(dashboard(w.ctx, '2026-11').earned).toBe(900_000);
    expect(verifyReceipt(receipt)).toBe(true);
    expectBalanced(w.ctx);

    // Not stuck: the stay is being corrected until a new receipt is given; then the money goes back.
    expect(bookingCorrection(w.ctx, id)).toMatchObject({ number: p.number, originalNumber: (JSON.parse(receipt.payload_json) as ReceiptPayload).number });
    const again = issueReceipt(w.ctx, id);
    const text = renderReceiptText(JSON.parse(again.payload_json));
    expect(text).toMatch(/Room night/);
    expect(text).not.toMatch(/Breakfast/);
    expect(text).toMatch(/Credit\s+LKR 1,500\.00/);
    expect(bookingCorrection(w.ctx, id)).toBeNull();
    refund(w.ctx, { bookingId: id, amountMinor: 150_000, currency: 'LKR', method: 'cash', from: 'credit', reason: 'Breakfast was free' });
    expect(getFolio(w.ctx, id).settled).toBe(true);
    // The old receipt is replaced: only the newest one can be corrected.
    expect(creditableLines(w.ctx, receipt.id)).toEqual([]);
    expect(creditableLines(w.ctx, again.id).map((l) => l.id)).toEqual([night]);
    expectBalanced(w.ctx);
  });

  it('nothing chosen is refused; a line credited once cannot be credited again', () => {
    const w = world('2026-11-01');
    const { receipt, breakfast } = leftWithReceipt(w);
    expect(code(() => issueCreditNote(w.ctx, receipt.id, { reason: 'x', lineIds: [] }))).toBe('choose_lines');
    issueCreditNote(w.ctx, receipt.id, { reason: 'x', lineIds: [breakfast] });
    expect(code(() => issueCreditNote(w.ctx, receipt.id, { reason: 'x', lineIds: [breakfast] }))).toBe('already_credited');
  });

  it('the whole receipt: everything is credited, and the stay can be put back and receipted again after leaving', () => {
    const w = world('2026-11-01');
    const { id, receipt, breakfast, night } = leftWithReceipt(w);
    expect(previewCreditNote(w.ctx, receipt.id, [night, breakfast]).balances).toEqual([{ currency: 'LKR', amount: -1_050_000 }]);
    issueCreditNote(w.ctx, receipt.id, { reason: 'Wrong guest name' });
    expect(getFolio(w.ctx, id).balances).toEqual([{ currency: 'LKR', txn: -1_050_000, base: -1_050_000 }]);
    expect(bookingCorrection(w.ctx, id)).not.toBeNull();
    expect(code(() => issueReceipt(w.ctx, id))).toBe('nothing_to_receipt');

    // Put the night back (same dates and price) and the breakfast: the bill is as it was, paid in full.
    changeStay(w.ctx, id, { reason: 'Put back after the credit note' });
    addExtra(w.ctx, { bookingId: id, extraItemId: w.extra('breakfast') });
    const f = getFolio(w.ctx, id);
    expect(f.balances).toEqual([]);
    expect(f.lines.filter((l) => !l.voided).map((l) => l.kind).sort()).toEqual(['extra', 'night']);
    const again = renderReceiptText(JSON.parse(issueReceipt(w.ctx, id).payload_json));
    expect(again).toMatch(/Paid in full/);
    expect(bookingCorrection(w.ctx, id)).toBeNull();
    expect(revenue(w.ctx)).toBe(1_050_000);
    expectBalanced(w.ctx);
  });

  it('after leaving, nights on a receipt given are not changed without a credit note', () => {
    const w = world('2026-11-01');
    const { id, receipt, breakfast } = leftWithReceipt(w);
    issueCreditNote(w.ctx, receipt.id, { reason: 'Breakfast was free', lineIds: [breakfast] });
    expect(code(() => changeStay(w.ctx, id, { rateMinor: 800_000, reason: 'Cheaper' }))).toBe('use_credit_note');
    expectBalanced(w.ctx);
  });
});
