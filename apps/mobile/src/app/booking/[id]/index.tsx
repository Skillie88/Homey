import {
  channelName,
  BASE_CURRENCY,
  type FolioLineView,
  LANGS,
  LANG_LABEL,
  type Lang,
  type PayMethod,
  addDiscount,
  addedOnTop,
  bookingCorrection,
  cancelBooking,
  changeStay,
  checkIn,
  checkInIsOffDay,
  checkOut,
  defaultExtraName,
  diffDays,
  discountLimit,
  discountReason,
  getFolio,
  getRate,
  guestStayCount,
  issueReceipt,
  listReceipts,
  loadPricing,
  moneyOutOnUndo,
  nightsToPutBack,
  paymentOnReceipt,
  putNightBack,
  formatReceiptNumber,
  rateFromDecimal,
  rateToDecimal,
  receiveDeposit,
  refund,
  setStayUsage,
  nightRatesOf,
  stayGrossOf,
  stayRates,
  unitsFromText,
  unitsToText,
  updateGuest,
  voidFolioLine,
  voidPayment,
} from '@homey/core';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { useAction, useApp, useCan, useCtx, useQuery } from '@/lib/app';
import { Banner, Btn, Card, Chips, DateField, Divider, Field, Info, Line, ListItem, MoneyField, Row, Screen, Section, Txt, amountOf, money } from '@/ui';
import { confirm, notify, promptText } from '@/ui/dialogs';
import { drawerAllows, drawersAllow } from '@/ui/drawer';
import { addedText, mixedPrices, nightPriceText } from '@/ui/nightPrices';
import { NUMBER_RULES, moneyRule } from '@/ui/numbers';
import { RateFields } from '@/ui/RateFields';
import { RATE_FIELD, ratesOnScreen } from '@/ui/Tenders';
import { useNumberCheck } from '@/ui/useNumbers';
import { colors, icon } from '@/ui/theme';

const CURRENCIES = ['LKR', 'USD', 'EUR'].map((c) => ({ value: c, label: c }));
const METHODS: PayMethod[] = ['cash', 'card', 'bank'];
type Panel = null | 'deposit' | 'refund' | 'stay' | 'usage';

export default function FolioScreen() {
  // `refund` / `amount`: opened from a credit note to give the guest's credit back.
  const { id, refund: refundCurrency, amount: refundAmount } = useLocalSearchParams<{ id: string; refund?: string; amount?: string }>();
  const { t, lang } = useApp();
  const ctx = useCtx();
  const act = useAction();
  const check = useNumberCheck();
  const canPay = useCan('checkout');
  const folio = useQuery((c) => getFolio(c, id), [id]);
  const receipts = useQuery((c) => listReceipts(c, { bookingId: id }), [id]);
  const guest = useQuery((c) => c.db.get<{ language: Lang | null; phone: string | null }>('SELECT language, phone FROM guests WHERE id = ?', [folio.booking.guest_id]), [folio.booking.guest_id]);
  const stays = useQuery((c) => guestStayCount(c, folio.booking.guest_id), [folio.booking.guest_id]);
  const b = folio.booking;
  const nights = diffDays(b.check_in, b.check_out);
  // Each night at its own price (a season during the stay), as check-in will post them.
  const rates = stayRates(b);
  const plannedNights = useQuery((c) => stayGrossOf(c, rates), [rates.join(',')]);
  /** Priced night by night: the stay form leaves the price empty, and a typed one replaces them all. */
  const perNight = nightRatesOf(b) !== null;
  const mixed = mixedPrices(rates);
  // Service charge and tax on top of the room prices: the price line says so, next to a total that has them.
  const plus = useQuery((c) => addedText(t, addedOnTop(loadPricing(c), 'rooms')), [t]);

  const [panel, setPanel] = useState<Panel>(null);
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<string>(BASE_CURRENCY);
  // The bill may already be open under the credit note, so the request is taken when it arrives.
  useEffect(() => {
    if (!refundCurrency) return;
    setPanel('refund');
    setAmount(refundAmount ?? '');
    setCurrency(refundCurrency);
  }, [refundCurrency, refundAmount]);
  const [method, setMethod] = useState<PayMethod>('cash');
  const [moneyRates, setMoneyRates] = useState<Record<string, string>>(() => Object.fromEntries(['USD', 'EUR'].map((c) => [c, String(rateToDecimal(getRate(ctx, c) ?? 0) || '')])));
  const moneyRate = currency !== BASE_CURRENCY ? ratesOnScreen(moneyRates)[currency] : undefined;
  const [newIn, setNewIn] = useState(b.check_in);
  const [newOut, setNewOut] = useState(b.check_out);
  const [newRate, setNewRate] = useState(mixed ? '' : String(b.rate_minor / 100));
  const [rateTyped, setRateTyped] = useState(false);
  const [elecUsed, setElecUsed] = useState('');
  const [waterUsed, setWaterUsed] = useState('');

  const lineName = (l: FolioLineView): string => {
    if (l.kind === 'discount') {
      // Typed without a reason, a discount is stored under the word "Discount": said once, as on the receipt.
      const reason = discountReason(l.description);
      return `${t('receipt.discount')}${reason ? ` · ${reason}` : ''}`;
    }
    if (l.kind === 'fee') return t(`receipt.${l.description === 'no_show_fee' ? 'no_show_fee' : 'cancellation_fee'}`);
    if (l.kind === 'ride') {
      try {
        const meta = JSON.parse(l.description ?? '{}') as { text?: string };
        return defaultExtraName(l.item_key, l.item_name, lang) ?? meta.text ?? t('receipt.ride');
      } catch {
        return t('receipt.ride');
      }
    }
    return defaultExtraName(l.item_key, l.item_name, lang) ?? l.item_name ?? '';
  };

  const nightLines = folio.lines.filter((l) => l.kind === 'night' && !l.voided);
  const otherLines = folio.lines.filter((l) => l.kind !== 'night');
  // Lines taken off by a credit note show its number instead of "Cancelled".
  const creditedOn = new Map<string, string>();
  for (const r of receipts) {
    if (r.kind !== 'credit_note') continue;
    const p = JSON.parse(r.payload_json) as { creditedLineIds?: string[] };
    for (const lineId of p.creditedLineIds ?? []) creditedOn.set(lineId, formatReceiptNumber(r.series, r.number));
  }
  const creditedNights = folio.lines.filter((l) => l.kind === 'night' && l.voided && creditedOn.has(l.id));
  // The newest document is a credit note: what was right goes back on the bill and a new receipt follows,
  // also after the guest has left, so the owner is never stuck.
  const correction = useQuery((c) => bookingCorrection(c, id), [id]);
  const correctingLeft = !!correction && b.status === 'checked_out';
  // Nights a credit note took off: each can be put back on its own, at its own price or one typed for it.
  const missingNights = useQuery((c) => nightsToPutBack(c, id), [id]);

  const putBack = async (n: { date: string; rateMinor: number; currency: string }) => {
    const typed = await promptText(t('booking.put_night_price', { date: n.date }), {
      number: { ...moneyRule(n.currency), required: true },
      initial: String(n.rateMinor / 100),
      message: n.currency,
      confirmLabel: t('booking.put_night_back', { date: n.date }),
    });
    if (typed === null) return;
    const rateMinor = amountOf(typed, n.currency);
    if (rateMinor === null) return;
    act(() => putNightBack(ctx, id, n.date, { rateMinor }));
  };

  const doCheckIn = async () => {
    // A stay that does not start today (or last night) is most likely the wrong booking: ask once.
    if (checkInIsOffDay(ctx, b) && !(await confirm(t('booking.check_in_other_day', { from: b.check_in, to: b.check_out }), { confirmLabel: t('booking.check_in_anyway') }))) return;
    let rateE6: number | undefined;
    if (b.currency !== BASE_CURRENCY) {
      const known = getRate(ctx, b.currency);
      const typed = await promptText(t('booking.check_in_rate', { currency: b.currency }), { initial: known ? String(rateToDecimal(known)) : '', number: NUMBER_RULES.rate, confirmLabel: t('booking.check_in') });
      if (!typed) return;
      const parsed = act(() => rateFromDecimal(typed));
      if (!parsed) return;
      rateE6 = parsed;
    }
    act(() => checkIn(ctx, id, { rateE6 }));
  };

  const removeLine = async (l: FolioLineView) => {
    if (l.voided || !canPay) return;
    if (!(await confirm(t('booking.void_line'), { title: lineName(l), danger: true }))) return;
    // A ride whose commission came in cash takes it back out of the drawer.
    if (!(await drawersAllow(ctx, t, moneyOutOnUndo(ctx, { line: l.id })))) return;
    const reason = await promptText(t('booking.void_reason'), { danger: true, required: true });
    if (reason) act(() => voidFolioLine(ctx, l.id, reason));
  };

  const removePayment = async (paymentId: string) => {
    if (!canPay) return;
    // On a receipt given: only a credit note can take it off. Said first, before any other question.
    if (paymentOnReceipt(ctx, paymentId)) return void notify(t('errors.use_credit_note'));
    if (!(await confirm(t('booking.void_payment'), { danger: true }))) return;
    // The money goes back out of the drawer it was put in.
    if (!(await drawersAllow(ctx, t, moneyOutOnUndo(ctx, { payment: paymentId })))) return;
    const reason = await promptText(t('booking.void_reason'), { danger: true, required: true });
    if (reason) act(() => voidPayment(ctx, paymentId, reason));
  };

  const discount = async () => {
    // Never more than the bill (the nights before service charge and tax, less earlier discounts): said at the field.
    const limit = discountLimit(ctx, id, { currency: b.currency });
    const typed = await promptText(t('booking.discount_amount'), {
      number: moneyRule(b.currency, 'positive'),
      check: (v) => ((amountOf(v, b.currency) ?? 0) > limit ? t('errors.discount_too_large') : null),
      message: b.currency,
    });
    const minor = typed ? amountOf(typed, b.currency) : null;
    if (!minor) return;
    const reason = await promptText(t('booking.discount_reason'), { required: true });
    if (reason) act(() => addDiscount(ctx, { bookingId: id, amountMinor: minor, currency: b.currency, reason }));
  };

  const cancel = async (noShow: boolean) => {
    const reason = await promptText(t('booking.cancel_reason'), { danger: true, required: true, confirmLabel: noShow ? t('booking.no_show') : t('booking.cancel_booking') });
    if (!reason) return;
    let feeMinor: number | undefined;
    const held = folio.deposits.map((d) => money(d.amount, d.currency)).join(' + ');
    if (noShow) {
      // One question: what the guest owes for not arriving. The deposit pays it first, the rest stays to give back.
      const message = held ? `${b.currency} · ${t('booking.deposit_held')}: ${held}. ${t('booking.no_show_fee_hint')}` : b.currency;
      const fee = await promptText(t('booking.no_show_fee'), { number: moneyRule(b.currency), message, initial: '0' });
      feeMinor = fee ? (amountOf(fee, b.currency) ?? 0) : 0;
    }
    const keepDeposit: Array<{ currency: string; amountMinor: number }> = [];
    // A cancellation keeps part of the deposit as its fee; a no-show's fee is the question above.
    for (const d of noShow ? [] : folio.deposits) {
      const keep = await promptText(t('booking.keep_deposit'), { number: moneyRule(d.currency), message: `${t('booking.deposit_held')}: ${money(d.amount, d.currency)}`, initial: '0' });
      const minor = keep ? (amountOf(keep, d.currency) ?? 0) : 0;
      if (minor > 0) keepDeposit.push({ currency: d.currency, amountMinor: minor });
    }
    act(() => cancelBooking(ctx, id, { reason, noShow, feeMinor, keepDeposit }));
  };

  const submitMoney = async () => {
    if (!check([amount, { ...moneyRule(currency, 'positive'), required: true }], [currency !== BASE_CURRENCY ? moneyRates[currency] : '', RATE_FIELD])) return;
    const minor = amountOf(amount, currency);
    if (!minor) return;
    const m = currency === BASE_CURRENCY ? method : 'cash';
    if (panel !== 'deposit' && !(await drawerAllows(ctx, t, { method: m, currency }, minor))) return;
    const ok = act(() => {
      if (panel === 'deposit') receiveDeposit(ctx, { bookingId: id, amountMinor: minor, currency, method: m, rateE6: moneyRate });
      else {
        const from = folio.deposits.some((d) => d.currency === currency) ? 'deposit' : 'credit';
        refund(ctx, { bookingId: id, amountMinor: minor, currency, method: m, from, reason: t('booking.refund'), rateE6: moneyRate });
      }
      return true;
    });
    if (ok) {
      setPanel(null);
      setAmount('');
    }
  };

  const submitStay = async () => {
    // A booking priced night by night keeps its prices (added nights by their own date) unless a price is typed.
    const keepPrices = perNight && !(rateTyped && newRate.trim());
    if (!check([newRate, { ...moneyRule(b.currency), required: !keepPrices }])) return;
    const rateMinor = keepPrices ? undefined : amountOf(newRate, b.currency);
    if (rateMinor === null) return;
    const reason = b.status === 'confirmed' ? 'edit' : await promptText(t('booking.change_reason'), { required: true });
    if (!reason) return;
    if (act(() => (changeStay(ctx, id, { checkIn: newIn, checkOut: newOut, rateMinor, reason }), true))) setPanel(null);
  };

  const openUsage = () => {
    setElecUsed(b.elec_used_milli == null ? '' : unitsToText(b.elec_used_milli));
    setWaterUsed(b.water_used_milli == null ? '' : unitsToText(b.water_used_milli));
    setPanel('usage');
  };

  const submitUsage = () => {
    if (!check([elecUsed, NUMBER_RULES.quantity], [waterUsed, NUMBER_RULES.quantity])) return;
    const ok = act(() => {
      setStayUsage(ctx, id, { electricityMilli: unitsFromText(elecUsed), waterMilli: unitsFromText(waterUsed) });
      return true;
    });
    if (ok) setPanel(null);
  };

  const usageText = [
    b.elec_used_milli != null ? t('booking.usage_kwh', { n: unitsToText(b.elec_used_milli) }) : null,
    b.water_used_milli != null ? t('booking.usage_units', { n: unitsToText(b.water_used_milli) }) : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const makeReceipt = () => {
    const r = act(() => issueReceipt(ctx, id, { language: guest?.language ?? undefined }));
    if (r) router.push(`/receipt/${r.id}`);
  };

  const owed = folio.balances.filter((x) => x.txn > 0);
  const credit = folio.balances.filter((x) => x.txn < 0);
  const refundable = credit.length > 0 || (folio.deposits.length > 0 && b.status !== 'checked_in');
  const live = b.status === 'confirmed' || b.status === 'checked_in';

  return (
    <Screen
      footer={
        b.status === 'confirmed' ? (
          <Btn testID="check-in-btn" label={t('booking.check_in')} onPress={() => void doCheckIn()} />
        ) : b.status === 'checked_in' ? (
          <Row>
            <Btn testID="add-extra-btn" kind="secondary" label={`+ ${t('booking.add_extra')}`} onPress={() => router.push(`/booking/${id}/extras`)} style={{ flex: 1 }} />
            {canPay ? <Btn testID="checkout-btn" label={t('booking.checkout_pay')} onPress={() => router.push(`/booking/${id}/checkout`)} style={{ flex: 1 }} /> : null}
          </Row>
        ) : owed.length > 0 && canPay ? (
          <Btn testID="take-payment-btn" label={t('booking.take_payment')} onPress={() => router.push(`/booking/${id}/checkout`)} />
        ) : null
      }>
      <Stack.Screen options={{ title: b.guest_name }} />

      <Card testID="folio-header">
        <Txt variant="title">{b.guest_name}</Txt>
        <Txt>
          {b.room_name} · {b.check_in} → {b.check_out} · {t('common.nights_count', { n: nights })}
        </Txt>
        <Txt variant="small">
          {channelName(b.channel_name, lang)}
          {b.booking_ref ? ` · ${b.booking_ref}` : ''} · {t(`common.model_${b.payment_model}`)}
        </Txt>
        <Row style={{ alignItems: 'center' }}>
          <View style={{ backgroundColor: b.status === 'checked_in' ? colors.okSoft : b.status === 'confirmed' ? colors.primarySoft : colors.border, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 }}>
            <Txt variant="small" bold color={colors.text}>
              {t(`common.status_${b.status}`)}
            </Txt>
          </View>
          {stays > 1 ? <Txt variant="small">{t('booking.returning', { n: stays })}</Txt> : null}
        </Row>
      </Card>

      {correctingLeft && canPay ? (
        <View testID="correction">
          <Banner text={t('booking.correcting', { number: correction?.originalNumber ?? correction?.number ?? '' })} />
        </View>
      ) : null}

      <Section title={t('booking.charges')}>
        <Card>
          {nightLines.length > 0 ? (
            <ListItem
              left="🛏"
              title={t('booking.nights_line', { n: nightLines.length })}
              subtitle={nightPriceText(nightLines.map((l) => l.unit_price_minor), nightLines[0].currency, t('common.per_night'), nightLines.some((l) => l.gross_minor !== l.unit_price_minor) ? plus : '')}
              right={nightLines[0].platformPaid ? null : money(nightLines.reduce((s, l) => s + l.gross_minor, 0), nightLines[0].currency)}
              rightSub={nightLines[0].platformPaid ? t('booking.paid_by_platform', { channel: channelName(b.channel_name, lang) }) : null}
            />
          ) : null}
          {creditedNights.length > 0 ? (
            <ListItem
              testID="credited-nights"
              left="🛏"
              title={t('booking.nights_line', { n: creditedNights.length })}
              subtitle={t('booking.credited_on', { number: creditedOn.get(creditedNights[0].id) ?? '' })}
              right={money(creditedNights.reduce((s, l) => s + l.gross_minor, 0), creditedNights[0].currency)}
              tone="muted"
            />
          ) : null}
          {canPay
            ? missingNights.map((n) => (
                <Btn key={n.date} small kind="secondary" testID={`put-back-${n.date}`} label={t('booking.put_night_back', { date: n.date })} onPress={() => void putBack(n)} />
              ))
            : null}
          {nightLines.length > 0 || creditedNights.length > 0 ? null : b.status === 'confirmed' ? (
            <ListItem testID="planned-nights" left="🛏" title={t('booking.nights_line', { n: nights })} subtitle={nightPriceText(rates, b.currency, t('common.per_night'), plus)} right={money(plannedNights, b.currency)} tone="ok" />
          ) : null}
          {otherLines.map((l) => (
            <View key={l.id}>
              <Divider />
              <ListItem
                testID={`line-${l.item_key ?? l.kind}`}
                left={l.kind === 'discount' ? '🏷' : icon(l.icon ?? (l.kind === 'ride' ? 'car' : 'star'))}
                title={`${l.qty_milli > 1000 ? `${l.qty_milli / 1000} × ` : ''}${lineName(l)}`}
                subtitle={l.voided ? (creditedOn.has(l.id) ? t('booking.credited_on', { number: creditedOn.get(l.id) ?? '' }) : `${t('common.voided')}: ${l.void_reason ?? ''}`) : l.service_date}
                right={l.kind === 'ride' && l.gross_minor === 0 ? null : money(l.gross_minor, l.currency)}
                rightSub={l.kind === 'ride' && l.gross_minor === 0 ? t('booking.not_on_bill') : null}
                tone={l.voided ? 'muted' : undefined}
                onPress={l.voided ? undefined : () => void removeLine(l)}
              />
            </View>
          ))}
          <Divider />
          {folio.charges.map((c) => (
            <Line key={c.currency} bold label={t('booking.bill_total')} value={money(c.amount, c.currency)} />
          ))}
        </Card>
      </Section>

      {folio.payments.length > 0 || folio.deposits.length > 0 ? (
        <Section title={t('booking.payments')}>
          <Card>
            {folio.payments.map((p) => (
              <ListItem
                key={p.id}
                title={`${t(`receipt.pay_${p.kind}`) === `receipt.pay_${p.kind}` ? t('booking.tip') : t(`receipt.pay_${p.kind}`)} · ${t(`methods.${p.method}`)}`}
                subtitle={`${p.pay_date}${p.currency !== BASE_CURRENCY ? ` · @ ${rateToDecimal(p.fx_rate_e6).toFixed(2)}` : ''}${p.voided ? ` · ${t('common.voided')}` : ''}`}
                right={money(p.amount_minor, p.currency)}
                tone={p.voided ? 'muted' : 'ok'}
                onPress={p.voided || p.kind === 'deposit' ? undefined : () => void removePayment(p.id)}
              />
            ))}
            {folio.deposits.map((d) => (
              <Line key={d.currency} label={t('booking.deposit_held')} value={money(d.amount, d.currency)} />
            ))}
          </Card>
        </Section>
      ) : null}

      {/* Staff phones do not hold the ledger, so they are not shown a balance that could read as "nothing owed". */}
      {canPay ? (
      <Card testID="folio-balance">
        {owed.map((x) => (
          <Line key={x.currency} bold tone="danger" label={t('common.balance_due')} value={money(x.txn, x.currency)} />
        ))}
        {credit.map((x) => (
          <Line key={x.currency} bold tone="ok" label={t('common.credit')} value={money(-x.txn, x.currency)} />
        ))}
        {owed.length === 0 && credit.length === 0 ? (
          b.status === 'confirmed' ? <Line bold tone="ok" label={t('common.balance_due')} value="—" /> : <Txt bold color={colors.ok}>{t('common.settled')}</Txt>
        ) : null}
      </Card>
      ) : null}

      {panel === 'deposit' || panel === 'refund' ? (
        <Card>
          <Txt variant="h2">{t(panel === 'deposit' ? 'booking.take_deposit' : 'booking.refund')}</Txt>
          <MoneyField testID="money-amount" label={t('common.amount')} currency={currency} number={moneyRule(currency, 'positive')} value={amount} onChangeText={setAmount} autoFocus />
          <Chips testID="money-currency" value={currency} options={CURRENCIES} onChange={setCurrency} />
          {currency === BASE_CURRENCY ? (
            <Chips<PayMethod> value={method} options={METHODS.map((m) => ({ value: m, label: t(`methods.${m}`) }))} onChange={setMethod} />
          ) : (
            <RateFields currencies={[currency]} used={amount ? [currency] : []} rates={moneyRates} onChange={setMoneyRates} missing={amount && !moneyRate ? currency : undefined} />
          )}
          <Row>
            <Btn kind="ghost" label={t('common.cancel')} onPress={() => setPanel(null)} style={{ flex: 1 }} />
            <Btn testID="money-save" label={t('common.save')} onPress={() => void submitMoney()} style={{ flex: 1 }} />
          </Row>
        </Card>
      ) : null}

      {panel === 'stay' ? (
        <Card>
          <Txt variant="h2">{t('booking.new_dates_title')}</Txt>
          <Row>
            <DateField label={t('booking.arrival')} value={newIn} onChange={setNewIn} />
            <DateField testID="stay-out" label={t('booking.leaving')} value={newOut} onChange={setNewOut} />
          </Row>
          <MoneyField
            testID="stay-rate"
            label={t('booking.rate')}
            currency={b.currency}
            value={newRate}
            onChangeText={(v) => {
              setNewRate(v);
              setRateTyped(true);
            }}
          />
          {perNight && mixed ? <Txt variant="small">{nightPriceText(rates, b.currency, t('common.per_night'))}</Txt> : null}
          {perNight ? <Txt variant="small">{t('booking.rate_one_price')}</Txt> : null}
          <Row>
            <Btn kind="ghost" label={t('common.cancel')} onPress={() => setPanel(null)} style={{ flex: 1 }} />
            <Btn testID="stay-save" label={t('common.save')} onPress={() => void submitStay()} style={{ flex: 1 }} />
          </Row>
        </Card>
      ) : null}

      {/* Optional, only for the profit per guest: never on the bill and never booked. */}
      {canPay && (b.status === 'checked_in' || b.status === 'checked_out') ? (
        panel === 'usage' ? (
          <Card testID="usage-form">
            <Txt variant="h2">{t('booking.usage_title')}</Txt>
            <Info text={t('booking.usage_hint')} />
            <Field testID="usage-elec" label={t('booking.usage_elec')} number={NUMBER_RULES.quantity} value={elecUsed} onChangeText={setElecUsed} />
            <Field testID="usage-water" label={t('booking.usage_water')} hint={t('booking.usage_water_hint')} number={NUMBER_RULES.quantity} value={waterUsed} onChangeText={setWaterUsed} />
            <Row>
              <Btn kind="ghost" label={t('common.cancel')} onPress={() => setPanel(null)} style={{ flex: 1 }} />
              <Btn testID="usage-save" label={t('common.save')} onPress={submitUsage} style={{ flex: 1 }} />
            </Row>
          </Card>
        ) : (
          <Card>
            <ListItem testID="usage-open" left="⚡" title={t('booking.usage_title')} subtitle={usageText || t('common.optional')} right="›" onPress={openUsage} />
          </Card>
        )
      ) : null}

      {canPay ? (
        <Section title="·">
          <Row>
            {correctingLeft ? <Btn small kind="secondary" testID="add-extra-btn" label={`+ ${t('booking.add_extra')}`} onPress={() => router.push(`/booking/${id}/extras`)} /> : null}
            {b.status === 'checked_in' ? <Btn small kind="secondary" testID="add-ride-btn" label={t('booking.add_ride')} onPress={() => router.push(`/booking/${id}/ride`)} /> : null}
            {b.status === 'checked_in' ? <Btn small kind="secondary" testID="discount-btn" label={t('booking.add_discount')} onPress={() => void discount()} /> : null}
            {b.status === 'confirmed' ? <Btn small kind="secondary" testID="deposit-btn" label={t('booking.take_deposit')} onPress={() => setPanel('deposit')} /> : null}
            {live || correctingLeft ? <Btn small kind="secondary" testID="stay-btn" label={t('booking.change_stay')} onPress={() => setPanel('stay')} /> : null}
            {refundable ? <Btn small kind="secondary" testID="refund-btn" label={t('booking.refund')} onPress={() => setPanel('refund')} /> : null}
            {b.status === 'checked_in' && owed.length === 0 ? <Btn small kind="secondary" label={t('booking.check_out')} onPress={() => act(() => checkOut(ctx, id))} /> : null}
            {b.status !== 'confirmed' && folio.lines.some((l) => !l.voided) ? <Btn small kind="secondary" testID="receipt-btn" label={t('booking.issue_receipt')} onPress={makeReceipt} /> : null}
            {b.status === 'confirmed' ? <Btn small kind="ghost" testID="no-show-btn" label={t('booking.no_show')} onPress={() => void cancel(true)} /> : null}
            {b.status === 'confirmed' ? <Btn small kind="ghost" testID="cancel-btn" label={t('booking.cancel_booking')} onPress={() => void cancel(false)} /> : null}
          </Row>
        </Section>
      ) : null}

      {receipts.length > 0 ? (
        <Section title={t('booking.receipts')}>
          <Card>
            {receipts.map((r) => (
              <ListItem key={r.id} title={`${t(r.kind === 'credit_note' ? 'receipt.credit_note' : 'receipt.title')} ${formatReceiptNumber(r.series, r.number)}`} subtitle={r.issued_at.slice(0, 10)} right="›" onPress={() => router.push(`/receipt/${r.id}`)} />
            ))}
          </Card>
        </Section>
      ) : null}

      <Chips<Lang>
        testID="receipt-lang"
        label={t('booking.receipt_language')}
        value={guest?.language ?? null}
        options={LANGS.map((l) => ({ value: l, label: LANG_LABEL[l] }))}
        onChange={(l) => act(() => updateGuest(ctx, b.guest_id, { language: l }))}
      />
      {b.notes ? <Banner tone="ok" text={b.notes} /> : null}
    </Screen>
  );
}
