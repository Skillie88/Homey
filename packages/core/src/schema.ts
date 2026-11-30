/**
 * Single source of truth for the database schema. The SQLite DDL (device) and
 * the Postgres DDL (Cloud, see scripts/gen-postgres.ts) are both generated from
 * this table list, so the two can never drift apart.
 *
 * Column types: 'text' | 'int', a trailing '?' makes the column nullable.
 * Table kinds:
 *   A = append-only (financial facts; UPDATE and DELETE abort)
 *   M = master data (last-write-wins on updated_at, every change audited)
 */

export type ColType = 'text' | 'text?' | 'int' | 'int?';
export type TableKind = 'A' | 'M';

export interface TableDef {
  name: string;
  kind: TableKind;
  cols: Record<string, ColType>;
  indexes?: string[][];
  unique?: string[][];
}

export const SCHEMA_VERSION = 5;

const t = (name: string, kind: TableKind, cols: Record<string, ColType>, extra: Partial<TableDef> = {}): TableDef => ({
  name,
  kind,
  cols: {
    id: 'text',
    property_id: 'text',
    ...cols,
    ...(kind === 'M' ? { updated_at: 'text', updated_by_device: 'text' } : {}),
  },
  ...extra,
});

export const TABLES: TableDef[] = [
  t('property', 'M', {
    name: 'text',
    base_currency: 'text',
    tz_offset_min: 'int',
    default_language: 'text',
    receipt_footer: 'text?',
    service_charge_bps: 'int',
    locked_through: 'text?',
    passport_retention_days: 'int',
    created_at: 'text',
    /** 1 = the tax on purchases is taken off what is owed (booked to "tax to reclaim"). Null or 0 = off. Schema 2. */
    input_tax: 'int?',
    /** Electricity contract: fixed price per month in LKR minor units. Null = none. Schema 4. */
    elec_fixed_minor: 'int?',
    /** Electricity contract: price per kWh in LKR minor units. Null = none. Schema 4. */
    elec_unit_minor: 'int?',
    /** Water contract: fixed price per month in LKR minor units. Null = none. Schema 4. */
    water_fixed_minor: 'int?',
    /** Water contract: price per unit (m³) in LKR minor units. Null = none. Schema 4. */
    water_unit_minor: 'int?',
  }),
  t('taxes', 'M', {
    name: 'text',
    rate_bps: 'int',
    applies_to: 'text',
    inclusive: 'int',
    on_service_charge: 'int',
    enabled: 'int',
    sort: 'int',
  }),
  t('users', 'M', { name: 'text', role: 'text', pin_hash: 'text?', active: 'int' }),
  t('devices', 'M', { name: 'text', series: 'text' }),
  t('fx_rates', 'M', { rate_date: 'text', currency: 'text', rate_e6: 'int', source: 'text' }, { indexes: [['currency', 'rate_date']] }),
  t(
    'accounts',
    'M',
    {
      code: 'int',
      key: 'text',
      name: 'text?',
      type: 'text',
      currency: 'text?',
      cost_behavior: 'text?',
      channel_id: 'text?',
      is_money: 'int',
      archived: 'int',
    },
    { indexes: [['key']] },
  ),
  t(
    'journal_entries',
    'A',
    {
      entry_date: 'text',
      created_at: 'text',
      event_type: 'text',
      memo: 'text?',
      source_table: 'text?',
      source_id: 'text?',
      reverses_entry_id: 'text?',
      user_id: 'text',
      device_id: 'text',
    },
    { indexes: [['entry_date'], ['source_table', 'source_id'], ['reverses_entry_id']] },
  ),
  t(
    'journal_lines',
    'A',
    {
      entry_id: 'text',
      entry_date: 'text',
      line_no: 'int',
      account_id: 'text',
      base_minor: 'int',
      currency: 'text',
      txn_minor: 'int',
      fx_rate_e6: 'int',
      booking_id: 'text?',
      channel_id: 'text?',
      extra_item_id: 'text?',
      supplier_id: 'text?',
      tax_id: 'text?',
      cash_category: 'text?',
      cash_ref_account_id: 'text?',
    },
    { indexes: [['entry_id'], ['account_id', 'entry_date'], ['entry_date'], ['booking_id']] },
  ),
  t('rooms', 'M', { name: 'text', base_rate_minor: 'int', currency: 'text', capacity: 'int', sort: 'int', archived: 'int' }),
  t('seasonal_rates', 'M', {
    room_id: 'text?',
    name: 'text',
    start_date: 'text',
    end_date: 'text',
    rate_minor: 'int',
    currency: 'text',
    archived: 'int',
  }),
  t('channels', 'M', {
    key: 'text',
    name: 'text',
    kind: 'text',
    default_commission_bps: 'int',
    default_payment_model: 'text',
    payout_delay_days: 'int',
    ical_url: 'text?',
    sort: 'int',
    archived: 'int',
  }),
  t('guests', 'M', {
    name: 'text',
    country: 'text?',
    phone: 'text?',
    email: 'text?',
    notes: 'text?',
    language: 'text?',
    passport_enc: 'text?',
    passport_photo_uri: 'text?',
    consent_at: 'text?',
    sensitive_purge_after: 'text?',
    archived: 'int',
    created_at: 'text',
  }),
  t(
    'bookings',
    'M',
    {
      guest_id: 'text',
      room_id: 'text',
      channel_id: 'text',
      booking_ref: 'text?',
      check_in: 'text',
      check_out: 'text',
      rate_minor: 'int',
      currency: 'text',
      fx_rate_e6: 'int',
      adults: 'int',
      children: 'int',
      commission_bps: 'int',
      commission_minor: 'int?',
      payment_model: 'text',
      expected_payout_date: 'text?',
      status: 'text',
      stay_rev: 'int',
      notes: 'text?',
      created_at: 'text',
      /** Electricity this stay used, in thousandths of a kWh. Null = not entered. Schema 4. */
      elec_used_milli: 'int?',
      /** Water this stay used, in thousandths of a unit (m³). Null = not entered. Schema 4. */
      water_used_milli: 'int?',
      /**
       * The price of each night, in the booking currency, fixed when booked: a JSON array of whole
       * minor units, one per night, when the nights have different prices (a season starts or ends
       * during the stay). Null = `rate_minor` for every night (also a price the owner typed). Read
       * strictly by `nightRatesOf`; `rate_minor` then holds their rounded average, which is what an
       * app without this column posts for every night. Schema 5.
       */
      night_rates: 'text?',
    },
    { indexes: [['room_id', 'check_in'], ['status'], ['guest_id']] },
  ),
  t(
    'folio_lines',
    'A',
    {
      booking_id: 'text?',
      kind: 'text',
      service_date: 'text',
      extra_item_id: 'text?',
      description: 'text?',
      qty_milli: 'int',
      unit_price_minor: 'int',
      amount_minor: 'int',
      sc_minor: 'int',
      tax_minor: 'int',
      gross_minor: 'int',
      currency: 'text',
      entry_id: 'text',
      user_id: 'text',
      created_at: 'text',
    },
    { indexes: [['booking_id'], ['service_date']] },
  ),
  t(
    'payments',
    'A',
    {
      booking_id: 'text?',
      kind: 'text',
      pay_date: 'text',
      method: 'text',
      account_id: 'text',
      amount_minor: 'int',
      currency: 'text',
      fx_rate_e6: 'int',
      base_minor: 'int',
      entry_id: 'text',
      ref_table: 'text?',
      ref_id: 'text?',
      user_id: 'text',
      created_at: 'text',
    },
    { indexes: [['booking_id'], ['pay_date']] },
  ),
  t(
    'voids',
    'A',
    {
      target_table: 'text',
      target_id: 'text',
      reason: 'text',
      reversal_entry_id: 'text?',
      user_id: 'text',
      created_at: 'text',
    },
    { indexes: [['target_table', 'target_id']] },
  ),
  t(
    'receipts',
    'A',
    {
      series: 'text',
      number: 'int',
      kind: 'text',
      booking_id: 'text?',
      original_receipt_id: 'text?',
      language: 'text',
      issued_at: 'text',
      payload_json: 'text',
      sha256: 'text',
      user_id: 'text',
    },
    { unique: [['property_id', 'series', 'number']], indexes: [['booking_id']] },
  ),
  t('extra_items', 'M', {
    key: 'text?',
    name: 'text',
    icon: 'text',
    price_minor: 'int',
    currency: 'text',
    revenue_account_id: 'text',
    kind: 'text',
    ride_mode: 'text?',
    ride_commission_minor: 'int',
    inventory_item_id: 'text?',
    stock_qty_milli: 'int',
    cogs_account_id: 'text?',
    est_cost_minor: 'int',
    sort: 'int',
    archived: 'int',
    /** The group this product is shown in on the bill screen (an extra_items row with is_group = 1). Null = not in a group. Schema 3. */
    parent_id: 'text?',
    /** 1 = a group such as "Soft drinks": holds products, is never sold itself. Null or 0 = a product. Schema 3. */
    is_group: 'int?',
  }),
  t('inventory_items', 'M', { name: 'text', unit: 'text', low_stock_milli: 'int', archived: 'int' }),
  t(
    'stock_movements',
    'A',
    {
      item_id: 'text',
      move_date: 'text',
      qty_milli: 'int',
      value_minor: 'int',
      reason: 'text',
      entry_id: 'text?',
      ref_table: 'text?',
      ref_id: 'text?',
      created_at: 'text',
    },
    { indexes: [['item_id']] },
  ),
  t('suppliers', 'M', { name: 'text', phone: 'text?', archived: 'int' }),
  t(
    'expenses',
    'M',
    {
      expense_date: 'text',
      account_id: 'text',
      amount_minor: 'int',
      currency: 'text',
      fx_rate_e6: 'int',
      supplier_id: 'text?',
      memo: 'text?',
      photo_uri: 'text?',
      status: 'text',
      recurring_id: 'text?',
      period: 'text?',
      entry_id: 'text?',
      created_at: 'text',
      /** Reclaimable tax inside amount_minor, same currency. Null = none. Schema 2. */
      tax_minor: 'int?',
    },
    { indexes: [['status', 'expense_date']] },
  ),
  t('recurring_expenses', 'M', {
    name: 'text',
    account_id: 'text',
    amount_minor: 'int',
    currency: 'text',
    day_of_month: 'int',
    active: 'int',
  }),
  t('cash_counts', 'A', {
    account_id: 'text',
    count_date: 'text',
    expected_minor: 'int',
    counted_minor: 'int',
    entry_id: 'text?',
    user_id: 'text',
    created_at: 'text',
  }),
  t(
    'audit_log',
    'A',
    {
      at: 'text',
      user_id: 'text',
      device_id: 'text',
      action: 'text',
      entity: 'text',
      entity_id: 'text?',
      detail_json: 'text?',
    },
    { indexes: [['at'], ['entity', 'entity_id']] },
  ),
  // Phase 2: channel calendars (occupied dates only). One feed per channel × room.
  t('ical_feeds', 'M', { channel_id: 'text', room_id: 'text', url: 'text', last_fetched_at: 'text?', last_error: 'text?', archived: 'int' }),
  t(
    'ical_blocks',
    'M',
    {
      channel_id: 'text',
      room_id: 'text',
      uid: 'text',
      start_date: 'text',
      end_date: 'text',
      summary: 'text?',
      matched_booking_id: 'text?',
      archived: 'int',
    },
    { indexes: [['room_id', 'start_date']] },
  ),
];

/**
 * Steps that bring a database made by an older app up to SCHEMA_VERSION. A fresh database gets the
 * full schema from TABLES and skips them. Never edit a released step; add the next one. Only nullable
 * columns are added, so rows written by older devices, older backups and the server stay valid.
 * The server needs the same change as a hand-written migration (see supabase/migrations).
 */
export const MIGRATIONS: Array<{ version: number; addColumns: Array<[table: string, column: string]> }> = [
  { version: 2, addColumns: [['property', 'input_tax'], ['expenses', 'tax_minor']] },
  { version: 3, addColumns: [['extra_items', 'parent_id'], ['extra_items', 'is_group']] },
  {
    version: 4,
    addColumns: [
      ['property', 'elec_fixed_minor'],
      ['property', 'elec_unit_minor'],
      ['property', 'water_fixed_minor'],
      ['property', 'water_unit_minor'],
      ['bookings', 'elec_used_milli'],
      ['bookings', 'water_used_milli'],
    ],
  },
  { version: 5, addColumns: [['bookings', 'night_rates']] },
];

export const TABLE_BY_NAME: Record<string, TableDef> = Object.fromEntries(TABLES.map((d) => [d.name, d]));

function sqliteType(c: ColType): string {
  const base = c.startsWith('int') ? 'INTEGER' : 'TEXT';
  return c.endsWith('?') ? base : `${base} NOT NULL`;
}

/** `ALTER TABLE … ADD COLUMN` for one column of TABLES (the column must be nullable). */
export function sqliteAddColumn(table: string, column: string): string {
  const type = TABLE_BY_NAME[table]?.cols[column];
  if (!type) throw new Error(`Unknown column ${table}.${column}`);
  if (!type.endsWith('?')) throw new Error(`${table}.${column}: only nullable columns can be added to an existing table`);
  return `ALTER TABLE ${table} ADD COLUMN ${column} ${sqliteType(type)}`;
}

/** SQLite DDL statements for a fresh database. */
export function sqliteDDL(): string[] {
  const out: string[] = [];
  for (const def of TABLES) {
    const cols = Object.entries(def.cols).map(([name, type]) =>
      name === 'id' ? 'id TEXT PRIMARY KEY NOT NULL' : `${name} ${sqliteType(type)}`,
    );
    for (const u of def.unique ?? []) cols.push(`UNIQUE (${u.join(', ')})`);
    out.push(`CREATE TABLE IF NOT EXISTS ${def.name} (${cols.join(', ')})`);
    for (const idx of def.indexes ?? []) {
      out.push(`CREATE INDEX IF NOT EXISTS idx_${def.name}_${idx.join('_')} ON ${def.name} (${idx.join(', ')})`);
    }
    if (def.kind === 'A') {
      out.push(
        `CREATE TRIGGER IF NOT EXISTS ${def.name}_no_update BEFORE UPDATE ON ${def.name} BEGIN SELECT RAISE(ABORT, 'append-only: ${def.name} rows cannot be changed'); END`,
        `CREATE TRIGGER IF NOT EXISTS ${def.name}_no_delete BEFORE DELETE ON ${def.name} BEGIN SELECT RAISE(ABORT, 'append-only: ${def.name} rows cannot be deleted'); END`,
      );
    }
  }
  out.push(
    'CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY NOT NULL, value TEXT)',
    'CREATE TABLE IF NOT EXISTS sequences (name TEXT PRIMARY KEY NOT NULL, next_value INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS sync_outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, table_name TEXT NOT NULL, row_id TEXT NOT NULL)',
  );
  return out;
}
