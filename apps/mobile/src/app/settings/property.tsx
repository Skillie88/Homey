import { LANGS, LANG_LABEL, type Lang, getPreferredCurrency, getProperty, isDate, setPreferredCurrency, updateProperty } from '@homey/core';
import { Stack } from 'expo-router';
import { useState } from 'react';

import { useAction, useCan, useQuery, useT } from '@/lib/app';
import { Btn, Card, Chips, Empty, Field, Info, Screen, Txt } from '@/ui';
import { notify } from '@/ui/dialogs';
import { valueOf } from '@/ui/numbers';
import { useNumberCheck } from '@/ui/useNumbers';

/** Days the passport details are kept. */
const DAYS = { decimals: 0, min: 'positive', max: 3650, required: true } as const;

export default function PropertySettings() {
  const t = useT();
  const owner = useCan('settings');
  const act = useAction();
  const check = useNumberCheck();
  const p = useQuery((ctx) => getProperty(ctx));
  const ctx = useQuery((c) => c);
  const [name, setName] = useState(p.name);
  const [footer, setFooter] = useState(p.receipt_footer ?? '');
  const [language, setLanguage] = useState<Lang>(p.default_language);
  const [retention, setRetention] = useState(String(p.passport_retention_days));
  const [lock, setLock] = useState(p.locked_through ?? '');
  const [preferred, setPreferred] = useState(() => getPreferredCurrency(ctx.db));

  const save = () => {
    if (!name.trim()) return void notify(t('errors.name_required'));
    if (!check([retention, DAYS])) return;
    const days = valueOf(retention, DAYS, 0);
    if (!Number.isInteger(days) || days < 1 || days > 3650) return void notify(t('settings.retention_invalid'));
    if (lock.trim() && !isDate(lock.trim())) return void notify(t('settings.lock_invalid'));
    const done = act(() => {
      setPreferredCurrency(ctx.db, preferred);
      updateProperty(ctx, { name: name.trim(), receipt_footer: footer.trim() || null, default_language: language, passport_retention_days: days, locked_through: lock.trim() || null });
      return true;
    });
    if (done) void notify(t('common.saved'));
  };

  return (
    <Screen footer={owner ? <Btn testID="property-save" label={t('common.save')} onPress={save} /> : undefined}>
      <Stack.Screen options={{ title: t('settings.property_title') }} />
      {!owner ? (
        <Empty text={t('settings.owner_only')} />
      ) : (
        <>
          <Field testID="property-name" label={t('settings.property_name')} value={name} onChangeText={setName} />
          <Field label={t('settings.receipt_footer')} hint={t('settings.receipt_footer_hint')} value={footer} onChangeText={setFooter} multiline />
          <Chips testID="preferred-currency" label={t('setup.preferred_currency')} value={preferred} options={['LKR', 'USD', 'EUR'].map((c) => ({ value: c, label: c }))} onChange={setPreferred} />
          <Info text={t('setup.preferred_hint')} />
          <Chips<Lang> label={t('settings.receipt_language')} value={language} options={LANGS.map((l) => ({ value: l, label: LANG_LABEL[l] }))} onChange={setLanguage} />
          <Info text={t('settings.receipt_language_hint')} />
          <Card>
            <Txt bold>{t('settings.passport_title')}</Txt>
            <Field testID="property-retention" label={t('settings.passport_days')} hint={t('settings.passport_hint')} number={DAYS} value={retention} onChangeText={setRetention} />
          </Card>
          <Card>
            <Txt bold>{t('settings.lock_title')}</Txt>
            <Field testID="property-lock" label={t('settings.lock_date')} hint={t('settings.lock_hint')} placeholder="YYYY-MM-DD" value={lock} onChangeText={setLock} keyboardType="numbers-and-punctuation" />
          </Card>
        </>
      )}
    </Screen>
  );
}
