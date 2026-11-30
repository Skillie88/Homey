import {
  BASE_CURRENCY,
  type Ctx,
  type MoneyBalance,
  type NumberRule,
  type OpeningCash,
  type PayMethod,
  accountName,
  acct,
  buckets,
  collectPartnerCommission,
  countCash,
  driverBalances,
  getRate,
  moneyBalances,
  openingCashGiven,
  ownerContribution,
  ownerDrawing,
  payOutServiceCharge,
  payOutTips,
  payPartner,
  payTaxes,
  previewCount,
  rateFromDecimal,
  rateToDecimal,
  setOpeningCash,
  settleCard,
  taxesOwed,
  transferMoney,
} from '@homey/core';
import { Stack } from 'expo-router';
import { useState } from 'react';

import { useAction, useApp, useCan, useCtx, useQuery } from '@/lib/app';
import { Banner, Btn, Card, Chips, DateField, Empty, Field, Line, MoneyField, Row, Screen, Section, Txt, amountOf, money } from '@/ui';
import { confirm, notify } from '@/ui/dialogs';
import { NUMBER_RULES, moneyRule, valueOf } from '@/ui/numbers';
import { drawerAllows } from '@/ui/drawer';
import { RateFields } from '@/ui/RateFields';
import { FOREIGN, RATE_FIELD, ratesOnScreen } from '@/ui/Tenders';
import { useNumberCheck } from '@/ui/useNumbers';
import { NoAccess } from '@/ui/NoAccess';

type Action = 'opening' | 'transfer' | 'drawing' | 'contribution' | 'count' | 'card' | 'tips' | 'service' | 'driver' | 'driver_in' | 'taxes';
const ACTIONS: Action[] = ['opening', 'transfer', 'drawing', 'contribution', 'count', 'card', 'tips', 'service', 'driver', 'driver_in', 'taxes'];
const DRAWER_CURRENCIES = ['LKR', 'USD', 'EUR'];
const EMPTY_START: Record<string, string> = { LKR: '', USD: '', EUR: '', bank: '' };
const LIABILITY: Partial<Record<Action, string>> = { tips: 'tips_payable', service: 'service_charge_payable', driver: 'partner_payable', driver_in: 'partner_payable', taxes: 'taxes_payable' };

/** What was counted must be typed: "0" when the drawer is empty, never nothing. */
const countRule = (currency?: string) => ({ ...moneyRule(currency), required: true });

function owed(ctx: Ctx, key: string): number {
  const sum = buckets(ctx, { account: acct(ctx, key) }).reduce((s, b) => s + b.base, 0);
  return sum === 0 ? 0 : -sum;
}

export default function CashScreen() {
  const { t, lang } = useApp();
  const ctx = useCtx();
  const run = useAction();
  const check = useNumberCheck();
  const isOwner = useCan('cash');
  const balances = useQuery((c) => moneyBalances(c));
  const dues = useQuery((c) => ({
    tips: owed(c, 'tips_payable'),
    service: owed(c, 'service_charge_payable'),
    // One driver account holds both directions; each action uses its own side.
    driver: driverBalances(c).weOwe,
    driver_in: driverBalances(c).owedToUs,
    taxes: taxesOwed(c),
  }));

  // The set-up no longer asks for the cash in the drawer. Until it is given here, the first count
  // would book the whole drawer as "cash surplus", so the count says so and offers this first.
  const opening = useQuery((c) => {
    const given = openingCashGiven(c);
    const counted = c.db.scalar<number>('SELECT COUNT(*) FROM cash_counts WHERE property_id = ?', [c.propertyId], 0) > 0;
    // Dated on the first day in the books, so it is there before anything that came in or went out.
    const first = c.db.scalar<string | null>('SELECT MIN(entry_date) FROM journal_entries WHERE property_id = ?', [c.propertyId], null);
    return { given, counted, date: first && first < c.today() ? first : c.today() };
  });
  const [startCash, setStartCash] = useState<Record<string, string>>(EMPTY_START);
  const [startRates, setStartRates] = useState<Record<string, string>>({});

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

  if (!isOwner) return <NoAccess title={t('money.cash_title')} text={t('money.owner_only')} />;

  const name = (b: MoneyBalance) => accountName({ key: b.key, name: b.name }, lang);
  const byId = (id: string | null) => balances.find((b) => b.accountId === id) ?? null;
  const from = byId(fromId);
  const to = byId(toId);
  const drawers = balances.filter((b) => b.key.startsWith('cash_'));
  const accountChoices = (list: MoneyBalance[]) => list.map((b) => ({ value: b.accountId, label: `${name(b)} · ${money(b.amount, b.currency)}` }));
  const foreign = currency !== BASE_CURRENCY;
  // Money put in needs the day's rate. Dollars taken out leave at what they are worth in the drawer
  // (the core's rule: not a cost, no exchange gain or loss), so a rate field there would be ignored;
  // it is only asked when no rate of that day is known (the drawer has fewer dollars than taken).
  const askRate = foreign && (action === 'contribution' || (action === 'drawing' && !getRate(ctx, currency, date)));
  // Starting cash: a foreign amount needs the rate of that day; the screen asks for it only then.
  const startForeign = FOREIGN.filter((c) => valueOf(startCash[c], moneyRule(c), 0) > 0);
  const startRatesE6 = ratesOnScreen(startRates);
  const startMissing = startForeign.find((c) => !startRatesE6[c]);

  const choose = (a: Action) => {
    setAction(a);
    setStartCash(EMPTY_START);
    setStartRates(Object.fromEntries(FOREIGN.map((c) => [c, String(rateToDecimal(getRate(ctx, c, opening.date) ?? getRate(ctx, c) ?? 0) || '')])));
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

  const save = async () => {
    if (!action) return;
    const amountCurrency = action === 'transfer' || action === 'count' ? (from?.currency ?? BASE_CURRENCY) : action === 'drawing' || action === 'contribution' ? currency : BASE_CURRENCY;
    const typed: Array<[string, NumberRule]> =
      action === 'opening'
        ? [...DRAWER_CURRENCIES.map((c): [string, NumberRule] => [startCash[c] ?? '', moneyRule(c)]), [startCash.bank ?? '', moneyRule()], ...startForeign.map((c): [string, NumberRule] => [startRates[c] ?? '', RATE_FIELD])]
        : [[amount, action === 'count' ? countRule(amountCurrency) : moneyRule(amountCurrency)], [received, moneyRule(to?.currency)], [fee, moneyRule()], [askRate ? rate : '', NUMBER_RULES.rate]];
    if (!check(...typed)) return;
    if (action === 'opening') {
      if (startMissing) return void notify(t('errors.missing_rate', { currency: startMissing }));
      // Empty is none: all empty or zero is saved too, as "I started with nothing".
      const items: OpeningCash[] = [
        ...DRAWER_CURRENCIES.map((c) => ({ currency: c, amountMinor: valueOf(startCash[c], moneyRule(c), 0), rateE6: c === BASE_CURRENCY ? undefined : startRatesE6[c] })),
        { currency: BASE_CURRENCY, method: 'bank', amountMinor: valueOf(startCash.bank, moneyRule(), 0) },
      ];
      if (run(() => (setOpeningCash(ctx, items, opening.date), true))) finish();
      return;
    }
    if (action === 'transfer') {
      if (!from || !to) return void notify(t('errors.not_money_account'));
      const amountMinor = amountOf(amount, from.currency);
      const receivedMinor = from.currency === to.currency ? undefined : (amountOf(received, to.currency) ?? 0);
      if (!amountMinor || amountMinor <= 0 || (receivedMinor !== undefined && receivedMinor <= 0)) return void notify(t('errors.invalid_amount'));
      if (!(await drawerAllows(ctx, t, from.accountId, amountMinor))) return;
      if (run(() => transferMoney(ctx, { fromAccountId: from.accountId, toAccountId: to.accountId, amountMinor, receivedMinor, date, memo: memo.trim() || undefined }))) finish();
      return;
    }
    if (action === 'count') {
      if (!from) return void notify(t('errors.not_money_account'));
      // An empty field is refused at the field (`countRule`): read as zero it would book the whole drawer as missing.
      const countedMinor = valueOf(amount, countRule(from.currency));
      if (countedMinor === null) return void notify(t('errors.invalid_amount'));
      const preview = previewCount(ctx, { accountId: from.accountId, countedMinor, date });
      if (preview.ask) {
        const diffText = money(Math.abs(preview.diffMinor), from.currency);
        if (!(await confirm(t(preview.diffMinor < 0 ? 'money.count_ask_short' : 'money.count_ask_over', { amount: diffText })))) return;
      }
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
      if (askRate && !valueOf(rate, NUMBER_RULES.rate)) return void notify(t('errors.missing_rate', { currency }));
      const input = { amountMinor, currency, method, rateE6: askRate ? rateFromDecimal(rate) : undefined, date, memo: memo.trim() || undefined };
      if (action === 'drawing' && !(await drawerAllows(ctx, t, { method, currency }, amountMinor))) return;
      if (run(() => (action === 'drawing' ? ownerDrawing(ctx, input) : ownerContribution(ctx, input)))) finish();
      return;
    }
    const payout = { amountMinor, method, date, memo: memo.trim() || undefined };
    if (action !== 'driver_in' && !(await drawerAllows(ctx, t, { method, currency: BASE_CURRENCY }, amountMinor))) return;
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
    <Screen footer={action ? <Btn testID="cash-save" label={t('money.do_it')} onPress={() => void save()} /> : undefined}>
      <Stack.Screen options={{ title: t('money.cash_title') }} />
      {!action ? (
        <Section title={t('money.choose_action')}>
          {ACTIONS.filter((a) => a !== 'opening' || !opening.given).map((a) => (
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

          {action === 'opening' ? (
            <>
              <Txt variant="small">{t('money.opening_hint', { date: opening.date })}</Txt>
              {DRAWER_CURRENCIES.map((c) => (
                <MoneyField key={c} testID={`opening-${c}`} label={t('money.opening_in', { currency: c })} currency={c} value={startCash[c]} onChangeText={(v) => setStartCash({ ...startCash, [c]: v })} placeholder="0" />
              ))}
              {startForeign.length > 0 ? <RateFields currencies={startForeign} rates={startRates} onChange={setStartRates} missing={startMissing} date={opening.date} /> : null}
              <MoneyField testID="opening-bank" label={t('money.opening_bank')} value={startCash.bank} onChangeText={(v) => setStartCash({ ...startCash, bank: v })} placeholder="0" />
            </>
          ) : null}

          {action === 'count' ? (
            <>
              {!opening.given && !opening.counted ? <Banner text={t('money.count_no_opening')} action={t('money.act_opening')} onPress={() => choose('opening')} /> : null}
              <Chips testID="cash-drawer" label={t('money.which_drawer')} value={fromId} onChange={setFromId} options={drawers.map((b) => ({ value: b.accountId, label: name(b) }))} />
              {from ? (
                <Card>
                  <Line label={t('money.expected')} value={money(from.amount, from.currency)} bold />
                </Card>
              ) : null}
              <MoneyField testID="cash-amount" label={t('money.counted')} currency={from?.currency ?? BASE_CURRENCY} number={countRule(from?.currency)} value={amount} onChangeText={setAmount} />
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
              {askRate ? <Field testID="cash-rate" label={t('common.rate_for', { currency })} number={NUMBER_RULES.rate} value={rate} onChangeText={setRate} /> : null}
              {methodChips}
              <Field label={`${t('money.memo')} (${t('common.optional')})`} value={memo} onChangeText={setMemo} />
            </>
          ) : null}

          {LIABILITY[action] ? (
            <>
              <Txt variant="small" testID="cash-owed">{t(action === 'driver_in' ? 'money.owed_to_you' : 'money.owed_now', { amount: money(Math.max(0, dues[action as 'tips' | 'service' | 'driver' | 'driver_in' | 'taxes'])) })}</Txt>
              <MoneyField testID="cash-amount" label={t('common.amount')} value={amount} onChangeText={setAmount} placeholder="0" />
              {methodChips}
            </>
          ) : null}

          {action === 'opening' ? null : (
            <Row>
              <DateField testID="cash-date" label={t('common.date')} value={date} onChange={setDate} />
            </Row>
          )}
        </>
      )}
    </Screen>
  );
}
