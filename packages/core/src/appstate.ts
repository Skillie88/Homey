import type { PayMethod } from './accounts';
import { type DateStr, addDays } from './dates';
import type { Db } from './db';
import type { Lang } from './i18n';

/** Local, per-device UI state kept in the `meta` table so it survives language switches and app kills. */

export function getUiLanguage(db: Db): Lang {
  const v = db.getMeta('ui_language');
  return v === 'si' || v === 'ta' ? v : 'en';
}

/** Changing the language touches this one key only; no other state is read or written. */
export function setUiLanguage(db: Db, lang: Lang): void {
  db.tx(() => db.setMeta('ui_language', lang));
}

/** The currency the owner mostly prices in: the default for new rooms. The books themselves stay in rupees. */
export function getPreferredCurrency(db: Db): string {
  const v = db.getMeta('preferred_currency');
  return v === 'USD' || v === 'EUR' ? v : 'LKR';
}

export function setPreferredCurrency(db: Db, currency: string): void {
  db.tx(() => db.setMeta('preferred_currency', currency === 'USD' || currency === 'EUR' ? currency : 'LKR'));
}

export interface CheckoutDraft {
  /**
   * Amounts exactly as typed, so a half-entered number is not lost. `prefilled`: the amount was put there
   * by the app (the rest of the bill), not typed by the owner, so changing the currency fills the rest in
   * the new currency instead of keeping the figure.
   */
  tenders: Array<{ amount: string; currency: string; method: PayMethod; prefilled?: boolean }>;
  rates: Record<string, string>;
  tip: string;
  tipCurrency: string;
  discount: string;
  discountReason: string;
  /** Language the receipt will be issued in (the guest's), independent of the app language. */
  receiptLanguage: Lang;
}

const draftKey = (bookingId: string) => `checkout_draft:${bookingId}`;

export function saveCheckoutDraft(db: Db, bookingId: string, draft: CheckoutDraft): void {
  db.tx(() => db.setMeta(draftKey(bookingId), JSON.stringify(draft)));
}

export function loadCheckoutDraft(db: Db, bookingId: string): CheckoutDraft | null {
  const raw = db.getMeta(draftKey(bookingId));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as CheckoutDraft;
  } catch {
    return null;
  }
}

export function clearCheckoutDraft(db: Db, bookingId: string): void {
  db.tx(() => db.run('DELETE FROM meta WHERE key = ?', [draftKey(bookingId)]));
}

/** First-launch data-responsibility notice (free plan). */
export function acknowledgeNotice(db: Db, at: string): void {
  db.tx(() => db.setMeta('notice_ack_at', at));
}
export function noticeAcknowledged(db: Db): boolean {
  return !!db.getMeta('notice_ack_at');
}

export const BACKUP_REMINDER_DAYS = 7;

export function markBackupDone(db: Db, at: string): void {
  db.tx(() => db.setMeta('last_backup_at', at));
}

/** Days since the last backup file was exported (or since setup); null when there is nothing to back up yet. */
export function backupAgeDays(db: Db, nowIso: string): number | null {
  const since = db.getMeta('last_backup_at') ?? db.scalar<string | null>('SELECT created_at FROM property LIMIT 1', [], null);
  if (!since) return null;
  return Math.floor((Date.parse(nowIso) - Date.parse(since)) / 86_400_000);
}

export function backupDue(db: Db, nowIso: string): boolean {
  const age = backupAgeDays(db, nowIso);
  return age !== null && age >= BACKUP_REMINDER_DAYS;
}

/** "Later" on the new-version card: hidden until the next day (a mandatory release ignores it). */
export function postponeUpdate(db: Db, today: DateStr): void {
  db.tx(() => db.setMeta('update_later_until', addDays(today, 1)));
}
export function updateLaterUntil(db: Db): string | null {
  return db.getMeta('update_later_until');
}

/** The version whose "Updated to version X" note this device has shown, or that it started on. */
export function whatsNewSeen(db: Db): number | null {
  const v = Number(db.getMeta('whats_new_seen'));
  return Number.isInteger(v) && v > 0 ? v : null;
}
export function markWhatsNewSeen(db: Db, versionCode: number): void {
  db.tx(() => db.setMeta('whats_new_seen', String(versionCode)));
}
