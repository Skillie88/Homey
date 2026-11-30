import { bookingProfit, monthOf, channelName } from '@homey/core';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { useCan, useQuery, useApp } from '@/lib/app';
import { Card, Divider, Empty, Info, Line, money, Screen, Txt } from '@/ui';
import { MonthPicker } from '@/ui/MonthPicker';
import { colors } from '@/ui/theme';

export default function ProfitScreen() {
  const { t, lang } = useApp();
  const allowed = useCan('profit');
  const params = useLocalSearchParams<{ month?: string }>();
  const thisMonth = useQuery((ctx) => monthOf(ctx.today()));
  const [month, setMonth] = useState(typeof params.month === 'string' && /^\d{4}-\d{2}$/.test(params.month) ? params.month : thisMonth);
  const rows = useQuery((ctx) => bookingProfit(ctx, month), [month]);
  const total = rows.reduce((s, r) => s + r.profit, 0);
  /** The fixed-cost share and electricity and water are allocations; whole rupees are precise enough. */
  const whole = (minor: number) => money(Math.round(minor / 100) * 100);

  return (
    <Screen>
      <Stack.Screen options={{ title: t('dash.profit_per_guest') }} />
      {!allowed ? (
        <Empty text={t('dash.owner_only')} />
      ) : (
        <>
          <MonthPicker month={month} onChange={setMonth} />
          <Info text={t('dash.profit_explain')} />
          {rows.length === 0 ? <Empty text={t('dash.profit_none')} /> : null}
          {rows.map((r) => (
            <Card key={r.bookingId} testID={`profit-${r.guestName}`} onPress={() => router.push(`/booking/${r.bookingId}`)}>
              <Txt bold>{r.guestName}</Txt>
              <Txt variant="small">
                {r.roomName} · {channelName(r.channelName, lang)} · {t('common.nights_count', { n: r.nights })} · {r.checkIn} → {r.checkOut}
              </Txt>
              <Line label={t('dash.p_revenue')} value={money(r.revenue)} />
              {r.commission !== 0 ? <Line label={`− ${t('dash.p_commission')}`} value={money(r.commission)} /> : null}
              {r.extrasCost !== 0 ? <Line label={`− ${t('dash.p_extras_cost')}`} value={money(r.extrasCost)} /> : null}
              {r.utilities !== 0 ? <Line label={`− ${t('dash.p_utilities')}`} value={whole(r.utilities)} /> : null}
              <Divider />
              <Line bold label={`= ${t('dash.p_contribution')}`} value={r.utilities !== 0 ? whole(r.contribution) : money(r.contribution)} />
              <Line label={`− ${t('dash.p_fixed_share')}`} value={whole(r.fixedShare)} />
              <Divider />
              <Line bold label={`= ${t('dash.p_profit')}`} value={whole(r.profit)} tone={r.profit < 0 ? 'danger' : 'ok'} />
            </Card>
          ))}
          {rows.length > 0 ? (
            <Card>
              <Line bold label={t('dash.p_total')} value={whole(total)} tone={total < 0 ? 'danger' : 'ok'} />
              <Info text={t('dash.p_total_hint')} />
            </Card>
          ) : null}
        </>
      )}
    </Screen>
  );
}
