import { type MonthSummary, accountName, dashboard, defaultExtraName, monthOf, taxSetup, channelName } from '@homey/core';
import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { useApp, useCan, useQuery } from '@/lib/app';
import { Bar, Btn, Card, Divider, Empty, Info, Line, money, Row, Screen, Section, Stat, Txt } from '@/ui';
import { MonthPicker } from '@/ui/MonthPicker';
import { TaxBlock } from '@/ui/TaxBlock';
import { colors, icon, space } from '@/ui/theme';
import { NoAccess } from '@/ui/NoAccess';

const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 1)}%`;
/** Averages are shown in whole rupees; cents on an average are noise. */
const whole = (minor: number) => money(Math.round(minor / 100) * 100);
const qty = (milli: number) => (milli % 1000 === 0 ? String(milli / 1000) : (milli / 1000).toFixed(1));

/** Everything about one month: money still to come, costs, rooms filled, extras, platforms, break-even, cash. */
export default function MonthScreen() {
  const { t, lang } = useApp();
  const allowed = useCan('profit');
  const thisMonth = useQuery((ctx) => monthOf(ctx.today()));
  const [month, setMonth] = useState(thisMonth);
  const d = useQuery((ctx) => dashboard(ctx, month), [month]);
  const inputTax = useQuery((ctx) => taxSetup(ctx).inputTax);

  if (!allowed) {
    return <NoAccess title={t('dash.details_title')} text={t('dash.owner_only')} />;
  }

  const running = month === thisMonth;
  /** "▲ LKR 12,000 more than last month" — hidden when both months are empty. */
  const compare = (now: number, then: MonthSummary, pick: (m: MonthSummary) => number, key: 'vs_prev' | 'vs_year') => {
    const before = pick(then);
    // Nothing to compare with when that month has no activity at all (e.g. before the property started).
    if (then.earned === 0 && then.received === 0 && then.totalCosts === 0 && then.roomNights === 0) return null;
    if (now === 0 && before === 0) return null;
    const diff = now - before;
    const arrow = diff > 0 ? '▲' : diff < 0 ? '▼' : '＝';
    return (
      <Txt variant="small" color={diff > 0 ? colors.ok : diff < 0 ? colors.danger : colors.muted}>
        {t(`dash.${key}`, { arrow, amount: money(Math.abs(diff)) })}
      </Txt>
    );
  };

  /** Label plus the two comparison lines; nothing at all when there is nothing to compare with. */
  const compareBlock = (label: string, now: number, pick: (m: MonthSummary) => number) => {
    const lines = [compare(now, d.previous, pick, 'vs_prev'), compare(now, d.lastYear, pick, 'vs_year')];
    if (lines.every((l) => l === null)) return null;
    return (
      <>
        <Divider />
        <Txt variant="label">{label}</Txt>
        {lines[0]}
        {lines[1]}
      </>
    );
  };

  const outstandingTotal = d.outstandingGuests + d.outstandingPlatforms.reduce((s, p) => s + p.amount, 0);
  const costMax = Math.max(d.fixedCosts, d.variableCosts, d.otherCosts, 1);
  const channelMax = Math.max(...d.channels.map((c) => c.net), 1);
  const be = d.breakEven;
  const missing = be.nightsNeeded === null ? 0 : Math.max(0, be.nightsNeeded - be.nightsSold);
  const empty = d.earned === 0 && d.received === 0 && d.totalCosts === 0 && d.roomNights === 0;

  return (
    <Screen>
      <Stack.Screen options={{ title: t('dash.details_title') }} />
      <MonthPicker month={month} onChange={setMonth} />
      {running ? (
        <Txt variant="small" center>
          {t('dash.so_far', { date: d.asOf })}
        </Txt>
      ) : null}
      {empty ? <Txt variant="small" center>{t('dash.empty_month')}</Txt> : null}

      <Card testID="dash-money">
        <Row>
          <Stat testID="dash-earned" label={t('dash.earned')} value={money(d.earned)} sub={t('dash.earned_hint')} />
          <Stat testID="dash-received" label={t('dash.received')} value={money(d.received)} sub={t('dash.received_hint')} />
        </Row>
        {d.upcoming > 0 ? <Txt variant="small">{t('dash.upcoming', { amount: money(d.upcoming) })}</Txt> : null}
        {d.tips !== 0 ? <Line label={t('dash.tips')} value={money(d.tips)} /> : null}
        {compareBlock(t('dash.earned'), d.earned, (m) => m.earned)}
        {compareBlock(t('dash.received'), d.received, (m) => m.received)}
      </Card>

      <Section title={t('dash.outstanding')}>
        <Card testID="dash-outstanding">
          <Line label={t('dash.from_guests')} value={money(d.outstandingGuests)} tone={d.outstandingGuests > 0 ? 'danger' : undefined} />
          {d.outstandingPlatforms.map((p) => (
            <Line key={p.channelId} label={t('dash.from_platform', { name: channelName(p.name, lang) })} value={money(p.amount)} />
          ))}
          <Divider />
          <Line bold label={t('dash.still_to_come')} value={money(outstandingTotal)} />
          <Info text={t('dash.outstanding_hint')} />
          {d.advancesFromGuests > 0 ? <Line label={t('dash.advances')} value={money(d.advancesFromGuests)} /> : null}
          {d.unpaidBills > 0 ? (
            <>
              <Divider />
              <Line label={t('dash.unpaid_bills')} value={money(d.unpaidBills)} tone="danger" />
            </>
          ) : null}
        </Card>
      </Section>

      <Section title={t('dash.costs_and_profit')}>
        <Card testID="dash-costs">
          <Line label={t('dash.costs_fixed')} value={money(d.fixedCosts)} />
          <Bar value={d.fixedCosts} max={costMax} color={colors.warn} />
          <Info text={t('dash.costs_fixed_hint')} />
          <Line label={t('dash.costs_variable')} value={money(d.variableCosts)} />
          <Bar value={d.variableCosts} max={costMax} color={colors.primary} />
          <Info text={t('dash.costs_variable_hint')} />
          {d.otherCosts !== 0 ? <Line label={t('dash.costs_other')} value={money(d.otherCosts)} /> : null}
          <Divider />
          <Line bold label={t('dash.costs_total')} value={money(d.totalCosts)} />
          <Txt variant="small">{t('dash.paid_line', { amount: money(d.paid) })}</Txt>
        </Card>
        <Card>
          <Stat testID="dash-profit" label={t('dash.net_profit')} value={money(d.netProfit)} tone={d.netProfit > 0 ? 'ok' : d.netProfit < 0 ? 'danger' : undefined} sub={t('dash.net_profit_hint')} />
          {compare(d.netProfit, d.previous, (m) => m.netProfit, 'vs_prev')}
          {compare(d.netProfit, d.lastYear, (m) => m.netProfit, 'vs_year')}
        </Card>
      </Section>

      <TaxBlock tax={d.tax} inputTax={inputTax} />

      <Section title={t('dash.rooms')}>
        <Card testID="dash-rooms">
          <Row>
            <Stat testID="dash-occupancy" label={t('dash.occupancy')} value={pct(d.occupancyBps)} sub={t('dash.nights_of', { sold: d.roomNights, available: d.availableNights })} />
            <Stat label={t('dash.adr')} value={whole(d.adr)} sub={t('dash.adr_hint')} />
          </Row>
          <Stat label={t('dash.revpar')} value={whole(d.revpar)} sub={t('dash.revpar_hint')} />
          {d.previous.availableNights > 0 ? <Txt variant="small">{t('dash.occupancy_prev', { percent: pct(d.previous.occupancyBps) })}</Txt> : null}
        </Card>
      </Section>

      <Section title={t('dash.break_even')}>
        <Card testID="dash-breakeven">
          {be.nightsNeeded === null ? (
            <>
              <Txt>{t('dash.be_unknown')}</Txt>
              {be.fixedCosts > 0 ? <Line label={t('dash.costs_fixed')} value={money(be.fixedCosts)} /> : null}
            </>
          ) : be.fixedCosts === 0 ? (
            <Txt>{t('dash.be_no_fixed')}</Txt>
          ) : (
            <>
              <Row>
                <Stat label={t('dash.be_needed')} value={String(be.nightsNeeded)} />
                <Stat label={t('dash.be_sold')} value={String(be.nightsSold)} tone={missing === 0 ? 'ok' : 'warn'} />
              </Row>
              <Bar value={be.nightsSold} max={Math.max(be.nightsNeeded, 1)} color={missing === 0 ? colors.ok : colors.warn} />
              <Txt bold color={missing === 0 ? colors.ok : colors.warn}>
                {missing === 0 ? t('dash.be_reached') : t('dash.be_missing', { n: missing })}
              </Txt>
              <Info text={t('dash.be_explain', { fixed: money(be.fixedCosts), perNight: whole(be.contributionPerNight) })} />
            </>
          )}
        </Card>
      </Section>

      <Section title={t('dash.extras')}>
        <Card testID="dash-extras">
          {d.extras.length === 0 ? <Txt color={colors.muted}>{t('dash.no_extras')}</Txt> : null}
          {d.extras.map((e, i) => (
            <View key={e.extraItemId} style={{ gap: 2 }}>
              {i > 0 ? <Divider /> : null}
              <Line bold label={`${icon(e.icon)} ${defaultExtraName(e.key, e.name, lang) ?? e.name} × ${qty(e.qtyMilli)}`} value={money(e.revenue)} />
              <Line label={e.estimatedCost > 0 ? t('dash.margin_estimated') : t('dash.margin')} value={money(e.margin)} tone={e.margin < 0 ? 'danger' : 'ok'} />
            </View>
          ))}
          {d.extras.some((e) => e.estimatedCost > 0) ? <Txt variant="small">{t('dash.estimated_note')}</Txt> : null}
        </Card>
      </Section>

      <Section title={t('dash.channels')}>
        <Card testID="dash-channels">
          {d.channels.length === 0 ? <Txt color={colors.muted}>{t('dash.no_channels')}</Txt> : null}
          {d.channels.map((c, i) => (
            <View key={c.channelId} style={{ gap: 4 }}>
              {i > 0 ? <Divider /> : null}
              <Line bold label={`${channelName(c.name, lang)} · ${t('common.nights_count', { n: c.nights })}`} value={money(c.net)} />
              <Bar value={c.net} max={channelMax} />
              <Txt variant="small">{c.commission !== 0 ? t('dash.channel_detail', { revenue: money(c.revenue), commission: money(c.commission) }) : t('dash.channel_no_commission')}</Txt>
            </View>
          ))}
        </Card>
      </Section>

      <Section title={t('dash.cash_on_hand')}>
        <Card testID="dash-cash">
          {d.cash.map((c) => (
            <Line key={c.accountId} label={accountName(c, lang)} value={money(c.amount, c.currency)} />
          ))}
          {d.heldForOthers !== 0 ? (
            <>
              <Divider />
              <Line label={t('dash.held_for_others')} value={money(d.heldForOthers)} />
              <Info text={t('dash.held_hint')} />
            </>
          ) : null}
        </Card>
      </Section>

      <View style={{ gap: space.sm }}>
        <Btn testID="open-profit" kind="secondary" label={t('dash.per_stay')} onPress={() => router.push({ pathname: '/profit', params: { month } })} />
      </View>
    </Screen>
  );
}
