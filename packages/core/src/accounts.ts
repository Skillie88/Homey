import { type Ctx, stamp } from './db';
import { stableId } from './ids';

export type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
export type CostBehavior = 'fixed' | 'variable';

export interface AccountSeed {
  code: number;
  key: string;
  type: AccountType;
  currency?: string;
  behavior?: CostBehavior;
  money?: boolean;
  /** Created the first time it is needed (`ensureAccount`), not on a new property. */
  onDemand?: boolean;
}

/** Default chart of accounts. Display names come from i18n (`accounts.<key>`) unless the owner renames one. */
export const DEFAULT_ACCOUNTS: AccountSeed[] = [
  { code: 1000, key: 'cash_lkr', type: 'asset', currency: 'LKR', money: true },
  { code: 1010, key: 'cash_usd', type: 'asset', currency: 'USD', money: true },
  { code: 1020, key: 'cash_eur', type: 'asset', currency: 'EUR', money: true },
  { code: 1100, key: 'bank', type: 'asset', currency: 'LKR', money: true },
  { code: 1150, key: 'card_clearing', type: 'asset', currency: 'LKR', money: true },
  { code: 1200, key: 'guest_receivable', type: 'asset' },
  { code: 1300, key: 'inventory', type: 'asset' },
  { code: 1400, key: 'prepayments', type: 'asset' },
  // Tax paid on purchases that the owner takes off the tax owed. Only when "tax on purchases" is on.
  { code: 1450, key: 'tax_reclaim', type: 'asset', onDemand: true },
  { code: 2000, key: 'guest_deposits', type: 'liability' },
  { code: 2100, key: 'tips_payable', type: 'liability' },
  { code: 2110, key: 'service_charge_payable', type: 'liability' },
  { code: 2200, key: 'taxes_payable', type: 'liability' },
  { code: 2300, key: 'partner_payable', type: 'liability' },
  { code: 2400, key: 'supplier_payable', type: 'liability' },
  { code: 2500, key: 'commission_payable', type: 'liability' },
  { code: 3000, key: 'owner_capital', type: 'equity' },
  { code: 3100, key: 'owner_drawings', type: 'equity' },
  { code: 4000, key: 'rev_rooms', type: 'revenue' },
  { code: 4100, key: 'rev_breakfast', type: 'revenue' },
  { code: 4110, key: 'rev_meals', type: 'revenue' },
  { code: 4120, key: 'rev_drinks', type: 'revenue' },
  { code: 4130, key: 'rev_laundry', type: 'revenue' },
  { code: 4140, key: 'rev_rides', type: 'revenue' },
  { code: 4190, key: 'rev_other', type: 'revenue' },
  { code: 4200, key: 'rev_fees', type: 'revenue' },
  // What a guest or walk-in paid above the bill. Income of its own, not part of rooms or products.
  { code: 4300, key: 'rev_tips', type: 'revenue', onDemand: true },
  { code: 4900, key: 'rev_discounts', type: 'revenue' },
  { code: 5000, key: 'exp_commission', type: 'expense', behavior: 'variable' },
  { code: 5100, key: 'exp_cogs_food', type: 'expense', behavior: 'variable' },
  { code: 5110, key: 'exp_laundry_supplies', type: 'expense', behavior: 'variable' },
  { code: 5190, key: 'exp_shrinkage', type: 'expense', behavior: 'variable' },
  { code: 6000, key: 'exp_wages', type: 'expense', behavior: 'fixed' },
  { code: 6100, key: 'exp_electricity', type: 'expense', behavior: 'variable' },
  { code: 6110, key: 'exp_water', type: 'expense', behavior: 'variable' },
  { code: 6120, key: 'exp_gas', type: 'expense', behavior: 'variable' },
  { code: 6130, key: 'exp_internet', type: 'expense', behavior: 'fixed' },
  { code: 6200, key: 'exp_rent', type: 'expense', behavior: 'fixed' },
  { code: 6210, key: 'exp_licences', type: 'expense', behavior: 'fixed' },
  { code: 6300, key: 'exp_repairs', type: 'expense', behavior: 'fixed' },
  { code: 6400, key: 'exp_bank_fees', type: 'expense', behavior: 'variable' },
  { code: 6500, key: 'exp_marketing', type: 'expense', behavior: 'fixed' },
  { code: 6900, key: 'exp_fx', type: 'expense' },
  { code: 6910, key: 'exp_cash_short', type: 'expense' },
  { code: 6990, key: 'exp_other', type: 'expense', behavior: 'fixed' },
];

export type AccountKey = string;

/** Account ids are derived from the property and key, so no lookup is needed and devices agree. */
export function acct(ctx: Pick<Ctx, 'propertyId'>, key: AccountKey): string {
  return stableId(ctx.propertyId, 'account', key);
}

export function cashAccountKey(currency: string): AccountKey {
  return `cash_${currency.toLowerCase()}`;
}

export type PayMethod = 'cash' | 'card' | 'bank';

/** The money account a tender of `method` in `currency` lands in. */
export function moneyAccount(ctx: Pick<Ctx, 'propertyId'>, method: PayMethod, currency: string): string {
  if (method === 'cash') return acct(ctx, cashAccountKey(currency));
  if (method === 'card') return acct(ctx, 'card_clearing');
  return acct(ctx, 'bank');
}

export function platformReceivableKey(channelId: string): AccountKey {
  return `platform_receivable:${channelId}`;
}

function insertSeed(ctx: Ctx, a: AccountSeed): void {
  ctx.db.insert('accounts', {
    id: acct(ctx, a.key),
    property_id: ctx.propertyId,
    code: a.code,
    key: a.key,
    name: null,
    type: a.type,
    currency: a.currency ?? null,
    cost_behavior: a.behavior ?? null,
    channel_id: null,
    is_money: a.money ? 1 : 0,
    archived: 0,
    ...stamp(ctx),
  });
}

export function seedAccounts(ctx: Ctx): void {
  for (const a of DEFAULT_ACCOUNTS) if (!a.onDemand) insertSeed(ctx, a);
}

/**
 * Creates an on-demand account of the default chart (e.g. `tax_reclaim`) if this property does not
 * have it yet. The id is derived from the key, so two devices that both create it agree.
 */
export function ensureAccount(ctx: Ctx, key: AccountKey): string {
  const id = acct(ctx, key);
  if (!ctx.db.get('SELECT id FROM accounts WHERE id = ?', [id])) {
    const seed = DEFAULT_ACCOUNTS.find((a) => a.key === key);
    if (!seed) throw new Error(`No default account ${key}`);
    insertSeed(ctx, seed);
  }
  return id;
}

/** Creates the per-channel platform receivable account if it does not exist yet. */
export function ensurePlatformReceivable(ctx: Ctx, channelId: string, channelName: string): string {
  const key = platformReceivableKey(channelId);
  const id = acct(ctx, key);
  const exists = ctx.db.get('SELECT id FROM accounts WHERE id = ?', [id]);
  if (!exists) {
    const next =
      ctx.db.scalar<number>(
        "SELECT MAX(code) FROM accounts WHERE property_id = ? AND key LIKE 'platform_receivable:%'",
        [ctx.propertyId],
        1209,
      ) + 1;
    ctx.db.insert('accounts', {
      id,
      property_id: ctx.propertyId,
      code: next,
      key,
      name: channelName,
      type: 'asset',
      currency: null,
      cost_behavior: null,
      channel_id: channelId,
      is_money: 0,
      archived: 0,
      ...stamp(ctx),
    });
  }
  return id;
}

export interface AccountRow {
  id: string;
  code: number;
  key: string;
  name: string | null;
  type: AccountType;
  currency: string | null;
  cost_behavior: CostBehavior | null;
  channel_id: string | null;
  is_money: number;
  archived: number;
}

export function listAccounts(ctx: Ctx, opts: { includeArchived?: boolean } = {}): AccountRow[] {
  return ctx.db.all<AccountRow>(
    `SELECT id, code, key, name, type, currency, cost_behavior, channel_id, is_money, archived
       FROM accounts WHERE property_id = ? ${opts.includeArchived ? '' : 'AND archived = 0'} ORDER BY code`,
    [ctx.propertyId],
  );
}
