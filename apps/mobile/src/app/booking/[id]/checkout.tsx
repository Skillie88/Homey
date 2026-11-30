import {
  BASE_CURRENCY,
  type CheckoutDraft,
  LANGS,
  LANG_LABEL,
  type Lang,
  addDiscount,
  checkOut,
  clearCheckoutDraft,
  fromBaseCovering,
  getFolio,
  getRate,
  issueReceipt,
  loadCheckoutDraft,
  previewCheckout,
  rateToDecimal,
  saveCheckoutDraft,
  takePayment,
} from '@homey/core';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';

import { useAction, useApp, useCtx, useQuery } from '@/lib/app';
import { Banner, Btn, Card, Chips, Field, Line, MoneyField, Row, Screen, Section, Txt, amountOf, money } from '@/ui';
import { confirm, notify } from '@/ui/dialogs';
import { RateFields } from '@/ui/RateFields';
import { FOREIGN, type TenderDraft, Tenders, TipCard, emptyTender, paymentFields, ratesOnScreen, realTenders } from '@/ui/Tenders';
import { moneyRule, valueOf } from '@/ui/numbers';
import { useNumberCheck } from '@/ui/useNumbers';
import { colors } from '@/ui/theme';

const CURRENCIES = ['LKR', 'USD', 'EUR'].map((c) => ({ value: c, label: c }));

export default function CheckoutScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useApp();
  const ctx = useCtx();
  const act = useAction();
  const check = useNumberCheck();
  const folio = useQuery((c) => getFolio(c, id), [id]);
  const b = folio.booking;
  const guestLang = useQuery((c) => c.db.scalar<Lang | null>('SELECT language FROM guests WHERE id = ?', [b.guest_id], null), [b.guest_id]);
  const propertyLang = useQuery((c) => c.db.scalar<Lang>('SELECT default_language FROM property WHERE id = ?', [c.propertyId], 'en'));

  // The draft lives in the database, so a language switch, a phone call or an app kill loses nothing.
  const saved = useMemo(() => loadCheckoutDraft(ctx.db, id), [ctx, id]);
  const [tenders, setTenders] = useState<TenderDraft[]>(saved?.tenders ?? [emptyTender()]);
  const [rates, setRates] = useState<Record<string, string>>(
    saved?.rates ?? Object.fromEntries(FOREIGN.map((c) => [c, String(rateToDecimal(getRate(ctx, c) ?? (b.currency === c ? b.fx_rate_e6 : 0)) || '')])),
  );
  const [tip, setTip] = useState(saved?.tip ?? '');
  const [tipCurrency, setTipCurrency] = useState(saved?.tipCurrency ?? BASE_CURRENCY);
  const [discount, setDiscount] = useState(saved?.discount ?? '');
  const [discountReason, setDiscountReason] = useState(saved?.discountReason ?? '');
  const [receiptLanguage, setReceiptLanguage] = useState<Lang>(saved?.receiptLanguage ?? guestLang ?? propertyLang);
  const done = useRef(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (!done.current) saveCheckoutDraft(ctx.db, id, { tenders, rates, tip, tipCurrency, discount, discountReason, receiptLanguage });
    }, 400);
    return () => clearTimeout(timer);
  }, [ctx, id, tenders, rates, tip, tipCurrency, discount, discountReason, receiptLanguage]);

  const usesForeign = (cur: string) => folio.balances.some((x) => x.currency === cur) || tenders.some((x) => x.currency === cur && x.amount);

  const ratesE6 = useMemo(() => ratesOnScreen(rates), [rates]);
  // Only what the number rule takes reaches the preview; the field itself says what it refuses.
  const discountMinor = valueOf(discount, moneyRule(b.currency), 0);
  const typedRates = Object.fromEntries(FOREIGN.filter((c) => ratesE6[c]).map((c) => [c, ratesE6[c]]));
  // The core works out what "Confirm" will post (discount with its service charge and tax, deposits
  // first, then the tenders); the screen only shows it.
  const preview = useQuery((c) => previewCheckout(c, id, { discountMinor, tenders: realTenders(tenders), rates: typedRates }), [id, discountMinor, JSON.stringify(tenders), JSON.stringify(typedRates)]);
  const { due, paid, remaining, credit } = preview;
  // Paid above what is due: a tip, the owner's income (not a credit, no change handed back).
  const tipOver = preview.tip;
  // A discount is never more than the bill (the core refuses it); the field says so.
  const discountError = preview.discountTooLarge ? t('errors.discount_too_large') : undefined;
  const missingRate = [...folio.balances.map((x) => x.currency), ...tenders.filter((x) => x.amount).map((x) => x.currency)].find((c) => c !== BASE_CURRENCY && !ratesE6[c]);

  const submit = async () => {
    if (!check(...paymentFields(tenders, rates), [discount, moneyRule(b.currency)], [tip, moneyRule(tipCurrency)])) return;
    if (discountError) return void notify(discountError);
    const real = realTenders(tenders);
    if (remaining > 0 && !(await confirm(t('booking.confirm_short', { amount: money(remaining) }), { danger: true, confirmLabel: t('booking.confirm_payment') }))) return;
    // A tip larger than the bill and than a 5,000 note is most likely a slip (money in the wrong currency): asked once.
    if (preview.askTip && !(await confirm(t('booking.tip_ask', { amount: money(tipOver) })))) return;
    const tipMinor = amountOf(tip || '0', tipCurrency) ?? 0;
    const receipt = act(() =>
      ctx.db.tx(() => {
        if (discountMinor > 0) addDiscount(ctx, { bookingId: id, amountMinor: discountMinor, currency: b.currency, reason: discountReason.trim() || t('booking.add_discount') });
        if (real.length > 0 || tipMinor > 0) {
          takePayment(ctx, {
            bookingId: id,
            tenders: real,
            rates: typedRates,
            overpaidAsTip: true,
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
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
            <Txt bold testID="remaining-label" style={{ flex: 1 }}>
              {remaining > 0 ? t('booking.remaining') : tipOver > 0 ? t('booking.tip_label') : credit > 0 ? t('common.credit') : t('common.settled')}
            </Txt>
            <Txt bold testID="remaining-amount" color={remaining > 0 || credit > 0 ? colors.danger : colors.ok} style={{ flexShrink: 0, textAlign: 'right' }}>
              {remaining > 0 ? money(remaining) : tipOver > 0 ? money(tipOver) : credit > 0 ? money(credit) : '✓'}
            </Txt>
          </View>
          <Btn testID="confirm-payment" label={b.status === 'checked_in' ? t('booking.checkout_pay') : t('booking.confirm_payment')} disabled={!!missingRate || !!discountError} onPress={() => void submit()} />
        </>
      }>
      <Stack.Screen options={{ title: `${t('booking.checkout_title')} · ${b.guest_name}` }} />

      {/* What the core works out is shown as it is: below zero it is credit for the guest, never "settled". */}
      <Card testID="due-card">
        <Txt variant="label">{due < 0 ? t('common.credit') : t('booking.due_now')}</Txt>
        <Txt variant="huge" testID="due-lkr" color={due < 0 ? colors.danger : undefined}>
          {money(Math.abs(due))}
        </Txt>
        {due > 0 ? (
          <Row>
            {FOREIGN.filter((c) => ratesE6[c]).map((c) => (
              <Txt key={c} testID={`due-${c}`} color={colors.muted}>
                {t('booking.or_in', { amount: money(fromBaseCovering(due, c, ratesE6[c]), c) })}
              </Txt>
            ))}
          </Row>
        ) : null}
        {due === 0 && paid === 0 ? <Banner tone="ok" text={t('booking.nothing_due')} /> : null}
      </Card>

      <Section title={t('booking.rates_today')}>
        <RateFields currencies={FOREIGN} used={FOREIGN.filter(usesForeign)} rates={rates} onChange={setRates} missing={missingRate} />
      </Section>

      <Section title={t('booking.paying_with')}>
        <Tenders tenders={tenders} onChange={setTenders} ratesE6={ratesE6} remaining={remaining} />
        <TipCard tip={tipOver} />
      </Section>

      <Section title={`${t('booking.add_discount')} (${t('common.optional')})`}>
        <MoneyField testID="discount-amount" label={t('booking.discount_amount')} currency={b.currency} value={discount} onChangeText={setDiscount} placeholder="0" error={discountError} />
        {discountMinor > 0 ? <Field label={t('booking.discount_reason')} value={discountReason} onChangeText={setDiscountReason} /> : null}
      </Section>

      <Section title={`${t('booking.tip')} (${t('common.optional')})`}>
        <MoneyField testID="tip-amount" label={t('common.amount')} currency={tipCurrency} value={tip} onChangeText={setTip} placeholder="0" hint={t('booking.tip_hint')} />
        <Chips value={tipCurrency} options={CURRENCIES} onChange={setTipCurrency} />
      </Section>

      <Chips<Lang> testID="receipt-language" label={t('booking.receipt_language')} value={receiptLanguage} options={LANGS.map((l) => ({ value: l, label: LANG_LABEL[l] }))} onChange={setReceiptLanguage} />

      <Card>
        <Line label={due < 0 ? t('common.credit') : t('booking.due_now')} value={money(Math.abs(due))} />
        <Line label={t('booking.payments')} value={money(paid)} />
        {remaining > 0 ? <Line bold tone="danger" label={t('booking.remaining')} value={money(remaining)} /> : null}
        {tipOver > 0 ? <Line bold tone="ok" label={t('booking.tip_label')} value={money(tipOver)} /> : null}
        {remaining <= 0 && credit > 0 ? <Line bold tone="danger" label={t('common.credit')} value={money(credit)} /> : null}
      </Card>
    </Screen>
  );
}
