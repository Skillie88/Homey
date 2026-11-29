import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { SHARED_DIR, generateShared } from '../scripts/gen-functions-shared';
import { MIGRATION_PATH, generatePostgres } from '../scripts/gen-postgres';
import { MIGRATIONS, TABLES } from '../src';

describe('cloud schema', () => {
  it('supabase/migrations/0001_schema.sql is exactly what the generator produces from schema.ts', () => {
    // If this fails: npm run gen:postgres -w @homey/core
    expect(readFileSync(MIGRATION_PATH, 'utf8')).toBe(generatePostgres());
  });

  it('covers every table, makes append-only tables immutable and whitelists all columns for sync', () => {
    const sql = generatePostgres();
    for (const def of TABLES) {
      expect(sql).toContain(`create table if not exists public."${def.name}"`);
      expect(sql).toContain(`"idx_${def.name}_sync"`);
      expect(sql.includes(`create or replace trigger "${def.name}_append_only"`)).toBe(def.kind === 'A');
      for (const col of Object.keys(def.cols)) expect(sql).toContain(`'${col}'`);
    }
  });

  it('every column a device migration adds is also added on the server by a later migration', () => {
    // 0001 only creates missing tables, so an existing server needs `alter table … add column`.
    const dir = resolve(MIGRATION_PATH, '..');
    const later = readdirSync(dir).filter((f) => f.endsWith('.sql') && f !== '0001_schema.sql').map((f) => readFileSync(resolve(dir, f), 'utf8')).join('\n');
    for (const step of MIGRATIONS) {
      for (const [table, column] of step.addColumns) {
        expect(later, `${table}.${column}`).toContain(`alter table public."${table}" add column if not exists "${column}"`);
        expect(later, `${table}.${column} whitelisted for sync`).toContain(`'${column}' = any (cols)`);
      }
    }
  });

  it('edge functions use an exact copy of the import validator the app uses', () => {
    // If this fails: npm run gen:functions -w @homey/core
    for (const [file, content] of Object.entries(generateShared())) {
      expect(readFileSync(resolve(SHARED_DIR, file), 'utf8'), file).toBe(content);
    }
  });
});
