import { type Ctx, type Lang, isSyncEnabled, pendingCount } from '@homey/core';
import { Platform } from 'react-native';

import { runSync, signOut } from '@/lib/cloudSession';
import { flushDatabase, wipeDatabase } from '@/platform/database';
import { confirm } from '@/ui/dialogs';

/**
 * "Sign out", the same from every button (Cloud screen, More, My website).
 *
 * Browser (possibly a shared computer): what is waiting is sent first. When everything is then in
 * Cloud, the copy of the books in this browser is removed: signing in again downloads it. Otherwise
 * (Cloud off or stopped, no connection, changes not sent) the copy stays, because it would be the
 * only one: the owner is told which, in one sentence, before anything happens. Then the website opens.
 *
 * Phone: the books always stay on the phone; only the sign-in ends, and syncing with it.
 *
 * Returns false when the owner chose not to sign out.
 */
export async function signOutHere(ctx: Ctx, t: (key: string, vars?: Record<string, string | number>) => string, lang: Lang): Promise<boolean> {
  if (Platform.OS !== 'web') {
    if (!(await confirm(t('cloud.sign_out_phone'), { title: t('cloud.sign_out_title'), confirmLabel: t('cloud.sign_out') }))) return false;
    await signOut();
    return true;
  }
  const outcome = isSyncEnabled(ctx.db) ? await runSync(ctx) : null;
  const saved = outcome?.state === 'ok' && pendingCount(ctx.db) === 0;
  const why = saved
    ? 'cloud.sign_out_removes'
    : !outcome || outcome.state === 'off'
      ? 'cloud.sign_out_keeps_off'
      : outcome.state === 'read_only'
        ? 'cloud.sign_out_keeps_stopped'
        : outcome.state === 'offline'
          ? 'cloud.sign_out_keeps_offline'
          : 'cloud.sign_out_keeps_pending';
  if (!(await confirm(t(why), { title: t('cloud.sign_out_title'), confirmLabel: t('cloud.sign_out') }))) return false;
  if (saved) await wipeDatabase();
  else await flushDatabase();
  await signOut();
  globalThis.location?.assign(`/${lang}`);
  return true;
}
