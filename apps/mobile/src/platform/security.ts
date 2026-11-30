import { scrypt } from '@noble/hashes/scrypt.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/** Small secrets (PIN hash, licence token). Android Keystore on device, localStorage in the web preview. */
const web = Platform.OS === 'web';

export async function getSecret(key: string): Promise<string | null> {
  if (web) return globalThis.localStorage?.getItem(`secret.${key}`) ?? null;
  return SecureStore.getItemAsync(key);
}
export async function setSecret(key: string, value: string): Promise<void> {
  if (web) globalThis.localStorage?.setItem(`secret.${key}`, value);
  else await SecureStore.setItemAsync(key, value);
}
export async function deleteSecret(key: string): Promise<void> {
  if (web) globalThis.localStorage?.removeItem(`secret.${key}`);
  else await SecureStore.deleteItemAsync(key);
}

const PIN_KEY = 'homey_pin_v1';
const BIO_KEY = 'homey_biometric_v1';
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

function hashPin(pin: string, saltHex: string): string {
  return hex(scrypt(utf8ToBytes(pin), utf8ToBytes(saltHex), { N: 2 ** 12, r: 8, p: 1, dkLen: 32 }));
}

/**
 * The browser has no PIN (docs/03): kept in localStorage it would protect nothing, as anyone at the
 * computer can remove it. A PIN set there by an earlier version is ignored, so it does not pretend.
 */
export const pinPossible = !web;

export async function hasPin(): Promise<boolean> {
  if (!pinPossible) return false;
  return !!(await getSecret(PIN_KEY));
}
export async function setPin(pin: string, random: (n: number) => Uint8Array): Promise<void> {
  if (!pinPossible) throw new Error('No PIN in the browser');
  const salt = hex(random(16));
  await setSecret(PIN_KEY, `${salt}:${hashPin(pin, salt)}`);
}
export async function clearPin(): Promise<void> {
  await deleteSecret(PIN_KEY);
  await deleteSecret(BIO_KEY);
}
export async function checkPin(pin: string): Promise<boolean> {
  const stored = await getSecret(PIN_KEY);
  if (!stored) return true;
  const [salt, hash] = stored.split(':');
  return hashPin(pin, salt) === hash;
}

export async function biometricAvailable(): Promise<boolean> {
  if (web) return false;
  return (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
}
export async function biometricEnabled(): Promise<boolean> {
  return (await getSecret(BIO_KEY)) === '1' && (await biometricAvailable());
}
export async function setBiometricEnabled(on: boolean): Promise<void> {
  if (on) await setSecret(BIO_KEY, '1');
  else await deleteSecret(BIO_KEY);
}
export async function biometricUnlock(promptMessage: string): Promise<boolean> {
  if (web) return false;
  const result = await LocalAuthentication.authenticateAsync({ promptMessage, disableDeviceFallback: true, cancelLabel: 'PIN' });
  return result.success;
}
