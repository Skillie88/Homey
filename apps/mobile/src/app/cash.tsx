import {
  BASE_CURRENCY,
  type Ctx,
  type MoneyBalance,
  type PayMethod,
  accountName,
  acct,
  buckets,
  collectPartnerCommission,
  countCash,
  getRate,
  moneyBalances,
  ownerContribution,
  ownerDrawing,
  payOutServiceCharge,
  payOutTips,
  payPartner,
  payTaxes,
  rateFromDecimal,
  rateToDecimal,
  settleCard,
  taxesOwed,
  transferMoney,
} from '@homey/core';
import { Stack } from 'expo-router';
import { useState } from 'react';

import { useAction, useApp, useCan, useCtx, useQuery } from '@/lib/app';
import { Btn, Card, Chips, DateField, Empty, Field, Line, MoneyField, Row, Screen, Section, Txt, amountOf, money } from '@/ui';
import { notify } from '@/ui/dialogs';

type Action = 'transfer' | 'drawing' | 'contribution' | 'count' | 'card' | 'tips' | 'service' | 'driver' | 'driver_in' | 'taxes';
const ACTIONS: Action[] = ['transfer', 'drawing', 'contribution', 'count', 'card', 'tips', 'service', 'driver', 'driver_in', 'taxes'];
const LIABILITY: Partial<Record<Action, string>> = { tips: 'tips_payable', service: 'service_charge_payable', driver: 'partner_payable', driver_in: 'partner_payable', taxes: 'taxes_payable' };

function owed(ctx: Ctx, key: string): number {
  const sum = buckets(ctx, { account: acct(ctx, key) }).reduce((s, b) => s + b.base, 0);
  return sum === 0 ? 0 : -sum;
}

export default function CashScreen() {
  const { t, lang } = useApp();
  const ctx = useCtx();
  const run = useAction();
  const isOwner = useCan('cash');
  const balances = useQuery((c) => moneyBalances(c));
  const dues = useQuery((c) => ({
    tips: owed(c, 'tips_payable'),
    service: owed(c, 'service_charge_payable'),
    driver: owed(c, 'partner_payable'),
    driver_in: -owed(c, 'partner_payable'),
    taxes: taxesOwed(c),
  }));

  const [action, setAction] = useState<Action | null>(null);
  const [amount, setAmount] = useState('');
  const [received, setReceived] = useState('');
  const [fee, setFee] = useState('');
  const [fromId, setFromId] = useState<string | null>(null);
  const [toId, setToId] = useState<string | null>(null);
  const [currency, setCurrency] = useState<string>(BASE_CURRENCY);
  const [method, setMethod] = useState<PayMethod>('cash');
  const [rate, setRate] = useState('');
  const [memo, setMemo] = useState('');
  const [date, setDate] = useState(ctx.today());

  if (!isOwner) return <Screen><Empty text={t('money.owner_only')} /></Screen>;

  const name = (b: MoneyBalance) => accountName({ key: b.key, name: b.name }, lang);
  const byId = (id: string | null) => balances.find((b) => b.accountId === id) ?? null;
  const from = byId(fromId);
  const to = byId(toId);
  const drawers = balances.filter((b) => b.key.startsWith('cash_'));
  const accountChoices = (list: MoneyBalance[]) => list.map((b) => ({ value: b.accountId, label: `${name(b)} · ${money(b.amount, b.currency)}` }));
  const foreign = currency !== BASE_CURRENCY;

  const choose = (a: Action) => {
    setAction(a);
    setAmount('');
    setReceived('');
    setFee('');
    setMemo('');
    setCurrency(BASE_CURRENCY);
    setMethod(a === 'taxes' ? 'bank' : 'cash');
    setRate('');
    setDate(ctx.today());
    setFromId(a === 'count' || a === 'transfer' ? (drawers[0]?.accountId ?? null) : null);
    setToId(a === 'transfer' ? (balances.find((b) => b.key === 'bank')?.accountId ?? null) : null);
    if (a === 'tips' || a === 'service' || a === 'driver' || a === 'driver_in' || a === 'taxes') {
      const due = dues[a];
      setAmount(due > 0 ? String(due / 100) : '');
    }
    if (a === 'card') {
      const waiting = balances.find((b) => b.key === 'card_clearing')?.amount ?? 0;
      setAmount(waiting > 0 ? String(waiting / 100) : '');
    }
  };

  const pickCurrency = (c: string) => {
    setCurrency(c);
    if (c !== BASE_CURRENCY) {
      setMethod('cash');
      const known = getRate(ctx, c);
      setRate(known ? String(rateToDecimal(known)) : '');
    }
  };

  const finish = (message = t('money.done')) => {
    setAction(null);
    void notify(message);
  };

  const save = () => {
    if (!action) return;
    if (action === 'transfer') {
      if (!from || !to) return void notify(t('errors.not_money_account'));
      const amountMinor = amountOf(amount, from.currency);
      const receivedMinor = from.currency === to.currency ? undefined : (amountOf(received, to.currency) ?? 0);
      if (!amountMinor || amountMinor <= 0 || (receivedMinor !== undefined && receivedMinor <= 0)) return void notify(t('errors.invalid_amount'));
      if (run(() => transferMoney(ctx, { fromAccountId: from.accountId, toAccountId: to.accountId, amountMinor, receivedMinor, date, memo: memo.trim() || undefined }))) finish();
      return;
    }
    if (action === 'count') {
      if (!from) return void notify(t('errors.not_money_account'));
      const countedMinor = amountOf(amount || '0', from.currency);
      if (countedMinor === null || countedMinor < 0) return void notify(t('errors.invalid_amount'));
      const result = run(() => countCash(ctx, { accountId: from.accountId, countedMinor, date }));
      if (!result) return;
      const diff = money(Math.abs(result.diffMinor), from.currency);
      finish(result.diffMinor === 0 ? t('money.count_ok') : result.diffMinor < 0 ? t('money.count_short', { amount: diff }) : t('money.count_over', { amount: diff }));
      return;
    }
    const amountMinor = amountOf(amount, action === 'drawing' || action === 'contribution' ? currency : BASE_CURRENCY);
    if (!amountMinor || amountMinor <= 0) return void notify(t('errors.invalid_amount'));
    if (action === 'card') {
      const feeMinor = amountOf(fee || '0', BASE_CURRENCY) ?? 0;
      if (run(() => settleCard(ctx, { grossMinor: amountMinor, feeMinor, date }))) finish();
      return;
    }
    if (action === 'drawing' || action === 'contribution') {
      if (foreign && !(Number(rate) > 0)) return void notify(t('errors.missing_rate', { currency }));
      const input = { amountMinor, currency, method, rateE6: foreign ? rateFromDecimal(rate) : undefined, date, memo: memo.trim() || undefined };
      if (run(() => (action === 'drawing' ? ownerDrawing(ctx, input) : ownerContribution(ctx, input)))) finish();
      return;
    }
    const payout = { amountMinor, method, date, memo: memo.trim() || undefined };
    const done = run(() => {
      if (action === 'tips') return payOutTips(ctx, payout);
      if (action === 'service') return payOutServiceCharge(ctx, payout);
      if (action === 'driver') return payPartner(ctx, payout);
      if (action === 'taxes') return payTaxes(ctx, payout);
      return collectPartnerCommission(ctx, { amountMinor, method, date });
    });
    if (done) finish();
  };

  const methodChips = (
    <Chips<PayMethod>
      testID="cash-method"
      label={t('common.method')}
      value={method}
      onChange={setMethod}
      options={[
        { value: 'cash', label: t('methods.cash') },
        ...(foreign ? [] : [{ value: 'bank' as PayMethod, label: t('methods.bank') }]),
      ]}
    />
  );

  return (
    <Screen footer={action ? <Btn testID="cash-save" label={t('money.do_it')} onPress={save} /> : undefined}>
      <Stack.Screen options={{ title: t('money.cash_title') }} />
      {!action ? (
        <Section title={t('money.choose_action')}>
          {ACTIONS.map((a) => (
            <Btn key={a} testID={`act-${a}`} kind="secondary" label={t(`money.act_${a}`)} onPress={() => choose(a)} />
          ))}
        </Section>
      ) : (
        <>
          <Row style={{ alignItems: 'center' }}>
            <Txt variant="h2" style={{ flex: 1 }}>
              {t(`money.act_${action}`)}
            </Txt>
            <Btn small kind="ghost" label={t('common.back')} onPress={() => setAction(null)} />
          </Row>

          {action === 'transfer' ? (
            <>
              <Chips testID="cash-from" label={t('money.from')} value={fromId} onChange={setFromId} options={accountChoices(balances)} />
              <Chips testID="cash-to" label={t('money.to')} value={toId} onChange={setToId} options={accountChoices(balances.filter((b) => b.accountId !== fromId))} />
              <MoneyField testID="cash-amount" label={t('money.amount_out')} currency={from?.currency ?? BASE_CURRENCY} value={amount} onChangeText={setAmount} placeholder="0" />
              {from && to && from.currency !== to.currency ? (
                <MoneyField testID="cash-received" label={t('money.amount_in')} hint={t('money.exchange_hint')} currency={to.currency} value={received} onChangeText={setReceived} placeholder="0" />
              ) : null}
            </>
          ) : null}

          {action === 'count' ? (
            <>
              <Chips testID="cash-drawer" label={t('money.which_drawer')} value={fromId} onChange={setFromId} options={drawers.map((b) => ({ value: b.accountId, label: name(b) }))} />
              {from ? (
                <Card>
                  <Line label={t('money.expected')} value={money(from.amount, from.currency)} bold />
                </Card>
              ) : null}
              <MoneyField testID="cash-amount" label={t('money.counted')} currency={from?.currency ?? BASE_CURRENCY} value={amount} onChangeText={setAmount} placeholder="0" />
            </>
          ) : null}

          {action === 'card' ? (
            <>
              <Txt variant="small">{t('money.card_waiting', { amount: money(balances.find((b) => b.key === 'card_clearing')?.amount ?? 0) })}</Txt>
              <MoneyField testID="cash-amount" label={t('money.card_gross')} value={amount} onChangeText={setAmount} placeholder="0" />
              <MoneyField testID="cash-fee" label={`${t('money.card_fee')} (${t('common.optional')})`} value={fee} onChangeText={setFee} placeholder="0" />
            </>
          ) : null}

          {action === 'drawing' || action === 'contribution' ? (
            <>
              <Txt variant="small">{t(action === 'drawing' ? 'money.drawing_hint' : 'money.contribution_hint')}</Txt>
              <MoneyField testID="cash-amount" label={t('common.amount')} currency={currency} value={amount} onChangeText={setAmount} placeholder="0" />
              <Chips testID="cash-currency" label={t('common.currency')} value={currency} onChange={pickCurrency} options={['LKR', 'USD', 'EUR'].map((c) => ({ value: c, label: c }))} />
              {foreign ? <Field label={t('common.rate_for', { currency })} keyboardType="decimal-pad" value={rate} onChangeText={setRate} /> : null}
              {methodChips}
              <Field label={`${t('money.memo')} (${t('common.optional')})`} value={memo} onChangeText={setMemo} />
            </>
          ) : null}

          {LIABILITY[action] ? (
            <>
              <Txt variant="small">{t('money.owed_now', { amount: money(Math.max(0, dues[action as 'tips' | 'service' | 'driver' | 'driver_in' | 'taxes'])) })}</Txt>
              <MoneyField testID="cash-amount" label={t('common.amount')} value={amount} onChangeText={setAmount} placeholder="0" />
              {methodChips}
            </>
          ) : null}

          <Row>
            <DateField testID="cash-date" label={t('common.date')} value={date} onChange={setDate} />
          </Row>
        </>
      )}
    </Screen>
  );
}
