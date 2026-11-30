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

/** 300.25 -> 300250000. Typed text is read with `readNumber` ("300,25" is 300.25 too). */
export function rateFromDecimal(rate: number | string): number {
  const r = typeof rate === 'string' ? numberOf(rate, NUMBER_RULES.rate) : Math.round(rate * RATE_SCALE);
  if (r === null || !Number.isFinite(r) || r <= 0) throw new Error(`Invalid exchange rate ${rate}`);
  return r;
}

export function rateToDecimal(rateE6: number): number {
  return rateE6 / RATE_SCALE;
}

/** Typed text ("1,500.50", "Rs. 1500/-") as minor units of `currency`, negatives allowed. Null when empty or not a number (see `readNumber`). */
export function parseAmount(input: string, currency: string): number | null {
  return numberOf(input, { decimals: exponent(currency), currency, min: 'any' });
}

/*
 * One rule for every number an owner types.
 *
 * Sri Lanka writes numbers the English way: a comma between thousands and a dot before the
 * decimals ("1,200" is one thousand two hundred, "9,500.50"). Lakh grouping ("1,50,000") is read
 * too. Phones set to a European language put a comma on the decimal key, so a single comma
 * followed by one or two digits and no dot ("15,5", "300,50") can only be a decimal comma; a comma
 * followed by three digits is always thousands. Whatever can be read two ways is refused, never
 * guessed: "1.200,50", "1.200.000", "1,2,3", or a dot with more digits behind it than the field
 * keeps ("1.200" for rupees: 1.20 or 1,200?). Around the number the field's currency ("Rs.",
 * "LKR", "රු", "ரூ", "$", "€", the "/-" or "/=" after an amount), spaces between thousands
 * ("15 000") and, in a percentage, a "%" are fine; another currency is refused.
 */

/** Why typed text is not taken. `empty`: nothing typed (the caller decides whether that is fine). */
export type NumberProblem = 'empty' | 'not_number' | 'unclear' | 'whole' | 'decimals' | 'negative' | 'zero' | 'max' | 'currency';

export interface NumberRule {
  /** Digits kept after the dot. The result is the number × 10^decimals as a whole number; 0 = whole numbers only. */
  decimals: number;
  /** `zero` (default): zero or more; `positive`: more than zero; `any`: below zero is fine too. */
  min?: 'any' | 'zero' | 'positive';
  /** Largest allowed result, scaled like the result (100 % with 2 decimals is 10000). */
  max?: number;
  /** The field's currency: its code or symbol around the number is fine, another currency's is refused. */
  currency?: string;
  /** A "%" after the number is fine. */
  percent?: boolean;
}

export type NumberRead = { ok: true; value: number } | { ok: false; problem: NumberProblem };

/** The fields every screen shares, so one kind of number means the same everywhere. */
export const NUMBER_RULES = {
  /** A percentage as basis points: "15,5" → 1550. */
  percent: { decimals: 2, percent: true, max: 10_000 },
  /** LKR for one unit of a foreign currency, scaled by 1e6. */
  rate: { decimals: 6, currency: BASE_CURRENCY, min: 'positive' },
  /** Stock, kWh, m³: thousandths of a unit, "1,200" → 1200000. */
  quantity: { decimals: 3 },
  /** Counted: pieces in the set-up, people, days. */
  whole: { decimals: 0 },
} as const satisfies Record<string, NumberRule>;

/** An amount of `currency`: zero or more unless `min` says otherwise. */
export function moneyRule(currency: string = BASE_CURRENCY, min: NumberRule['min'] = 'zero'): NumberRule {
  return { decimals: exponent(isCurrency(currency) ? currency : BASE_CURRENCY), currency: isCurrency(currency) ? currency : BASE_CURRENCY, min };
}

/** Text around a number that says which currency it is in; `null`: an amount of any currency ("/-"). */
const MARKS: Array<[string, Currency | null]> = [
  ['us$', 'USD'],
  ['usd', 'USD'],
  ['$', 'USD'],
  ['eur', 'EUR'],
  ['€', 'EUR'],
  ['lkr', 'LKR'],
  ['rs.', 'LKR'],
  ['rs', 'LKR'],
  ['රු.', 'LKR'],
  ['රු', 'LKR'],
  ['ரூ.', 'LKR'],
  ['ரூ', 'LKR'],
  ['/-', null],
  ['/=', null],
];

const WESTERN = /^\d{1,3}(,\d{3})+$/;
const LAKH = /^\d{1,2}(,\d{2})+,\d{3}$/;

/** Read typed text by the rule above. Exact: no floating point. */
export function readNumber(text: string, rule: NumberRule): NumberRead {
  const fail = (problem: NumberProblem): NumberRead => ({ ok: false, problem });
  let s = String(text ?? '')
    .replace(/[\u00a0\u2007\u202f\u2009]/g, ' ')
    .replace(/[\u2212\u2013]/g, '-')
    .trim();
  if (!s) return fail('empty');
  let negative = false;
  let percent = false;
  const currencies = new Set<Currency>();
  // Peel the sign, the currency and a "%" off both ends, in any order ("-Rs. 500", "Rs. 15000/-").
  for (let changed = true; changed; ) {
    changed = false;
    s = s.trim();
    const lower = s.toLowerCase();
    if (!negative && s.startsWith('-')) {
      negative = true;
      s = s.slice(1);
      changed = true;
      continue;
    }
    if (s.endsWith('%')) {
      percent = true;
      s = s.slice(0, -1);
      changed = true;
      continue;
    }
    for (const [mark, cur] of MARKS) {
      if (lower.startsWith(mark)) s = s.slice(mark.length);
      else if (lower.endsWith(mark)) s = s.slice(0, s.length - mark.length);
      else continue;
      if (cur) currencies.add(cur);
      changed = true;
      break;
    }
  }
  s = s.trim();
  if (!/^[\d., ]+$/.test(s) || !/\d/.test(s)) return fail('not_number');
  if (percent && !rule.percent) return fail('not_number');
  if (currencies.size > 0) {
    if (!rule.currency) return fail('not_number');
    if ([...currencies].some((c) => c !== rule.currency)) return fail('currency');
  }
  // Spaces only between groups of three: "15 000", "1 500.50".
  if (s.includes(' ')) {
    if (!/^\d{1,3}( \d{3})+(\.\d*)?$/.test(s)) return fail('unclear');
    s = s.replace(/ /g, '');
  }
  let whole: string;
  let frac = '';
  const dots = s.split('.').length - 1;
  if (dots > 1) return fail('unclear');
  if (dots === 1) {
    [whole, frac] = s.split('.') as [string, string];
    if (frac.includes(',')) return fail('unclear');
    if (whole.includes(',') && !WESTERN.test(whole) && !LAKH.test(whole)) return fail('unclear');
  } else if (/^\d*,\d{1,2}$/.test(s)) {
    // A decimal comma: "15,5", "300,50".
    [whole, frac] = s.split(',') as [string, string];
  } else if (s.includes(',')) {
    if (!WESTERN.test(s) && !LAKH.test(s)) return fail('unclear');
    whole = s;
  } else whole = s;
  whole = whole.replace(/,/g, '');
  if (frac.length > 0 && rule.decimals === 0) return fail('whole');
  if (frac.length > rule.decimals) return fail('decimals');
  const big = BigInt(whole || '0') * pow10(rule.decimals) + BigInt((frac + '0'.repeat(rule.decimals)).slice(0, rule.decimals) || '0');
  if (big > BigInt(Number.MAX_SAFE_INTEGER)) return fail('max');
  const value = negative && big !== 0n ? -Number(big) : Number(big);
  const min = rule.min ?? 'zero';
  if (value < 0 && min !== 'any') return fail('negative');
  if (value === 0 && min === 'positive') return fail('zero');
  if (rule.max !== undefined && value > rule.max) return fail('max');
  return { ok: true, value };
}

/** The value of `readNumber`, or null when nothing is typed or it is not taken. */
export function numberOf(text: string, rule: NumberRule): number | null {
  const r = readNumber(text, rule);
  return r.ok ? r.value : null;
}

/** A scaled whole number as plain text for a field: 155000 with 2 decimals → "1550", 1550 → "15.5". */
export function scaledText(value: number, decimals: number): string {
  if (decimals === 0) return String(value);
  const neg = value < 0;
  const abs = BigInt(Math.abs(value));
  const p = pow10(decimals);
  const frac = String(abs % p).padStart(decimals, '0').replace(/0+$/, '');
  const body = frac ? `${abs / p}.${frac}` : String(abs / p);
  return neg ? `-${body}` : body;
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
