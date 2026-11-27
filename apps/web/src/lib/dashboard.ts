import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Data layer of the web dashboard (phase 3).
 * The page talks to a `DashboardSource`; there are two implementations:
 *  - `demoSource`: an invented example, always labelled as such on the page;
 *  - `cloudSource`: reads the signed-in member's own rows through Supabase row level security and
 *    applies the same definitions as the app (packages/core/src/reports.ts):
 *      earned   = revenue lines by entry date (accrual)
 *      received = lines on money accounts with a "received" cash category
 *      paid     = lines on money accounts with a "paid" cash category
 * It uses only tables that mirror packages/core/src/schema.ts; no extra backend endpoints.
 */
export interface DashboardNumbers {
  month: string;
  earned: number;
  received: number;
  paid: number;
  fixed: number;
  variable: number;
  otherCosts: number;
  profit: number;
  nights: number;
  rooms: number;
  /** Basis points: 6250 = 62.5 %. */
  occupancyBps: number;
  entries: number;
}

export interface PropertyRef {
  id: string;
  name: string;
}

export interface DashboardSource {
  kind: 'demo' | 'cloud';
  properties(): Promise<PropertyRef[]>;
  month(propertyId: string, month: string): Promise<DashboardNumbers>;
}

export interface CashCategories {
  received: readonly string[];
  paid: readonly string[];
}

export interface AccountRow {
  id: string;
  type: string;
  cost_behavior: string | null;
  is_money: number;
}

export interface LineRow {
  account_id: string;
  base_minor: number;
  cash_category: string | null;
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const index = y * 12 + (m - 1) + n;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}

export function monthRange(month: string): { from: string; to: string; days: number } {
  const [y, m] = month.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(days).padStart(2, '0')}`, days };
}

export function currentMonth(now = new Date()): string {
  // Sri Lanka is UTC+5:30 all year.
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 7);
}

/** Pure: turn ledger lines into the month's key numbers. */
export function summarise(month: string, accounts: AccountRow[], lines: LineRow[], nights: number, rooms: number, categories: CashCategories): DashboardNumbers {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  let earned = 0;
  let fixed = 0;
  let variable = 0;
  let otherCosts = 0;
  let received = 0;
  let paid = 0;
  for (const line of lines) {
    const account = byId.get(line.account_id);
    if (!account) continue;
    const amount = Number(line.base_minor);
    if (account.type === 'revenue') earned -= amount;
    else if (account.type === 'expense') {
      if (account.cost_behavior === 'fixed') fixed += amount;
      else if (account.cost_behavior === 'variable') variable += amount;
      else otherCosts += amount;
    }
    if (account.is_money && line.cash_category) {
      if (categories.received.includes(line.cash_category)) received += amount;
      else if (categories.paid.includes(line.cash_category)) paid -= amount;
    }
  }
  const available = rooms * monthRange(month).days;
  return {
    month,
    earned,
    received,
    paid,
    fixed,
    variable,
    otherCosts,
    profit: earned - fixed - variable - otherCosts,
    nights,
    rooms,
    occupancyBps: available > 0 ? Math.round((nights * 10_000) / available) : 0,
    entries: lines.length,
  };
}

/** Invented figures (LKR minor units) so the page can be shown without an account. Never mixed with real data. */
export const demoSource: DashboardSource = {
  kind: 'demo',
  async properties() {
    return [{ id: 'demo', name: 'Example Guesthouse' }];
  },
  async month(_propertyId, month) {
    // Deterministic variation per month so the month selector visibly does something.
    const seed = Number(month.slice(5, 7));
    const nights = 38 + ((seed * 7) % 25);
    const rooms = 4;
    const earned = nights * 1_050_000 + 9_500_000;
    const variable = Math.round(earned * 0.21);
    const fixed = 14_500_000;
    const days = monthRange(month).days;
    return {
      month,
      earned,
      received: Math.round(earned * 0.88),
      paid: Math.round((fixed + variable) * 0.93),
      fixed,
      variable,
      otherCosts: 0,
      profit: earned - fixed - variable,
      nights,
      rooms,
      occupancyBps: Math.round((nights * 10_000) / (rooms * days)),
      entries: nights * 3,
    };
  },
};

const PAGE = 1000;

async function all<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

export function cloudSource(client: SupabaseClient, userId: string, categories: CashCategories): DashboardSource {
  return {
    kind: 'cloud',
    async properties() {
      const members = await all<{ property_id: string }>((a, b) => client.from('property_members').select('property_id').eq('user_id', userId).range(a, b));
      if (members.length === 0) return [];
      const { data, error } = await client
        .from('property')
        .select('id, name')
        .in(
          'id',
          members.map((m) => m.property_id),
        );
      if (error) throw new Error(error.message);
      return (data ?? []) as PropertyRef[];
    },
    async month(propertyId, month) {
      const { from, to } = monthRange(month);
      const [accounts, lines, nightRows, rooms] = await Promise.all([
        all<AccountRow>((a, b) => client.from('accounts').select('id, type, cost_behavior, is_money').eq('property_id', propertyId).range(a, b)),
        all<LineRow>((a, b) =>
          client.from('journal_lines').select('account_id, base_minor, cash_category').eq('property_id', propertyId).gte('entry_date', from).lte('entry_date', to).order('id').range(a, b),
        ),
        all<{ id: string }>((a, b) =>
          client.from('folio_lines').select('id').eq('property_id', propertyId).eq('kind', 'night').gte('service_date', from).lte('service_date', to).order('id').range(a, b),
        ),
        all<{ id: string }>((a, b) => client.from('rooms').select('id').eq('property_id', propertyId).eq('archived', 0).range(a, b)),
      ]);
      // Nights that were cancelled later (a `voids` row points at them) do not count.
      let voided = 0;
      for (let i = 0; i < nightRows.length; i += 100) {
        const ids = nightRows.slice(i, i + 100).map((n) => n.id);
        const { data, error } = await client.from('voids').select('target_id').eq('target_table', 'folio_lines').in('target_id', ids);
        if (error) throw new Error(error.message);
        voided += new Set(((data ?? []) as Array<{ target_id: string }>).map((v) => v.target_id)).size;
      }
      return summarise(month, accounts, lines, nightRows.length - voided, rooms.length, categories);
    },
  };
}

export function formatLkr(minor: number): string {
  const whole = Math.round(minor / 100);
  return `LKR ${whole.toLocaleString('en-LK')}`;
}
