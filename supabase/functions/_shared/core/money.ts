// GENERATED COPY of packages/core/src/money.ts. Do not edit.
// Regenerate: npm run gen:functions -w @homey/core

/**
 * Money is always an integer number of minor units plus a currency code.
 * The base currency is LKR. FX rates are LKR per one unit of the foreign
 * currency, stored as an integer scaled by 1e6 (`rateE6`).
 */

export const BASE_CURRENCY = 'LKR' as const;
export const CURRENCIES = ['LKR', 'USD', 'EUR'] as const;
export type Currency = (typeof CURRENCIES)[number];

export const RATE_SCALE = 1_000_000;
export const RATE_ONE = RATE_SCALE;

/** Decimal places per currency. All three supported currencies use two. */
const EXPONENT: Record<string, number> = { LKR: 2, USD: 2, EUR: 2 };

export function exponent(currency: string): number {
  const e = EXPONENT[currency];
  if (e === undefined) throw new Error(`Unsupported currency ${currency}`);
  return e;
}

export function isCurrency(x: unknown): x is Currency {
  return typeof x === 'string' && (CURRENCIES as readonly string[]).includes(x);
}

export function assertMinor(n: number, what = 'amount'): void {
  if (!Number.isSafeInteger(n)) throw new Error(`${what} must be a whole number of minor units, got ${n}`);
}

/** Integer division rounding half away from zero. */
export function divRound(n: bigint, d: bigint): bigint {
  if (d === 0n) throw new Error('division by zero');
  const neg = n < 0n !== d < 0n;
  const an = n < 0n ? -n : n;
  const ad = d < 0n ? -d : d;
  const q = (an * 2n + ad) / (ad * 2n);
  return neg ? -q : q;
}

/** 10^n as a BigInt, without the `**` operator (some JS toolchains rewrite it to Math.pow, which rejects BigInt). */
function pow10(n: number): bigint {
  let out = 1n;
  for (let i = 0; i < n; i++) out *= 10n;
  return out;
}

/** round(a * b / c) with exact integer arithmetic. */
export function mulDiv(a: number, b: number, c: number): number {
  return Number(divRound(BigInt(a) * BigInt(b), BigInt(c)));
}

/** Convert an amount in `currency` to LKR minor units at `rateE6`. */
export function toBase(minor: number, currency: string, rateE6: number): number {
  assertMinor(minor);
  if (currency === BASE_CURRENCY) return minor;
  if (!(rateE6 > 0)) throw new Error(`Missing exchange rate for ${currency}`);
  const shift = exponent(BASE_CURRENCY) - exponent(currency);
  const scaled = BigInt(minor) * BigInt(rateE6);
  const denom = BigInt(RATE_SCALE);
  if (shift >= 0) return Number(divRound(scaled * pow10(shift), denom));
  return Number(divRound(scaled, denom * pow10(-shift)));
}

/** Convert LKR minor units to `currency` minor units at `rateE6`. */
export function fromBase(baseMinor: number, currency: string, rateE6: number): number {
  assertMinor(baseMinor);
  if (currency === BASE_CURRENCY) return baseMinor;
  if (!(rateE6 > 0)) throw new Error(`Missing exchange rate for ${currency}`);
  const shift = exponent(BASE_CURRENCY) - exponent(currency);
  const num = BigInt(baseMinor) * BigInt(RATE_SCALE);
  const denom = BigInt(rateE6);
  if (shift >= 0) return Number(divRound(num, denom * pow10(shift)));
  return Number(divRound(num * pow10(-shift), denom));
}

/** 300.25 -> 300250000 */
export function rateFromDecimal(rate: number | string): number {
  const r = Math.round(Number(rate) * RATE_SCALE);
  if (!Number.isFinite(r) || r <= 0) throw new Error(`Invalid exchange rate ${rate}`);
  return r;
}

export function rateToDecimal(rateE6: number): number {
  return rateE6 / RATE_SCALE;
}

/** Parse user input ("1,500.50", "1500") into minor units. Returns null when not a number. */
export function parseAmount(input: string, currency: string): number | null {
  const cleaned = input.replace(/[\s,]/g, '');
  if (!/^-?\d*(\.\d*)?$/.test(cleaned) || cleaned === '' || cleaned === '-' || cleaned === '.') return null;
  const exp = exponent(currency);
  const neg = cleaned.startsWith('-');
  const [whole = '0', frac = ''] = cleaned.replace('-', '').split('.');
  const fracPadded = (frac + '0'.repeat(exp)).slice(0, exp);
  const roundUp = frac.length > exp && Number(frac[exp]) >= 5 ? 1 : 0;
  const minor = Number(BigInt(whole || '0') * pow10(exp) + BigInt(fracPadded || '0')) + roundUp;
  return neg ? -minor : minor;
}

/** Plain decimal string without symbol: 2160000 -> "21,600.00". */
export function formatAmount(minor: number, currency: string, opts: { decimals?: boolean } = {}): string {
  const exp = exponent(currency);
  const neg = minor < 0;
  const abs = Math.abs(minor);
  const pow = 10 ** exp;
  const whole = Math.floor(abs / pow);
  const frac = abs % pow;
  const wholeStr = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const showDecimals = opts.decimals ?? true;
  const body = showDecimals && exp > 0 ? `${wholeStr}.${String(frac).padStart(exp, '0')}` : wholeStr;
  return neg ? `-${body}` : body;
}

/** "LKR 21,600.00". When `compact`, cents are dropped if they are zero. */
export function formatMoney(minor: number, currency: string, opts: { compact?: boolean } = {}): string {
  const exp = exponent(currency);
  const hasCents = Math.abs(minor) % 10 ** exp !== 0;
  return `${currency} ${formatAmount(minor, currency, { decimals: opts.compact ? hasCents : true })}`;
}

/** Split `total` into `n` parts that add up exactly; the remainder goes on the last part. */
export function splitEven(total: number, n: number): number[] {
  if (n <= 0) return [];
  const each = Math.trunc(total / n);
  const parts = new Array<number>(n).fill(each);
  parts[n - 1] = total - each * (n - 1);
  return parts;
}

/** Allocate `total` proportionally to `weights`; rounding remainder goes on the last non-zero weight. */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum === 0) return weights.map(() => 0);
  const out = weights.map((w) => mulDiv(total, w, sum));
  const diff = total - out.reduce((a, b) => a + b, 0);
  if (diff !== 0) {
    let idx = weights.length - 1;
    while (idx > 0 && weights[idx] === 0) idx--;
    out[idx] += diff;
  }
  return out;
}

export function bps(amount: number, basisPoints: number): number {
  return mulDiv(amount, basisPoints, 10_000);
}
