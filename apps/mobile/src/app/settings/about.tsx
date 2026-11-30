import { Stack } from 'expo-router';
import { ActivityIndicator, Linking, Platform } from 'react-native';

import { useApp, useT } from '@/lib/app';
import { checkNow, installUpdate, offerOf, restartNow, useUpdates } from '@/lib/updates';
import { canInstallUpdates, reloadApp, siteUrl, versionCode, versionName } from '@/platform/update';
import { Banner, Btn, Card, Info, Line, Screen, Txt } from '@/ui';
import { colors } from '@/ui/theme';

export default function AboutScreen() {
  const t = useT();
  const { lang } = useApp();
  // The same answer as the card on Today; offline and errors only after the owner tapped the button.
  const u = useUpdates();
  const { check: last, manual, busy, failed, ota, restarting } = u;
  const check = last && (manual || last.state === 'available') ? last : null;
  // Whatever newer version the card on Today offers, About offers too: never "you have the newest version" then.
  const offer = offerOf(u);
  // A version that came over the air waits for a restart.
  const otaReady = ota.state === 'ready' && check?.state !== 'available';

  return (
    <Screen>
      <Stack.Screen options={{ title: t('settings.about_title') }} />
      <Card>
        <Txt variant="h2">Homesty</Txt>
        <Line label={t('settings.version_label')} value={versionName} />
        <Line label={t('settings.build_label')} value={String(versionCode)} />
      </Card>

      <Card testID="update-card">
        <Txt bold>{t('settings.update_title')}</Txt>
        <Info text={t('settings.update_explain')} />
        {otaReady ? (
          <>
            <Banner text={t('settings.update_available', { version: ota.version })} />
            <Txt variant="small">{t('today.update_ready_now')}</Txt>
            <Btn testID="update-restart" label={restarting ? t('today.update_restarting') : t('today.update_now')} disabled={restarting} onPress={() => void restartNow()} />
          </>
        ) : null}
        {offer?.how === 'reload' ? (
          <>
            <Banner text={t('today.update_title')} />
            <Btn testID="update-refresh" label={t('today.update_refresh')} onPress={() => void reloadApp()} />
          </>
        ) : null}
        {check?.state === 'current' && !offer ? <Banner tone="ok" text={t('settings.update_current')} /> : null}
        {check?.state === 'offline' ? <Banner text={t('settings.update_offline')} /> : null}
        {check?.state === 'error' ? <Banner tone="danger" text={t('settings.update_error', { message: check.message })} /> : null}
        {check?.state === 'available' ? (
          <>
            <Banner text={t('settings.update_available', { version: check.manifest.latest.versionName })} />
            {check.manifest.notes ? <Txt variant="small">{check.manifest.notes}</Txt> : null}
            <Txt variant="label">SHA-256</Txt>
            <Txt variant="small" color={colors.text} selectable>
              {check.manifest.sha256}
            </Txt>
            {failed ? <Banner tone="danger" text={t(`settings.update_failed_${failed}`)} /> : null}
            {canInstallUpdates ? <Btn testID="update-install" label={busy === 'install' ? t('settings.update_downloading') : t('settings.update_install')} disabled={busy !== null} onPress={() => void installUpdate()} /> : null}
            <Txt variant="small">{t('settings.update_verify_note')}</Txt>
          </>
        ) : null}
        {busy ? <ActivityIndicator color={colors.primary} /> : null}
        <Btn testID="update-check" kind="secondary" label={t('settings.update_check')} disabled={busy !== null} onPress={() => void checkNow(lang, true)} />
        {siteUrl ? <Btn kind="ghost" small label={t('settings.update_site')} onPress={() => void Linking.openURL(siteUrl)} /> : null}
      </Card>

      <Card>
        <Txt bold>{t(Platform.OS === 'web' ? 'setup.notice_title_web' : 'setup.notice_title')}</Txt>
        {[1, 2, 3, 4].map((n) => (
          <Txt key={n} variant="small" color={colors.text}>
            • {t(`setup.notice_${n}${Platform.OS === 'web' && (n === 2 || n === 3) ? '_web' : ''}`)}
          </Txt>
        ))}
      </Card>

      {siteUrl ? <Btn kind="ghost" label={t('settings.privacy_policy')} onPress={() => void Linking.openURL(`${siteUrl}/legal/privacy`)} /> : null}
    </Screen>
  );
}
