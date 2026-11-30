import { Stack } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { useCan, useT } from '@/lib/app';
import { isEncrypted, random } from '@/platform/database';
import { biometricAvailable, biometricEnabled, checkPin, clearPin, hasPin, pinPossible, setBiometricEnabled, setPin } from '@/platform/security';
import { PinPad } from '@/screens/Lock';
import { Banner, Btn, Card, Chips, Empty, Info, Screen, Txt } from '@/ui';
import { confirm, notify } from '@/ui/dialogs';
import { colors, space } from '@/ui/theme';

/** What the PIN pad is currently asking for. */
type Stage = null | { step: 'current'; then: 'change' | 'remove' } | { step: 'new' } | { step: 'repeat'; first: string };

export default function SecuritySettings() {
  const t = useT();
  const owner = useCan('settings');
  const [pinSet, setPinSet] = useState<boolean | null>(null);
  const [bioPossible, setBioPossible] = useState(false);
  const [bioOn, setBioOn] = useState(false);
  const [stage, setStage] = useState<Stage>(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setPinSet(await hasPin());
    setBioPossible(await biometricAvailable());
    setBioOn(await biometricEnabled());
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);

  const go = (next: Stage) => {
    setValue('');
    setError(null);
    setStage(next);
  };

  const submit = async (pin: string) => {
    if (!stage || pin.length < 4) return;
    if (stage.step === 'current') {
      if (!(await checkPin(pin))) {
        setValue('');
        return setError(t('setup.pin_wrong'));
      }
      if (stage.then === 'change') return go({ step: 'new' });
      await clearPin();
      go(null);
      await reload();
      return void notify(t('settings.pin_removed'));
    }
    if (stage.step === 'new') return go({ step: 'repeat', first: pin });
    if (pin !== stage.first) {
      go({ step: 'new' });
      return setError(t('setup.pin_mismatch'));
    }
    await setPin(pin, random);
    go(null);
    await reload();
    void notify(t('settings.pin_saved'));
  };

  const remove = async () => {
    if (await confirm(t('settings.pin_remove_confirm'), { danger: true, confirmLabel: t('settings.pin_remove') })) go({ step: 'current', then: 'remove' });
  };

  const title = !stage ? '' : stage.step === 'current' ? t('settings.pin_current') : stage.step === 'new' ? t('settings.pin_new') : t('setup.pin_repeat');

  return (
    <Screen>
      <Stack.Screen options={{ title: t('settings.security_title') }} />
      {!owner ? (
        <Empty text={t('settings.owner_only')} />
      ) : !pinPossible ? (
        <>
          <Card>
            <Txt testID="pin-browser">{t('settings.pin_browser')}</Txt>
          </Card>
          <Card>
            <Txt bold>{t('settings.encryption_title')}</Txt>
            <Txt variant="small">{t('settings.encryption_preview')}</Txt>
          </Card>
        </>
      ) : stage ? (
        <View style={{ alignItems: 'center', gap: space.lg, paddingTop: space.lg }}>
          <Txt variant="h2" center>
            {title}
          </Txt>
          <Txt variant="small" center>
            {t('setup.pin_hint')}
          </Txt>
          {error ? <Txt color={colors.danger}>{error}</Txt> : null}
          <PinPad
            value={value}
            onChange={(v) => {
              setError(null);
              setValue(v);
            }}
            onSubmit={(v) => void submit(v)}
          />
          <View style={{ flexDirection: 'row', gap: space.md, alignSelf: 'stretch' }}>
            <Btn kind="ghost" label={t('common.cancel')} onPress={() => go(null)} style={{ flex: 1 }} />
            <Btn testID="pin-next" label={t('common.next')} disabled={value.length < 4} onPress={() => void submit(value)} style={{ flex: 1 }} />
          </View>
        </View>
      ) : (
        <>
          <Banner tone={pinSet ? 'ok' : 'warn'} text={pinSet ? t('settings.pin_is_set') : t('settings.pin_not_set')} />
          <Card>
            <Txt bold>{t('setup.pin_title')}</Txt>
            <Info text={t('settings.pin_explain')} />
            {pinSet ? (
              <>
                <Btn testID="pin-change" kind="secondary" label={t('settings.pin_change')} onPress={() => go({ step: 'current', then: 'change' })} />
                <Btn testID="pin-remove" kind="ghost" label={t('settings.pin_remove')} onPress={() => void remove()} />
              </>
            ) : (
              <Btn testID="pin-set" label={t('settings.pin_set')} disabled={pinSet === null} onPress={() => go({ step: 'new' })} />
            )}
          </Card>
          {pinSet && bioPossible ? (
            <Card>
              <Chips
                label={t('setup.use_fingerprint')}
                value={bioOn ? 'yes' : 'no'}
                options={[
                  { value: 'no', label: t('common.no') },
                  { value: 'yes', label: t('common.yes') },
                ]}
                onChange={(v) => {
                  setBioOn(v === 'yes');
                  void setBiometricEnabled(v === 'yes');
                }}
              />
            </Card>
          ) : null}
          <Card>
            <Txt bold>{t('settings.encryption_title')}</Txt>
            <Txt variant="small">{t(isEncrypted ? 'settings.encryption_explain' : 'settings.encryption_preview')}</Txt>
          </Card>
        </>
      )}
    </Screen>
  );
}
