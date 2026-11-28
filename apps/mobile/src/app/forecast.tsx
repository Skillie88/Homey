import { type ForecastMonth, type Opportunity, defaultExtraName, forecast, opportunities } from '@homey/core';
import { Stack } from 'expo-router';

import { useApp, useCan, useQuery } from '@/lib/app';
import { Card, Divider, Empty, Line, Screen, Section, Txt, money } from '@/ui';
import { colors } from '@/ui/theme';

/** An estimate does not need cents. */
const whole = (minor: number) => money(Math.round(minor / 100) * 100);
const pct = (bps: number) => String(Math.round(bps / 100));

export default function ForecastScreen() {
  const { t, lang } = useApp();
  const allowed = useCan('profit');
  const f = useQuery((ctx) => forecast(ctx));
  const tips = useQuery((ctx) => opportunities(ctx));

  const monthName = (month: string) => `${t(`dash.month_${Number(month.slice(5))}`)} ${month.slice(0, 4)}`;

  const tipText = (o: Opportunity): string => {
    switch (o.kind) {
      case 'sell_more_extra':
        return t('dash.tip_sell_more', { name: defaultExtraName(o.key, o.name, lang) ?? o.name, n: o.per10Nights, gain: whole(o.gainPerMonth) });
      case 'thin_extra':
        return t('dash.tip_thin', { name: defaultExtraName(o.key, o.name, lang) ?? o.name, pct: pct(Math.max(o.marginBps, 0)) });
      case 'book_direct':
        return t('dash.tip_direct', { commission: whole(o.commissionPerMonth), gain: whole(o.gainPerMonth) });
      case 'quiet_day':
        return t('dash.tip_quiet_day', { day: t(`dash.weekday_${o.weekday}`), pct: pct(o.occupancyBps), avg: pct(o.averageBps), gain: whole(o.gainPerMonth) });
      case 'free_soon':
        return t('dash.tip_free_soon', { n: o.freeNights, days: o.days, usual: pct(o.usualBps) });
    }
  };
  const tipIcon = (o: Opportunity): string => (o.kind === 'sell_more_extra' || o.kind === 'thin_extra' ? o.icon || '🍳' : o.kind === 'book_direct' ? '🤝' : o.kind === 'quiet_day' ? '📅' : '🛏');

  const monthCard = (m: ForecastMonth) => (
    <Card key={m.month} testID={`forecast-${m.month}`}>
      <Txt bold>
        {monthName(m.month)}
        {m.running ? ` · ${t('dash.forecast_this_month')}` : ''}
      </Txt>
      <Txt variant="small" color={colors.muted}>
        {t('dash.forecast_likely')}
      </Txt>
      <Txt variant="title" color={m.profit < 0 ? colors.danger : colors.ok}>
        {whole(m.profit)}
      </Txt>
      {f.basis && m.profitIfNoMoreBookings !== m.profit ? <Txt variant="small">{t('dash.forecast_floor', { amount: whole(m.profitIfNoMoreBookings) })}</Txt> : null}
      <Divider />
      <Line label={t('dash.forecast_nights')} value={t('dash.forecast_nights_value', { booked: m.bookedNights, expected: m.expectedNights, available: m.availableNights })} />
      <Line label={t('dash.rooms')} value={whole(m.rooms)} />
      <Line label={t('dash.extras')} value={whole(m.extras)} />
      <Line label={`− ${t('dash.forecast_costs_guests')}`} value={whole(m.variableCosts)} />
      <Line label={`− ${t('dash.forecast_costs_month')}`} value={whole(m.fixedCosts)} />
      {m.seasonal ? (
        <Txt variant="small" color={colors.muted}>
          {t('dash.forecast_seasonal')}
        </Txt>
      ) : null}
    </Card>
  );

  return (
    <Screen>
      <Stack.Screen options={{ title: t('dash.forecast_title') }} />
      {!allowed ? (
        <Empty text={t('dash.owner_only')} />
      ) : (
        <>
          <Txt variant="small">{t('dash.forecast_explain')}</Txt>
          <Txt variant="small" color={colors.muted}>
            {f.basis ? t('dash.forecast_basis', { days: f.basis.days, occ: pct(f.basis.occupancyBps), rate: whole(f.basis.ratePerNight) }) : t('dash.forecast_no_history')}
          </Txt>
          {f.months.map(monthCard)}
          <Section title={t('dash.tips_title')}>
            {tips.length === 0 ? <Empty text={t('dash.tips_none')} /> : null}
            {tips.map((o, i) => (
              <Card key={`${o.kind}-${i}`} testID={`tip-${o.kind}`}>
                <Txt>
                  {tipIcon(o)} {tipText(o)}
                </Txt>
              </Card>
            ))}
          </Section>
        </>
      )}
    </Screen>
  );
}
