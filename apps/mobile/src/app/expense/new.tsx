import { BASE_CURRENCY, accountName, accountsByType, addSupplier, formatAmount, getRate, type PayMethod, rateFromDecimal, rateToDecimal, recordExpense, taxInside, taxSetup } from '@homey/core';
import * as ImagePicker from 'expo-image-picker';
import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { Platform } from 'react-native';

import { useAction, useApp, useCan, useCtx, useQuery } from '@/lib/app';
import { Btn, Card, Chips, DateField, Empty, Field, MoneyField, Row, Screen, Txt, amountOf } from '@/ui';
import { notify } from '@/ui/dialogs';
import { drawerAllows } from '@/ui/drawer';
import { NUMBER_RULES, moneyRule, valueOf } from '@/ui/numbers';
import { useNumberCheck } from '@/ui/useNumbers';
import { NoAccess } from '@/ui/NoAccess';

/** Accounts the app posts to by itself; not offered as a category to pick. */
/** A cost is more than zero. */
const COST = (currency: string) => ({ ...moneyRule(currency, 'positive'), required: true });
const AUTOMATIC = ['exp_fx', 'exp_cash_short', 'exp_shrinkage', 'exp_commission'];
type Paid = PayMethod | 'later';

export default function NewExpense() {
  const { t, lang } = useApp();
  const ctx = useCtx();
  const run = useAction();
  const check = useNumberCheck();
  const allowed = useCan('expenses');
  const categories = useQuery((c) => accountsByType(c, 'expense').filter((a) => !AUTOMATIC.includes(a.key)));
  const taxes = useQuery((c) => taxSetup(c));
  /** Tax on purchases is on: the percentage the tax inside a cost is worked out with. */
  const taxRate = taxes.inputTax ? (taxes.main?.rate_bps ?? 0) : null;

  const [accountId, setAccountId] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<string>(BASE_CURRENCY);
  const [rate, setRate] = useState('');
  /** Typed by the owner; until then the rate is the one of the cost's date and follows the date. */
  const [rateTyped, setRateTyped] = useState(false);
  const [paid, setPaid] = useState<Paid>('cash');
  const [supplier, setSupplier] = useState('');
  const [date, setDate] = useState(ctx.today());
  const [memo, setMemo] = useState('');
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  /** Typed by the owner; until then the tax follows the amount. */
  const [taxText, setTaxText] = useState<string | null>(null);

  if (!allowed) return <NoAccess title={t('money.cost_title')} text={t('money.not_allowed')} />;

  const foreign = currency !== BASE_CURRENCY;
  const plain = (minor: number) => formatAmount(minor, currency).replace(/,/g, '');
  const suggestedTax = taxRate === null ? 0 : taxInside(amountOf(amount, currency) ?? 0, taxRate);
  const tax = taxText ?? (suggestedTax > 0 ? plain(suggestedTax) : '');
  // A cost is valued at the rate of its own date (the core's rule for dated entries), not today's.
  const rateOn = (c: string, day: string) => {
    const known = getRate(ctx, c, day);
    return known ? String(rateToDecimal(known)) : '';
  };
  const pickCurrency = (c: string) => {
    setCurrency(c);
    if (c !== BASE_CURRENCY) {
      if (!rateTyped) setRate(rateOn(c, date));
      if (paid === 'bank' || paid === 'card') setPaid('cash');
    }
  };
  const pickDate = (d: string) => {
    setDate(d);
    if (foreign && !rateTyped) setRate(rateOn(currency, d));
  };

  const takePhoto = async () => {
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) return void notify(t('money.photo_failed'));
      const result = await ImagePicker.launchCameraAsync({ quality: 0.5 });
      if (!result.canceled && result.assets[0]) setPhotoUri(result.assets[0].uri);
    } catch {
      void notify(t('money.photo_failed'));
    }
  };

  const save = async () => {
    if (!accountId) return void notify(t('money.pick_category'));
    if (!check([amount, COST(currency)], [taxRate === null ? '' : tax, moneyRule(currency)], [foreign ? rate : '', NUMBER_RULES.rate])) return;
    const amountMinor = amountOf(amount, currency);
    if (!amountMinor || amountMinor <= 0) return void notify(t('errors.invalid_amount'));
    if (foreign && !valueOf(rate, NUMBER_RULES.rate)) return void notify(t('errors.missing_rate', { currency }));
    const taxMinor = taxRate === null ? undefined : tax.trim() ? amountOf(tax, currency) : 0;
    if (taxMinor === null) return void notify(t('errors.invalid_amount'));
    if (paid !== 'later' && !(await drawerAllows(ctx, t, { method: paid, currency }, amountMinor))) return;
    const id = run(() =>
      ctx.db.tx(() =>
        recordExpense(ctx, {
          date,
          accountId,
          amountMinor,
          currency,
          rateE6: foreign ? rateFromDecimal(rate) : undefined,
          supplierId: supplier.trim() ? addSupplier(ctx, { name: supplier }) : null,
          memo: memo.trim() || null,
          photoUri,
          paid: paid === 'later' ? null : paid,
          taxMinor,
        }),
      ),
    );
    if (id) router.back();
  };

  const methods: Array<{ value: Paid; label: string }> = [
    { value: 'cash', label: t('methods.cash') },
    ...(foreign ? [] : ([{ value: 'bank', label: t('methods.bank') }, { value: 'card', label: t('methods.card') }] as Array<{ value: Paid; label: string }>)),
    { value: 'later', label: t('common.pay_later') },
  ];

  return (
    <Screen footer={<Btn testID="save-cost" label={t('money.save_cost')} onPress={() => void save()} />}>
      <Stack.Screen options={{ title: t('money.cost_title') }} />
      <Chips testID="cost-category" label={t('money.category')} value={accountId} onChange={setAccountId} options={categories.map((a) => ({ value: a.id, label: accountName(a, lang) }))} />
      <MoneyField testID="cost-amount" label={t('common.amount')} currency={currency} number={COST(currency)} value={amount} onChangeText={setAmount} placeholder="0" />
      {taxRate !== null ? (
        <MoneyField testID="cost-tax" label={`${t('money.cost_tax')} (${t('common.optional')})`} hint={t('money.cost_tax_hint')} currency={currency} value={tax} onChangeText={setTaxText} placeholder="0" />
      ) : null}
      <Chips testID="cost-currency" label={t('common.currency')} value={currency} onChange={pickCurrency} options={['LKR', 'USD', 'EUR'].map((c) => ({ value: c, label: c }))} />
      {foreign ? <Field testID="cost-rate" label={t('money.rate_used', { currency })} number={NUMBER_RULES.rate} value={rate} onChangeText={(v) => (setRate(v), setRateTyped(true))} /> : null}
      <Chips<Paid> testID="cost-paid" label={t('money.when_paid')} value={paid} onChange={setPaid} options={methods} />
      <Row>
        <DateField testID="cost-date" label={t('common.date')} value={date} onChange={pickDate} />
      </Row>
      <Field testID="cost-supplier" label={`${t('money.supplier')} (${t('common.optional')})`} value={supplier} onChangeText={setSupplier} />
      <Field testID="cost-memo" label={`${t('money.memo')} (${t('common.optional')})`} value={memo} onChangeText={setMemo} />
      {Platform.OS !== 'web' ? (
        <Card>
          <Txt variant="label">{t('money.photo')}</Txt>
          {photoUri ? <Txt>{`📎 ${t('money.photo_added')}`}</Txt> : null}
          <Row>
            <Btn small kind="secondary" label={`📷 ${t('money.photo_take')}`} onPress={() => void takePhoto()} style={{ flexGrow: 1 }} />
            {photoUri ? <Btn small kind="ghost" label={t('money.photo_remove')} onPress={() => setPhotoUri(null)} /> : null}
          </Row>
        </Card>
      ) : null}
    </Screen>
  );
}
