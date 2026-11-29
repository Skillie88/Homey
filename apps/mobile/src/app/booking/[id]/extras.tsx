import { type ExtraItemRow, addExtra, defaultExtraName, getBooking } from '@homey/core';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { BackHandler, Platform } from 'react-native';

import { useAction, useApp, useCtx, useQuery } from '@/lib/app';
import { Banner, Btn, Screen, Txt, amountOf } from '@/ui';
import { promptText } from '@/ui/dialogs';
import { ProductMenu } from '@/ui/ProductMenu';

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
  const booking = useQuery((c) => getBooking(c, id), [id]);
  const [last, setLast] = useState<{ name: string; qty: number } | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});

  // Android back inside a group goes back to all products first.
  useEffect(() => {
    if (!groupId || Platform.OS === 'web') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => (setGroupId(null), true));
    return () => sub.remove();
  }, [groupId]);

  const nameOf = (item: ExtraItemRow) => defaultExtraName(item.key, item.name, lang) ?? item.name;

  const add = (item: ExtraItemRow, qty = 1, unitPriceMinor?: number) => {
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

  return (
    <Screen footer={<Btn testID="extras-done" label={t('common.done')} onPress={() => router.back()} />}>
      <Stack.Screen options={{ title: `${t('booking.extras_title')} · ${booking.guest_name}` }} />
      {last ? <Banner tone="ok" text={t('booking.added', { name: last.name, qty: last.qty })} /> : <Txt variant="small">{t('booking.hold_for_qty')}</Txt>}
      <ProductMenu groupId={groupId} onGroup={setGroupId} testPrefix="extra" backTestID="extras-back" counts={counts} onPick={(item) => add(item)} onLongPress={(item) => void custom(item)} />
    </Screen>
  );
}
