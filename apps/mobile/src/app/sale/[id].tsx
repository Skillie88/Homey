import { BASE_CURRENCY, type ExtraItemRow, cancelSale, correctSale, correctionTenders, defaultExtraName, getRate, getSale, issueSaleReceipt, listAllExtraItems, moneyOutOnUndo, previewSale, rateToDecimal } from '@homey/core';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { BackHandler, Platform, Pressable, View } from 'react-native';

import { useAction, useApp, useCan, useCtx, useQuery } from '@/lib/app';
import { Banner, Btn, Card, Divider, Info, Line, Screen, Section, Txt, money } from '@/ui';
import { confirm, notify } from '@/ui/dialogs';
import { drawersAllow } from '@/ui/drawer';
import { ProductMenu } from '@/ui/ProductMenu';
import { RateFields } from '@/ui/RateFields';
import { FOREIGN, type TenderDraft, Tenders, TipCard, amountText, missingRateOf, paymentFields, ratesOnScreen, realTenders } from '@/ui/Tenders';
import { useNumberCheck } from '@/ui/useNumbers';
import { colors, icon, space } from '@/ui/theme';

const qtyText = (milli: number) => (milli % 1000 === 0 ? String(milli / 1000) : (milli / 1000).toFixed(2));

/** One walk-in sale: what was sold, how it was paid, its receipt, and changing or cancelling it. */
export default function SaleDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, lang } = useApp();
  const ctx = useCtx();
  const act = useAction();
  const check = useNumberCheck();
  const canChange = useCan('checkout');
  const sale = useQuery((c) => getSale(c, id), [id]);
  const [editing, setEditing] = useState(false);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [tenders, setTenders] = useState<TenderDraft[]>([]);
  const [touched, setTouched] = useState(false);
  const [rates, setRates] = useState<Record<string, string>>({});
  // Products put on the sale while changing it (forgot the soft drink), and the product menu for them.
  const [added, setAdded] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const [groupId, setGroupId] = useState<string | null>(null);
  const all = useQuery((c) => listAllExtraItems(c));

  const ids = [...sale.lines.filter((l) => l.extraItemId).map((l) => l.extraItemId!), ...added];
  const basketOf = (q: Record<string, number>, list: string[]) =>
    list.map((extraItemId) => ({ extraItemId, qtyMilli: Math.round((q[extraItemId] ?? (sale.lines.find((l) => l.extraItemId === extraItemId)?.qtyMilli ?? 0) / 1000) * 1000) }));
  const lines = basketOf(qty, ids);
  const kept = lines.filter((l) => l.qtyMilli > 0);
  const key = JSON.stringify(kept);
  const ratesE6 = useMemo(() => ratesOnScreen(rates), [rates]);
  const missingRate = missingRateOf(tenders, ratesE6);
  const foreignUsed = FOREIGN.filter((c) => tenders.some((x) => x.currency === c));
  const saleRates = Object.fromEntries(foreignUsed.filter((c) => ratesE6[c]).map((c) => [c, ratesE6[c]]));
  // The core says what "Save" will book for the sale as it should be (at the prices it was sold at).
  const pay = useQuery(
    (c) => previewSale(c, { lines: kept.map((l) => ({ ...l, unitPriceMinor: sale.lines.find((x) => x.extraItemId === l.extraItemId)?.unitPriceMinor })), tenders: realTenders(tenders), rates: saleRates, date: sale.date }),
    [key, sale, JSON.stringify(tenders), JSON.stringify(saleRates)],
  );
  const newTotal = pay.dueBase;
  const paid = pay.paidBase;
  const short = pay.short;
  const tip = pay.tip;

  const nameOf = (l: { key: string | null; name: string | null }) => defaultExtraName(l.key, l.name, lang) ?? l.name ?? '';
  const newRows = added.map((x) => all.find((p) => p.id === x)).filter((p): p is ExtraItemRow => !!p);
  const toDrafts = (list: ReturnType<typeof correctionTenders>): TenderDraft[] => list.map((x) => ({ amount: amountText(x.amountMinor), currency: x.currency, method: x.method, prefilled: true }));

  const startEdit = () => {
    setQty(Object.fromEntries(sale.lines.map((l) => [l.extraItemId ?? l.id, l.qtyMilli / 1000])));
    setTenders(toDrafts(correctionTenders(ctx, id, sale.lines.map((l) => ({ extraItemId: l.extraItemId!, qtyMilli: l.qtyMilli })))));
    setRates(Object.fromEntries(FOREIGN.map((c) => [c, String(rateToDecimal(sale.payments.find((p) => p.currency === c)?.rateE6 ?? getRate(ctx, c) ?? 0) || '')])));
    setTouched(false);
    setAdded([]);
    setPicking(false);
    setGroupId(null);
    setEditing(true);
  };

  const step = (extraItemId: string, n: number, list = ids) => {
    const next = { ...qty, [extraItemId]: Math.max(0, (qty[extraItemId] ?? 0) + n) };
    setQty(next);
    // Until the owner types a payment, it follows the basket: the tip stays, the difference goes back.
    const basket = basketOf(next, list).filter((l) => l.qtyMilli > 0);
    if (!touched && basket.length > 0) setTenders(toDrafts(correctionTenders(ctx, id, basket)));
  };

  /** A product from the menu: one more of it on the sale (a new line when it was not on it), back to the lines. */
  const pick = (item: ExtraItemRow) => {
    const list = ids.includes(item.id) ? ids : [...ids, item.id];
    if (list !== ids) setAdded([...added, item.id]);
    step(item.id, 1, list);
    setGroupId(null);
    setPicking(false);
  };

  // Android back in the product menu closes the group first, then the menu; the change stays open.
  useEffect(() => {
    if (Platform.OS === 'web' || !picking) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => (groupId ? setGroupId(null) : setPicking(false), true));
    return () => sub.remove();
  }, [picking, groupId]);

  const save = async () => {
    if (!check(...paymentFields(tenders, rates))) return;
    if (pay.askTip && !(await confirm(t('booking.tip_ask', { amount: money(tip) })))) return;
    // Money handed back comes out of the drawer: asked first when the drawer holds less.
    if (!(await drawersAllow(ctx, t, moneyOutOnUndo(ctx, { sale: id, lines: kept, tenders: realTenders(tenders) })))) return;
    const next = act(() => correctSale(ctx, id, { lines: kept, tenders: realTenders(tenders), rates: saleRates }));
    if (next) router.replace(`/sale/${next}`);
  };

  const cancel = async () => {
    if (!(await confirm(t('booking.sale_cancel_ask'), { danger: true, confirmLabel: t('booking.sale_cancel') }))) return;
    if (!(await drawersAllow(ctx, t, moneyOutOnUndo(ctx, { sale: id })))) return;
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

  if (editing && picking) {
    return (
      <Screen footer={<Btn testID="sale-add-close" kind="ghost" label={`‹ ${t('common.back')}`} onPress={() => (setGroupId(null), setPicking(false))} />}>
        <Stack.Screen options={{ title }} />
        <Txt variant="h2">{`+ ${t('booking.sale_add_product')}`}</Txt>
        <ProductMenu soldOnly groupId={groupId} onGroup={setGroupId} testPrefix="add" counts={qty} onPick={pick} />
      </Screen>
    );
  }

  if (editing) {
    return (
      <Screen
        footer={
          <>
            <Line bold label={t('booking.sale_total')} value={money(newTotal)} />
            {short > 0 && kept.length > 0 ? <Line bold tone="danger" label={t('booking.sale_short')} value={money(short)} /> : null}
            {tip > 0 ? <Line bold tone="ok" label={t('booking.tip_label')} value={money(tip)} /> : null}
            <Btn testID="sale-save" label={t('booking.sale_save')} disabled={kept.length === 0 || short > 0 || !!missingRate || paid === 0} onPress={() => void save()} />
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
            {newRows.map((p, j) => {
              const i = sale.lines.length + j;
              const n = qty[p.id] ?? 0;
              return (
                <View key={p.id}>
                  <Divider />
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                    <Txt bold style={{ flex: 1, color: n === 0 ? colors.muted : colors.text }}>{`${icon(p.icon)} ${nameOf(p)}`}</Txt>
                    <Round testID={`edit-minus-${i}`} label="−" onPress={() => step(p.id, -1)} />
                    <Txt bold testID={`edit-qty-${i}`} style={{ minWidth: 28, textAlign: 'center' }}>
                      {String(n)}
                    </Txt>
                    <Round testID={`edit-plus-${i}`} label="+" onPress={() => step(p.id, 1)} />
                  </View>
                </View>
              );
            })}
          </Card>
          <Btn testID="sale-add-product" kind="secondary" label={`+ ${t('booking.sale_add_product')}`} onPress={() => setPicking(true)} />
        </Section>
        <Section title={t('booking.sale_paid')}>
          <Tenders
            tenders={tenders}
            onChange={(next) => {
              setTouched(true);
              setTenders(next);
            }}
            ratesE6={ratesE6}
            remaining={pay.dueBase - pay.paidBase}
          />
          {/* The change is booked on the day of the sale, at the rates of that day. */}
          <RateFields currencies={foreignUsed} rates={rates} onChange={setRates} missing={missingRate} date={sale.date} />
          {kept.length > 0 ? <TipCard tip={tip} /> : null}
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
