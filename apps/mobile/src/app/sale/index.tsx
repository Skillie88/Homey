import { BASE_CURRENCY, type ExtraItemRow, defaultExtraName, fromBaseCovering, getRate, listAllExtraItems, previewSale, priceBasket, rateToDecimal, sellBasket } from '@homey/core';
import { Stack, router, usePreventRemove } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { BackHandler, Platform, Pressable, View } from 'react-native';

import { useAction, useApp, useCtx, useQuery } from '@/lib/app';
import { Banner, Btn, Card, Divider, Info, Line, Row, Screen, Section, Txt, money } from '@/ui';
import { confirm } from '@/ui/dialogs';
import { ProductMenu } from '@/ui/ProductMenu';
import { RateFields } from '@/ui/RateFields';
import { FOREIGN, type TenderDraft, Tenders, TipCard, amountText, emptyTender, missingRateOf, paymentFields, ratesOnScreen, realTenders } from '@/ui/Tenders';
import { useNumberCheck } from '@/ui/useNumbers';
import { colors, icon, space } from '@/ui/theme';

type Basket = Record<string, number>;

/**
 * Sale to someone who is not staying: tap products into a basket (a count on each tile, "−" takes
 * one back), then one button takes the payment for everything. Nothing is booked before "Confirm sale".
 */
export default function SaleScreen() {
  const { t, lang } = useApp();
  const ctx = useCtx();
  const act = useAction();
  const check = useNumberCheck();
  const [groupId, setGroupId] = useState<string | null>(null);
  const [basket, setBasket] = useState<Basket>({});
  const [step, setStep] = useState<'pick' | 'pay'>('pick');
  const [tenders, setTenders] = useState<TenderDraft[]>([emptyTender()]);
  const [rates, setRates] = useState<Record<string, string>>(() => Object.fromEntries(FOREIGN.map((c) => [c, String(rateToDecimal(getRate(ctx, c) ?? 0) || '')])));
  const [last, setLast] = useState<{ id: string; total: number; tip: number } | null>(null);

  const all = useQuery((c) => listAllExtraItems(c));
  const lines = Object.entries(basket)
    .filter(([, n]) => n > 0)
    .map(([extraItemId, qty]) => ({ extraItemId, qty }));
  const key = JSON.stringify(lines);
  const priced = useQuery((c) => priceBasket(c, lines), [key]);
  const total = priced.totalBase;
  const dirty = lines.length > 0;

  const ratesE6 = useMemo(() => ratesOnScreen(rates), [rates]);
  const missingRate = missingRateOf(tenders, ratesE6);
  const foreignUsed = FOREIGN.filter((c) => tenders.some((x) => x.currency === c));
  const saleRates = Object.fromEntries(foreignUsed.filter((c) => ratesE6[c]).map((c) => [c, ratesE6[c]]));
  // The core says what "Confirm sale" will book: what is short, the tip, and rounding that is no tip.
  const pay = useQuery((c) => (step === 'pay' ? previewSale(c, { lines, tenders: realTenders(tenders), rates: saleRates }) : null), [step, key, JSON.stringify(tenders), JSON.stringify(saleRates)]);
  const paid = pay?.paidBase ?? 0;
  const short = pay?.short ?? total;
  const tip = pay?.tip ?? 0;

  useEffect(() => {
    if (Platform.OS === 'web' || (!groupId && step === 'pick')) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => (step === 'pay' ? setStep('pick') : setGroupId(null), true));
    return () => sub.remove();
  }, [groupId, step]);

  // Leaving with products picked and not sold asks once.
  const letGo = usePreventRemove(dirty, ({ repeat }) => {
    void confirm(t('booking.sale_leave'), { danger: true, confirmLabel: t('booking.sale_leave_ok') }).then((ok) => {
      if (!ok) return;
      letGo();
      repeat();
    });
  });

  const nameOf = (item: Pick<ExtraItemRow, 'key' | 'name'>) => defaultExtraName(item.key, item.name, lang) ?? item.name;
  const add = (item: ExtraItemRow, n: number) => {
    setLast(null);
    setBasket((b) => ({ ...b, [item.id]: Math.max(0, (b[item.id] ?? 0) + n) }));
  };

  const toPay = () => {
    setTenders([{ amount: amountText(total), currency: BASE_CURRENCY, method: 'cash', prefilled: true }]);
    setStep('pay');
  };

  const sell = async () => {
    if (!check(...paymentFields(tenders, rates))) return;
    // A tip larger than the basket and than a 5,000 note is most likely a slip: asked once.
    if (pay?.askTip && !(await confirm(t('booking.tip_ask', { amount: money(tip) })))) return;
    const result = act(() =>
      sellBasket(ctx, { lines, tenders: realTenders(tenders), rates: saleRates }),
    );
    if (!result) return;
    setLast({ id: result.saleId, total: result.dueBase, tip: result.tip });
    setBasket({});
    setGroupId(null);
    setTenders([emptyTender()]);
    setStep('pick');
  };

  if (step === 'pay') {
    return (
      <Screen
        footer={
          <>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Txt bold testID="sale-pay-label">
                {short > 0 ? t('booking.sale_short') : tip > 0 ? t('booking.tip_label') : t('common.settled')}
              </Txt>
              <Txt bold testID="sale-pay-amount" color={short > 0 ? colors.danger : colors.ok}>
                {short > 0 ? money(short) : tip > 0 ? money(tip) : '✓'}
              </Txt>
            </View>
            <Btn testID="sale-confirm" label={t('booking.sale_confirm')} disabled={short > 0 || !!missingRate || paid === 0} onPress={() => void sell()} />
            <Btn testID="sale-back-to-basket" small kind="ghost" label={`‹ ${t('booking.sale_back')}`} onPress={() => setStep('pick')} />
          </>
        }>
        <Stack.Screen options={{ title: t('booking.sale_title') }} />
        <Card testID="sale-due">
          <Txt variant="label">{t('booking.sale_total')}</Txt>
          <Txt variant="huge" testID="sale-due-lkr">
            {money(total)}
          </Txt>
          <Row>
            {FOREIGN.filter((c) => ratesE6[c]).map((c) => (
              <Txt key={c} color={colors.muted}>
                {t('booking.or_in', { amount: money(fromBaseCovering(total, c, ratesE6[c]), c) })}
              </Txt>
            ))}
          </Row>
        </Card>
        <Section title={t('booking.sale_received')}>
          <Tenders tenders={tenders} onChange={setTenders} ratesE6={ratesE6} remaining={pay ? pay.dueBase - pay.paidBase : total} />
          <RateFields currencies={foreignUsed} rates={rates} onChange={setRates} missing={missingRate} />
        </Section>
        <TipCard tip={tip} />
      </Screen>
    );
  }

  return (
    <Screen
      footer={
        <>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Txt bold>{t('booking.sale_total')}</Txt>
            <Txt bold testID="sale-total">
              {money(total)}
            </Txt>
          </View>
          <Btn testID="sale-pay" label={t('booking.sale_pay')} disabled={!dirty} onPress={toPay} />
        </>
      }>
      <Stack.Screen options={{ title: t('booking.sale_title') }} />
      <Info text={t('booking.sale_hint')} />
      {last ? (
        <Banner
          tone="ok"
          text={`${t('booking.sale_sold', { amount: money(last.total) })}${last.tip > 0 ? ` · ${t('booking.tip_is', { amount: money(last.tip) })}` : ''}`}
          action={t('booking.sale_open')}
          onPress={() => router.push(`/sale/${last.id}`)}
        />
      ) : null}
      {dirty ? (
        <Card testID="sale-basket">
          {priced.lines.map((l, i) => {
            const item = all.find((x) => x.id === l.extraItemId);
            if (!item) return null;
            return (
              <View key={l.extraItemId}>
                {i > 0 ? <Divider /> : null}
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                  <Pressable testID={`basket-minus-${i}`} accessibilityRole="button" onPress={() => add(item, -1)} style={{ width: 40, height: 40, borderRadius: 20, borderWidth: 2, borderColor: colors.primary, alignItems: 'center', justifyContent: 'center' }}>
                    <Txt bold color={colors.primary}>
                      −
                    </Txt>
                  </Pressable>
                  <View style={{ flex: 1 }}>
                    <Line label={`${l.qtyMilli / 1000} × ${icon(item.icon)} ${nameOf(item)}`} value={money(l.grossMinor, l.currency)} />
                  </View>
                </View>
              </View>
            );
          })}
        </Card>
      ) : (
        <Txt variant="small">{t('booking.sale_pick')}</Txt>
      )}
      {/* Rides are arranged from a guest's bill, so only things that are sold show here. */}
      <ProductMenu soldOnly groupId={groupId} onGroup={setGroupId} testPrefix="sale" counts={basket} onPick={(item) => add(item, 1)} onMinus={(item) => add(item, -1)} />
    </Screen>
  );
}
