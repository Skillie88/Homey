/**
 * Generates the Postgres (Supabase) DDL for every synced table from the single schema definition
 * in src/schema.ts, so the device schema and the cloud schema cannot drift apart.
 *
 *   npm run gen:postgres -w @homey/core      → writes supabase/migrations/0001_schema.sql
 *
 * A vitest test (test/pg-schema.test.ts) fails when the committed file differs from this output.
 * Dependency-free on purpose: runs with `node --experimental-strip-types`.
 */
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { SCHEMA_VERSION, TABLES, type ColType, type TableDef } from '../src/schema.ts';

export const MIGRATION_PATH = resolve(dirname(fileURLToPath(import.meta.url)), '../../../supabase/migrations/0001_schema.sql');

const q = (ident: string): string => `"${ident.replace(/"/g, '""')}"`;
const lit = (s: string): string => `'${s.replace(/'/g, "''")}'`;

function pgType(c: ColType): string {
  const base = c.startsWith('int') ? 'bigint' : 'text';
  return c.endsWith('?') ? base : `${base} not null`;
}

/** Row-level rules the server enforces on top of the device (cheap, and they catch a corrupted client). */
const CHECKS: Record<string, string[]> = {
  journal_lines: [`"currency" <> 'LKR' or "txn_minor" = "base_minor"`, `"line_no" >= 1`],
  receipts: [`"number" >= 1`, `"kind" in ('receipt', 'credit_note')`],
};

function tableDDL(def: TableDef): string[] {
  const out: string[] = [];
  const cols = Object.entries(def.cols).map(([name, type]) => (name === 'id' ? `  ${q('id')} text primary key` : `  ${q(name)} ${pgType(type)}`));
  // Assigned by sync_push from one global sequence; a device's pull cursor is the last value it has seen.
  cols.push(`  "server_seq" bigint not null default nextval('public.homey_server_seq')`);
  for (const u of def.unique ?? []) cols.push(`  unique (${u.map(q).join(', ')})`);
  (CHECKS[def.name] ?? []).forEach((expr, i) => cols.push(`  constraint ${q(`${def.name}_check_${i + 1}`)} check (${expr})`));
  out.push(`create table if not exists public.${q(def.name)} (\n${cols.join(',\n')}\n);`);
  out.push(`create index if not exists ${q(`idx_${def.name}_sync`)} on public.${q(def.name)} ("property_id", "server_seq");`);
  for (const idx of def.indexes ?? []) {
    out.push(`create index if not exists ${q(`idx_${def.name}_${idx.join('_')}`)} on public.${q(def.name)} (${idx.map(q).join(', ')});`);
  }
  if (def.kind === 'A') {
    out.push(
      `create or replace trigger ${q(`${def.name}_append_only`)} before update or delete on public.${q(def.name)}\n  for each row execute function private.append_only();`,
    );
  }
  out.push(`comment on table public.${q(def.name)} is ${lit(def.kind === 'A' ? 'Append-only (financial fact). Insert via sync_push only.' : 'Master data, last-write-wins on (updated_at, updated_by_device). Write via sync_push only.')};`);
  return out;
}

export function generatePostgres(): string {
  const lines: string[] = [
    '-- GENERATED FILE. Do not edit by hand.',
    '-- Source of truth: packages/core/src/schema.ts (TABLES), schema version ' + SCHEMA_VERSION + '.',
    '-- Generator:       packages/core/scripts/gen-postgres.ts',
    '-- Regenerate:      npm run gen:postgres -w @homey/core',
    '--',
    '-- Mirrors the device (SQLite) schema 1:1: text ids generated on the device, money as bigint minor',
    '-- units, dates as text. There are no foreign keys between synced tables on purpose: rows arrive in',
    '-- batches from offline devices and a child may legitimately arrive before its parent.',
    '',
    'create schema if not exists private;',
    'revoke all on schema private from public;',
    '',
    'create sequence if not exists public.homey_server_seq as bigint;',
    '',
    '-- Financial rows are never changed or removed. The only exception is the audited',
    '-- "delete my data" purge (delete_my_data), which sets homey.purge for its own transaction.',
    'create or replace function private.append_only() returns trigger',
    "language plpgsql set search_path = '' as $$",
    'begin',
    "  if tg_op = 'DELETE' and coalesce(current_setting('homey.purge', true), '') = 'on' then",
    '    return old;',
    '  end if;',
    "  raise exception 'append-only: % rows cannot be %', tg_table_name, case tg_op when 'DELETE' then 'deleted' else 'changed' end",
    "    using errcode = 'restrict_violation';",
    'end;',
    '$$;',
    '',
  ];
  for (const def of TABLES) lines.push(...tableDDL(def), '');

  lines.push(
    '-- Whitelist used by sync_push / sync_pull to build SQL: table and column names never come from the client.',
    '-- pull_roles / push_roles / staff_masked are set in 0003_rls.sql; a table added later is owner/manager-only until decided.',
    'create table if not exists private.sync_tables (',
    '  table_name text primary key,',
    "  kind text not null check (kind in ('A', 'M')),",
    '  cols text[] not null,',
    '  ord int not null,',
    "  pull_roles text[] not null default '{owner,manager}',",
    "  push_roles text[] not null default '{owner,manager}',",
    "  staff_masked text[] not null default '{}'",
    ');',
    'insert into private.sync_tables (table_name, kind, cols, ord) values',
    TABLES.map((def, i) => `  (${lit(def.name)}, ${lit(def.kind)}, array[${Object.keys(def.cols).map(lit).join(', ')}], ${i + 1})`).join(',\n'),
    'on conflict (table_name) do update set kind = excluded.kind, cols = excluded.cols, ord = excluded.ord;',
    '',
  );
  return lines.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync(MIGRATION_PATH, generatePostgres());
  console.log(`wrote ${MIGRATION_PATH}`);
}
