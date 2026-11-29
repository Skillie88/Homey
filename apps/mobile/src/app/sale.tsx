import { type ExtraItemRow, type PayMethod, addExtra, defaultExtraName, extrasMenu, listAllExtraItems } from '@homey/core';
import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { BackHandler, Platform } from 'react-native';

import { useAction, useApp, useCtx, useQuery } from '@/lib/app';
import { Banner, Btn, Chips, Info, money, Screen, Txt } from '@/ui';
import { ProductTiles } from '@/ui/ProductTiles';
import { icon } from '@/ui/theme';

/** Sale to someone who is not staying: paid on the spot, no booking needed. */
export default function SaleScreen() {
  const { t, lang } = useApp();
  const ctx = useCtx();
  const act = useAction();
  const [groupId, setGroupId] = useState<string | null>(null);
  // Rides are arranged from a guest's bill, so only things that are sold show here.
  const items = useQuery(
    (c) => extrasMenu(c, groupId).filter((x) => (x.is_group === 1 ? extrasMenu(c, x.id).some((p) => p.kind === 'simple') : x.kind === 'simple')),
    [groupId],
  );
  const group = useQuery((c) => (groupId ? (listAllExtraItems(c).find((x) => x.id === groupId) ?? null) : null), [groupId]);
  const [method, setMethod] = useState<PayMethod>('cash');
  const [last, setLast] = useState<string | null>(null);

  useEffect(() => {
    if (!groupId || Platform.OS === 'web') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => (setGroupId(null), true));
    return () => sub.remove();
  }, [groupId]);

  const nameOf = (item: ExtraItemRow) => defaultExtraName(item.key, item.name, lang) ?? item.name;

  const sell = (item: ExtraItemRow) => {
    if (item.is_group === 1) return setGroupId(item.id);
    const ok = act(() => (addExtra(ctx, { extraItemId: item.id, paidNow: { method } }), true));
    if (ok) setLast(t('booking.sale_done', { name: nameOf(item), amount: money(item.price_minor, item.currency) }));
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('booking.sale_title') }} />
      <Info text={t('booking.sale_hint')} />
      <Chips<PayMethod> label={t('common.method')} value={method} options={(['cash', 'card'] as PayMethod[]).map((m) => ({ value: m, label: t(`methods.${m}`) }))} onChange={setMethod} />
      {last ? <Banner tone="ok" text={last} /> : null}
      {group ? (
        <>
          <Btn testID="sale-back" kind="secondary" label={`‹ ${t('booking.all_products')}`} onPress={() => setGroupId(null)} />
          <Txt variant="h2">{`${icon(group.icon)} ${nameOf(group)}`}</Txt>
        </>
      ) : null}
      <ProductTiles items={items} testPrefix="sale" onPress={sell} />
    </Screen>
  );
}
