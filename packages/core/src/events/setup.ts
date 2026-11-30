import { acct, ensureAccount, ensurePlatformReceivable, seedAccounts, cashAccountKey } from '../accounts';
import { type Ctx, type CtxOptions, type Db, DomainError, audit, createCtx, stamp } from '../db';
import { assertDate, isDate } from '../dates';
import { LANGS, t } from '../i18n';
import { type RandomBytes, randomId, stableId } from '../ids';
import { cr, dr, post } from '../ledger';
import { BASE_CURRENCY, RATE_ONE, assertMinor, isCurrency, mulDiv, toBase } from '../money';
import { addInventoryItem, purchaseStock } from './inventory';

export type Language = 'en' | 'si' | 'ta';
export type PaymentModel = 'pay_at_property' | 'platform_collects';

export interface ChannelSeed {
  key: string;
  name: string;
  kind: 'direct' | 'ota';
  commissionBps: number;
  paymentModel: PaymentModel;
  payoutDelayDays: number;
}

export const DEFAULT_CHANNELS: ChannelSeed[] = [
  { key: 'direct', name: 'Direct', kind: 'direct', commissionBps: 0, paymentModel: 'pay_at_property', payoutDelayDays: 0 },
  { key: 'walk_in', name: 'Walk-in', kind: 'direct', commissionBps: 0, paymentModel: 'pay_at_property', payoutDelayDays: 0 },
  { key: 'whatsapp', name: 'WhatsApp', kind: 'direct', commissionBps: 0, paymentModel: 'pay_at_property', payoutDelayDays: 0 },
  { key: 'booking_com', name: 'Booking.com', kind: 'ota', commissionBps: 1500, paymentModel: 'pay_at_property', payoutDelayDays: 30 },
  { key: 'agoda', name: 'Agoda', kind: 'ota', commissionBps: 1500, paymentModel: 'platform_collects', payoutDelayDays: 7 },
  { key: 'airbnb', name: 'Airbnb', kind: 'ota', commissionBps: 1550, paymentModel: 'platform_collects', payoutDelayDays: 2 },
  { key: 'other', name: 'Other', kind: 'ota', commissionBps: 0, paymentModel: 'pay_at_property', payoutDelayDays: 0 },
];

export interface ExtraSeed {
  key: string;
  icon: string;
  priceMinor: number;
  revenue: string;
  kind: 'simple' | 'ride';
  rideMode?: 'pass_through' | 'we_collect';
  rideCommissionMinor?: number;
  cogs?: string;
  estCostMinor?: number;
  /** Food and drink: "Keep stock of this" is on by default, and the set-up asks "How many now?". */
  stock?: boolean;
}

/** Default extras template offered during setup (prices in LKR minor units, editable). */
export const DEFAULT_EXTRAS: ExtraSeed[] = [
  { key: 'breakfast', stock: true, icon: 'breakfast', priceMinor: 150_000, revenue: 'rev_breakfast', kind: 'simple', cogs: 'exp_cogs_food', estCostMinor: 60_000 },
  { key: 'water', stock: true, icon: 'water', priceMinor: 15_000, revenue: 'rev_drinks', kind: 'simple', cogs: 'exp_cogs_food', estCostMinor: 8_000 },
  { key: 'soft_drink', stock: true, icon: 'soft_drink', priceMinor: 30_000, revenue: 'rev_drinks', kind: 'simple', cogs: 'exp_cogs_food', estCostMinor: 18_000 },
  { key: 'beer', stock: true, icon: 'beer', priceMinor: 90_000, revenue: 'rev_drinks', kind: 'simple', cogs: 'exp_cogs_food', estCostMinor: 60_000 },
  { key: 'meal', icon: 'meal', priceMinor: 200_000, revenue: 'rev_meals', kind: 'simple', cogs: 'exp_cogs_food', estCostMinor: 90_000 },
  { key: 'laundry', icon: 'laundry', priceMinor: 120_000, revenue: 'rev_laundry', kind: 'simple', cogs: 'exp_laundry_supplies', estCostMinor: 30_000 },
  { key: 'airport_pickup', icon: 'car', priceMinor: 1_200_000, revenue: 'rev_rides', kind: 'ride', rideMode: 'we_collect', rideCommissionMinor: 200_000 },
  { key: 'tuk_tuk', icon: 'tuk_tuk', priceMinor: 0, revenue: 'rev_rides', kind: 'ride', rideMode: 'pass_through', rideCommissionMinor: 0 },
  { key: 'tour', icon: 'tour', priceMinor: 0, revenue: 'rev_rides', kind: 'ride', rideMode: 'pass_through', rideCommissionMinor: 0 },
  { key: 'late_checkout', icon: 'clock', priceMinor: 300_000, revenue: 'rev_other', kind: 'simple' },
];

export interface CreatePropertyInput {
  name: string;
  language?: Language;
  ownerName?: string;
  deviceName?: string;
  /** Receipt series letter for this device. */
  series?: string;
}

export interface Session {
  propertyId: string;
  userId: string;
  deviceId: string;
}

type CtxHost = Pick<CtxOptions, 'random' | 'clock' | 'tzOffsetMin'>;

/** First-run: creates the property, this device, the owner user, the chart of accounts and default channels. */
export function createProperty(db: Db, host: CtxHost, input: CreatePropertyInput): Ctx {
  if (!input.name.trim()) throw new DomainError('name_required');
  if (db.getMeta('property_id')) throw new DomainError('already_set_up');
  const propertyId = randomId(host.random);
  const userId = randomId(host.random);
  const deviceId = db.getMeta('device_id') ?? randomId(host.random);
  const ctx = createCtx({ db, propertyId, userId, deviceId, ...host });
  db.tx(() => {
    db.setMeta('property_id', propertyId);
    db.setMeta('user_id', userId);
    db.setMeta('device_id', deviceId);
    db.insert('property', {
      id: propertyId,
      property_id: propertyId,
      name: input.name.trim(),
      base_currency: BASE_CURRENCY,
      tz_offset_min: host.tzOffsetMin ?? 330,
      default_language: input.language ?? 'en',
      receipt_footer: null,
      service_charge_bps: 0,
      locked_through: null,
      passport_retention_days: 90,
      created_at: ctx.now(),
      input_tax: 0,
      ...stamp(ctx),
    });
    db.insert('users', {
      id: userId,
      property_id: propertyId,
      name: input.ownerName?.trim() || 'Owner',
      role: 'owner',
      pin_hash: null,
      active: 1,
      ...stamp(ctx),
    });
    db.insert('devices', {
      id: deviceId,
      property_id: propertyId,
      name: input.deviceName ?? 'Phone',
      series: input.series ?? 'A',
      ...stamp(ctx),
    });
    seedAccounts(ctx);
    DEFAULT_CHANNELS.forEach((c, i) => insertChannel(ctx, { ...c, id: stableId(propertyId, 'channel', c.key), sort: i }));
    audit(ctx, 'create', 'property', propertyId, { name: input.name });
  });
  return ctx;
}

/** Re-open an already set-up database. Returns null on a fresh install. */
export function openSession(db: Db, host: CtxHost): Ctx | null {
  const propertyId = db.getMeta('property_id');
  const userId = db.getMeta('user_id');
  const deviceId = db.getMeta('device_id');
  if (!propertyId || !userId || !deviceId) return null;
  const tz = db.scalar<number>('SELECT tz_offset_min FROM property WHERE id = ?', [propertyId], 330);
  return createCtx({ db, propertyId, userId, deviceId, ...host, tzOffsetMin: tz });
}

/**
 * Cloud plan: a second device joins an existing property. It registers itself with its own receipt
 * series; everything else arrives with the first sync.
 */
export function joinProperty(db: Db, host: CtxHost, input: { propertyId: string; userId: string; deviceName?: string; series: string }): Ctx {
  if (db.getMeta('property_id')) throw new DomainError('already_set_up');
  const deviceId = db.getMeta('device_id') ?? randomId(host.random);
  const ctx = createCtx({ db, propertyId: input.propertyId, userId: input.userId, deviceId, ...host });
  db.tx(() => {
    db.setMeta('property_id', input.propertyId);
    db.setMeta('user_id', input.userId);
    db.setMeta('device_id', deviceId);
    db.insert('devices', { id: deviceId, property_id: input.propertyId, name: input.deviceName ?? 'Phone', series: input.series, ...stamp(ctx) });
  });
  return ctx;
}

export function ensureDeviceId(db: Db, random: RandomBytes): string {
  let id = db.getMeta('device_id');
  if (!id) {
    id = randomId(random);
    db.setMeta('device_id', id);
  }
  return id;
}

export interface PropertyRow {
  id: string;
  name: string;
  base_currency: string;
  tz_offset_min: number;
  default_language: Language;
  receipt_footer: string | null;
  service_charge_bps: number;
  locked_through: string | null;
  passport_retention_days: number;
  /** 1 = tax on purchases is taken off (see `setInputTax`). Null on databases from before schema 2. */
  input_tax: number | null;
  /** Electricity and water contracts (see `setUtilityContract`). Null = none, also on databases from before schema 4. */
  elec_fixed_minor: number | null;
  elec_unit_minor: number | null;
  water_fixed_minor: number | null;
  water_unit_minor: number | null;
}

export function getProperty(ctx: Ctx): PropertyRow {
  const p = ctx.db.get<PropertyRow>('SELECT * FROM property WHERE id = ?', [ctx.propertyId]);
  if (!p) throw new Error('Property not found');
  return p;
}

export function updateProperty(
  ctx: Ctx,
  patch: Partial<Pick<PropertyRow, 'name' | 'default_language' | 'receipt_footer' | 'service_charge_bps' | 'locked_through' | 'passport_retention_days'>>,
): void {
  ctx.db.tx(() => {
    const before = getProperty(ctx);
    if (patch.service_charge_bps !== undefined && (patch.service_charge_bps < 0 || patch.service_charge_bps > 5000)) {
      throw new DomainError('invalid_rate');
    }
    // Closing a month that has not ended yet would refuse today's own sales and stays.
    if (patch.locked_through && patch.locked_through !== before.locked_through && patch.locked_through > ctx.today()) throw new DomainError('lock_in_future');
    ctx.db.update('property', ctx.propertyId, { ...patch, ...stamp(ctx) });
    audit(ctx, 'update', 'property', ctx.propertyId, { before: pick(before, Object.keys(patch)), after: patch });
  });
}

function pick(obj: object, keys: string[]): Record<string, unknown> {
  const o = obj as Record<string, unknown>;
  return Object.fromEntries(keys.map((k) => [k, o[k]]));
}

// ---------------------------------------------------------------- channels

function insertChannel(ctx: Ctx, c: ChannelSeed & { id: string; sort: number }): void {
  ctx.db.insert('channels', {
    id: c.id,
    property_id: ctx.propertyId,
    key: c.key,
    name: c.name,
    kind: c.kind,
    default_commission_bps: c.commissionBps,
    default_payment_model: c.paymentModel,
    payout_delay_days: c.payoutDelayDays,
    ical_url: null,
    sort: c.sort,
    archived: 0,
    ...stamp(ctx),
  });
  if (c.kind === 'ota') ensurePlatformReceivable(ctx, c.id, c.name);
}

export interface ChannelRow {
  id: string;
  key: string;
  name: string;
  kind: 'direct' | 'ota';
  default_commission_bps: number;
  default_payment_model: PaymentModel;
  payout_delay_days: number;
  ical_url: string | null;
  archived: number;
}

export function channelId(ctx: Pick<Ctx, 'propertyId'>, key: string): string {
  return stableId(ctx.propertyId, 'channel', key);
}

export function listChannels(ctx: Ctx): ChannelRow[] {
  return ctx.db.all<ChannelRow>('SELECT * FROM channels WHERE property_id = ? AND archived = 0 ORDER BY sort, name', [ctx.propertyId]);
}

export function addChannel(ctx: Ctx, c: Omit<ChannelSeed, 'key'>): string {
  const id = ctx.newId();
  ctx.db.tx(() => {
    const sort = ctx.db.scalar<number>('SELECT COALESCE(MAX(sort), 0) + 1 FROM channels WHERE property_id = ?', [ctx.propertyId], 0);
    insertChannel(ctx, { ...c, key: 'custom', id, sort });
    audit(ctx, 'create', 'channel', id, c);
  });
  return id;
}

export function updateChannel(
  ctx: Ctx,
  id: string,
  patch: Partial<Pick<ChannelRow, 'name' | 'default_commission_bps' | 'default_payment_model' | 'payout_delay_days' | 'ical_url' | 'archived'>>,
): void {
  ctx.db.tx(() => {
    ctx.db.update('channels', id, { ...patch, ...stamp(ctx) });
    audit(ctx, 'update', 'channel', id, patch);
  });
}

// ------------------------------------------------------------------- rooms

export interface RoomInput {
  name: string;
  baseRateMinor: number;
  currency: string;
  capacity?: number;
}

export interface RoomRow {
  id: string;
  name: string;
  base_rate_minor: number;
  currency: string;
  capacity: number;
  sort: number;
  archived: number;
}

export function addRoom(ctx: Ctx, input: RoomInput): string {
  if (!input.name.trim()) throw new DomainError('name_required');
  assertMinor(input.baseRateMinor, 'rate');
  if (!isCurrency(input.currency)) throw new DomainError('invalid_currency');
  const id = ctx.newId();
  ctx.db.tx(() => {
    const sort = ctx.db.scalar<number>('SELECT COALESCE(MAX(sort), 0) + 1 FROM rooms WHERE property_id = ?', [ctx.propertyId], 0);
    ctx.db.insert('rooms', {
      id,
      property_id: ctx.propertyId,
      name: input.name.trim(),
      base_rate_minor: input.baseRateMinor,
      currency: input.currency,
      capacity: input.capacity ?? 2,
      sort,
      archived: 0,
      ...stamp(ctx),
    });
    audit(ctx, 'create', 'room', id, input);
  });
  return id;
}

export function updateRoom(ctx: Ctx, id: string, patch: Partial<Pick<RoomRow, 'name' | 'base_rate_minor' | 'currency' | 'capacity' | 'archived'>>): void {
  ctx.db.tx(() => {
    ctx.db.update('rooms', id, { ...patch, ...stamp(ctx) });
    audit(ctx, 'update', 'room', id, patch);
  });
}

export function listRooms(ctx: Ctx): RoomRow[] {
  return ctx.db.all<RoomRow>('SELECT * FROM rooms WHERE property_id = ? AND archived = 0 ORDER BY sort, name', [ctx.propertyId]);
}

export interface SeasonalRateInput {
  roomId?: string | null;
  name: string;
  startDate: string;
  endDate: string;
  rateMinor: number;
  currency: string;
}

export function addSeasonalRate(ctx: Ctx, input: SeasonalRateInput): string {
  assertDate(input.startDate);
  assertDate(input.endDate);
  if (input.endDate < input.startDate) throw new DomainError('invalid_dates');
  const id = ctx.newId();
  ctx.db.tx(() => {
    ctx.db.insert('seasonal_rates', {
      id,
      property_id: ctx.propertyId,
      room_id: input.roomId ?? null,
      name: input.name,
      start_date: input.startDate,
      end_date: input.endDate,
      rate_minor: input.rateMinor,
      currency: input.currency,
      archived: 0,
      ...stamp(ctx),
    });
    audit(ctx, 'create', 'seasonal_rate', id, input);
  });
  return id;
}

export function archiveSeasonalRate(ctx: Ctx, id: string): void {
  ctx.db.tx(() => {
    ctx.db.update('seasonal_rates', id, { archived: 1, ...stamp(ctx) });
    audit(ctx, 'archive', 'seasonal_rate', id);
  });
}

export interface SeasonalRateRow {
  id: string;
  room_id: string | null;
  name: string;
  start_date: string;
  end_date: string;
  rate_minor: number;
  currency: string;
}

export function listSeasonalRates(ctx: Ctx): SeasonalRateRow[] {
  return ctx.db.all<SeasonalRateRow>('SELECT * FROM seasonal_rates WHERE property_id = ? AND archived = 0 ORDER BY start_date', [
    ctx.propertyId,
  ]);
}

/** Rate for one night: room-specific season, then all-rooms season, then the room's base rate. */
export function rateFor(ctx: Ctx, roomId: string, date: string): { rateMinor: number; currency: string } {
  const season = ctx.db.get<{ rate_minor: number; currency: string }>(
    `SELECT rate_minor, currency FROM seasonal_rates
      WHERE property_id = ? AND archived = 0 AND start_date <= ? AND end_date >= ? AND (room_id = ? OR room_id IS NULL)
      ORDER BY (room_id IS NULL), start_date DESC LIMIT 1`,
    [ctx.propertyId, date, date, roomId],
  );
  if (season) return { rateMinor: season.rate_minor, currency: season.currency };
  const room = ctx.db.get<{ base_rate_minor: number; currency: string }>('SELECT base_rate_minor, currency FROM rooms WHERE id = ?', [roomId]);
  if (!room) throw new DomainError('room_not_found');
  return { rateMinor: room.base_rate_minor, currency: room.currency };
}

// ---------------------------------------------------------------- products
// Things a guest can be charged besides the room ("extras" in the code, "products" on screen).
// A product can sit in one group (for example "Soft drinks"); a group is never sold itself.

export interface ExtraItemInput {
  key?: string | null;
  name: string;
  icon?: string;
  priceMinor: number;
  currency?: string;
  revenueAccountKey?: string;
  revenueAccountId?: string;
  kind?: 'simple' | 'ride';
  rideMode?: 'pass_through' | 'we_collect' | null;
  rideCommissionMinor?: number;
  inventoryItemId?: string | null;
  stockQtyMilli?: number;
  cogsAccountKey?: string | null;
  cogsAccountId?: string | null;
  estCostMinor?: number;
  /** A group such as "Soft drinks": shown as one tile that holds its products. Never sold, no price, no stock. */
  isGroup?: boolean;
  /** The group this product is shown in. One level only: a group cannot be in a group. */
  parentId?: string | null;
  /**
   * "Keep stock of this": creates a stock item named after the product, links it and records how
   * many there are now as opening stock (see `startStock`). Null or absent = no stock is kept.
   */
  openingStockMilli?: number | null;
  /** Unit of that new stock item, in the user's language. */
  stockUnit?: string;
}

export interface ExtraItemRow {
  id: string;
  key: string | null;
  name: string;
  icon: string;
  price_minor: number;
  currency: string;
  revenue_account_id: string;
  kind: 'simple' | 'ride';
  ride_mode: 'pass_through' | 'we_collect' | null;
  ride_commission_minor: number;
  inventory_item_id: string | null;
  stock_qty_milli: number;
  cogs_account_id: string | null;
  est_cost_minor: number;
  sort: number;
  archived: number;
  /** Null on rows from before schema 3: a plain product, not in a group. */
  parent_id: string | null;
  /** 1 = a group. Null on rows from before schema 3. */
  is_group: number | null;
}

function getExtraItem(ctx: Ctx, id: string): ExtraItemRow {
  const row = ctx.db.get<ExtraItemRow>('SELECT * FROM extra_items WHERE id = ? AND property_id = ?', [id, ctx.propertyId]);
  if (!row) throw new DomainError('extra_not_found');
  return row;
}

/** A product can only be put in a group that exists, is a group and is not hidden. */
function assertGroup(ctx: Ctx, parentId: string): void {
  const parent = ctx.db.get<ExtraItemRow>('SELECT * FROM extra_items WHERE id = ? AND property_id = ?', [parentId, ctx.propertyId]);
  if (!parent || parent.is_group !== 1 || parent.archived) throw new DomainError('not_a_group');
}

export function addExtraItem(ctx: Ctx, input: ExtraItemInput): string {
  if (!input.name.trim()) throw new DomainError('name_required');
  assertMinor(input.priceMinor, 'price');
  const group = input.isGroup === true;
  if (group && input.parentId) throw new DomainError('group_in_group');
  const id = input.key ? stableId(ctx.propertyId, 'extra', input.key) : ctx.newId();
  ctx.db.tx(() => {
    if (ctx.db.get('SELECT id FROM extra_items WHERE id = ?', [id])) return;
    if (input.parentId) assertGroup(ctx, input.parentId);
    const sort = ctx.db.scalar<number>('SELECT COALESCE(MAX(sort), 0) + 1 FROM extra_items WHERE property_id = ?', [ctx.propertyId], 0);
    const kind = group ? 'simple' : (input.kind ?? 'simple');
    ctx.db.insert('extra_items', {
      id,
      property_id: ctx.propertyId,
      key: input.key ?? null,
      name: input.name.trim(),
      icon: input.icon ?? 'star',
      price_minor: group ? 0 : input.priceMinor,
      currency: input.currency ?? BASE_CURRENCY,
      revenue_account_id: input.revenueAccountId ?? acct(ctx, input.revenueAccountKey ?? 'rev_other'),
      kind,
      ride_mode: kind === 'ride' ? (input.rideMode ?? 'pass_through') : null,
      ride_commission_minor: group ? 0 : (input.rideCommissionMinor ?? 0),
      inventory_item_id: group ? null : (input.inventoryItemId ?? null),
      stock_qty_milli: input.stockQtyMilli ?? 1000,
      cogs_account_id: input.cogsAccountId ?? (input.cogsAccountKey ? acct(ctx, input.cogsAccountKey) : null),
      est_cost_minor: group ? 0 : (input.estCostMinor ?? 0),
      sort,
      archived: 0,
      parent_id: input.parentId ?? null,
      is_group: group ? 1 : 0,
      ...stamp(ctx),
    });
    audit(ctx, 'create', 'extra_item', id, { name: input.name, priceMinor: input.priceMinor, group, parentId: input.parentId ?? null });
    if (input.openingStockMilli != null && !group && kind === 'simple' && !input.inventoryItemId) {
      startStock(ctx, id, input.openingStockMilli, { unit: input.stockUnit });
    }
  });
  return id;
}

/**
 * Adds the chosen items of the default template; `names` supplies the translated display names.
 * `stockMilli` on a chosen item ("How many now?" in the set-up) starts keeping stock of it.
 */
export function seedExtras(
  ctx: Ctx,
  names: Record<string, string>,
  selection?: Array<{ key: string; priceMinor?: number; stockMilli?: number | null }>,
  opts: { stockUnit?: string } = {},
): void {
  const chosen: Array<{ key: string; priceMinor?: number; stockMilli?: number | null }> = selection ?? DEFAULT_EXTRAS.map((e) => ({ key: e.key }));
  ctx.db.tx(() => {
    for (const sel of chosen) {
      const seed = DEFAULT_EXTRAS.find((e) => e.key === sel.key);
      if (!seed) continue;
      addExtraItem(ctx, {
        key: seed.key,
        name: names[seed.key] ?? seed.key,
        icon: seed.icon,
        priceMinor: sel.priceMinor ?? seed.priceMinor,
        revenueAccountKey: seed.revenue,
        kind: seed.kind,
        rideMode: seed.rideMode ?? null,
        rideCommissionMinor: seed.rideCommissionMinor ?? 0,
        cogsAccountKey: seed.cogs ?? null,
        estCostMinor: seed.estCostMinor ?? 0,
        openingStockMilli: seed.stock ? (sel.stockMilli ?? null) : null,
        stockUnit: opts.stockUnit,
      });
    }
  });
}

export function updateExtraItem(
  ctx: Ctx,
  id: string,
  patch: Partial<
    Pick<
      ExtraItemRow,
      | 'name'
      | 'icon'
      | 'price_minor'
      | 'currency'
      | 'revenue_account_id'
      | 'ride_mode'
      | 'ride_commission_minor'
      | 'inventory_item_id'
      | 'stock_qty_milli'
      | 'cogs_account_id'
      | 'est_cost_minor'
      | 'sort'
      | 'archived'
      | 'parent_id'
    >
  >,
): void {
  ctx.db.tx(() => {
    if (patch.parent_id) {
      if (getExtraItem(ctx, id).is_group === 1) throw new DomainError('group_in_group');
      if (patch.parent_id === id) throw new DomainError('not_a_group');
      assertGroup(ctx, patch.parent_id);
    }
    if (patch.name !== undefined && !patch.name.trim()) throw new DomainError('name_required');
    ctx.db.update('extra_items', id, { ...patch, ...stamp(ctx) });
    audit(ctx, 'update', 'extra_item', id, patch);
  });
}

/** Products and groups that are not hidden, in the owner's order. */
export function listExtraItems(ctx: Ctx): ExtraItemRow[] {
  return ctx.db.all<ExtraItemRow>('SELECT * FROM extra_items WHERE property_id = ? AND archived = 0 ORDER BY sort, name', [ctx.propertyId]);
}

/** Every product and group, hidden ones included (the "Products and prices" page shows them to show again). */
export function listAllExtraItems(ctx: Ctx): ExtraItemRow[] {
  return ctx.db.all<ExtraItemRow>('SELECT * FROM extra_items WHERE property_id = ? ORDER BY sort, name', [ctx.propertyId]);
}

/**
 * The tiles of the bill screen. Without `groupId`: the groups that hold at least one product, and the
 * products that are not in a group. With `groupId`: the products of that group. A product whose group
 * is hidden is hidden with it (its own row stays as it is, so showing the group brings it back). A
 * product whose group is unknown on this phone, or is no group any more, shows as a plain product.
 */
export function extrasMenu(ctx: Ctx, groupId: string | null = null): ExtraItemRow[] {
  const all = listAllExtraItems(ctx);
  const byId = new Map(all.map((x) => [x.id, x]));
  const groupOf = (x: ExtraItemRow): ExtraItemRow | null => {
    const parent = x.parent_id ? byId.get(x.parent_id) : undefined;
    return parent && parent.is_group === 1 && parent.id !== x.id ? parent : null;
  };
  const products = all.filter((x) => !x.archived && x.is_group !== 1);
  if (groupId) {
    const group = byId.get(groupId);
    if (!group || group.archived || group.is_group !== 1) return [];
    return products.filter((x) => groupOf(x)?.id === groupId);
  }
  return all.filter((x) => !x.archived && (x.is_group === 1 ? products.some((p) => groupOf(p)?.id === x.id) : !groupOf(x)));
}

/** The products in a group, hidden ones included, for the group's own page. */
export function groupProducts(ctx: Ctx, groupId: string): ExtraItemRow[] {
  return ctx.db.all<ExtraItemRow>('SELECT * FROM extra_items WHERE property_id = ? AND parent_id = ? AND id <> ? ORDER BY sort, name', [ctx.propertyId, groupId, groupId]);
}

/** Services (laundry, rides, tours, late checkout): no stock by default. */
const SERVICE_ICONS = new Set(['laundry', 'car', 'tuk_tuk', 'tour', 'clock']);

/**
 * Whether "Keep stock of this" starts switched on for a new product: on for drinks and food and for
 * a product the app does not recognise, off for services. A name that is one of the default products
 * (in any language) counts as that product.
 */
export function keepsStockByDefault(p: { kind?: 'simple' | 'ride'; icon?: string | null; name?: string | null }): boolean {
  if (p.kind === 'ride') return false;
  const name = p.name?.trim().toLowerCase();
  if (name) {
    for (const seed of DEFAULT_EXTRAS) {
      if (LANGS.some((l) => t(l, `extras.${seed.key}`).toLowerCase() === name)) return seed.stock === true;
    }
  }
  return !SERVICE_ICONS.has(p.icon ?? 'star');
}

/**
 * "Keep stock of this" with "How many do you have now?": a stock item named after the product is
 * made and linked (one piece per sale), and what is there now is recorded with the ordinary stock
 * function as opening stock, valued at the product's estimated cost: `Dr Inventory / Cr Owner capital`
 * (no entry when that cost is 0). From then on every sale takes it from stock as `addExtra` does.
 */
export function startStock(ctx: Ctx, extraItemId: string, qtyMilli: number, opts: { unit?: string; date?: string } = {}): string {
  if (!Number.isInteger(qtyMilli) || qtyMilli < 0) throw new DomainError('invalid_quantity');
  return ctx.db.tx(() => {
    const item = getExtraItem(ctx, extraItemId);
    if (item.is_group === 1 || item.kind === 'ride') throw new DomainError('no_stock_for_this');
    if (item.inventory_item_id) throw new DomainError('already_linked');
    const itemId = addInventoryItem(ctx, { name: item.name, unit: opts.unit?.trim() || undefined });
    linkStock(ctx, extraItemId, itemId);
    if (qtyMilli > 0) {
      purchaseStock(ctx, { itemId, qtyMilli, totalCostMinor: mulDiv(item.est_cost_minor, qtyMilli, 1000), paid: 'opening', date: opts.date, memo: item.name });
    }
    return itemId;
  });
}

/**
 * Link a product to a stock item ("Takes from stock: …"), or unlink it with null. A stock item is
 * sold as one product: linking it here unlinks any other product from it. Old sales stay as they were.
 */
export function linkStock(ctx: Ctx, extraItemId: string, inventoryItemId: string | null, stockQtyMilli = 1000): void {
  ctx.db.tx(() => {
    const item = getExtraItem(ctx, extraItemId);
    if (inventoryItemId) {
      if (item.is_group === 1 || item.kind === 'ride') throw new DomainError('no_stock_for_this');
      if (!(Number.isInteger(stockQtyMilli) && stockQtyMilli > 0)) throw new DomainError('invalid_quantity');
      const stock = ctx.db.get<{ archived: number }>('SELECT archived FROM inventory_items WHERE id = ? AND property_id = ?', [inventoryItemId, ctx.propertyId]);
      if (!stock || stock.archived) throw new DomainError('stock_not_found');
      const others = ctx.db.all<{ id: string }>('SELECT id FROM extra_items WHERE property_id = ? AND inventory_item_id = ? AND id <> ?', [ctx.propertyId, inventoryItemId, extraItemId]);
      for (const o of others) updateExtraItem(ctx, o.id, { inventory_item_id: null });
      updateExtraItem(ctx, extraItemId, { inventory_item_id: inventoryItemId, stock_qty_milli: stockQtyMilli });
    } else if (item.inventory_item_id) {
      updateExtraItem(ctx, extraItemId, { inventory_item_id: null });
    }
  });
}

/** The products that take from this stock item ("Sold as: …"). */
export function soldAs(ctx: Ctx, inventoryItemId: string): ExtraItemRow[] {
  return ctx.db.all<ExtraItemRow>('SELECT * FROM extra_items WHERE property_id = ? AND inventory_item_id = ? ORDER BY sort, name', [ctx.propertyId, inventoryItemId]);
}

// ------------------------------------------------------------------- taxes

export interface TaxInput {
  name: string;
  rateBps: number;
  appliesTo?: 'rooms' | 'extras' | 'all';
  inclusive?: boolean;
  onServiceCharge?: boolean;
  enabled?: boolean;
}

export interface TaxRow {
  id: string;
  name: string;
  rate_bps: number;
  applies_to: 'rooms' | 'extras' | 'all';
  inclusive: number;
  on_service_charge: number;
  enabled: number;
  sort: number;
}

/** Taxes are opt-in: a new tax is created disabled unless `enabled` is passed explicitly. */
export function addTax(ctx: Ctx, input: TaxInput): string {
  if (!input.name.trim()) throw new DomainError('name_required');
  if (!(input.rateBps > 0 && input.rateBps <= 10_000)) throw new DomainError('invalid_rate');
  const id = ctx.newId();
  ctx.db.tx(() => {
    const sort = ctx.db.scalar<number>('SELECT COALESCE(MAX(sort), 0) + 1 FROM taxes WHERE property_id = ?', [ctx.propertyId], 0);
    ctx.db.insert('taxes', {
      id,
      property_id: ctx.propertyId,
      name: input.name.trim(),
      rate_bps: input.rateBps,
      applies_to: input.appliesTo ?? 'all',
      inclusive: input.inclusive ? 1 : 0,
      on_service_charge: input.onServiceCharge ? 1 : 0,
      enabled: input.enabled ? 1 : 0,
      sort,
      ...stamp(ctx),
    });
    audit(ctx, 'create', 'tax', id, input);
  });
  return id;
}

export function updateTax(ctx: Ctx, id: string, patch: Partial<Pick<TaxRow, 'name' | 'rate_bps' | 'applies_to' | 'inclusive' | 'on_service_charge' | 'enabled'>>): void {
  ctx.db.tx(() => {
    ctx.db.update('taxes', id, { ...patch, ...stamp(ctx) });
    audit(ctx, 'update', 'tax', id, patch);
  });
}

export function listTaxes(ctx: Ctx): TaxRow[] {
  return ctx.db.all<TaxRow>('SELECT * FROM taxes WHERE property_id = ? ORDER BY sort', [ctx.propertyId]);
}

export interface TaxSetup {
  /** "I charge tax to my guests": at least one tax is switched on. */
  guestTax: boolean;
  /** The tax the one-screen setup shows and edits: the first switched-on tax, else the first tax. */
  main: TaxRow | null;
  /** How many taxes are switched on (more than one is set up under "More options"). */
  enabledCount: number;
  /** "I take the tax on my purchases off": only counts while a tax is charged to guests. */
  inputTax: boolean;
}

export function taxSetup(ctx: Ctx): TaxSetup {
  const taxes = listTaxes(ctx);
  const enabled = taxes.filter((x) => x.enabled);
  const flag = ctx.db.scalar<number | null>('SELECT input_tax FROM property WHERE id = ?', [ctx.propertyId], null);
  return { guestTax: enabled.length > 0, main: enabled[0] ?? taxes[0] ?? null, enabledCount: enabled.length, inputTax: enabled.length > 0 && flag === 1 };
}

/**
 * One-screen setup: charge guests one tax at this rate, on top of the prices or inside them.
 * Changes the main tax (other taxes stay as they are) or creates it, and switches it on.
 */
export function setGuestTax(ctx: Ctx, input: { rateBps: number; inclusive: boolean; name: string }): string {
  if (!Number.isInteger(input.rateBps) || !(input.rateBps > 0 && input.rateBps <= 10_000)) throw new DomainError('invalid_rate');
  return ctx.db.tx(() => {
    const { main } = taxSetup(ctx);
    if (!main) return addTax(ctx, { name: input.name, rateBps: input.rateBps, appliesTo: 'all', inclusive: input.inclusive, enabled: true });
    updateTax(ctx, main.id, { rate_bps: input.rateBps, inclusive: input.inclusive ? 1 : 0, enabled: 1 });
    return main.id;
  });
}

/** "I charge tax to my guests" off: every tax and the tax on purchases are switched off. Nothing is deleted. */
export function switchOffGuestTax(ctx: Ctx): void {
  ctx.db.tx(() => {
    for (const x of listTaxes(ctx)) if (x.enabled) updateTax(ctx, x.id, { enabled: 0 });
    if (getProperty(ctx).input_tax) setInputTax(ctx, false);
  });
}

/**
 * "I take the tax on my purchases off". While on, a cost can carry the tax inside its amount; that
 * part is booked to "tax to reclaim" instead of the cost. Needs a tax charged to guests.
 */
export function setInputTax(ctx: Ctx, on: boolean): void {
  ctx.db.tx(() => {
    if (on && !taxSetup(ctx).guestTax) throw new DomainError('guest_tax_off');
    if (on) ensureAccount(ctx, 'tax_reclaim');
    const before = getProperty(ctx).input_tax;
    ctx.db.update('property', ctx.propertyId, { input_tax: on ? 1 : 0, ...stamp(ctx) });
    audit(ctx, 'update', 'property', ctx.propertyId, { before: { input_tax: before }, after: { input_tax: on ? 1 : 0 } });
  });
}

// ------------------------------------------------------------ fx rates

export function setRate(ctx: Ctx, currency: string, rateE6: number, date?: string, source: 'manual' | 'online' | 'example' = 'manual'): void {
  if (currency === BASE_CURRENCY) return;
  if (!isCurrency(currency)) throw new DomainError('invalid_currency');
  if (!(rateE6 > 0)) throw new DomainError('invalid_rate');
  const d = date ?? ctx.today();
  const id = stableId(ctx.propertyId, 'fx', d, currency);
  ctx.db.tx(() => {
    const existing = ctx.db.get<{ rate_e6: number }>('SELECT rate_e6 FROM fx_rates WHERE id = ?', [id]);
    if (existing) {
      if (existing.rate_e6 === rateE6) return;
      ctx.db.update('fx_rates', id, { rate_e6: rateE6, source, ...stamp(ctx) });
    } else {
      ctx.db.insert('fx_rates', { id, property_id: ctx.propertyId, rate_date: d, currency, rate_e6: rateE6, source, ...stamp(ctx) });
    }
    audit(ctx, 'set_rate', 'fx_rate', id, { currency, rateE6, date: d, previous: existing?.rate_e6 ?? null });
  });
}

export interface OnlineRate {
  date: string;
  currency: string;
  rateE6: number;
}

/**
 * Daily rates fetched from the website. They fill in the days the owner did not type a rate
 * himself: a typed rate is never overwritten, an earlier fetched one is brought up to date.
 * Returns how many days were added or changed.
 */
export function importOnlineRates(ctx: Ctx, rates: OnlineRate[]): number {
  let changed = 0;
  ctx.db.tx(() => {
    for (const r of rates) {
      if (!isDate(r.date) || r.currency === BASE_CURRENCY || !isCurrency(r.currency) || !Number.isSafeInteger(r.rateE6) || !(r.rateE6 > 0)) continue;
      const id = stableId(ctx.propertyId, 'fx', r.date, r.currency);
      const existing = ctx.db.get<{ rate_e6: number; source: string }>('SELECT rate_e6, source FROM fx_rates WHERE id = ?', [id]);
      if (!existing) {
        ctx.db.insert('fx_rates', { id, property_id: ctx.propertyId, rate_date: r.date, currency: r.currency, rate_e6: r.rateE6, source: 'online', ...stamp(ctx) });
        changed++;
      } else if (existing.source === 'online' && existing.rate_e6 !== r.rateE6) {
        ctx.db.update('fx_rates', id, { rate_e6: r.rateE6, ...stamp(ctx) });
        changed++;
      }
    }
    if (changed > 0) audit(ctx, 'import_rates', 'fx_rate', ctx.propertyId, { days: changed });
  });
  return changed;
}

/** The newest day for which a fetched rate is stored, so the next fetch asks only for what is missing. */
export function lastOnlineRateDate(ctx: Ctx): string | null {
  return ctx.db.scalar<string | null>("SELECT MAX(rate_date) FROM fx_rates WHERE property_id = ? AND source = 'online'", [ctx.propertyId], null);
}

/** Latest known rate on or before `date` (default today). Null when the owner never entered one. */
export function getRate(ctx: Ctx, currency: string, date?: string): number | null {
  if (currency === BASE_CURRENCY) return RATE_ONE;
  return ctx.db.scalar<number | null>(
    'SELECT rate_e6 FROM fx_rates WHERE property_id = ? AND currency = ? AND rate_date <= ? ORDER BY rate_date DESC LIMIT 1',
    [ctx.propertyId, currency, date ?? ctx.today()],
    null,
  );
}

/** The latest rate together with the day it was entered, so screens can warn when it is not today's. */
export function getRateInfo(ctx: Ctx, currency: string, date?: string): { rateE6: number; rateDate: string } | null {
  if (currency === BASE_CURRENCY) return { rateE6: RATE_ONE, rateDate: date ?? ctx.today() };
  const row = ctx.db.get<{ rate_e6: number; rate_date: string }>(
    'SELECT rate_e6, rate_date FROM fx_rates WHERE property_id = ? AND currency = ? AND rate_date <= ? ORDER BY rate_date DESC LIMIT 1',
    [ctx.propertyId, currency, date ?? ctx.today()],
  );
  return row ? { rateE6: row.rate_e6, rateDate: row.rate_date } : null;
}

export function requireRate(ctx: Ctx, currency: string, given?: number | null, date?: string): number {
  if (currency === BASE_CURRENCY) return RATE_ONE;
  const r = given ?? getRate(ctx, currency, date);
  if (!r || r <= 0) throw new DomainError('missing_rate', `No exchange rate for ${currency}`, { currency });
  return r;
}

// --------------------------------------------------- opening balances

export interface OpeningCash {
  currency: string;
  amountMinor: number;
  rateE6?: number;
  /** `bank`: the bank account's balance on that day (rupees only). Default: the cash drawer of `currency`. */
  method?: 'cash' | 'bank';
}

/**
 * The money the owner had before using the app, per currency, in the cash drawers and the bank:
 * Dr cash drawer / bank, Cr owner capital, dated `date` (the first day in the books). A foreign
 * amount is valued at the rate given, else the rate of that day. All zero is an answer too, "I had
 * none": nothing is booked, and it is remembered (audit `opening_cash`), so the screens stop asking.
 */
export function setOpeningCash(ctx: Ctx, items: OpeningCash[], date?: string): string | null {
  for (const i of items) {
    assertMinor(i.amountMinor, 'amount');
    if (i.amountMinor < 0) throw new DomainError('invalid_amount');
    if (i.method === 'bank' && i.currency !== BASE_CURRENCY && i.amountMinor > 0) throw new DomainError('invalid_currency');
  }
  const lines = items.filter((i) => i.amountMinor > 0);
  const day = date ?? ctx.today();
  return ctx.db.tx(() => {
    if (lines.length === 0) {
      audit(ctx, 'opening_cash', 'journal_entry', null, items);
      return null;
    }
    let total = 0;
    const debit = lines.map((i) => {
      const rate = requireRate(ctx, i.currency, i.rateE6, day);
      if (i.currency !== BASE_CURRENCY && i.rateE6) setRate(ctx, i.currency, i.rateE6, day);
      const base = toBase(i.amountMinor, i.currency, rate);
      total += base;
      const account = i.method === 'bank' ? acct(ctx, 'bank') : acct(ctx, cashAccountKey(i.currency));
      return dr(account, i.amountMinor, { currency: i.currency, rateE6: rate, base, cash: 'opening' });
    });
    const id = post(ctx, {
      date: day,
      eventType: 'opening_balance',
      lines: [...debit, cr(acct(ctx, 'owner_capital'), total)],
    });
    audit(ctx, 'opening_cash', 'journal_entry', id, items);
    return id;
  });
}

/** True once the owner said what money he started with, also when it was none. */
export function openingCashGiven(ctx: Ctx): boolean {
  return (
    ctx.db.scalar<number>(
      `SELECT (SELECT COUNT(*) FROM journal_entries WHERE property_id = ? AND event_type = 'opening_balance')
            + (SELECT COUNT(*) FROM audit_log WHERE property_id = ? AND action = 'opening_cash')`,
      [ctx.propertyId, ctx.propertyId],
      0,
    ) > 0
  );
}

// ------------------------------------------------------------------- users

export interface UserRow {
  id: string;
  name: string;
  role: 'owner' | 'manager' | 'staff';
  active: number;
}

export function listUsers(ctx: Ctx): UserRow[] {
  return ctx.db.all<UserRow>('SELECT id, name, role, active FROM users WHERE property_id = ? ORDER BY name', [ctx.propertyId]);
}

export function currentUser(ctx: Ctx): UserRow {
  const u = ctx.db.get<UserRow>('SELECT id, name, role, active FROM users WHERE id = ?', [ctx.userId]);
  if (!u) throw new Error('User not found');
  return u;
}

export function addUser(ctx: Ctx, input: { name: string; role: UserRow['role'] }): string {
  const id = ctx.newId();
  ctx.db.tx(() => {
    ctx.db.insert('users', { id, property_id: ctx.propertyId, name: input.name.trim(), role: input.role, pin_hash: null, active: 1, ...stamp(ctx) });
    audit(ctx, 'create', 'user', id, input);
  });
  return id;
}

/**
 * The app user for a staff member the owner lets in through Cloud: the active user with this name
 * (any case, outer spaces ignored) and role when there is one, else a new one. Adding the same person
 * again, for instance after a failed attempt, never makes a second user.
 */
export function staffUser(ctx: Ctx, input: { name: string; role: UserRow['role'] }): string {
  const existing = ctx.db.scalar<string | null>(
    'SELECT id FROM users WHERE property_id = ? AND role = ? AND active = 1 AND lower(trim(name)) = lower(?) ORDER BY updated_at, id LIMIT 1',
    [ctx.propertyId, input.role, input.name.trim()],
    null,
  );
  return existing ?? addUser(ctx, input);
}

// ---------------------------------------------------------------- accounts

export function updateAccount(ctx: Ctx, id: string, patch: { name?: string | null; cost_behavior?: 'fixed' | 'variable' | null; archived?: number }): void {
  ctx.db.tx(() => {
    ctx.db.update('accounts', id, { ...patch, ...stamp(ctx) });
    audit(ctx, 'update', 'account', id, patch);
  });
}

export function addAccount(ctx: Ctx, input: { name: string; type: 'revenue' | 'expense'; behavior?: 'fixed' | 'variable' }): string {
  if (!input.name.trim()) throw new DomainError('name_required');
  const id = ctx.newId();
  ctx.db.tx(() => {
    const [lo, hi] = input.type === 'revenue' ? [4000, 4899] : [6000, 6899];
    const code = ctx.db.scalar<number>('SELECT COALESCE(MAX(code), ?) + 1 FROM accounts WHERE property_id = ? AND code BETWEEN ? AND ?', [lo, ctx.propertyId, lo, hi], lo + 1);
    ctx.db.insert('accounts', {
      id,
      property_id: ctx.propertyId,
      code,
      key: `custom:${id}`,
      name: input.name.trim(),
      type: input.type,
      currency: null,
      cost_behavior: input.type === 'expense' ? (input.behavior ?? 'variable') : null,
      channel_id: null,
      is_money: 0,
      archived: 0,
      ...stamp(ctx),
    });
    audit(ctx, 'create', 'account', id, input);
  });
  return id;
}
