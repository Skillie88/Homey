import { Db, type SqlDriver, type SqlValue } from '@homey/core';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';

const DB_NAME = 'homey.db';
const KEY_NAME = 'homey_db_key_v1';

let handle: SQLite.SQLiteDatabase | null = null;

const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

/**
 * Opens the SQLCipher-encrypted database. The 256-bit key is generated on first launch and kept in
 * the Android Keystore (expo-secure-store); it never leaves the device and is not part of backups.
 */
export async function openDatabase(_name?: string): Promise<Db> {
  let key = await SecureStore.getItemAsync(KEY_NAME);
  if (!key) {
    key = toHex(Crypto.getRandomBytes(32));
    await SecureStore.setItemAsync(KEY_NAME, key, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  }
  const sqlite = SQLite.openDatabaseSync(DB_NAME);
  sqlite.execSync(`PRAGMA key = "x'${key}'"`);
  // Fails here, loudly, if the key does not match the file.
  sqlite.execSync('SELECT count(*) FROM sqlite_master');
  sqlite.execSync('PRAGMA journal_mode = WAL');
  sqlite.execSync('PRAGMA synchronous = NORMAL');
  handle = sqlite;
  const driver: SqlDriver = {
    exec: (sql) => sqlite.execSync(sql),
    run: (sql, params: SqlValue[] = []) => {
      sqlite.runSync(sql, params);
    },
    all: <T>(sql: string, params: SqlValue[] = []) => sqlite.getAllSync<T>(sql, params),
  };
  const db = new Db(driver);
  db.migrate();
  return db;
}

/** Deletes the local database (used before restoring a backup over an existing install). */
export async function wipeDatabase(_name?: string): Promise<void> {
  handle?.closeSync();
  handle = null;
  SQLite.deleteDatabaseSync(DB_NAME);
}

/** SQLite on the phone writes at once; nothing waits. (The browser build keeps a copy in IndexedDB.) */
export async function flushDatabase(): Promise<void> {}

export const random = (n: number): Uint8Array => Crypto.getRandomBytes(n);
export const isEncrypted = true;
