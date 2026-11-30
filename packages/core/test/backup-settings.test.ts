import { gcm } from '@noble/ciphers/aes.js';
import { scrypt } from '@noble/hashes/scrypt.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { BACKUP_META_KEYS, exportBackup, getPreferredCurrency, importBackup, readBackupHeader, setPreferredCurrency, trialBalance } from '../src';
import { nodeRandom, openNodeDb } from '../src/drivers/node';
import { world } from './helpers';

const PASS = 'correct horse';
const backup = (db: Parameters<typeof exportBackup>[0]) => exportBackup(db, { passphrase: PASS, random: nodeRandom, now: '2026-11-30T06:00:00.000Z', logN: 10 });

/** The file as a newer app of the same schema could write it: one more local setting in it. */
function withExtraSetting(bytes: Uint8Array, key: string, value: string): Uint8Array {
  const len = new DataView(bytes.buffer, bytes.byteOffset).getUint32(8);
  const headerBytes = bytes.subarray(12, 12 + len);
  const header = readBackupHeader(bytes);
  const hex = (h: string) => new Uint8Array((h.match(/.{2}/g) ?? []).map((x) => parseInt(x, 16)));
  const k = scrypt(utf8ToBytes(PASS.normalize('NFKC')), hex(header.kdf.salt), { N: 2 ** header.kdf.logN, r: header.kdf.r, p: header.kdf.p, dkLen: 32 });
  const dump = JSON.parse(strFromU8(gunzipSync(gcm(k, hex(header.nonce), headerBytes).decrypt(bytes.subarray(12 + len)))));
  dump.meta[key] = value;
  const cipher = gcm(k, hex(header.nonce), headerBytes).encrypt(gzipSync(strToU8(JSON.stringify(dump))));
  const out = new Uint8Array(12 + len + cipher.length);
  out.set(bytes.subarray(0, 12 + len), 0);
  out.set(cipher, 12 + len);
  return out;
}

describe('a backup carries the settings an owner would miss', () => {
  it('a USD preference, the set-up to-do list, the calendar offer and the website come back after a restore', () => {
    const w = world('2026-11-30');
    setPreferredCurrency(w.db, 'USD');
    w.db.setMeta('setup_todo', JSON.stringify({ items: ['calendar:airbnb'], open: null }));
    w.db.setMeta('calendar_offer_seen', '1');
    w.db.setMeta('site_published', '1');
    // This phone's own state stays behind.
    w.db.setMeta('update_later_until', '2026-12-01');

    const fresh = openNodeDb();
    importBackup(fresh, backup(w.db), PASS);
    expect(getPreferredCurrency(fresh)).toBe('USD');
    expect(JSON.parse(fresh.getMeta('setup_todo')!)).toEqual({ items: ['calendar:airbnb'], open: null });
    expect(fresh.getMeta('calendar_offer_seen')).toBe('1');
    expect(fresh.getMeta('site_published')).toBe('1');
    expect(fresh.getMeta('update_later_until')).toBeNull();
    expect(BACKUP_META_KEYS).toEqual(expect.arrayContaining(['preferred_currency', 'setup_todo']));
  });

  it('an older app reading a newer backup of the same schema keeps a setting it does not know, and restores the rest', () => {
    const w = world('2026-11-30');
    setPreferredCurrency(w.db, 'EUR');
    const bytes = withExtraSetting(backup(w.db), 'a_setting_of_a_newer_app', 'on');
    const fresh = openNodeDb();
    importBackup(fresh, bytes, PASS);
    expect(fresh.getMeta('a_setting_of_a_newer_app')).toBe('on');
    expect(getPreferredCurrency(fresh)).toBe('EUR');
    expect(trialBalance({ db: fresh, propertyId: w.ctx.propertyId } as never).difference).toBe(0);
  });
});
