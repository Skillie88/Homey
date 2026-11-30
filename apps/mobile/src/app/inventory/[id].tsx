import { BASE_CURRENCY, type PayMethod, countStock, defaultExtraName, linkStock, listAllExtraItems, listInventory, purchaseStock, scaledText, stockFigure, updateInventoryItem } from '@homey/core';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { useAction, useApp, useCan, useCtx, useQuery } from '@/lib/app';
import { amountOf, Banner, Btn, Card, Chips, Empty, Field, Info, ListItem, money, MoneyField, Row, Screen, Section, Stat } from '@/ui';
import { confirm, notify } from '@/ui/dialogs';
import { drawerAllows } from '@/ui/drawer';
import { NUMBER_RULES, moneyRule, valueOf } from '@/ui/numbers';
import { useNumberCheck } from '@/ui/useNumbers';
import { NoAccess } from '@/ui/NoAccess';

type How = PayMethod | 'later' | 'opening';
const qtyText = (milli: number): string => scaledText(milli, 3);
/** Stock in thousandths of its unit ("1,200" bottles, "2,5" kg). */
const QTY = NUMBER_RULES.quantity;
/** What is bought, or what one sale takes, is more than zero. */
const SOME = { ...QTY, min: 'positive', required: true } as const;
const NONE = 'none';

export default function InventoryItemScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, lang } = useApp();
  const ctx = useCtx();
  const run = useAction();
  const check = useNumberCheck();
  const allowed = useCan('expenses');
  const item = useQuery((c) => listInventory(c).find((i) => i.id === id) ?? null, [id]);
  // Products that can take from stock: sold things, not rides or groups. Hidden ones keep their link.
  const extras = useQuery((c) => listAllExtraItems(c).filter((e) => e.kind === 'simple' && e.is_group !== 1));

  const [qty, setQty] = useState('');
  const [total, setTotal] = useState('');
  const [how, setHow] = useState<How>('cash');
  const [counted, setCounted] = useState('');
  const [perSale, setPerSale] = useState('1');
  const [low, setLow] = useState<string | null>(null);

  if (!allowed) return <NoAccess title={t('money.stock_title')} text={t('money.not_allowed')} />;
  if (!item) return <Screen><Empty text={t('common.none')} /></Screen>;

  const linked = extras.find((e) => e.inventory_item_id === item.id) ?? null;

  const buy = async () => {
    if (!check([qty, SOME], [total, moneyRule()])) return;
    const qtyMilli = valueOf(qty, SOME, 0);
    const totalCostMinor = amountOf(total || '0', BASE_CURRENCY);
    if (!(qtyMilli > 0)) return void notify(t('errors.invalid_quantity'));
    if (totalCostMinor === null || totalCostMinor < 0) return void notify(t('errors.invalid_amount'));
    if ((how === 'cash' || how === 'bank' || how === 'card') && !(await drawerAllows(ctx, t, { method: how, currency: BASE_CURRENCY }, totalCostMinor))) return;
    const ok = run(() => purchaseStock(ctx, { itemId: item.id, qtyMilli, totalCostMinor, paid: how === 'later' ? null : how }));
    if (ok) {
      setQty('');
      setTotal('');
      void notify(t('common.saved'));
    }
  };

  const count = () => {
    if (!check([counted, { ...QTY, required: true }])) return;
    const countedMilli = valueOf(counted, QTY, 0);
    if (!(countedMilli >= 0) || counted.trim() === '') return void notify(t('errors.invalid_quantity'));
    const result = run(() => countStock(ctx, { itemId: item.id, countedMilli }));
    if (!result) return;
    setCounted('');
    void notify(result.diffMilli === 0 ? t('money.count_same') : t('money.count_diff', { qty: `${result.diffMilli > 0 ? '+' : ''}${qtyText(result.diffMilli)} ${item.unit}`, amount: money(result.valueMinor) }));
  };

  const link = (extraId: string) => {
    if (extraId !== NONE && !check([perSale, SOME])) return;
    const stockQtyMilli = valueOf(perSale, SOME, 0);
    if (extraId !== NONE && !(stockQtyMilli > 0)) return void notify(t('errors.invalid_quantity'));
    run(() => {
      if (extraId !== NONE) linkStock(ctx, extraId, item.id, stockQtyMilli);
      else if (linked) linkStock(ctx, linked.id, null);
    });
  };

  const saveLow = () => {
    if (low === null) return;
    if (!check([low, QTY])) return;
    const lowMilli = valueOf(low, QTY, 0);
    if (!(lowMilli >= 0)) return void notify(t('errors.invalid_quantity'));
    run(() => updateInventoryItem(ctx, item.id, { low_stock_milli: lowMilli }));
    setLow(null);
  };

  const archive = async () => {
    if (!(await confirm(t('money.archive_ask'), { danger: true, confirmLabel: t('money.archive_item') }))) return;
    const ok = run(() => {
      ctx.db.tx(() => {
        for (const e of extras) if (e.inventory_item_id === item.id) linkStock(ctx, e.id, null);
        updateInventoryItem(ctx, item.id, { archived: 1 });
      });
      return true;
    });
    if (ok) router.back();
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: item.name }} />
      {item.low ? <Banner tone="danger" text={`⚠ ${t('money.low')}`} /> : null}
      <Card testID="stock-level">
        <Row>
          <Stat testID="stock-qty" label={t('money.on_hand')} value={`${stockFigure(item)} ${item.unit}`} tone={item.low ? 'danger' : undefined} />
          <Stat label={t('money.stock_value')} value={money(item.valueMinor)} sub={`${t('money.avg_cost')}: ${money(item.avgCostMinor)}`} />
        </Row>
        {item.refillMilli !== null ? <Info text={t('money.stock_two_hint')} /> : null}
      </Card>

      <Section title={t('money.buy_title')}>
        <Card>
          <Row>
            <Field testID="buy-qty" style={{ flex: 1, minWidth: 110 }} label={`${t('money.buy_qty')} (${item.unit})`} number={SOME} value={qty} onChangeText={setQty} placeholder="0" />
            <MoneyField testID="buy-total" style={{ flex: 1, minWidth: 140 }} label={t('money.buy_total')} value={total} onChangeText={setTotal} placeholder="0" />
          </Row>
          <Chips<How>
            testID="buy-how"
            label={t('money.buy_how')}
            value={how}
            onChange={setHow}
            options={[
              { value: 'cash', label: t('methods.cash') },
              { value: 'bank', label: t('methods.bank') },
              { value: 'later', label: t('common.pay_later') },
              { value: 'opening', label: t('money.buy_opening') },
            ]}
          />
          <Btn testID="buy-save" label={t('money.buy_save')} onPress={() => void buy()} />
        </Card>
      </Section>

      <Section title={t('money.count_title')}>
        <Card>
          <Field testID="count-qty" label={`${t('money.count_qty')} (${item.unit})`} number={QTY} value={counted} onChangeText={setCounted} placeholder={qtyText(item.qtyMilli)} />
          <Btn testID="count-save" kind="secondary" label={t('money.count_save')} onPress={count} />
        </Card>
      </Section>

      <Section title={t('money.link_title')}>
        <Card>
          <Info text={t('money.link_hint')} />
          {linked ? (
            <ListItem
              testID="sold-as"
              left="🏷"
              title={t('money.sold_as', { name: defaultExtraName(linked.key, linked.name, lang) ?? linked.name })}
              subtitle={linked.archived ? t('settings.hidden_title') : money(linked.price_minor, linked.currency)}
              onPress={() => router.push(`/settings/product?id=${linked.id}`)}
            />
          ) : null}
          <Field testID="link-qty" label={`${t('money.link_qty')} (${item.unit})`} number={SOME} value={linked ? qtyText(linked.stock_qty_milli) : perSale} onChangeText={setPerSale} editable={!linked} />
          <Chips
            testID="link-extra"
            value={linked?.id ?? NONE}
            onChange={link}
            options={[{ value: NONE, label: t('money.link_none') }, ...extras.filter((e) => !e.archived && (!e.inventory_item_id || e.inventory_item_id === item.id)).map((e) => ({ value: e.id, label: defaultExtraName(e.key, e.name, lang) ?? e.name }))]}
          />
        </Card>
      </Section>

      <Section title={t('money.item_settings')}>
        <Card>
          <Field testID="low-qty" label={`${t('money.low_at')} (${item.unit})`} number={QTY} value={low ?? qtyText(item.low_stock_milli)} onChangeText={setLow} onBlur={saveLow} />
          {low !== null ? <Btn small kind="secondary" label={t('common.save')} onPress={saveLow} /> : null}
          <Btn small kind="ghost" label={t('money.archive_item')} onPress={() => void archive()} />
        </Card>
      </Section>
    </Screen>
  );
}
