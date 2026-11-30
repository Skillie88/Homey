import { gcm } from '@noble/ciphers/aes.js';
import { scrypt } from '@noble/hashes/scrypt.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import { type Db, DomainError, type Row } from './db';
import type { RandomBytes } from './ids';
import { SCHEMA_VERSION, TABLES } from './schema';

/**
 * Backup file layout (all integers big-endian):
 *   8 bytes  magic "HOMEYBK1"
 *   4 bytes  header length
 *   n bytes  header JSON (KDF parameters, salt, nonce, summary) — also the AES-GCM associated data
 *   rest     AES-256-GCM( gzip( JSON dump ) )
 * The key is derived from the owner's passphrase with scrypt. Authenticated encryption means a wrong
 * passphrase or a damaged file is rejected instead of restoring rubbish.
 */
const MAGIC = 'HOMEYBK1';
const DEFAULT_LOG_N = 15;

/**
 * Local settings that travel with a backup: the identity of the property, user and device, and what the
 * owner chose and would miss on a new phone (the app language, the notice read, the currency they price in,
 * the "Finish setting up" list, the calendar offer answered, the website published). Sync state, the
 * outbox, the cloud sign-in and this phone's own reminders (backup age, update "Later", the version note,
 * a half-typed checkout) deliberately do not.
 *
 * Reading: every key in the file is written back as it is. An older app restoring a newer backup of the
 * same schema therefore keeps a setting it does not know in its local settings, unread and harmless, and
 * restores everything else; a newer schema is refused as a whole (`backup_newer_than_app`).
 */
export const BACKUP_META_KEYS = [
  'property_id',
  'user_id',
  'device_id',
  'ui_language',
  'notice_ack_at',
  'preferred_currency',
  'setup_todo',
  'calendar_offer_seen',
  'site_published',
];

export interface BackupHeader {
  format: 'homey-backup';
  version: 1;
  schemaVersion: number;
  createdAt: string;
  propertyName: string;
  rowCount: number;
  kdf: { name: 'scrypt'; logN: number; r: number; p: number; salt: string };
  nonce: string;
}

interface Dump {
  tables: Record<string, Row[]>;
  meta: Record<string, string | null>;
  sequences: Array<{ name: string; next_value: number }>;
}

const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const fromHex = (h: string) => new Uint8Array((h.match(/.{2}/g) ?? []).map((x) => parseInt(x, 16)));

function deriveKey(passphrase: string, salt: Uint8Array, logN: number, r: number, p: number): Uint8Array {
  return scrypt(utf8ToBytes(passphrase.normalize('NFKC')), salt, { N: 2 ** logN, r, p, dkLen: 32 });
}

export interface ExportOptions {
  passphrase: string;
  random: RandomBytes;
  now: string;
  /** scrypt cost (2^logN). Lower only in tests. */
  logN?: number;
}

export function exportBackup(db: Db, opts: ExportOptions): Uint8Array {
  if (opts.passphrase.length < 6) throw new DomainError('passphrase_too_short');
  const dump: Dump = { tables: {}, meta: {}, sequences: [] };
  let rowCount = 0;
  for (const def of TABLES) {
    const rows = db.all<Row>(`SELECT * FROM ${def.name} ORDER BY id`);
    dump.tables[def.name] = rows;
    rowCount += rows.length;
  }
  for (const key of BACKUP_META_KEYS) dump.meta[key] = db.getMeta(key);
  dump.sequences = db.all<{ name: string; next_value: number }>('SELECT name, next_value FROM sequences ORDER BY name');

  const logN = opts.logN ?? DEFAULT_LOG_N;
  const salt = opts.random(16);
  const nonce = opts.random(12);
  const header: BackupHeader = {
    format: 'homey-backup',
    version: 1,
    schemaVersion: SCHEMA_VERSION,
    createdAt: opts.now,
    propertyName: db.scalar<string>('SELECT name FROM property LIMIT 1', [], ''),
    rowCount,
    kdf: { name: 'scrypt', logN, r: 8, p: 1, salt: toHex(salt) },
    nonce: toHex(nonce),
  };
  const headerBytes = strToU8(JSON.stringify(header));
  const key = deriveKey(opts.passphrase, salt, logN, 8, 1);
  const cipher = gcm(key, nonce, headerBytes).encrypt(gzipSync(strToU8(JSON.stringify(dump)), { level: 6, mtime: 0 }));

  const out = new Uint8Array(MAGIC.length + 4 + headerBytes.length + cipher.length);
  out.set(strToU8(MAGIC), 0);
  new DataView(out.buffer).setUint32(MAGIC.length, headerBytes.length);
  out.set(headerBytes, MAGIC.length + 4);
  out.set(cipher, MAGIC.length + 4 + headerBytes.length);
  return out;
}

function split(bytes: Uint8Array): { header: BackupHeader; headerBytes: Uint8Array; cipher: Uint8Array } {
  if (bytes.length < MAGIC.length + 4 || strFromU8(bytes.subarray(0, MAGIC.length)) !== MAGIC) throw new DomainError('backup_not_recognised');
  const len = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(MAGIC.length);
  const start = MAGIC.length + 4;
  if (len <= 0 || start + len > bytes.length) throw new DomainError('backup_damaged');
  const headerBytes = bytes.subarray(start, start + len);
  let header: BackupHeader;
  try {
    header = JSON.parse(strFromU8(headerBytes)) as BackupHeader;
  } catch {
    throw new DomainError('backup_damaged');
  }
  if (header.format !== 'homey-backup' || header.version !== 1) throw new DomainError('backup_not_recognised');
  if (header.schemaVersion > SCHEMA_VERSION) throw new DomainError('backup_newer_than_app');
  return { header, headerBytes, cipher: bytes.subarray(start + len) };
}

/** Read the unencrypted summary (date, property name) so the restore screen can show what the file is. */
export function readBackupHeader(bytes: Uint8Array): BackupHeader {
  return split(bytes).header;
}

/**
 * Restore into an empty database. Rows are inserted as they were exported, so ids, receipt numbers,
 * the audit log and therefore the trial balance are identical to the moment of the backup.
 */
export function importBackup(db: Db, bytes: Uint8Array, passphrase: string): BackupHeader {
  const { header, headerBytes, cipher } = split(bytes);
  if (db.getMeta('property_id')) throw new DomainError('restore_needs_empty_app');
  let dump: Dump;
  try {
    const key = deriveKey(passphrase, fromHex(header.kdf.salt), header.kdf.logN, header.kdf.r, header.kdf.p);
    const plain = gcm(key, fromHex(header.nonce), headerBytes).decrypt(cipher);
    dump = JSON.parse(strFromU8(gunzipSync(plain))) as Dump;
  } catch {
    throw new DomainError('backup_wrong_passphrase', 'Wrong passphrase or damaged backup file');
  }
  const wasTracking = db.trackOutbox;
  db.trackOutbox = false;
  try {
    db.tx(() => {
      for (const def of TABLES) {
        const cols = Object.keys(def.cols);
        const sql = `INSERT INTO ${def.name} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`;
        for (const row of dump.tables[def.name] ?? []) db.run(sql, cols.map((c) => row[c] ?? null));
      }
      for (const [key, value] of Object.entries(dump.meta)) if (value != null) db.setMeta(key, value);
      for (const s of dump.sequences) {
        db.run('INSERT INTO sequences (name, next_value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET next_value = excluded.next_value', [s.name, s.next_value]);
      }
      db.setMeta('restored_at', header.createdAt);
      // The file is a backup of that day: the reminder counts from it, not from the day of set-up.
      db.setMeta('last_backup_at', header.createdAt);
    });
  } finally {
    db.trackOutbox = wasTracking;
  }
  return header;
}
