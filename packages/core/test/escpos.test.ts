import { describe, expect, it } from 'vitest';
import { type ReceiptPayload, addExtra, checkIn, chunkBytes, createBooking, escposRaster, escposText, issueReceipt, needsRaster, renderReceiptText, takePayment } from '../src';
import { guest, world } from './helpers';

function receipt(language: 'en' | 'si'): ReceiptPayload {
  const w = world('2026-12-01');
  const bookingId = createBooking(w.ctx, { guestId: guest(w, 'Anna Schmidt', language), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-12-01', checkOut: '2026-12-02' });
  checkIn(w.ctx, bookingId);
  addExtra(w.ctx, { bookingId, extraItemId: w.extra('water'), qty: 2 });
  takePayment(w.ctx, { bookingId, tenders: [{ amountMinor: 930_000, currency: 'LKR', method: 'cash' }] });
  return JSON.parse(issueReceipt(w.ctx, bookingId).payload_json) as ReceiptPayload;
}

describe('58 mm thermal printing', () => {
  it('English receipt goes out as text: initialise, bold centred title, 32-column lines, feed', () => {
    const payload = receipt('en');
    const bytes = escposText(payload);
    expect([...bytes.subarray(0, 2)]).toEqual([0x1b, 0x40]);
    expect([...bytes.subarray(-3)]).toEqual([0x1b, 0x64, 4]);
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain('Palm Rest');
    expect(text).toContain('A-000001');
    expect(text).toContain('Paid in full');
    expect(needsRaster(renderReceiptText(payload))).toBe(false);
    for (const line of renderReceiptText(payload).split('\n')) expect(line.length).toBeLessThanOrEqual(32);
  });

  it('Sinhala receipt needs a raster because the printer has no Sinhala font', () => {
    expect(needsRaster(renderReceiptText(receipt('si')))).toBe(true);
  });

  it('raster packs 8 pixels per byte, black below the threshold, in bands', () => {
    // 10 × 3 image: first row black, second white, third transparent.
    const width = 10;
    const rgba = new Uint8Array(width * 3 * 4);
    for (let x = 0; x < width; x++) {
      rgba.set([0, 0, 0, 255], x * 4);
      rgba.set([255, 255, 255, 255], (width + x) * 4);
      rgba.set([0, 0, 0, 0], (2 * width + x) * 4);
    }
    const bytes = escposRaster({ width, height: 3, rgba }, { bandHeight: 2 });
    // init, band 1 header (2 bytes/row, 2 rows) + 4 data bytes, band 2 header (1 row) + 2 data bytes, feed
    expect([...bytes]).toEqual([0x1b, 0x40, 0x1d, 0x76, 0x30, 0, 2, 0, 2, 0, 0xff, 0xc0, 0x00, 0x00, 0x1d, 0x76, 0x30, 0, 2, 0, 1, 0, 0x00, 0x00, 0x1b, 0x64, 4]);
    expect(() => escposRaster({ width: 4, height: 4, rgba: new Uint8Array(3) })).toThrow();
  });

  it('chunks for Bluetooth without losing a byte', () => {
    const data = Uint8Array.from({ length: 401 }, (_, i) => i % 256);
    const chunks = chunkBytes(data, 180);
    expect(chunks.map((c) => c.length)).toEqual([180, 180, 41]);
    expect([...chunks.flatMap((c) => [...c])]).toEqual([...data]);
  });
});
