import { BACKUP_REMINDER_DAYS, backupAgeDays, exportBackup, markBackupDone } from '@homey/core';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { errorMessage, useCan, useCtx, useQuery, useT } from '@/lib/app';
import { random } from '@/platform/database';
import { shareBytes } from '@/platform/files';
import { Banner, Btn, Card, Empty, Field, Screen, Txt } from '@/ui';
import { notify } from '@/ui/dialogs';
import { colors, space } from '@/ui/theme';

export default function BackupSettings() {
  const t = useT();
  const owner = useCan('settings');
  const ctx = useCtx();
  const age = useQuery((c) => backupAgeDays(c.db, c.now()));
  const last = useQuery((c) => c.db.getMeta('last_backup_at'));
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);

  const mismatch = repeat.length > 0 && password !== repeat;
  const ready = password.length >= 6 && password === repeat && !busy;

  const run = () => {
    setBusy(true);
    // Deriving the key from the password is deliberately slow; let the spinner paint first.
    setTimeout(() => {
      void (async () => {
        try {
          const now = ctx.now();
          const bytes = exportBackup(ctx.db, { passphrase: password, random, now });
          await shareBytes(bytes, `homesty-backup-${ctx.today()}.hbk`, 'application/octet-stream');
          markBackupDone(ctx.db, now);
          setPassword('');
          setRepeat('');
          void notify(t('settings.backup_done'));
        } catch (e) {
          void notify(errorMessage(e, t));
        } finally {
          setBusy(false);
        }
      })();
    }, 60);
  };

  return (
    <Screen footer={owner ? <Btn testID="backup-export" label={busy ? t('settings.backup_working') : t('settings.backup_export')} disabled={!ready} onPress={run} /> : undefined}>
      <Stack.Screen options={{ title: t('settings.backup_title') }} />
      {!owner ? (
        <Empty text={t('settings.owner_only')} />
      ) : (
        <>
          {age !== null && age >= BACKUP_REMINDER_DAYS ? (
            <Banner tone="danger" text={t('settings.backup_overdue_days', { days: age })} />
          ) : (
            <Banner tone="ok" text={last ? t('settings.backup_last', { date: last.slice(0, 10), days: age ?? 0 }) : t('settings.backup_never')} />
          )}
          <Card>
            <Txt bold>{t('settings.backup_what_title')}</Txt>
            <Txt>{t('settings.backup_what')}</Txt>
            <Txt variant="small">{t('settings.backup_reminder', { days: BACKUP_REMINDER_DAYS })}</Txt>
            <Txt variant="small">{t('settings.backup_photos_note')}</Txt>
          </Card>
          <Card>
            <Txt bold>{t('settings.backup_password_title')}</Txt>
            <Txt variant="small" color={colors.danger}>
              {t('settings.backup_password_warning')}
            </Txt>
            <Field testID="backup-password" label={t('settings.backup_password')} hint={t('settings.backup_password_hint')} value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoCorrect={false} />
            <Field testID="backup-password2" label={t('settings.backup_password_repeat')} error={mismatch ? t('settings.backup_password_mismatch') : null} value={repeat} onChangeText={setRepeat} secureTextEntry autoCapitalize="none" autoCorrect={false} />
          </Card>
          {busy ? (
            <View style={{ flexDirection: 'row', gap: space.md, alignItems: 'center', justifyContent: 'center' }}>
              <ActivityIndicator color={colors.primary} />
              <Txt>{t('settings.backup_working')}</Txt>
            </View>
          ) : null}
          <Card>
            <Txt bold>{t('settings.restore_title')}</Txt>
            <Txt>{t('settings.restore_explain')}</Txt>
          </Card>
        </>
      )}
    </Screen>
  );
}
