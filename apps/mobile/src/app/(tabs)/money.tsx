import { BASE_CURRENCY, accountName, acct, buckets, commissionOwed, driverBalances, listChannels, moneyBalances, platformOpenItems, taxesOwed, type Ctx, channelName } from '@homey/core';
import { router } from 'expo-router';
import { View } from 'react-native';

import { useApp, useCan, useQuery } from '@/lib/app';
import { Btn, Card, Divider, Empty, Line, Row, Screen, Section, Txt, money } from '@/ui';
import { NoAccess } from '@/ui/NoAccess';

/** What we owe on a liability account in LKR (positive = we owe, negative = they owe us). */
function owed(ctx: Ctx, key: string): number {
  const sum = buckets(ctx, { account: acct(ctx, key) }).reduce((s, b) => s + b.base, 0);
  return sum === 0 ? 0 : -sum;
}

export default function MoneyScreen() {
  const { t, lang } = useApp();
  const isOwner = useCan('cash');
  const canCosts = useCan('expenses');

  const data = useQuery((ctx) => {
    const channels = listChannels(ctx).filter((c) => c.kind === 'ota');
    return {
      balances: moneyBalances(ctx),
      bills: owed(ctx, 'supplier_payable'),
      tips: owed(ctx, 'tips_payable'),
      service: owed(ctx, 'service_charge_payable'),
      // Fares held for drivers and commission drivers owe us are both shown, never netted.
      drivers: driverBalances(ctx),
      // Tax charged and not yet paid, less tax on purchases still to take off.
      taxes: taxesOwed(ctx),
      platforms: channels
        .map((c) => {
          const items = platformOpenItems(ctx, c.id);
          const perCurrency = new Map<string, number>();
          for (const i of items) perCurrency.set(i.currency, (perCurrency.get(i.currency) ?? 0) + i.open);
          return { id: c.id, name: c.name, count: new Set(items.map((i) => i.bookingId)).size, totals: [...perCurrency.entries()] };
        })
        .filter((p) => p.totals.length > 0),
      commissions: channels.map((c) => ({ id: c.id, name: c.name, owed: commissionOwed(ctx, c.id) })).filter((c) => c.owed.length > 0),
    };
  });

  if (!canCosts) return <NoAccess title={t('common.tab_money')} text={t('money.not_allowed')} />;

  const dues: Array<[string, number]> = [
    [t('money.unpaid_bills'), data.bills],
    [t('money.tips_held'), data.tips],
    [t('money.service_held'), data.service],
    [t('money.drivers_owed'), data.drivers.weOwe],
    [t('money.drivers_owe_us'), data.drivers.owedToUs],
    [data.taxes < 0 ? t('money.taxes_back') : t('money.taxes_held'), Math.abs(data.taxes)],
  ];
  const visibleDues = dues.filter(([, v]) => v !== 0);

  return (
    <Screen>
      <Section title={t('money.have')}>
        <Card testID="money-balances">
          {data.balances.map((b, i) => (
            <View key={b.accountId}>
              {i > 0 ? <Divider /> : null}
              <Line label={accountName({ key: b.key, name: b.name }, lang)} value={money(b.amount, b.currency)} bold />
              {b.currency !== BASE_CURRENCY && b.amount !== 0 ? <Txt variant="small">{t('money.worth', { amount: money(b.base) })}</Txt> : null}
            </View>
          ))}
        </Card>
      </Section>

      <Section title={t('money.do')}>
        <Row>
          <Btn testID="go-add-cost" label={`+ ${t('money.add_cost')}`} onPress={() => router.push('/expense/new')} style={{ flexGrow: 1, flexBasis: '45%' }} />
          <Btn testID="go-costs" kind="secondary" label={t('money.costs')} onPress={() => router.push('/expenses')} style={{ flexGrow: 1, flexBasis: '45%' }} />
          {isOwner ? <Btn testID="go-cash" kind="secondary" label={t('money.cash_actions')} onPress={() => router.push('/cash')} style={{ flexGrow: 1, flexBasis: '45%' }} /> : null}
          {isOwner ? <Btn testID="go-payouts" kind="secondary" label={t('money.payouts')} onPress={() => router.push('/payouts')} style={{ flexGrow: 1, flexBasis: '45%' }} /> : null}
          <Btn testID="go-rates" kind="secondary" label={t('money.rates')} onPress={() => router.push('/rates')} style={{ flexGrow: 1, flexBasis: '45%' }} />
          <Btn testID="go-stock" kind="secondary" label={t('money.stock')} onPress={() => router.push('/inventory')} style={{ flexGrow: 1, flexBasis: '45%' }} />
        </Row>
      </Section>

      <Section title={t('money.to_pay')}>
        <Card testID="money-dues">
          {visibleDues.length === 0 && data.commissions.length === 0 ? <Txt variant="small">{t('money.nothing_owed')}</Txt> : null}
          {visibleDues.map(([label, value]) => (
            <Line key={label} label={label} value={money(value)} />
          ))}
          {data.commissions.map((c) =>
            c.owed.map((o) => <Line key={`${c.id}-${o.currency}`} label={t('money.commission_owed', { channel: channelName(c.name, lang) })} value={money(o.amount, o.currency)} />),
          )}
        </Card>
      </Section>

      <Section title={t('money.coming')}>
        <Card testID="money-platforms" onPress={isOwner && data.platforms.length > 0 ? () => router.push('/payouts') : undefined}>
          {data.platforms.length === 0 ? <Txt variant="small">{t('money.coming_none')}</Txt> : null}
          {data.platforms.map((p) => (
            <View key={p.id}>
              {p.totals.map(([currency, amount]) => (
                <Line key={currency} label={p.name} value={money(amount, currency)} bold />
              ))}
              <Txt variant="small">{t('money.bookings_count', { n: p.count })}</Txt>
            </View>
          ))}
        </Card>
      </Section>
    </Screen>
  );
}
