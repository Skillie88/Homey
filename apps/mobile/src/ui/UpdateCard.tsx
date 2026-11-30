import { markWhatsNewSeen, postponeUpdate, updateCard, updateLaterUntil, whatsNewDue, whatsNewSeen } from '@homey/core';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { useApp, useCtx, useQuery, useT } from '@/lib/app';
import { installUpdate, offerOf, restartNow, useUpdates, useUpdateWatch } from '@/lib/updates';
import { canInstallUpdates, releaseNotes, reloadApp, versionCode, versionName } from '@/platform/update';
import { Banner, Btn, Card, Txt } from '@/ui';
import { colors } from '@/ui/theme';

/**
 * Top of Today: "A new version is ready" with one button, and once after an update "Updated to
 * version X" with what is new. The button: a version that came over the air restarts the app into it
 * ("Update now", back within a second); a release that needs a new APK downloads and installs it
 * ("Update now", Android's installer); the browser reloads ("Refresh"). The Google Play build shows
 * neither card: Google Play updates it.
 */
export function UpdateCard() {
  const t = useT();
  const { lang } = useApp();
  useUpdateWatch(lang);
  const u = useUpdates();
  const laterUntil = useQuery((ctx) => updateLaterUntil(ctx.db));
  const seen = useQuery((ctx) => whatsNewSeen(ctx.db));
  const ctx = useCtx();
  const today = ctx.today();

  // A new APK (newer native code) goes first; a version that came over the air starts by itself at
  // the next start anyway. The same answer as About (`offerOf`).
  const found = offerOf(u);
  const manifest = found?.how === 'apk' ? found.manifest : null;
  const ota = found?.how === 'ota' ? found.ota : null;
  const offer = manifest ? { mandatory: manifest.mandatory === true } : ota ? { mandatory: ota.mandatory } : found ? { mandatory: false } : null;
  const notes = manifest?.notes || (ota ? (ota.notes[lang] ?? ota.notes.en ?? '') : '');
  const show = updateCard(offer, laterUntil, today);
  const later = () => postponeUpdate(ctx.db, today);

  // "Updated to version X": counted as seen the first time it is on screen, so it shows on one
  // start only; it stays until "OK" or until the app is closed.
  const [whatsNew, setWhatsNew] = useState(false);
  const due = canInstallUpdates && show === 'none' && !!versionName && whatsNewDue(seen, versionCode, true);
  useEffect(() => {
    if (!due) return;
    setWhatsNew(true);
    markWhatsNewSeen(ctx.db, versionCode);
  }, [due, ctx]);

  if (show !== 'none') {
    const installing = u.busy === 'install';
    return (
      <Card testID="update-notice" style={{ borderColor: colors.primary, borderWidth: 2 }}>
        <Txt variant="h2">{t('today.update_title')}</Txt>
        {notes ? <Txt>{notes}</Txt> : null}
        <Txt variant="small">{t('today.update_keep')}</Txt>
        {ota ? <Txt variant="small">{t('today.update_ready_now')}</Txt> : null}
        {u.failed && manifest ? <Banner tone="danger" text={t(`settings.update_failed_${u.failed}`)} /> : null}
        {manifest ? (
          <Btn testID="update-now" label={installing ? t('settings.update_downloading') : t('today.update_now')} disabled={u.busy !== null} onPress={() => void installUpdate()} />
        ) : ota ? (
          <Btn testID="update-now" label={u.restarting ? t('today.update_restarting') : t('today.update_now')} disabled={u.restarting} onPress={() => void restartNow()} />
        ) : (
          <Btn testID="update-refresh" label={t('today.update_refresh')} onPress={() => void reloadApp()} />
        )}
        {installing || u.restarting ? <ActivityIndicator color={colors.primary} /> : null}
        {show === 'offer' && !installing && !u.restarting ? (
          <View style={{ alignItems: 'flex-start' }}>
            <Btn testID="update-later" small kind="ghost" label={t('today.update_later')} onPress={later} />
          </View>
        ) : null}
      </Card>
    );
  }

  if (whatsNew && show === 'none') {
    const notes = releaseNotes[lang] ?? releaseNotes.en;
    return (
      <Card testID="whats-new">
        <Txt bold>{t('today.updated_title', { version: versionName })}</Txt>
        {notes ? <Txt variant="small" color={colors.text}>{notes}</Txt> : null}
        <View style={{ alignItems: 'flex-start' }}>
          <Btn testID="whats-new-ok" small kind="secondary" label={t('common.ok')} onPress={() => setWhatsNew(false)} />
        </View>
      </Card>
    );
  }
  return null;
}
