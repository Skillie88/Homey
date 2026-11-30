import { getRate, rateFromDecimal, rateToDecimal, setRate } from '@homey/core';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { useAction, useApp, useCan, useCtx, useQuery } from '@/lib/app';
import { Btn, Card, Divider, Empty, Field, Info, Line, Row, Screen, Section, Txt } from '@/ui';
import { notify } from '@/ui/dialogs';
import { NUMBER_RULES } from '@/ui/numbers';
import { useNumberCheck } from '@/ui/useNumbers';
import { NoAccess } from '@/ui/NoAccess';

const FOREIGN = ['USD', 'EUR'];
const show = (rateE6: number) => rateToDecimal(rateE6).toFixed(2);

export default function RatesScreen() {
  const { t } = useApp();
  const ctx = useCtx();
  const run = useAction();
  const check = useNumberCheck();
  const allowed = useCan('expenses');
  const current = useQuery((c) => Object.fromEntries(FOREIGN.map((cur) => [cur, getRate(c, cur)])) as Record<string, number | null>);
  const history = useQuery((c) =>
    c.db.all<{ rate_date: string; currency: string; rate_e6: number; source: string }>('SELECT rate_date, currency, rate_e6, source FROM fx_rates WHERE property_id = ? ORDER BY rate_date DESC, currency LIMIT 60', [c.propertyId]),
  );
  const [typed, setTyped] = useState<Record<string, string>>({});

  if (!allowed) return <NoAccess title={t('money.rates_title')} text={t('money.not_allowed')} />;

  const value = (cur: string) => typed[cur] ?? (current[cur] ? String(rateToDecimal(current[cur]!)) : '');
  const save = () => {
    if (!check(...FOREIGN.map((cur): [string, typeof NUMBER_RULES.rate] => [value(cur), NUMBER_RULES.rate]))) return;
    const ok = run(() => {
      ctx.db.tx(() => {
        for (const cur of FOREIGN) if (value(cur).trim() !== '') setRate(ctx, cur, rateFromDecimal(value(cur)));
      });
      return true;
    });
    if (ok) {
      setTyped({});
      void notify(t('common.saved'));
    }
  };

  return (
    <Screen footer={<Btn testID="rates-save" label={t('money.save_rates')} onPress={save} />}>
      <Stack.Screen options={{ title: t('money.rates_title') }} />
      <Info text={t('money.rates_hint')} />
      <Row>
        {FOREIGN.map((cur) => (
          <Field key={cur} testID={`rate-${cur}`} style={{ flex: 1, minWidth: 130 }} label={t('common.rate_for', { currency: cur })} number={NUMBER_RULES.rate} selectTextOnFocus value={value(cur)} onChangeText={(v) => setTyped({ ...typed, [cur]: v })} />
        ))}
      </Row>
      <Section title={t('money.history')}>
        {history.length === 0 ? (
          <Txt variant="small">{t('money.no_history')}</Txt>
        ) : (
          <Card testID="rates-history">
            {history.map((h, i) => (
              <View key={`${h.rate_date}-${h.currency}`}>
                {i > 0 ? <Divider /> : null}
                <Line label={`${h.rate_date} · ${h.currency}${h.source === 'manual' ? ` · ${t('money.rate_typed')}` : h.source === 'example' ? ` · ${t('money.rate_example')}` : ''}`} value={`LKR ${show(h.rate_e6)}`} />
              </View>
            ))}
          </Card>
        )}
      </Section>
    </Screen>
  );
}
