import { type ExtraItemRow, type PayMethod, addExtra, defaultExtraName, listExtraItems } from '@homey/core';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { useAction, useApp, useCtx, useQuery } from '@/lib/app';
import { Banner, Chips, Screen, Txt, money } from '@/ui';
import { colors, icon, space } from '@/ui/theme';

/** Sale to someone who is not staying: paid on the spot, no booking needed. */
export default function SaleScreen() {
  const { t, lang } = useApp();
  const ctx = useCtx();
  const act = useAction();
  const items = useQuery((c) => listExtraItems(c).filter((x) => x.kind === 'simple'));
  const [method, setMethod] = useState<PayMethod>('cash');
  const [last, setLast] = useState<string | null>(null);

  const sell = (item: ExtraItemRow) => {
    const ok = act(() => (addExtra(ctx, { extraItemId: item.id, paidNow: { method } }), true));
    if (ok) setLast(t('booking.sale_done', { name: defaultExtraName(item.key, item.name, lang) ?? item.name, amount: money(item.price_minor, item.currency) }));
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('booking.sale_title') }} />
      <Txt variant="small">{t('booking.sale_hint')}</Txt>
      <Chips<PayMethod> label={t('common.method')} value={method} options={(['cash', 'card'] as PayMethod[]).map((m) => ({ value: m, label: t(`methods.${m}`) }))} onChange={setMethod} />
      {last ? <Banner tone="ok" text={last} /> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
        {items.map((item) => (
          <Pressable
            key={item.id}
            testID={`sale-${item.key ?? item.id}`}
            onPress={() => sell(item)}
            style={({ pressed }) => ({ flexBasis: '30%', flexGrow: 1, minHeight: 112, padding: space.sm, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: pressed ? colors.primarySoft : colors.card, alignItems: 'center', justifyContent: 'center' })}>
            <Text style={{ fontSize: 34 }}>{icon(item.icon)}</Text>
            <Txt variant="small" bold center color={colors.text}>
              {defaultExtraName(item.key, item.name, lang) ?? item.name}
            </Txt>
            <Txt variant="small" center>
              {money(item.price_minor, item.currency)}
            </Txt>
          </Pressable>
        ))}
      </View>
    </Screen>
  );
}
