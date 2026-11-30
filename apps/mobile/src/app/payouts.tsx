import { BASE_CURRENCY, channelName, commissionOwed, listChannels, payCommission, platformOpenItems, recordPayout } from '@homey/core';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { useAction, useApp, useCan, useCtx, useQuery } from '@/lib/app';
import { amountOf, Btn, Card, Chips, DateField, Divider, Empty, Info, Line, money, MoneyField, Row, Screen, Section, Txt } from '@/ui';
import { notify } from '@/ui/dialogs';
import { moneyRule } from '@/ui/numbers';
import { useNumberCheck } from '@/ui/useNumbers';

const PAID = (currency?: string) => ({ ...moneyRule(currency, 'positive'), required: true });
import { colors, space } from '@/ui/theme';
import { NoAccess } from '@/ui/NoAccess';

export default function PayoutsScreen() {
  const { t, lang } = useApp();
  const ctx = useCtx();
  const run = useAction();
  const check = useNumberCheck();
  const isOwner = useCan('cash');
  const channels = useQuery((c) => listChannels(c).filter((ch) => ch.kind === 'ota'));
  const [channelId, setChannelId] = useState<string | null>(null);
  const current = channelId ?? channels[0]?.id ?? null;
  const items = useQuery((c) => (current ? platformOpenItems(c, current).filter((i) => i.open > 0) : []), [current]);
  const commission = useQuery((c) => (current ? commissionOwed(c, current) : []), [current]);

  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [received, setReceived] = useState('');
  const [fee, setFee] = useState('');
  const [date, setDate] = useState(ctx.today());
  const [invoice, setInvoice] = useState<Record<string, string>>({});
  const [paid, setPaid] = useState<Record<string, string>>({});

  if (!isOwner) return <NoAccess title={t('money.payouts_title')} text={t('money.owner_only')} />;
  if (channels.length === 0) return <Screen><Empty text={t('money.no_platforms')} /></Screen>;

  const keyOf = (i: { bookingId: string; currency: string }) => `${i.bookingId}|${i.currency}`;
  const selected = items.filter((i) => !excluded.has(keyOf(i)));
  const totals = new Map<string, number>();
  for (const i of selected) totals.set(i.currency, (totals.get(i.currency) ?? 0) + i.open);

  const toggle = (key: string) => {
    const next = new Set(excluded);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setExcluded(next);
  };

  const savePayout = () => {
    if (!current) return;
    if (selected.length === 0) return void notify(t('errors.nothing_selected'));
    if (!check([received, PAID()], [fee, moneyRule()])) return;
    const receivedMinor = amountOf(received, BASE_CURRENCY);
    if (!receivedMinor || receivedMinor <= 0) return void notify(t('errors.invalid_amount'));
    const feeMinor = amountOf(fee || '0', BASE_CURRENCY) ?? 0;
    const ok = run(() => recordPayout(ctx, { channelId: current, date, receivedMinor, feeMinor, items: selected.map((i) => ({ bookingId: i.bookingId, currency: i.currency })) }));
    if (ok) {
      setReceived('');
      setFee('');
      setExcluded(new Set());
      void notify(t('money.payout_saved'));
    }
  };

  const saveCommission = (currency: string, owedMinor: number) => {
    if (!current) return;
    if (!check([invoice[currency] ?? String(owedMinor / 100), PAID(currency)], [paid[currency], PAID()])) return;
    const amountMinor = amountOf(invoice[currency] ?? String(owedMinor / 100), currency);
    const paidMinor = amountOf(paid[currency] ?? '', BASE_CURRENCY);
    if (!amountMinor || amountMinor <= 0 || !paidMinor || paidMinor <= 0) return void notify(t('errors.invalid_amount'));
    const ok = run(() => payCommission(ctx, { channelId: current, currency, amountMinor, paidMinor, date }));
    if (ok) {
      setInvoice({});
      setPaid({});
      void notify(t('money.done'));
    }
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('money.payouts_title') }} />
      <Chips
        testID="payout-channel"
        value={current}
        onChange={(v) => {
          setChannelId(v);
          setExcluded(new Set());
        }}
        options={channels.map((c) => ({ value: c.id, label: channelName(c.name, lang) }))}
      />

      <Section title={t('money.open_bookings')}>
        {items.length === 0 ? (
          <Empty text={t('money.no_open')} />
        ) : (
          <Card>
            {items.map((i, idx) => {
              const key = keyOf(i);
              const on = !excluded.has(key);
              return (
                <View key={key}>
                  {idx > 0 ? <Divider /> : null}
                  <Pressable testID={`payout-item-${idx}`} onPress={() => toggle(key)} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, minHeight: 48 }}>
                    <View style={{ width: 26, height: 26, borderRadius: 6, borderWidth: 2, borderColor: colors.primary, backgroundColor: on ? colors.primary : colors.card, alignItems: 'center', justifyContent: 'center' }}>
                      {on ? <Txt color={colors.white} bold variant="small">✓</Txt> : null}
                    </View>
                    <View style={{ flex: 1 }}>
                      <Txt bold>{i.guestName}</Txt>
                      <Txt variant="small">
                        {[`${i.checkIn} → ${i.checkOut}`, i.bookingRef, i.expectedPayoutDate ? t('money.expected_on', { date: i.expectedPayoutDate }) : null].filter(Boolean).join(' · ')}
                      </Txt>
                    </View>
                    <Txt bold style={{ textAlign: 'right' }}>
                      {money(i.open, i.currency)}
                    </Txt>
                  </Pressable>
                </View>
              );
            })}
            <Divider />
            {[...totals.entries()].map(([currency, amount]) => (
              <Line key={currency} label={t('money.selected_total')} value={money(amount, currency)} bold />
            ))}
          </Card>
        )}
      </Section>

      {items.length > 0 ? (
        <>
          <MoneyField testID="payout-received" label={t('money.received_lkr')} number={PAID()} value={received} onChangeText={setReceived} placeholder="0" />
          <MoneyField testID="payout-fee" label={`${t('money.fee_lkr')} (${t('common.optional')})`} value={fee} onChangeText={setFee} placeholder="0" />
          <Row>
            <DateField testID="payout-date" label={t('common.date')} value={date} onChange={setDate} />
          </Row>
          <Btn testID="payout-save" label={t('money.record_payout')} onPress={savePayout} />
        </>
      ) : null}

      <Section title={t('money.commission_title')}>
        <Info text={t('money.commission_hint')} />
        {commission.length === 0 ? <Txt variant="small">{t('money.no_commission')}</Txt> : null}
        {commission.map((c) => (
          <Card key={c.currency}>
            <Line label={t('money.commission_owed', { channel: channels.find((ch) => ch.id === current)?.name ?? '' })} value={money(c.amount, c.currency)} bold />
            <MoneyField testID={`commission-amount-${c.currency}`} label={t('money.commission_amount')} currency={c.currency} number={PAID(c.currency)} value={invoice[c.currency] ?? String(c.amount / 100)} onChangeText={(v) => setInvoice({ ...invoice, [c.currency]: v })} />
            <MoneyField testID={`commission-paid-${c.currency}`} label={t('money.commission_paid')} number={PAID()} value={paid[c.currency] ?? (c.currency === BASE_CURRENCY ? String(c.amount / 100) : '')} onChangeText={(v) => setPaid({ ...paid, [c.currency]: v })} placeholder="0" />
            <Btn testID={`commission-pay-${c.currency}`} kind="secondary" label={t('money.pay_commission')} onPress={() => saveCommission(c.currency, c.amount)} />
          </Card>
        ))}
      </Section>
    </Screen>
  );
}
