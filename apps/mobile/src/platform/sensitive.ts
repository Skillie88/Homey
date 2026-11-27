import { gcm } from '@noble/ciphers/aes.js';

import { random } from '@/platform/database';
import { getSecret, setSecret } from '@/platform/security';

/**
 * Field-level encryption for passport numbers. The key stays in the Android Keystore of this device
 * only: it is not in backups and not synced, so sensitive details never leave the phone readable.
 */
const KEY_NAME = 'homey_sensitive_key_v1';
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (h: string) => new Uint8Array((h.match(/.{2}/g) ?? []).map((x) => parseInt(x, 16)));

async function key(): Promise<Uint8Array> {
  let k = await getSecret(KEY_NAME);
  if (!k) {
    k = hex(random(32));
    await setSecret(KEY_NAME, k);
  }
  return unhex(k);
}

export async function encryptSensitive(plain: string): Promise<string> {
  const nonce = random(12);
  const cipher = gcm(await key(), nonce).encrypt(new TextEncoder().encode(plain));
  return `v1:${hex(nonce)}:${hex(cipher)}`;
}

/** Returns null when the value was encrypted on another device (after a restore) or is damaged. */
export async function decryptSensitive(stored: string): Promise<string | null> {
  try {
    const [, nonce, cipher] = stored.split(':');
    return new TextDecoder().decode(gcm(await key(), unhex(nonce)).decrypt(unhex(cipher)));
  } catch {
    return null;
  }
}
