import { type ExtraItemRow, addExtra, defaultExtraName, getBooking, listExtraItems } from '@homey/core';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { useAction, useApp, useCtx, useQuery } from '@/lib/app';
import { Banner, Btn, Screen, Txt, amountOf, money } from '@/ui';
import { promptText } from '@/ui/dialogs';
import { colors, icon, space } from '@/ui/theme';

/** Staff add an extra in two taps: "Add extra" on the bill, then the item. */
export default function ExtrasGrid() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, lang } = useApp();
  const ctx = useCtx();
  const act = useAction();
  const items = useQuery((c) => listExtraItems(c));
  const booking = useQuery((c) => getBooking(c, id), [id]);
  const [last, setLast] = useState<{ name: string; qty: number } | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});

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
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
        {items.map((item) => (
          <Pressable
            key={item.id}
            testID={`extra-${item.key ?? item.id}`}
            onPress={() => add(item)}
            onLongPress={() => void custom(item)}
            style={({ pressed }) => ({
              flexBasis: '30%',
              flexGrow: 1,
              minHeight: 112,
              padding: space.sm,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: counts[item.id] ? colors.primary : colors.border,
              backgroundColor: pressed ? colors.primarySoft : colors.card,
              alignItems: 'center',
              justifyContent: 'center',
              gap: 2,
            })}>
            <Text style={{ fontSize: 34 }}>{icon(item.icon)}</Text>
            <Txt variant="small" bold center color={colors.text}>
              {nameOf(item)}
            </Txt>
            {item.kind === 'simple' ? <Txt variant="small" center>{money(item.price_minor, item.currency)}</Txt> : null}
            {counts[item.id] ? (
              <View style={{ position: 'absolute', top: 6, right: 6, backgroundColor: colors.primary, borderRadius: 12, minWidth: 24, height: 24, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 }}>
                <Txt variant="small" bold color={colors.white}>
                  {counts[item.id]}
                </Txt>
              </View>
            ) : null}
          </Pressable>
        ))}
      </View>
    </Screen>
  );
}
