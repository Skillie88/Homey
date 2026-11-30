import { type ProfitDimension, type ProfitRow, addMonths, defaultExtraName, minDate, monthEnd, monthOf, monthStart, periodSummary, profitBy, taxSetup, taxSummary } from '@homey/core';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { useApp, useCan, useQuery } from '@/lib/app';
import { Btn, Card, Chips, DateField, Divider, Empty, Row, Screen, Section, Txt, money } from '@/ui';
import { TaxBlock } from '@/ui/TaxBlock';
import { colors, space } from '@/ui/theme';

type Preset = 'month' | 'prev' | '3m' | 'year' | 'custom';
const TOP = 5;
/** Whole rupees: cents on a total are noise. */
const whole = (minor: number) => money(Math.round(minor / 100) * 100);

/**
 * The dashboard in one screen: a period, three figures, and "profit per …" one way at a time.
 * Everything else about a month sits one tap away.
 */
export default function DashboardScreen() {
  const { t, lang } = useApp();
  const allowed = useCan('profit');
  const today = useQuery((ctx) => ctx.today());
  const [preset, setPreset] = useState<Preset>('month');
  const [custom, setCustom] = useState({ from: monthStart(monthOf(today)), to: today });
  const [by, setBy] = useState<ProfitDimension>('guest');
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const month = monthOf(today);
  const range =
    preset === 'month'
      ? { from: monthStart(month), to: today }
      : preset === 'prev'
        ? { from: monthStart(addMonths(month, -1)), to: monthEnd(addMonths(month, -1)) }
        : preset === '3m'
          ? { from: monthStart(addMonths(month, -2)), to: today }
          : preset === 'year'
            ? { from: `${today.slice(0, 4)}-01-01`, to: today }
            : custom;
  const sum = useQuery((ctx) => periodSummary(ctx, range.from, range.to), [range.from, range.to]);
  const report = useQuery((ctx) => profitBy(ctx, range.from, range.to, by), [range.from, range.to, by]);
  // Same days as the three figures above: never beyond today.
  const tax = useQuery((ctx) => taxSummary(ctx, range.from, minDate(range.to, ctx.today())), [range.from, range.to]);
  const inputTax = useQuery((ctx) => taxSetup(ctx).inputTax);

  if (!allowed) {
    return (
      <Screen>
        <Empty text={t('dash.owner_only')} />
      </Screen>
    );
  }

  const label = (r: ProfitRow) => (by === 'month' ? `${t(`dash.month_${Number(r.label.slice(5))}`)} ${r.label.slice(0, 4)}` : by === 'extra' ? (defaultExtraName(r.key ?? null, r.label, lang) ?? r.label) : r.label);
  const count = (r: ProfitRow) => (by === 'extra' ? t('dash.n_sold', { n: r.count }) : t('common.nights_count', { n: r.count }));
  const rows = all ? report.rows : report.rows.slice(0, TOP);
  const figure = (testID: string, title: string, value: number, tone?: string) => (
    <View style={{ flex: 1, minWidth: 130 }} testID={testID}>
      <Txt variant="label">{title}</Txt>
      <Txt variant="h2" color={tone}>
        {whole(value)}
      </Txt>
    </View>
  );

  return (
    <Screen>
      <Chips<Preset>
        oneLine
        testID="dash-range"
        value={preset}
        onChange={(v) => {
          setPreset(v);
          setAll(false);
        }}
        options={[
          { value: 'month', label: t('dash.range_month') },
          { value: 'prev', label: t('dash.range_prev') },
          { value: '3m', label: t('dash.range_3m') },
          { value: 'year', label: t('dash.range_year') },
          { value: 'custom', label: t('dash.range_custom') },
        ]}
      />
      {preset === 'custom' ? (
        <Row>
          <View style={{ flex: 1, minWidth: 150 }}>
            <DateField testID="dash-from" label={t('dash.from')} value={custom.from} onChange={(v) => setCustom({ ...custom, from: v })} />
          </View>
          <View style={{ flex: 1, minWidth: 150 }}>
            <DateField testID="dash-to" label={t('dash.to')} value={custom.to} onChange={(v) => setCustom({ ...custom, to: v })} />
          </View>
        </Row>
      ) : null}

      <Card testID="dash-money">
        <Row>
          {figure('dash-earned', t('dash.earned'), sum.earned)}
          {figure('dash-received', t('dash.received'), sum.received)}
          {figure('dash-profit', t('dash.net_profit'), sum.profit, sum.profit > 0 ? colors.ok : sum.profit < 0 ? colors.danger : undefined)}
        </Row>
      </Card>

      <TaxBlock tax={tax} inputTax={inputTax} />

      <Section title={t('dash.profit_per')} info={t('dash.profit_per_hint')}>
        <Chips<ProfitDimension>
          testID="dash-by"
          value={by}
          onChange={(v) => {
            setBy(v);
            setAll(false);
            setOpen(null);
          }}
          options={[
            { value: 'guest', label: t('dash.by_guest') },
            { value: 'extra', label: t('dash.by_extra') },
            { value: 'room', label: t('dash.by_room') },
            { value: 'month', label: t('dash.by_month') },
          ]}
        />
        {report.rows.length === 0 ? (
          <Empty text={t('dash.none_period')} />
        ) : (
          <Card testID="dash-profit-rows">
            {rows.map((r, i) => (
              <View key={r.id}>
                {i > 0 ? <Divider /> : null}
                {/* Tap a row to see what it earned and what it cost. */}
                <Pressable testID={`profit-row-${i}`} onPress={() => setOpen(open === r.id ? null : r.id)} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44 }}>
                  <View style={{ flex: 1 }}>
                    <Txt bold numberOfLines={1}>
                      {label(r)}
                    </Txt>
                    <Txt variant="small">{count(r)}</Txt>
                  </View>
                  <Txt bold color={r.profit < 0 ? colors.danger : colors.ok}>
                    {whole(r.profit)}
                  </Txt>
                </Pressable>
                {open === r.id ? (
                  <Txt variant="small">
                    {t('dash.earned')} {whole(r.revenue)} · {t('dash.row_costs')} {whole(r.costs)}
                  </Txt>
                ) : null}
              </View>
            ))}
            <Txt variant="small" testID="dash-profit-estimated">
              {t('dash.row_estimated')}
            </Txt>
            {report.rows.length > TOP ? <Btn testID="dash-show-all" small kind="ghost" label={all ? t('dash.show_less') : t('dash.show_all', { n: report.rows.length })} onPress={() => setAll(!all)} /> : null}
          </Card>
        )}
      </Section>

      <Row>
        <Btn testID="open-month" small kind="secondary" label={t('dash.details_title')} onPress={() => router.push('/month')} style={{ flex: 1, minWidth: 96 }} />
        <Btn testID="open-forecast" small kind="secondary" label={t('dash.forecast_title')} onPress={() => router.push('/forecast')} style={{ flex: 1, minWidth: 96 }} />
        <Btn testID="open-accountant" small kind="ghost" label={t('dash.accountant_view')} onPress={() => router.push('/accountant')} style={{ flex: 1, minWidth: 96 }} />
      </Row>
    </Screen>
  );
}
