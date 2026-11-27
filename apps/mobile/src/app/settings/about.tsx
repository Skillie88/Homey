import { Stack } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Linking } from 'react-native';

import { useApp, useT } from '@/lib/app';
import { type UpdateCheck, canInstallUpdates, checkForUpdate, downloadAndInstall, siteUrl, versionCode, versionName } from '@/platform/update';
import { Banner, Btn, Card, Line, Screen, Txt } from '@/ui';
import { notify } from '@/ui/dialogs';
import { colors } from '@/ui/theme';

export default function AboutScreen() {
  const t = useT();
  const { lang } = useApp();
  const [check, setCheck] = useState<UpdateCheck | null>(null);
  const [busy, setBusy] = useState<'check' | 'install' | null>(null);

  const runCheck = async () => {
    setBusy('check');
    setCheck(await checkForUpdate(lang));
    setBusy(null);
  };

  const install = async () => {
    if (check?.state !== 'available') return;
    setBusy('install');
    const result = await downloadAndInstall(check.manifest);
    setBusy(null);
    if (!result.ok) void notify(t(`settings.update_failed_${result.reason}`));
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('settings.about_title') }} />
      <Card>
        <Txt variant="h2">Homey</Txt>
        <Line label={t('settings.version_label')} value={versionName} />
        <Line label={t('settings.build_label')} value={String(versionCode)} />
      </Card>

      <Card testID="update-card">
        <Txt bold>{t('settings.update_title')}</Txt>
        <Txt variant="small">{t('settings.update_explain')}</Txt>
        {check?.state === 'current' ? <Banner tone="ok" text={t('settings.update_current')} /> : null}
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
            {canInstallUpdates ? <Btn testID="update-install" label={busy === 'install' ? t('settings.update_downloading') : t('settings.update_install')} disabled={busy !== null} onPress={() => void install()} /> : null}
            <Txt variant="small">{t('settings.update_verify_note')}</Txt>
          </>
        ) : null}
        {busy ? <ActivityIndicator color={colors.primary} /> : null}
        <Btn testID="update-check" kind="secondary" label={t('settings.update_check')} disabled={busy !== null} onPress={() => void runCheck()} />
        {siteUrl ? <Btn kind="ghost" small label={t('settings.update_site')} onPress={() => void Linking.openURL(`${siteUrl}/download`)} /> : null}
      </Card>

      <Card>
        <Txt bold>{t('setup.notice_title')}</Txt>
        {[1, 2, 3, 4].map((n) => (
          <Txt key={n} variant="small" color={colors.text}>
            • {t(`setup.notice_${n}`)}
          </Txt>
        ))}
      </Card>

      {siteUrl ? <Btn kind="ghost" label={t('settings.privacy_policy')} onPress={() => void Linking.openURL(`${siteUrl}/legal/privacy`)} /> : null}
    </Screen>
  );
}
