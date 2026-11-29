import { BASE_CURRENCY, cancelSale, correctSale, correctionTenders, defaultExtraName, getRate, getSale, issueSaleReceipt, priceBasket, rateToDecimal } from '@homey/core';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

import { useAction, useApp, useCan, useCtx, useQuery } from '@/lib/app';
import { Banner, Btn, Card, Divider, Field, Info, Line, Screen, Section, Txt, money } from '@/ui';
import { confirm, notify } from '@/ui/dialogs';
import { FOREIGN, type TenderDraft, Tenders, amountText, missingRateOf, paidOf, realTenders } from '@/ui/Tenders';
import { colors, icon, space } from '@/ui/theme';

const qtyText = (milli: number) => (milli % 1000 === 0 ? String(milli / 1000) : (milli / 1000).toFixed(2));

/** One walk-in sale: what was sold, how it was paid, its receipt, and changing or cancelling it. */
export default function SaleDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, lang } = useApp();
  const ctx = useCtx();
  const act = useAction();
  const canChange = useCan('checkout');
  const sale = useQuery((c) => getSale(c, id), [id]);
  const [editing, setEditing] = useState(false);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [tenders, setTenders] = useState<TenderDraft[]>([]);
  const [touched, setTouched] = useState(false);
  const [rates, setRates] = useState<Record<string, string>>({});

  const lines = sale.lines.filter((l) => l.extraItemId).map((l) => ({ extraItemId: l.extraItemId!, qtyMilli: Math.round((qty[l.extraItemId!] ?? l.qtyMilli / 1000) * 1000) }));
  const kept = lines.filter((l) => l.qtyMilli > 0);
  const key = JSON.stringify(kept);
  const newTotal = useQuery((c) => (kept.length ? priceBasket(c, kept.map((l) => ({ ...l, unitPriceMinor: sale.lines.find((x) => x.extraItemId === l.extraItemId)?.unitPriceMinor })), sale.date).totalBase : 0), [key, sale]);
  const ratesE6 = useMemo(() => {
    const out: Record<string, number> = { LKR: 1_000_000 };
    for (const c of FOREIGN) {
      const n = Number(rates[c]);
      if (n > 0) out[c] = Math.round(n * 1_000_000);
    }
    return out;
  }, [rates]);
  const paid = paidOf(tenders, ratesE6);
  const short = newTotal - paid;
  const tip = paid > newTotal ? paid - newTotal : 0;
  const missingRate = missingRateOf(tenders, ratesE6);
  const foreignUsed = FOREIGN.filter((c) => tenders.some((x) => x.currency === c));

  const nameOf = (l: { key: string | null; name: string | null }) => defaultExtraName(l.key, l.name, lang) ?? l.name ?? '';
  const toDrafts = (list: ReturnType<typeof correctionTenders>): TenderDraft[] => list.map((x) => ({ amount: amountText(x.amountMinor), currency: x.currency, method: x.method }));

  const startEdit = () => {
    setQty(Object.fromEntries(sale.lines.map((l) => [l.extraItemId ?? l.id, l.qtyMilli / 1000])));
    setTenders(toDrafts(correctionTenders(ctx, id, sale.lines.map((l) => ({ extraItemId: l.extraItemId!, qtyMilli: l.qtyMilli })))));
    setRates(Object.fromEntries(FOREIGN.map((c) => [c, String(rateToDecimal(sale.payments.find((p) => p.currency === c)?.rateE6 ?? getRate(ctx, c) ?? 0) || '')])));
    setTouched(false);
    setEditing(true);
  };

  const step = (extraItemId: string, n: number) => {
    const next = { ...qty, [extraItemId]: Math.max(0, (qty[extraItemId] ?? 0) + n) };
    setQty(next);
    // Until the owner types a payment, it follows the basket: the tip stays, the difference goes back.
    const basket = lines.map((l) => ({ extraItemId: l.extraItemId, qtyMilli: Math.round((next[l.extraItemId] ?? 0) * 1000) })).filter((l) => l.qtyMilli > 0);
    if (!touched && basket.length > 0) setTenders(toDrafts(correctionTenders(ctx, id, basket)));
  };

  const save = () => {
    const rateMap = Object.fromEntries(foreignUsed.filter((c) => ratesE6[c]).map((c) => [c, ratesE6[c]]));
    const next = act(() => correctSale(ctx, id, { lines: kept, tenders: realTenders(tenders), rates: rateMap }));
    if (next) router.replace(`/sale/${next}`);
  };

  const cancel = async () => {
    if (!(await confirm(t('booking.sale_cancel_ask'), { danger: true, confirmLabel: t('booking.sale_cancel') }))) return;
    if (act(() => (cancelSale(ctx, id), true))) {
      await notify(t('booking.sale_cancelled'));
      router.back();
    }
  };

  const receipt = () => {
    const row = act(() => issueSaleReceipt(ctx, id, { language: lang }));
    if (row) router.push(`/receipt/${row.id}`);
  };

  const title = `${t('booking.sale_title_at', { time: sale.time })}${sale.date !== ctx.today() ? ` · ${sale.date}` : ''}`;

  if (editing) {
    return (
      <Screen
        footer={
          <>
            <Line bold label={t('booking.sale_total')} value={money(newTotal)} />
            {short > 0 && kept.length > 0 ? <Line bold tone="danger" label={t('booking.sale_short')} value={money(short)} /> : null}
            {tip > 0 ? <Line bold tone="ok" label={t('booking.tip_label')} value={money(tip)} /> : null}
            <Btn testID="sale-save" label={t('booking.sale_save')} disabled={kept.length === 0 || short > 0 || !!missingRate || paid === 0} onPress={save} />
            <Btn small kind="ghost" testID="sale-keep" label={t('booking.sale_keep')} onPress={() => setEditing(false)} />
          </>
        }>
        <Stack.Screen options={{ title }} />
        <Info text={t('booking.sale_change_hint')} />
        <Section title={t('booking.sale_items')}>
          <Card testID="sale-edit-lines">
            {sale.lines.map((l, i) => {
              const n = qty[l.extraItemId ?? l.id] ?? 0;
              return (
                <View key={l.id}>
                  {i > 0 ? <Divider /> : null}
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                    <Txt bold style={{ flex: 1, color: n === 0 ? colors.muted : colors.text }}>{`${icon(l.icon ?? '')} ${nameOf(l)}`}</Txt>
                    <Round testID={`edit-minus-${i}`} label="−" onPress={() => step(l.extraItemId ?? l.id, -1)} />
                    <Txt bold testID={`edit-qty-${i}`} style={{ minWidth: 28, textAlign: 'center' }}>
                      {String(n)}
                    </Txt>
                    <Round testID={`edit-plus-${i}`} label="+" onPress={() => step(l.extraItemId ?? l.id, 1)} />
                  </View>
                </View>
              );
            })}
          </Card>
        </Section>
        <Section title={t('booking.sale_paid')}>
          <Tenders
            tenders={tenders}
            onChange={(next) => {
              setTouched(true);
              setTenders(next);
            }}
            ratesE6={ratesE6}
            remaining={short}
          />
          {foreignUsed.map((c) => (
            <Field key={c} testID={`rate-${c}`} label={t('common.rate_for', { currency: c })} keyboardType="decimal-pad" value={rates[c] ?? ''} onChangeText={(v) => setRates({ ...rates, [c]: v })} selectTextOnFocus />
          ))}
        </Section>
        {kept.length === 0 ? <Banner text={t('errors.empty_basket')} /> : null}
      </Screen>
    );
  }

  return (
    <Screen
      footer={
        sale.live ? (
          <>
            <Btn testID="sale-receipt" label={t('booking.sale_receipt')} onPress={receipt} />
            {canChange && !sale.locked ? <Btn testID="sale-edit" kind="secondary" label={t('booking.sale_change')} onPress={startEdit} /> : null}
          </>
        ) : null
      }>
      <Stack.Screen options={{ title }} />
      {!sale.live ? <Banner tone="danger" text={t('booking.sale_not_live')} /> : null}
      {sale.live && sale.locked ? <Banner text={t('booking.sale_locked')} /> : null}
      <Section title={t('booking.sale_items')}>
        <Card testID="sale-lines">
          {sale.lines.map((l, i) => (
            <View key={l.id}>
              {i > 0 ? <Divider /> : null}
              <Line label={`${qtyText(l.qtyMilli)} × ${icon(l.icon ?? '')} ${nameOf(l)}`} value={money(l.grossMinor, l.currency)} />
            </View>
          ))}
          <Divider />
          <Line bold label={t('booking.sale_total')} value={money(sale.totalBase)} />
        </Card>
      </Section>
      <Section title={t('booking.sale_paid')}>
        <Card testID="sale-payments">
          {sale.payments.map((p) => (
            <Line key={p.id} label={`${t(`methods.${p.method}`)}${p.currency !== BASE_CURRENCY ? ` @ ${rateToDecimal(p.rateE6).toFixed(2)}` : ''}`} value={money(p.amountMinor, p.currency)} />
          ))}
          {sale.tip > 0 ? (
            <>
              <Divider />
              <Line bold tone="ok" label={t('booking.tip_label')} value={money(sale.tip)} />
            </>
          ) : null}
        </Card>
      </Section>
      {sale.live && canChange && !sale.locked ? <Btn testID="sale-cancel" small kind="ghost" label={t('booking.sale_cancel')} onPress={() => void cancel()} /> : null}
    </Screen>
  );
}

function Round({ label, onPress, testID }: { label: string; onPress(): void; testID: string }) {
  return (
    <Pressable testID={testID} accessibilityRole="button" onPress={onPress} hitSlop={6} style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 2, borderColor: colors.primary, alignItems: 'center', justifyContent: 'center' }}>
      <Txt bold color={colors.primary}>
        {label}
      </Txt>
    </Pressable>
  );
}
