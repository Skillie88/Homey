// GENERATED COPY of packages/core/src/dates.ts. Do not edit.
// Regenerate: npm run gen:functions -w @homey/core

/** Business dates are 'YYYY-MM-DD' strings; months are 'YYYY-MM'. No timezone maths on them. */

export type DateStr = string;
export type MonthStr = string;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isDate(s: unknown): s is DateStr {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  return toDate(s) === s;
}

export function assertDate(s: unknown, what = 'date'): asserts s is DateStr {
  if (!isDate(s)) throw new Error(`Invalid ${what}: ${String(s)}`);
}

function toDate(s: string): string {
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
}

export function addDays(date: DateStr, n: number): DateStr {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function diffDays(from: DateStr, to: DateStr): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Service dates of a stay: check-in inclusive, check-out exclusive. */
export function nightsOf(checkIn: DateStr, checkOut: DateStr): DateStr[] {
  const n = diffDays(checkIn, checkOut);
  const out: DateStr[] = [];
  for (let i = 0; i < n; i++) out.push(addDays(checkIn, i));
  return out;
}

export function monthOf(date: DateStr): MonthStr {
  return date.slice(0, 7);
}

export function monthStart(month: MonthStr): DateStr {
  return `${month}-01`;
}

export function monthEnd(month: MonthStr): DateStr {
  return addDays(monthStart(addMonths(month, 1)), -1);
}

export function daysInMonth(month: MonthStr): number {
  return diffDays(monthStart(month), monthStart(addMonths(month, 1)));
}

export function addMonths(month: MonthStr, n: number): MonthStr {
  const [y, m] = month.split('-').map(Number);
  const idx = y * 12 + (m - 1) + n;
  const yy = Math.floor(idx / 12);
  const mm = (idx % 12) + 1;
  return `${String(yy).padStart(4, '0')}-${String(mm).padStart(2, '0')}`;
}

/** Business date for an instant, given the property's UTC offset in minutes (Sri Lanka = 330). */
export function businessDate(isoInstant: string, tzOffsetMin: number): DateStr {
  const t = Date.parse(isoInstant) + tzOffsetMin * 60_000;
  return new Date(t).toISOString().slice(0, 10);
}

export function maxDate(a: DateStr, b: DateStr): DateStr {
  return a > b ? a : b;
}
export function minDate(a: DateStr, b: DateStr): DateStr {
  return a < b ? a : b;
}
