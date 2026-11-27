import { useCallback, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { useApp } from '@/lib/app';
import { biometricEnabled, biometricUnlock, checkPin } from '@/platform/security';
import { Txt } from '@/ui';
import { LangButton } from '@/ui/LangButton';
import { colors, space } from '@/ui/theme';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'];

export function PinPad({ value, onChange, onSubmit }: { value: string; onChange(v: string): void; onSubmit?(v: string): void }) {
  const press = (k: string) => {
    if (k === '⌫') return onChange(value.slice(0, -1));
    if (value.length >= 6) return;
    const next = value + k;
    onChange(next);
    if (next.length === 6) onSubmit?.(next);
  };
  return (
    <View style={{ gap: space.lg, alignItems: 'center' }}>
      <View style={{ flexDirection: 'row', gap: space.md, height: 20 }}>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <View key={i} style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: i < value.length ? colors.primary : colors.border }} />
        ))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', width: 264, gap: space.md, justifyContent: 'center' }}>
        {KEYS.map((k, i) =>
          k === '' ? (
            <View key={i} style={{ width: 76, height: 64 }} />
          ) : (
            <Pressable
              key={i}
              testID={`pin-${k === '⌫' ? 'del' : k}`}
              onPress={() => press(k)}
              style={({ pressed }) => ({
                width: 76,
                height: 64,
                borderRadius: 12,
                backgroundColor: pressed ? colors.primarySoft : colors.card,
                borderWidth: 1,
                borderColor: colors.border,
                alignItems: 'center',
                justifyContent: 'center',
              })}>
              <Txt variant="big">{k}</Txt>
            </Pressable>
          ),
        )}
      </View>
    </View>
  );
}

export function LockScreen() {
  const { t, unlock } = useApp();
  const [pin, setPin] = useState('');
  const [wrong, setWrong] = useState(false);
  const [bio, setBio] = useState(false);

  const tryBiometric = useCallback(async () => {
    if (await biometricUnlock(t('setup.use_fingerprint'))) unlock();
  }, [t, unlock]);

  useEffect(() => {
    void biometricEnabled().then((on) => {
      setBio(on);
      if (on) void tryBiometric();
    });
  }, [tryBiometric]);

  const submit = async (value: string) => {
    if (await checkPin(value)) unlock();
    else {
      setWrong(true);
      setPin('');
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', gap: space.xl, padding: space.xl }}>
      <View style={{ position: 'absolute', top: 48, right: 8 }}>
        <LangButton />
      </View>
      <Txt variant="title" center>
        {t('setup.pin_enter')}
      </Txt>
      {wrong ? <Txt color={colors.danger}>{t('setup.pin_wrong')}</Txt> : null}
      <PinPad
        value={pin}
        onChange={(v) => {
          setWrong(false);
          setPin(v);
        }}
        onSubmit={(v) => void submit(v)}
      />
      <View style={{ flexDirection: 'row', gap: space.md }}>
        <Pressable testID="pin-ok" onPress={() => pin.length >= 4 && void submit(pin)} style={{ padding: space.md }}>
          <Txt bold color={pin.length >= 4 ? colors.primaryDark : colors.muted}>
            {t('common.ok')}
          </Txt>
        </Pressable>
        {bio ? (
          <Pressable onPress={() => void tryBiometric()} style={{ padding: space.md }}>
            <Txt bold color={colors.primaryDark}>
              {t('setup.use_fingerprint')}
            </Txt>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
