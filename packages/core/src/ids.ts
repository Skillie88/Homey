import { sha1 } from '@noble/hashes/legacy.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

/** Namespace for all deterministic Homesty ids (a random v4 UUID, fixed forever). */
const NAMESPACE = '7b1f3c52-9a64-4d0e-8f27-5c1d2e3a4b60';

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function format(bytes: Uint8Array): string {
  const h = bytesToHex(bytes);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/**
 * UUIDv5: the same parts always give the same id. Used for facts that must
 * exist exactly once even when two offline devices create them independently
 * (room-night charges, default accounts, default channels).
 */
export function stableId(...parts: Array<string | number>): string {
  const ns = hexToBytes(NAMESPACE.replace(/-/g, ''));
  const name = utf8ToBytes(parts.join('|'));
  const buf = new Uint8Array(ns.length + name.length);
  buf.set(ns);
  buf.set(name, ns.length);
  const hash = sha1(buf).slice(0, 16);
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  return format(hash);
}

export type RandomBytes = (n: number) => Uint8Array;

/** UUIDv4 from a random source supplied by the host (expo-crypto on device, node:crypto in tests). */
export function randomId(random: RandomBytes): string {
  const b = random(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  return format(b);
}

export function isUuid(s: unknown): s is string {
  return typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s);
}
