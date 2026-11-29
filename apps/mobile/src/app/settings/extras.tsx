import { type ExtraItemRow, defaultExtraName, listAllExtraItems, listInventory } from '@homey/core';
import { Stack, router } from 'expo-router';
import { View } from 'react-native';

import { useApp, useCan, useQuery } from '@/lib/app';
import { Btn, Card, Divider, Empty, Info, ListItem, money, Screen, Section, Txt } from '@/ui';
import { icon, space } from '@/ui/theme';

const qtyText = (milli: number): string => (milli % 1000 === 0 ? String(milli / 1000) : (milli / 1000).toFixed(2));

/** "Products and prices": every product and group, each opens to be changed; hidden ones can be shown again. */
export default function ProductsSettings() {
  const { t, lang } = useApp();
  const owner = useCan('settings');
  const all = useQuery((c) => listAllExtraItems(c));
  const stock = useQuery((c) => listInventory(c));

  const groupIds = new Set(all.filter((x) => x.is_group === 1).map((x) => x.id));
  const inGroup = (x: ExtraItemRow) => x.is_group !== 1 && x.parent_id != null && x.parent_id !== x.id && groupIds.has(x.parent_id);
  const top = all.filter((x) => !x.archived && !inGroup(x));
  const hidden = all.filter((x) => x.archived && !(inGroup(x) && all.find((g) => g.id === x.parent_id)?.archived));
  const productsOf = (groupId: string) => all.filter((x) => !x.archived && inGroup(x) && x.parent_id === groupId);
  const nameOf = (x: ExtraItemRow) => defaultExtraName(x.key, x.name, lang) ?? x.name;
  const open = (x: ExtraItemRow) => router.push(`/settings/product?id=${x.id}`);

  const subtitle = (x: ExtraItemRow): string | null => {
    if (x.is_group === 1) return t('settings.group_count', { n: productsOf(x.id).length });
    if (x.kind === 'ride') return t(`settings.ride_${x.ride_mode ?? 'pass_through'}`);
    const s = x.inventory_item_id ? stock.find((i) => i.id === x.inventory_item_id) : null;
    return s ? `📦 ${t('settings.stock_left', { qty: `${qtyText(s.qtyMilli)} ${s.unit}` })}` : null;
  };
  const row = (x: ExtraItemRow, i: number, indent = false) => (
    <View key={x.id} style={indent ? { marginLeft: space.lg } : undefined}>
      {i > 0 ? <Divider /> : null}
      <ListItem
        testID={`extra-${x.key ?? x.name}`}
        left={icon(x.icon)}
        title={x.is_group === 1 ? `${nameOf(x)} ›` : nameOf(x)}
        subtitle={subtitle(x)}
        right={x.is_group !== 1 && x.price_minor > 0 ? money(x.price_minor, x.currency) : null}
        onPress={() => open(x)}
      />
    </View>
  );

  if (!owner) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('settings.extras_title') }} />
        <Empty text={t('settings.owner_only')} />
      </Screen>
    );
  }

  return (
    <Screen
      footer={
        <View style={{ gap: space.sm }}>
          <Btn testID="extra-add" label={`+ ${t('settings.extra_add')}`} onPress={() => router.push('/settings/product?new=product')} />
          <Btn testID="group-add" kind="secondary" label={`+ ${t('settings.group_add')}`} onPress={() => router.push('/settings/product?new=group')} />
        </View>
      }>
      <Stack.Screen options={{ title: t('settings.extras_title') }} />
      <Info text={t('settings.extras_hint')} />
      <Card testID="products-list">
        {top.map((x, i) => (
          <View key={x.id}>
            {row(x, i)}
            {x.is_group === 1 ? productsOf(x.id).map((p) => row(p, 1, true)) : null}
          </View>
        ))}
        {top.length === 0 ? <Txt>{t('common.none')}</Txt> : null}
      </Card>
      {hidden.length > 0 ? (
        <Section title={t('settings.hidden_title')}>
          <Card testID="products-hidden">{hidden.map((x, i) => row(x, i))}</Card>
        </Section>
      ) : null}
    </Screen>
  );
}
