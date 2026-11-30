import { acct } from './accounts';
import type { Ctx } from './db';
import { type MonthStr, addDays, addMonths, diffDays, maxDate, minDate, monthEnd, monthOf, monthStart } from './dates';
import { commissionTotal, stayRates } from './events/bookings';
import { BASE_CURRENCY, mulDiv, toBase } from './money';
import { extrasPerformance, profitAndLoss } from './reports';

/**
 * A forecast is arithmetic on what already happened, not a promise:
 *   nights    = the larger of "already booked" and "what this place usually fills"
 *   rooms     = booked nights at their booked rate + the other nights at the usual rate
 *   extras    = what guests usually spend per night (a returning guest: what that guest spent)
 *   costs     = usual commission and other per-night costs + the monthly fixed costs
 * Everything "usual" comes from the property's own books, at most the last twelve months.
 */

const LIVE_NIGHT = "f.kind = 'night' AND NOT EXISTS (SELECT 1 FROM voids v WHERE v.target_table = 'folio_lines' AND v.target_id = f.id)";

/** Fewer days of history than this and nothing is predicted: only what is booked is shown. */
export const FORECAST_MIN_HISTORY_DAYS = 14;

export interface ForecastBasis {
  from: string;
  to: string;
  days: number;
  nights: number;
  /** Share of room nights sold, in basis points. */
  occupancyBps: number;
  /** Room income per sold night. */
  ratePerNight: number;
  /** Commission as a share of room income, in basis points. */
  commissionBps: number;
  /** Income other than rooms (extras, rides, other) per sold night. */
  extrasPerNight: number;
  /** Costs that move with guests, other than commission, per sold night. */
  variablePerNight: number;
}

export interface ForecastMonth {
  month: MonthStr;
  /** True for the month we are in: figures to date are real, the rest of the month is estimated. */
  running: boolean;
  /** True when the same month last year was used for how full the place gets and at what rate. */
  seasonal: boolean;
  availableNights: number;
  /** Nights already slept this month plus nights booked for the rest of it. */
  bookedNights: number;
  expectedNights: number;
  rooms: number;
  extras: number;
  /** Commission and other costs that move with guests. */
  variableCosts: number;
  fixedCosts: number;
  /** Likely result for the month. */
  profit: number;
  /** Result if no further booking comes in. */
  profitIfNoMoreBookings: number;
}

export interface Forecast {
  /** Null when there is too little history: months then show booked nights only. */
  basis: ForecastBasis | null;
  months: ForecastMonth[];
}

interface Usual {
  occupancyBps: number;
  ratePerNight: number;
}

function activeRooms(ctx: Ctx): number {
  return ctx.db.scalar<number>('SELECT COUNT(*) FROM rooms WHERE property_id = ? AND archived = 0', [ctx.propertyId], 0);
}

function nightsSold(ctx: Ctx, from: string, to: string): number {
  return ctx.db.scalar<number>(`SELECT COUNT(*) FROM folio_lines f WHERE f.property_id = ? AND ${LIVE_NIGHT} AND f.service_date BETWEEN ? AND ?`, [ctx.propertyId, from, to], 0);
}

function firstActivity(ctx: Ctx): string | null {
  return ctx.db.scalar<string | null>(`SELECT MIN(f.service_date) FROM folio_lines f WHERE f.property_id = ? AND ${LIVE_NIGHT}`, [ctx.propertyId], null);
}

function roomsRevenue(ctx: Ctx, from: string, to: string): number {
  return profitAndLoss(ctx, from, to).revenue.find((r) => r.accountId === acct(ctx, 'rev_rooms'))?.amount ?? 0;
}

/** The property's own track record: from the first night sold (at most twelve months back) until yesterday. */
export function forecastBasis(ctx: Ctx): ForecastBasis | null {
  const today = ctx.today();
  const first = firstActivity(ctx);
  const to = addDays(today, -1);
  if (!first || first > to) return null;
  const from = maxDate(first, monthStart(addMonths(monthOf(today), -12)));
  const days = diffDays(from, to) + 1;
  if (days < FORECAST_MIN_HISTORY_DAYS) return null;
  const nights = nightsSold(ctx, from, to);
  if (nights === 0) return null;
  const pnl = profitAndLoss(ctx, from, to);
  const rooms = pnl.revenue.find((r) => r.accountId === acct(ctx, 'rev_rooms'))?.amount ?? 0;
  const commission = pnl.expenses.find((r) => r.accountId === acct(ctx, 'exp_commission'))?.amount ?? 0;
  const available = activeRooms(ctx) * days;
  return {
    from,
    to,
    days,
    nights,
    occupancyBps: available > 0 ? Math.min(10_000, mulDiv(nights, 10_000, available)) : 0,
    ratePerNight: mulDiv(rooms, 1, nights),
    commissionBps: rooms > 0 ? Math.max(0, mulDiv(commission, 10_000, rooms)) : 0,
    extrasPerNight: Math.max(0, mulDiv(pnl.totalRevenue - rooms, 1, nights)),
    variablePerNight: Math.max(0, mulDiv(pnl.variableCosts - commission, 1, nights)),
  };
}

/** How full, and at what rate, in this month one year earlier. Null when the books do not go back that far. */
function sameMonthLastYear(ctx: Ctx, month: MonthStr, first: string | null): Usual | null {
  const m = addMonths(month, -12);
  if (!first || first > monthStart(m)) return null;
  const nights = nightsSold(ctx, monthStart(m), monthEnd(m));
  if (nights === 0) return null;
  const available = activeRooms(ctx) * (diffDays(monthStart(m), monthEnd(m)) + 1);
  return { occupancyBps: available > 0 ? Math.min(10_000, mulDiv(nights, 10_000, available)) : 0, ratePerNight: mulDiv(roomsRevenue(ctx, monthStart(m), monthEnd(m)), 1, nights) };
}

/** Active recurring monthly costs, in LKR at the latest rate. */
function recurringFixed(ctx: Ctx): number {
  const rows = ctx.db.all<{ amount_minor: number; currency: string; rate: number | null }>(
    `SELECT e.amount_minor, e.currency,
            (SELECT rate_e6 FROM fx_rates r WHERE r.property_id = e.property_id AND r.currency = e.currency ORDER BY r.rate_date DESC LIMIT 1) AS rate
       FROM recurring_expenses e JOIN accounts a ON a.id = e.account_id
      WHERE e.property_id = ? AND e.active = 1 AND a.cost_behavior = 'fixed'`,
    [ctx.propertyId],
  );
  return rows.reduce((s, r) => s + (r.currency === BASE_CURRENCY ? r.amount_minor : r.rate ? toBase(r.amount_minor, r.currency, r.rate) : 0), 0);
}

interface BookedStay {
  guestId: string;
  nights: number;
  rooms: number;
  commission: number;
}

/** Nights on the books between two dates, valued in LKR at the booking's own rate (or the latest one). */
function bookedBetween(ctx: Ctx, from: string, to: string): BookedStay[] {
  if (to < from) return [];
  const rows = ctx.db.all<{ guest_id: string; check_in: string; check_out: string; rate_minor: number; night_rates: string | null; currency: string; fx_rate_e6: number; commission_bps: number; commission_minor: number | null; latest: number | null }>(
    `SELECT b.guest_id, b.check_in, b.check_out, b.rate_minor, b.night_rates, b.currency, b.fx_rate_e6, b.commission_bps, b.commission_minor,
            (SELECT rate_e6 FROM fx_rates r WHERE r.property_id = b.property_id AND r.currency = b.currency ORDER BY r.rate_date DESC LIMIT 1) AS latest
       FROM bookings b WHERE b.property_id = ? AND b.status IN ('confirmed', 'checked_in') AND b.check_in <= ? AND b.check_out > ?`,
    [ctx.propertyId, to, from],
  );
  const out: BookedStay[] = [];
  for (const b of rows) {
    const first = maxDate(b.check_in, from);
    const last = minDate(addDays(b.check_out, -1), to);
    const nights = diffDays(first, last) + 1;
    const stay = diffDays(b.check_in, b.check_out);
    if (nights <= 0 || stay <= 0) continue;
    const rate = b.fx_rate_e6 > 0 ? b.fx_rate_e6 : (b.latest ?? 0);
    const lkr = (minor: number) => (b.currency === BASE_CURRENCY ? minor : rate > 0 ? toBase(minor, b.currency, rate) : 0);
    // Each night at its own price (a season during the stay), the commission by what these nights cost.
    const rates = stayRates(b);
    const start = diffDays(b.check_in, first);
    const these = rates.slice(start, start + nights).reduce((s, r) => s + r, 0);
    const all = rates.reduce((s, r) => s + r, 0);
    out.push({ guestId: b.guest_id, nights, rooms: lkr(these), commission: lkr(all > 0 ? mulDiv(commissionTotal(b), these, all) : mulDiv(commissionTotal(b), nights, stay)) });
  }
  return out;
}

/** What each returning guest spent on extras per night before, for guests with at least two nights on record. */
function guestExtrasPerNight(ctx: Ctx, basis: ForecastBasis): Map<string, number> {
  const spent = ctx.db.all<{ guestId: string; total: number }>(
    `SELECT b.guest_id AS guestId, -SUM(l.base_minor) AS total
       FROM journal_lines l JOIN accounts a ON a.id = l.account_id JOIN bookings b ON b.id = l.booking_id
      WHERE l.property_id = ? AND a.type = 'revenue' AND l.account_id <> ? AND l.entry_date BETWEEN ? AND ? GROUP BY b.guest_id`,
    [ctx.propertyId, acct(ctx, 'rev_rooms'), basis.from, basis.to],
  );
  const nights = ctx.db.all<{ guestId: string; n: number }>(
    `SELECT b.guest_id AS guestId, COUNT(*) AS n FROM folio_lines f JOIN bookings b ON b.id = f.booking_id
      WHERE f.property_id = ? AND ${LIVE_NIGHT} AND f.service_date BETWEEN ? AND ? GROUP BY b.guest_id`,
    [ctx.propertyId, basis.from, basis.to],
  );
  const out = new Map<string, number>();
  for (const n of nights) if (n.n >= 2) out.set(n.guestId, Math.max(0, mulDiv(spent.find((s) => s.guestId === n.guestId)?.total ?? 0, 1, n.n)));
  return out;
}

/** The month we are in plus the next `months` months. */
export function forecast(ctx: Ctx, months = 3): Forecast {
  const today = ctx.today();
  const basis = forecastBasis(ctx);
  const first = firstActivity(ctx);
  const rooms = activeRooms(ctx);
  const recurring = recurringFixed(ctx);
  const usualFixed = basis && basis.days >= 28 ? mulDiv(profitAndLoss(ctx, basis.from, basis.to).fixedCosts, 30, basis.days) : 0;
  const guestExtras = basis ? guestExtrasPerNight(ctx, basis) : new Map<string, number>();
  const out: ForecastMonth[] = [];

  for (let i = 0; i <= months; i++) {
    const month = addMonths(monthOf(today), i);
    const running = i === 0;
    const start = monthStart(month);
    const end = monthEnd(month);
    // The part of the month still to come. Today counts as real: the dashboard also reports "up to today".
    const openFrom = running ? addDays(today, 1) : start;
    const openDays = end < openFrom ? 0 : diffDays(openFrom, end) + 1;

    // What already happened (running month only).
    const soFar = running ? profitAndLoss(ctx, start, today) : null;
    const soFarRooms = running ? roomsRevenue(ctx, start, today) : 0;
    const soFarNights = running ? nightsSold(ctx, start, today) : 0;

    const stays = bookedBetween(ctx, openFrom, end);
    const bookedOpen = stays.reduce((s, b) => s + b.nights, 0);
    const bookedRooms = stays.reduce((s, b) => s + b.rooms, 0);
    const bookedCommission = stays.reduce((s, b) => s + b.commission, 0);

    const lastYear = basis ? sameMonthLastYear(ctx, month, first) : null;
    const usual: Usual | null = lastYear ?? (basis ? { occupancyBps: basis.occupancyBps, ratePerNight: basis.ratePerNight } : null);
    const openAvailable = rooms * openDays;
    const usualOpen = usual ? Math.min(openAvailable, mulDiv(openAvailable, usual.occupancyBps, 10_000)) : 0;
    const pickup = Math.max(0, usualOpen - bookedOpen);
    const pickupRooms = usual ? pickup * usual.ratePerNight : 0;
    const pickupCommission = basis ? mulDiv(pickupRooms, basis.commissionBps, 10_000) : 0;

    const bookedExtras = basis ? stays.reduce((s, b) => s + b.nights * (guestExtras.get(b.guestId) ?? basis.extrasPerNight), 0) : 0;
    const pickupExtras = basis ? pickup * basis.extrasPerNight : 0;
    const perNightCosts = basis?.variablePerNight ?? 0;

    // Fixed costs of the whole month: what is in the books when that is more, otherwise the recurring list or the usual amount.
    const inBooks = profitAndLoss(ctx, start, end).fixedCosts;
    const fixedCosts = Math.max(inBooks, recurring > 0 ? recurring : usualFixed);
    const otherSoFar = soFar ? soFar.otherCosts : 0;

    const roomsBooked = soFarRooms + bookedRooms;
    const extrasSoFar = soFar ? soFar.totalRevenue - soFarRooms : 0;
    const variableSoFar = soFar ? soFar.variableCosts : 0;
    const variableBooked = variableSoFar + bookedCommission + bookedOpen * perNightCosts;

    const likelyRooms = roomsBooked + pickupRooms;
    const likelyExtras = extrasSoFar + bookedExtras + pickupExtras;
    const likelyVariable = variableBooked + pickupCommission + pickup * perNightCosts;

    out.push({
      month,
      running,
      seasonal: lastYear !== null,
      availableNights: rooms * (diffDays(start, end) + 1),
      bookedNights: soFarNights + bookedOpen,
      expectedNights: soFarNights + bookedOpen + pickup,
      rooms: likelyRooms,
      extras: likelyExtras,
      variableCosts: likelyVariable,
      fixedCosts,
      profit: likelyRooms + likelyExtras - likelyVariable - fixedCosts - otherSoFar,
      profitIfNoMoreBookings: roomsBooked + extrasSoFar + bookedExtras - variableBooked - fixedCosts - otherSoFar,
    });
  }
  return { basis, months: out };
}

// ------------------------------------------------------------ ways to earn more

export type Opportunity =
  /** An extra that earns well but few guests take. `per10Nights` = how many are sold per ten nights now. */
  | { kind: 'sell_more_extra'; extraItemId: string; key: string | null; name: string; icon: string; per10Nights: number; marginEach: number; gainPerMonth: number }
  /** An extra that leaves little or nothing after its cost. */
  | { kind: 'thin_extra'; extraItemId: string; key: string | null; name: string; icon: string; marginBps: number; revenue: number }
  /** Commission paid to platforms; the gain is one platform night in ten booked directly instead. */
  | { kind: 'book_direct'; commissionPerMonth: number; platformShareBps: number; gainPerMonth: number }
  /** The day of the week (0 = Sunday) on which rooms stay empty most. The gain is one more such night a week. */
  | { kind: 'quiet_day'; weekday: number; occupancyBps: number; averageBps: number; gainPerMonth: number }
  /** Rooms still free in the next two weeks, when that is clearly more than usual. */
  | { kind: 'free_soon'; freeNights: number; days: number; occupancyBps: number; usualBps: number };

const weekdayOf = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay();

/**
 * Suggestions worked out from the property's own figures, most valuable first. Each carries the
 * numbers behind it so the screen can show why. Empty when there is too little history.
 */
export function opportunities(ctx: Ctx): Opportunity[] {
  const basis = forecastBasis(ctx);
  if (!basis) return [];
  const today = ctx.today();
  const rooms = activeRooms(ctx);
  const nightsPerMonth = mulDiv(basis.nights, 30, basis.days);
  const out: Array<Opportunity & { weight: number }> = [];

  // Extras: sell the good ones more often, look again at the thin ones.
  for (const e of extrasPerformance(ctx, basis.from, basis.to)) {
    const units = Math.round(e.qtyMilli / 1000);
    if (units <= 0 || e.revenue <= 0) continue;
    const knowsCost = e.cost + e.estimatedCost > 0;
    const marginBps = mulDiv(e.margin, 10_000, e.revenue);
    if (knowsCost && marginBps < 2_000) {
      out.push({ kind: 'thin_extra', extraItemId: e.extraItemId, key: e.key, name: e.name, icon: e.icon, marginBps, revenue: e.revenue, weight: mulDiv(e.revenue, 30, basis.days) });
      continue;
    }
    const per10Nights = mulDiv(units, 10, basis.nights);
    const marginEach = mulDiv(e.margin, 1, units);
    // One more sold per ten nights.
    const gainPerMonth = mulDiv(marginEach, nightsPerMonth, 10);
    if (per10Nights < 8 && gainPerMonth > 0) out.push({ kind: 'sell_more_extra', extraItemId: e.extraItemId, key: e.key, name: e.name, icon: e.icon, per10Nights, marginEach, gainPerMonth, weight: gainPerMonth });
  }
  const best = out.filter((o) => o.kind === 'sell_more_extra').sort((a, b) => b.weight - a.weight).slice(0, 2);
  const thin = out.filter((o) => o.kind === 'thin_extra').sort((a, b) => b.weight - a.weight).slice(0, 2);
  const picked: Array<Opportunity & { weight: number }> = [...best, ...thin];

  // Platforms: what commission costs, and what a few more direct bookings would save.
  const pnl = profitAndLoss(ctx, basis.from, basis.to);
  const commission = pnl.expenses.find((r) => r.accountId === acct(ctx, 'exp_commission'))?.amount ?? 0;
  if (commission > 0) {
    const platformNights = ctx.db.scalar<number>(
      `SELECT COUNT(*) FROM folio_lines f JOIN bookings b ON b.id = f.booking_id
        WHERE f.property_id = ? AND ${LIVE_NIGHT} AND f.service_date BETWEEN ? AND ? AND (b.commission_bps > 0 OR b.commission_minor > 0)`,
      [ctx.propertyId, basis.from, basis.to],
      0,
    );
    const commissionPerMonth = mulDiv(commission, 30, basis.days);
    const gainPerMonth = mulDiv(commissionPerMonth, 1, 10);
    picked.push({ kind: 'book_direct', commissionPerMonth, platformShareBps: mulDiv(platformNights, 10_000, basis.nights), gainPerMonth, weight: gainPerMonth });
  }

  // The weakest day of the week, once there are at least eight weeks to judge by.
  if (basis.days >= 56 && rooms > 0) {
    const sold = new Array<number>(7).fill(0);
    const offered = new Array<number>(7).fill(0);
    for (const row of ctx.db.all<{ d: string; n: number }>(
      `SELECT f.service_date AS d, COUNT(*) AS n FROM folio_lines f WHERE f.property_id = ? AND ${LIVE_NIGHT} AND f.service_date BETWEEN ? AND ? GROUP BY f.service_date`,
      [ctx.propertyId, basis.from, basis.to],
    ))
      sold[weekdayOf(row.d)] += row.n;
    for (let d = basis.from; d <= basis.to; d = addDays(d, 1)) offered[weekdayOf(d)] += rooms;
    let weakest = 0;
    const share = (i: number) => (offered[i] > 0 ? mulDiv(sold[i], 10_000, offered[i]) : 0);
    for (let i = 1; i < 7; i++) if (share(i) < share(weakest)) weakest = i;
    if (basis.occupancyBps - share(weakest) >= 1_500) {
      // One more night on that day each week, about 4.3 a month, after the usual commission.
      const gainPerMonth = mulDiv(mulDiv(basis.ratePerNight, 10_000 - basis.commissionBps, 10_000), 43, 10);
      picked.push({ kind: 'quiet_day', weekday: weakest, occupancyBps: share(weakest), averageBps: basis.occupancyBps, gainPerMonth, weight: gainPerMonth });
    }
  }

  // The next two weeks, when clearly emptier than usual.
  const days = 14;
  const horizon = addDays(today, days);
  const booked = bookedBetween(ctx, addDays(today, 1), horizon).reduce((s, b) => s + b.nights, 0);
  const offeredSoon = rooms * days;
  if (offeredSoon > 0) {
    const soonBps = mulDiv(booked, 10_000, offeredSoon);
    if (basis.occupancyBps - soonBps >= 1_500) {
      picked.push({ kind: 'free_soon', freeNights: offeredSoon - booked, days, occupancyBps: soonBps, usualBps: basis.occupancyBps, weight: (mulDiv(offeredSoon, basis.occupancyBps, 10_000) - booked) * basis.ratePerNight });
    }
  }

  return picked.sort((a, b) => b.weight - a.weight).map(({ weight: _weight, ...o }) => o as Opportunity);
}
