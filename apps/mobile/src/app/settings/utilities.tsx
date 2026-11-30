import { type Utility, UTILITIES, setUtilityContract, utilityContracts } from '@homey/core';
import { Stack } from 'expo-router';
import { useState } from 'react';

import { useAction, useCan, useCtx, useQuery, useT } from '@/lib/app';
import { amountOf, Btn, Card, Empty, Info, MoneyField, Screen, Txt } from '@/ui';
import { notify } from '@/ui/dialogs';
import { moneyRule } from '@/ui/numbers';
import { useNumberCheck } from '@/ui/useNumbers';

type Texts = Record<Utility, { fixed: string; unit: string }>;

const asText = (minor: number | null) => (minor === null ? '' : String(minor / 100));

/** Electricity and water contracts: both parts optional; empty = no contract. */
export default function UtilitiesSettings() {
  const t = useT();
  const owner = useCan('settings');
  const act = useAction();
  const check = useNumberCheck();
  const ctx = useCtx();
  const saved = useQuery((c) => utilityContracts(c));
  const [texts, setTexts] = useState<Texts>(() => ({
    electricity: { fixed: asText(saved.electricity.fixedMinor), unit: asText(saved.electricity.unitMinor) },
    water: { fixed: asText(saved.water.fixedMinor), unit: asText(saved.water.unitMinor) },
  }));
  const set = (u: Utility, patch: Partial<Texts[Utility]>) => setTexts((x) => ({ ...x, [u]: { ...x[u], ...patch } }));

  const save = () => {
    if (!check(...UTILITIES.flatMap((u) => [texts[u].fixed, texts[u].unit]).map((text): [string, ReturnType<typeof moneyRule>] => [text, moneyRule()]))) return;
    const parsed = UTILITIES.map((u) => {
      const fixed = texts[u].fixed.trim() ? amountOf(texts[u].fixed) : null;
      const unit = texts[u].unit.trim() ? amountOf(texts[u].unit) : null;
      return { u, fixed, unit, bad: (texts[u].fixed.trim() !== '' && (fixed === null || fixed < 0)) || (texts[u].unit.trim() !== '' && (unit === null || unit < 0)) };
    });
    if (parsed.some((p) => p.bad)) return void notify(t('errors.invalid_amount'));
    const ok = act(() => {
      for (const p of parsed) setUtilityContract(ctx, p.u, { fixedMinor: p.fixed, unitMinor: p.unit });
      return true;
    });
    if (ok) void notify(t('common.saved'));
  };

  return (
    <Screen footer={owner ? <Btn testID="util-save" label={t('common.save')} onPress={save} /> : undefined}>
      <Stack.Screen options={{ title: t('settings.util_title') }} />
      {!owner ? (
        <Empty text={t('settings.owner_only')} />
      ) : (
        <>
          <Txt>{t('settings.util_intro')}</Txt>
          <Info testID="util-info" text={t('settings.util_rule')} />
          <Card testID="util-electricity">
            <Txt bold>⚡ {t('settings.util_electricity')}</Txt>
            <MoneyField testID="util-elec-fixed" label={t('settings.util_fixed')} value={texts.electricity.fixed} onChangeText={(v) => set('electricity', { fixed: v })} />
            <MoneyField testID="util-elec-unit" label={t('settings.util_per_kwh')} value={texts.electricity.unit} onChangeText={(v) => set('electricity', { unit: v })} />
          </Card>
          <Card testID="util-water">
            <Txt bold>💧 {t('settings.util_water')}</Txt>
            <MoneyField testID="util-water-fixed" label={t('settings.util_fixed')} value={texts.water.fixed} onChangeText={(v) => set('water', { fixed: v })} />
            <MoneyField testID="util-water-unit" label={t('settings.util_per_unit')} hint={t('settings.util_unit_hint')} value={texts.water.unit} onChangeText={(v) => set('water', { unit: v })} />
          </Card>
        </>
      )}
    </Screen>
  );
}
