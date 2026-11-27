import {
  BASE_CURRENCY,
  type CheckoutDraft,
  LANGS,
  LANG_LABEL,
  type Lang,
  type PayMethod,
  type Tender,
  addDiscount,
  checkOut,
  clearCheckoutDraft,
  dueInBase,
  fromBase,
  getFolio,
  getRate,
  getRateInfo,
  issueReceipt,
  loadCheckoutDraft,
  rateToDecimal,
  saveCheckoutDraft,
  takePayment,
  toBase,
} from '@homey/core';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';

import { useAction, useApp, useCtx, useQuery } from '@/lib/app';
import { Banner, Btn, Card, Chips, Field, Line, MoneyField, Row, Screen, Section, Txt, amountOf, money } from '@/ui';
import { confirm } from '@/ui/dialogs';
import { colors, space } from '@/ui/theme';

const FOREIGN = ['USD', 'EUR'];
const CURRENCIES = ['LKR', 'USD', 'EUR'].map((c) => ({ value: c, label: c }));
const METHODS: PayMethod[] = ['cash', 'card', 'bank'];
type TenderDraft = CheckoutDraft['tenders'][number];

export default function CheckoutScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useApp();
  const ctx = useCtx();
  const act = useAction();
  const folio = useQuery((c) => getFolio(c, id), [id]);
  const b = folio.booking;
  const guestLang = useQuery((c) => c.db.scalar<Lang | null>('SELECT language FROM guests WHERE id = ?', [b.guest_id], null), [b.guest_id]);
  const propertyLang = useQuery((c) => c.db.scalar<Lang>('SELECT default_language FROM property WHERE id = ?', [c.propertyId], 'en'));

  // The draft lives in the database, so a language switch, a phone call or an app kill loses nothing.
  const saved = useMemo(() => loadCheckoutDraft(ctx.db, id), [ctx, id]);
  const [tenders, setTenders] = useState<TenderDraft[]>(saved?.tenders ?? [{ amount: '', currency: BASE_CURRENCY, method: 'cash' }]);
  const [rates, setRates] = useState<Record<string, string>>(
    saved?.rates ?? Object.fromEntries(FOREIGN.map((c) => [c, String(rateToDecimal(getRate(ctx, c) ?? (b.currency === c ? b.fx_rate_e6 : 0)) || '')])),
  );
  const [tip, setTip] = useState(saved?.tip ?? '');
  const [tipCurrency, setTipCurrency] = useState(saved?.tipCurrency ?? BASE_CURRENCY);
  const [discount, setDiscount] = useState(saved?.discount ?? '');
  const [discountReason, setDiscountReason] = useState(saved?.discountReason ?? '');
  const [receiptLanguage, setReceiptLanguage] = useState<Lang>(saved?.receiptLanguage ?? guestLang ?? propertyLang);
  const [giveChange, setGiveChange] = useState(true);
  const done = useRef(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (!done.current) saveCheckoutDraft(ctx.db, id, { tenders, rates, tip, tipCurrency, discount, discountReason, receiptLanguage });
    }, 400);
    return () => clearTimeout(timer);
  }, [ctx, id, tenders, rates, tip, tipCurrency, discount, discountReason, receiptLanguage]);

  // Rates are typed in by the owner, not fetched: warn when the saved one is from an earlier day
  // and the owner has not changed it on this screen.
  const stale = useQuery((c) =>
    FOREIGN.map((cur) => ({ cur, info: getRateInfo(c, cur) })).filter((x) => x.info && x.info.rateDate < c.today() && String(rateToDecimal(x.info.rateE6)) === (rates[x.cur] ?? '')),
    [rates],
  );
  const usesForeign = (cur: string) => folio.balances.some((x) => x.currency === cur) || tenders.some((x) => x.currency === cur && x.amount);

  const ratesE6 = useMemo(() => {
    const out: Record<string, number> = { LKR: 1_000_000 };
    for (const c of FOREIGN) {
      const n = Number(rates[c]);
      if (n > 0) out[c] = Math.round(n * 1_000_000);
    }
    return out;
  }, [rates]);
  const value = (minor: number, currency: string) => (currency === BASE_CURRENCY ? minor : ratesE6[currency] ? toBase(minor, currency, ratesE6[currency]) : 0);

  const discountMinor = amountOf(discount || '0', b.currency) ?? 0;
  const due = dueInBase(folio, ratesE6) - value(discountMinor, b.currency);
  const paid = tenders.reduce((s, x) => s + value(amountOf(x.amount || '0', x.currency) ?? 0, x.currency), 0);
  const remaining = due - paid;
  const over = remaining < 0 ? -remaining : 0;
  const missingRate = [...folio.balances.map((x) => x.currency), ...tenders.filter((x) => x.amount).map((x) => x.currency)].find((c) => c !== BASE_CURRENCY && !ratesE6[c]);

  const setTender = (i: number, patch: Partial<TenderDraft>) =>
    setTenders(tenders.map((x, j) => (j === i ? { ...x, ...patch, method: (patch.currency ?? x.currency) === BASE_CURRENCY ? (patch.method ?? x.method) : 'cash' } : x)));

  const fillRest = (currency: string) => {
    if (remaining <= 0 || (currency !== BASE_CURRENCY && !ratesE6[currency])) return;
    const minor = currency === BASE_CURRENCY ? remaining : fromBase(remaining, currency, ratesE6[currency]);
    const empty = tenders.findIndex((x) => !x.amount);
    const row: TenderDraft = { amount: String(minor / 100), currency, method: 'cash' };
    setTenders(empty >= 0 ? tenders.map((x, j) => (j === empty ? row : x)) : [...tenders, row]);
  };

  const submit = async () => {
    const real: Tender[] = tenders
      .map((x) => ({ amountMinor: amountOf(x.amount || '0', x.currency) ?? 0, currency: x.currency, method: x.method }))
      .filter((x) => x.amountMinor > 0);
    if (remaining > 0 && !(await confirm(t('booking.confirm_short', { amount: money(remaining) }), { danger: true, confirmLabel: t('booking.confirm_payment') }))) return;
    const tipMinor = amountOf(tip || '0', tipCurrency) ?? 0;
    const receipt = act(() =>
      ctx.db.tx(() => {
        if (discountMinor > 0) addDiscount(ctx, { bookingId: id, amountMinor: discountMinor, currency: b.currency, reason: discountReason.trim() || t('booking.add_discount') });
        if (real.length > 0 || tipMinor > 0) {
          takePayment(ctx, {
            bookingId: id,
            tenders: real,
            rates: Object.fromEntries(FOREIGN.filter((c) => ratesE6[c]).map((c) => [c, ratesE6[c]])),
            changeMinor: giveChange ? over : 0,
            tip: tipMinor > 0 ? { amountMinor: tipMinor, currency: tipCurrency, method: 'cash' } : undefined,
          });
        }
        if (b.status === 'checked_in') checkOut(ctx, id);
        return issueReceipt(ctx, id, { language: receiptLanguage });
      }),
    );
    if (receipt) {
      done.current = true;
      clearCheckoutDraft(ctx.db, id);
      router.replace(`/receipt/${receipt.id}`);
    }
  };

  return (
    <Screen
      footer={
        <>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Txt bold testID="remaining-label">
              {remaining > 0 ? t('booking.remaining') : over > 0 ? t('booking.overpaid') : t('common.settled')}
            </Txt>
            <Txt bold testID="remaining-amount" color={remaining > 0 ? colors.danger : colors.ok}>
              {remaining > 0 ? money(remaining) : over > 0 ? money(over) : '✓'}
            </Txt>
          </View>
          <Btn testID="confirm-payment" label={b.status === 'checked_in' ? t('booking.checkout_pay') : t('booking.confirm_payment')} disabled={!!missingRate} onPress={() => void submit()} />
        </>
      }>
      <Stack.Screen options={{ title: `${t('booking.checkout_title')} · ${b.guest_name}` }} />

      <Card testID="due-card">
        <Txt variant="label">{t('booking.due_now')}</Txt>
        <Txt variant="huge" testID="due-lkr">
          {money(Math.max(due, 0))}
        </Txt>
        <Row>
          {FOREIGN.filter((c) => ratesE6[c]).map((c) => (
            <Txt key={c} testID={`due-${c}`} color={colors.muted}>
              {t('booking.or_in', { amount: money(fromBase(Math.max(due, 0), c, ratesE6[c]), c) })}
            </Txt>
          ))}
        </Row>
        {due <= 0 && paid === 0 ? <Banner tone="ok" text={t('booking.nothing_due')} /> : null}
      </Card>

      <Section title={t('booking.rates_today')}>
        <Row>
          {FOREIGN.map((c) => (
            <Field key={c} testID={`rate-${c}`} style={{ flex: 1, minWidth: 130 }} label={t('common.rate_for', { currency: c })} keyboardType="decimal-pad" value={rates[c] ?? ''} onChangeText={(v) => setRates({ ...rates, [c]: v })} selectTextOnFocus />
          ))}
        </Row>
        {missingRate ? <Banner tone="danger" text={t('errors.missing_rate', { currency: missingRate })} /> : null}
        {stale
          .filter((x) => usesForeign(x.cur))
          .map((x) => (
            <Banner key={x.cur} text={t('booking.rate_stale', { currency: x.cur, date: x.info?.rateDate ?? '' })} />
          ))}
      </Section>

      <Section title={t('booking.paying_with')}>
        {tenders.map((x, i) => (
          <Card key={i}>
            <MoneyField testID={`tender-amount-${i}`} label={t('common.amount')} currency={x.currency} value={x.amount} onChangeText={(v) => setTender(i, { amount: v })} placeholder="0" />
            <Chips testID={`tender-currency-${i}`} value={x.currency} options={CURRENCIES} onChange={(v) => setTender(i, { currency: v })} />
            {x.currency === BASE_CURRENCY ? (
              <Chips<PayMethod> testID={`tender-method-${i}`} value={x.method} options={METHODS.map((m) => ({ value: m, label: t(`methods.${m}`) }))} onChange={(v) => setTender(i, { method: v })} />
            ) : null}
            {tenders.length > 1 ? <Btn small kind="ghost" label={t('common.remove')} onPress={() => setTenders(tenders.filter((_, j) => j !== i))} /> : null}
          </Card>
        ))}
        <Row>
          {remaining > 0
            ? CURRENCIES.filter((c) => c.value === BASE_CURRENCY || ratesE6[c.value]).map((c) => (
                <Btn key={c.value} small kind="secondary" testID={`rest-${c.value}`} label={t('booking.fill_rest', { currency: c.value })} onPress={() => fillRest(c.value)} />
              ))
            : null}
          <Btn small kind="ghost" testID="add-tender" label={`+ ${t('booking.add_tender')}`} onPress={() => setTenders([...tenders, { amount: '', currency: BASE_CURRENCY, method: 'cash' }])} />
        </Row>
        {over > 0 ? (
          <Pressable testID="change-toggle" onPress={() => setGiveChange(!giveChange)} style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center', paddingVertical: space.sm }}>
            <View style={{ width: 26, height: 26, borderRadius: 6, borderWidth: 2, borderColor: colors.primary, backgroundColor: giveChange ? colors.primary : colors.card, alignItems: 'center', justifyContent: 'center' }}>
              {giveChange ? <Txt color={colors.white} bold variant="small">✓</Txt> : null}
            </View>
            <Txt style={{ flex: 1 }}>{giveChange ? t('booking.give_change', { amount: money(over) }) : t('booking.keep_credit')}</Txt>
          </Pressable>
        ) : null}
      </Section>

      <Section title={`${t('booking.add_discount')} (${t('common.optional')})`}>
        <MoneyField testID="discount-amount" label={t('booking.discount_amount')} currency={b.currency} value={discount} onChangeText={setDiscount} placeholder="0" />
        {discountMinor > 0 ? <Field label={t('booking.discount_reason')} value={discountReason} onChangeText={setDiscountReason} /> : null}
      </Section>

      <Section title={`${t('booking.tip')} (${t('common.optional')})`}>
        <MoneyField testID="tip-amount" label={t('common.amount')} currency={tipCurrency} value={tip} onChangeText={setTip} placeholder="0" hint={t('booking.tip_hint')} />
        <Chips value={tipCurrency} options={CURRENCIES} onChange={setTipCurrency} />
      </Section>

      <Chips<Lang> testID="receipt-language" label={t('booking.receipt_language')} value={receiptLanguage} options={LANGS.map((l) => ({ value: l, label: LANG_LABEL[l] }))} onChange={setReceiptLanguage} />

      <Card>
        <Line label={t('booking.due_now')} value={money(Math.max(due, 0))} />
        <Line label={t('booking.payments')} value={money(paid)} />
        <Line bold tone={remaining > 0 ? 'danger' : 'ok'} label={remaining > 0 ? t('booking.remaining') : t('booking.overpaid')} value={money(Math.abs(remaining))} />
      </Card>
    </Screen>
  );
}
