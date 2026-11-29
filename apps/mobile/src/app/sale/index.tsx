import { BASE_CURRENCY, type ExtraItemRow, defaultExtraName, extrasMenu, fromBase, getRate, listAllExtraItems, priceBasket, rateToDecimal, sellBasket } from '@homey/core';
import { Stack, router, usePreventRemove } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { BackHandler, Platform, Pressable, View } from 'react-native';

import { useAction, useApp, useCtx, useQuery } from '@/lib/app';
import { Banner, Btn, Card, Divider, Field, Info, Line, Row, Screen, Section, Txt, money } from '@/ui';
import { confirm } from '@/ui/dialogs';
import { ProductTiles } from '@/ui/ProductTiles';
import { FOREIGN, type TenderDraft, Tenders, amountText, emptyTender, missingRateOf, paidOf, realTenders } from '@/ui/Tenders';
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
  const [groupId, setGroupId] = useState<string | null>(null);
  const [basket, setBasket] = useState<Basket>({});
  const [step, setStep] = useState<'pick' | 'pay'>('pick');
  const [tenders, setTenders] = useState<TenderDraft[]>([emptyTender()]);
  const [rates, setRates] = useState<Record<string, string>>(() => Object.fromEntries(FOREIGN.map((c) => [c, String(rateToDecimal(getRate(ctx, c) ?? 0) || '')])));
  const [last, setLast] = useState<{ id: string; total: number; tip: number } | null>(null);

  // Rides are arranged from a guest's bill, so only things that are sold show here.
  const items = useQuery(
    (c) => extrasMenu(c, groupId).filter((x) => (x.is_group === 1 ? extrasMenu(c, x.id).some((p) => p.kind === 'simple') : x.kind === 'simple')),
    [groupId],
  );
  const all = useQuery((c) => listAllExtraItems(c));
  const group = groupId ? (all.find((x) => x.id === groupId) ?? null) : null;
  const lines = Object.entries(basket)
    .filter(([, n]) => n > 0)
    .map(([extraItemId, qty]) => ({ extraItemId, qty }));
  const key = JSON.stringify(lines);
  const priced = useQuery((c) => priceBasket(c, lines), [key]);
  const total = priced.totalBase;
  const dirty = lines.length > 0;

  const ratesE6 = useMemo(() => {
    const out: Record<string, number> = { LKR: 1_000_000 };
    for (const c of FOREIGN) {
      const n = Number(rates[c]);
      if (n > 0) out[c] = Math.round(n * 1_000_000);
    }
    return out;
  }, [rates]);
  const paid = paidOf(tenders, ratesE6);
  const short = total - paid;
  const tip = paid > total ? paid - total : 0;
  const missingRate = missingRateOf(tenders, ratesE6);
  const foreignUsed = FOREIGN.filter((c) => tenders.some((x) => x.currency === c));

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
    if (item.is_group === 1) return setGroupId(item.id);
    setLast(null);
    setBasket((b) => ({ ...b, [item.id]: Math.max(0, (b[item.id] ?? 0) + n) }));
  };
  const badge = (item: ExtraItemRow) => (item.is_group === 1 ? all.filter((p) => p.parent_id === item.id).reduce((s, p) => s + (basket[p.id] ?? 0), 0) : (basket[item.id] ?? 0));

  const toPay = () => {
    setTenders([{ amount: amountText(total), currency: BASE_CURRENCY, method: 'cash' }]);
    setStep('pay');
  };

  const sell = () => {
    const result = act(() =>
      sellBasket(ctx, { lines, tenders: realTenders(tenders), rates: Object.fromEntries(foreignUsed.filter((c) => ratesE6[c]).map((c) => [c, ratesE6[c]])) }),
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
            <Btn testID="sale-confirm" label={t('booking.sale_confirm')} disabled={short > 0 || !!missingRate || paid === 0} onPress={sell} />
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
                {t('booking.or_in', { amount: money(fromBase(total, c, ratesE6[c]), c) })}
              </Txt>
            ))}
          </Row>
        </Card>
        <Section title={t('booking.sale_received')}>
          <Tenders tenders={tenders} onChange={setTenders} ratesE6={ratesE6} remaining={short} />
          {foreignUsed.map((c) => (
            <Field key={c} testID={`rate-${c}`} label={t('common.rate_for', { currency: c })} keyboardType="decimal-pad" value={rates[c] ?? ''} onChangeText={(v) => setRates({ ...rates, [c]: v })} selectTextOnFocus />
          ))}
        </Section>
        {tip > 0 ? (
          <Card testID="tip-card">
            <Txt bold variant="h2" testID="tip-line">
              {t('booking.tip_is', { amount: money(tip) })}
            </Txt>
            <Info text={t('booking.tip_is_hint')} />
          </Card>
        ) : null}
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
      {group ? (
        <>
          <Btn testID="sale-back" kind="secondary" label={`‹ ${t('booking.all_products')}`} onPress={() => setGroupId(null)} />
          <Txt variant="h2">{`${icon(group.icon)} ${nameOf(group)}`}</Txt>
        </>
      ) : null}
      <ProductTiles items={items} testPrefix="sale" onPress={(item) => add(item, 1)} onMinus={(item) => add(item, -1)} badge={badge} />
    </Screen>
  );
}
