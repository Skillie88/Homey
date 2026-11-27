import { type ReceiptPayload, renderReceiptText } from './receipts';

/**
 * ESC/POS encoding for 58 mm thermal printers (384 dots, 32 characters per line in font A).
 *
 * Cheap printers only carry Latin fonts, so:
 *  - an English receipt is sent as text (fast, crisp);
 *  - a Sinhala or Tamil receipt must be rendered to an image by the host and sent as a raster.
 * Transport (Bluetooth) is the host's job; this module only produces bytes and is fully testable.
 */

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

export const PRINTER_DOTS_58MM = 384;
export const PRINTER_CHARS_58MM = 32;

/** True when the text contains characters a Latin-only printer font cannot print. */
export function needsRaster(text: string): boolean {
  // eslint-disable-next-line no-control-regex
  return /[^\x00-\x7e]/.test(text);
}

function concat(parts: Array<number[] | Uint8Array>): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const ascii = (s: string) => Array.from(s, (c) => (c.charCodeAt(0) <= 0x7e ? c.charCodeAt(0) : 0x3f));

/** Text-mode receipt: initialise, centred bold property name, body, feed. Latin text only. */
export function escposText(payload: ReceiptPayload, width = PRINTER_CHARS_58MM): Uint8Array {
  const [title, ...rest] = renderReceiptText(payload, width).split('\n');
  return concat([
    [ESC, 0x40], // initialise
    [ESC, 0x61, 1], // centre
    [ESC, 0x45, 1], // bold on
    ascii(title),
    [LF],
    [ESC, 0x45, 0],
    [ESC, 0x61, 0], // left
    ...rest.map((line) => [...ascii(line), LF]),
    [ESC, 0x64, 4], // feed 4 lines so the text clears the cutter
  ]);
}

export interface Bitmap {
  width: number;
  height: number;
  /** RGBA, 4 bytes per pixel, row by row (what a canvas / view snapshot gives). */
  rgba: Uint8Array;
}

/**
 * Raster receipt (GS v 0). Pixels darker than `threshold` print black. The image is sent in bands of
 * `bandHeight` rows so small printer buffers do not overflow.
 */
export function escposRaster(bitmap: Bitmap, opts: { threshold?: number; bandHeight?: number } = {}): Uint8Array {
  const threshold = opts.threshold ?? 160;
  const band = opts.bandHeight ?? 128;
  if (bitmap.rgba.length !== bitmap.width * bitmap.height * 4) throw new Error('Bitmap size does not match its data');
  const bytesPerRow = Math.ceil(bitmap.width / 8);
  const parts: Array<number[] | Uint8Array> = [[ESC, 0x40]];
  for (let y0 = 0; y0 < bitmap.height; y0 += band) {
    const rows = Math.min(band, bitmap.height - y0);
    const data = new Uint8Array(bytesPerRow * rows);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < bitmap.width; x++) {
        const i = ((y0 + y) * bitmap.width + x) * 4;
        const alpha = bitmap.rgba[i + 3] / 255;
        // Luminance over white: transparent pixels stay white (unprinted).
        const lum = (0.299 * bitmap.rgba[i] + 0.587 * bitmap.rgba[i + 1] + 0.114 * bitmap.rgba[i + 2]) * alpha + 255 * (1 - alpha);
        if (lum < threshold) data[y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
    parts.push([GS, 0x76, 0x30, 0, bytesPerRow & 0xff, bytesPerRow >> 8, rows & 0xff, rows >> 8], data);
  }
  parts.push([ESC, 0x64, 4]);
  return concat(parts);
}

/** Split for Bluetooth writes (BLE characteristics accept small packets; classic SPP takes larger ones). */
export function chunkBytes(bytes: Uint8Array, size = 180): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let i = 0; i < bytes.length; i += size) out.push(bytes.subarray(i, i + size));
  return out;
}
