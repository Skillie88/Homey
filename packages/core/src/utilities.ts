import { acct } from './accounts';
import { type Ctx, DomainError, audit, stamp } from './db';
import { addMonths, daysInMonth, diffDays, minDate, monthEnd, monthOf, monthStart } from './dates';
import { getBooking } from './events/bookings';
import { getProperty } from './events/setup';
import { assertMinor, mulDiv } from './money';

/**
 * Electricity and water in the profit per guest. This only divides the cost of the two over the
 * stays in the profit figures; the bills themselves are booked as any other cost and nothing here
 * writes to the ledger.
 *
 * Per calendar month (the part of it inside the period asked for) and per utility:
 *  - a stay with its usage entered, while the contract has a price per unit, costs
 *    usage × price per unit (spread over its nights when it crosses months)
 *    + its share by nights of the contract's fixed price;
 *  - the rest of the month's cost is spread by nights over the stays without usage entered, never
 *    below 0. The month's cost is its bills on that cost category, or the contract's fixed price
 *    when the month has no bill (yet);
 *  - no contract and no usage: the month's bills are spread by nights over its stays.
 * When every stay of the month has its usage entered, what is left of the bills stays with the month.
 */

export const UTILITIES = ['electricity', 'water'] as const;
export type Utility = (typeof UTILITIES)[number];

const COLUMNS = {
  electricity: { fixed: 'elec_fixed_minor', unit: 'elec_unit_minor', used: 'elec_used_milli', account: 'exp_electricity' },
  water: { fixed: 'water_fixed_minor', unit: 'water_unit_minor', used: 'water_used_milli', account: 'exp_water' },
} as const;

/** The expense categories whose cost this rule divides (left out of the general fixed-cost share). */
export function utilityAccounts(ctx: Pick<Ctx, 'propertyId'>): string[] {
  return UTILITIES.map((u) => acct(ctx, COLUMNS[u].account));
}

export interface UtilityContract {
  /** Fixed price per month, LKR minor units. Null = none. */
  fixedMinor: number | null;
  /** Price per unit (kWh, m³), LKR minor units. Null = none. */
  unitMinor: number | null;
}

export function utilityContracts(ctx: Ctx): Record<Utility, UtilityContract> {
  const p = getProperty(ctx);
  return {
    electricity: { fixedMinor: p.elec_fixed_minor ?? null, unitMinor: p.elec_unit_minor ?? null },
    water: { fixedMinor: p.water_fixed_minor ?? null, unitMinor: p.water_unit_minor ?? null },
  };
}

function checkAmount(n: number | null): number | null {
  if (n === null) return null;
  assertMinor(n);
  if (n < 0) throw new DomainError('invalid_amount');
  return n;
}

/** Sets or clears (null) the contract of one utility. Both parts are optional. */
export function setUtilityContract(ctx: Ctx, utility: Utility, contract: UtilityContract): void {
  const c = COLUMNS[utility];
  const after = { [c.fixed]: checkAmount(contract.fixedMinor), [c.unit]: checkAmount(contract.unitMinor) };
  ctx.db.tx(() => {
    const p = getProperty(ctx) as unknown as Record<string, number | null>;
    ctx.db.update('property', ctx.propertyId, { ...after, ...stamp(ctx) });
    audit(ctx, 'update', 'property', ctx.propertyId, { before: { [c.fixed]: p[c.fixed] ?? null, [c.unit]: p[c.unit] ?? null }, after });
  });
}

export interface StayUsage {
  /** Thousandths of a kWh; null = not entered. */
  electricityMilli: number | null;
  /** Thousandths of a unit (m³); null = not entered. */
  waterMilli: number | null;
}

export function stayUsage(ctx: Ctx, bookingId: string): StayUsage {
  const b = getBooking(ctx, bookingId);
  return { electricityMilli: b.elec_used_milli ?? null, waterMilli: b.water_used_milli ?? null };
}

/**
 * What a stay used, entered or changed at any time (also after checkout), unless the month of its
 * first night is closed. Null clears it. Only changes the profit figures, never the books.
 */
export function setStayUsage(ctx: Ctx, bookingId: string, usage: Partial<StayUsage>): void {
  ctx.db.tx(() => {
    const b = getBooking(ctx, bookingId);
    const lock = getProperty(ctx).locked_through;
    if (lock && b.check_in <= lock) throw new DomainError('period_locked', `Period is locked through ${lock}`, { date: lock });
    const row: Record<string, number | null> = {};
    if (usage.electricityMilli !== undefined) row.elec_used_milli = checkAmount(usage.electricityMilli);
    if (usage.waterMilli !== undefined) row.water_used_milli = checkAmount(usage.waterMilli);
    if (Object.keys(row).length === 0) return;
    ctx.db.update('bookings', bookingId, { ...row, ...stamp(ctx) });
    audit(ctx, 'update', 'booking', bookingId, { before: { elec_used_milli: b.elec_used_milli ?? null, water_used_milli: b.water_used_milli ?? null }, after: row });
  });
}

export type UtilityShare = Record<Utility, number>;

const LIVE_NIGHT = "f.kind = 'night' AND NOT EXISTS (SELECT 1 FROM voids v WHERE v.target_table = 'folio_lines' AND v.target_id = f.id)";

/**
 * Each stay's part of the electricity and water cost for the days `from`…`to`, in LKR minor units,
 * by the rule at the top of this file. Stays without nights in the period are not in the map.
 */
export function utilityShares(ctx: Ctx, from: string, to: string): Map<string, UtilityShare> {
  const out = new Map<string, UtilityShare>();
  if (to < from) return out;
  const nights = ctx.db.all<{ bookingId: string; month: string; n: number }>(
    `SELECT f.booking_id AS bookingId, substr(f.service_date, 1, 7) AS month, COUNT(*) AS n FROM folio_lines f
      WHERE f.property_id = ? AND f.booking_id IS NOT NULL AND ${LIVE_NIGHT} AND f.service_date BETWEEN ? AND ?
      GROUP BY f.booking_id, month ORDER BY f.booking_id`,
    [ctx.propertyId, from, to],
  );
  if (nights.length === 0) return out;
  const ids = [...new Set(nights.map((r) => r.bookingId))];
  const stays = new Map(
    ctx.db
      .all<{ id: string; elec: number | null; water: number | null; total: number }>(
        `SELECT b.id, b.elec_used_milli AS elec, b.water_used_milli AS water,
                (SELECT COUNT(*) FROM folio_lines f WHERE f.booking_id = b.id AND ${LIVE_NIGHT}) AS total
           FROM bookings b WHERE b.property_id = ? AND b.id IN (${ids.map(() => '?').join(', ')})`,
        [ctx.propertyId, ...ids],
      )
      .map((s) => [s.id, s]),
  );
  const accounts = utilityAccounts(ctx);
  const bills = ctx.db.all<{ month: string; accountId: string; total: number }>(
    `SELECT substr(l.entry_date, 1, 7) AS month, l.account_id AS accountId, SUM(l.base_minor) AS total FROM journal_lines l
      WHERE l.property_id = ? AND l.entry_date BETWEEN ? AND ? AND l.account_id IN (?, ?) GROUP BY month, l.account_id`,
    [ctx.propertyId, from, to, ...accounts],
  );
  const contracts = utilityContracts(ctx);
  for (const id of ids) out.set(id, { electricity: 0, water: 0 });

  for (let m = monthOf(from); m <= monthOf(to); m = addMonths(m, 1)) {
    const a = from > monthStart(m) ? from : monthStart(m);
    const b = minDate(to, monthEnd(m));
    const inMonth = nights.filter((r) => r.month === m && r.n > 0);
    const totalNights = inMonth.reduce((s, r) => s + r.n, 0);
    if (totalNights === 0) continue;
    UTILITIES.forEach((u, i) => {
      const { fixedMinor, unitMinor } = contracts[u];
      // The fixed price is per month; for part of a month, the part for those days.
      const fixed = fixedMinor === null ? 0 : mulDiv(fixedMinor, diffDays(a, b) + 1, daysInMonth(m));
      const billed = bills.find((x) => x.month === m && x.accountId === accounts[i])?.total ?? 0;
      const monthCost = billed !== 0 ? billed : fixed;
      let metered = 0;
      const others: Array<{ bookingId: string; n: number }> = [];
      for (const r of inMonth) {
        const stay = stays.get(r.bookingId);
        const used = u === 'electricity' ? stay?.elec : stay?.water;
        if (unitMinor === null || used == null || !stay || stay.total <= 0) {
          others.push(r);
          continue;
        }
        // Usage belongs to the whole stay: each month takes the part of its nights in that month.
        const cost = mulDiv(used * unitMinor, r.n, stay.total * 1000) + mulDiv(fixed, r.n, totalNights);
        out.get(r.bookingId)![u] += cost;
        metered += cost;
      }
      const rest = Math.max(0, monthCost - metered);
      const otherNights = others.reduce((s, r) => s + r.n, 0);
      // Cumulative rounding: the shares add up to exactly the rest.
      let before = 0;
      let given = 0;
      for (const r of others) {
        before += r.n;
        const upTo = mulDiv(rest, before, otherNights);
        out.get(r.bookingId)![u] += upTo - given;
        given = upTo;
      }
    });
  }
  return out;
}

/** Typed usage ("12.5") in thousandths of a unit; null when empty. Throws on anything that is not a number ≥ 0. */
export function unitsFromText(text: string): number | null {
  const cleaned = text.replace(/[\s,]/g, '');
  if (cleaned === '') return null;
  if (!/^\d*(\.\d*)?$/.test(cleaned) || cleaned === '.') throw new DomainError('invalid_amount');
  const [whole = '0', frac = ''] = cleaned.split('.');
  const milli = Number(whole || '0') * 1000 + Number((frac + '000').slice(0, 3)) + (frac.length > 3 && Number(frac[3]) >= 5 ? 1 : 0);
  if (!Number.isSafeInteger(milli)) throw new DomainError('invalid_amount');
  return milli;
}

/** Thousandths of a unit as plain text: 12500 → "12.5". */
export function unitsToText(milli: number): string {
  const whole = Math.floor(milli / 1000);
  const frac = String(milli % 1000).padStart(3, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : String(whole);
}
