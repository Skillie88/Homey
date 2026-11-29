import { type ExtraItemRow, addExtra, defaultExtraName, extrasMenu, getBooking, listAllExtraItems } from '@homey/core';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { BackHandler, Platform } from 'react-native';

import { useAction, useApp, useCtx, useQuery } from '@/lib/app';
import { Banner, Btn, Screen, Txt, amountOf } from '@/ui';
import { promptText } from '@/ui/dialogs';
import { ProductTiles } from '@/ui/ProductTiles';
import { icon } from '@/ui/theme';

/**
 * Staff add an extra in two taps: "Add extra" on the bill, then the product. A product in a group
 * takes one tap more: the group ("Soft drinks"), then the product ("Cola").
 */
export default function ExtrasGrid() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, lang } = useApp();
  const ctx = useCtx();
  const act = useAction();
  const [groupId, setGroupId] = useState<string | null>(null);
  const items = useQuery((c) => extrasMenu(c, groupId), [groupId]);
  const all = useQuery((c) => listAllExtraItems(c));
  const booking = useQuery((c) => getBooking(c, id), [id]);
  const [last, setLast] = useState<{ name: string; qty: number } | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const group = groupId ? (all.find((x) => x.id === groupId) ?? null) : null;

  // Android back inside a group goes back to all products first.
  useEffect(() => {
    if (!groupId || Platform.OS === 'web') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => (setGroupId(null), true));
    return () => sub.remove();
  }, [groupId]);

  const nameOf = (item: ExtraItemRow) => defaultExtraName(item.key, item.name, lang) ?? item.name;

  const add = (item: ExtraItemRow, qty = 1, unitPriceMinor?: number) => {
    if (item.is_group === 1) return setGroupId(item.id);
    if (item.kind === 'ride') return router.push(`/booking/${id}/ride?item=${item.id}`);
    const ok = act(() => (addExtra(ctx, { bookingId: id, extraItemId: item.id, qty, unitPriceMinor }), true));
    if (ok) {
      const total = (counts[item.id] ?? 0) + qty;
      setCounts({ ...counts, [item.id]: total });
      setLast({ name: nameOf(item), qty: total });
    }
  };

  const custom = async (item: ExtraItemRow) => {
    if (item.kind === 'ride') return add(item);
    const q = await promptText(nameOf(item), { message: t('booking.qty_prompt'), numeric: true, initial: '1' });
    const qty = Number(q);
    if (!q || !(qty > 0)) return;
    const p = await promptText(t('booking.price_prompt'), { numeric: true, initial: String(item.price_minor / 100), message: item.currency });
    const price = p ? amountOf(p, item.currency) : null;
    if (price == null) return;
    add(item, qty, price);
  };

  /** On a group tile: how many of its products were added here. */
  const badge = (item: ExtraItemRow) =>
    item.is_group === 1 ? all.filter((x) => x.parent_id === item.id).reduce((s, x) => s + (counts[x.id] ?? 0), 0) : (counts[item.id] ?? 0);

  return (
    <Screen footer={<Btn testID="extras-done" label={t('common.done')} onPress={() => router.back()} />}>
      <Stack.Screen options={{ title: `${t('booking.extras_title')} · ${booking.guest_name}` }} />
      {last ? <Banner tone="ok" text={t('booking.added', { name: last.name, qty: last.qty })} /> : <Txt variant="small">{t('booking.hold_for_qty')}</Txt>}
      {group ? (
        <>
          <Btn testID="extras-back" kind="secondary" label={`‹ ${t('booking.all_products')}`} onPress={() => setGroupId(null)} />
          <Txt variant="h2">{`${icon(group.icon)} ${nameOf(group)}`}</Txt>
        </>
      ) : null}
      <ProductTiles items={items} testPrefix="extra" onPress={(item) => add(item)} onLongPress={(item) => void custom(item)} badge={badge} />
    </Screen>
  );
}
