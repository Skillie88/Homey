import { addInventoryItem, listInventory } from '@homey/core';
import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { useAction, useApp, useCan, useCtx, useQuery } from '@/lib/app';
import { Btn, Card, Divider, Empty, Field, ListItem, Screen, Section, Txt, money } from '@/ui';

export const qtyText = (milli: number): string => (milli % 1000 === 0 ? String(milli / 1000) : (milli / 1000).toFixed(2));

export default function InventoryScreen() {
  const { t } = useApp();
  const ctx = useCtx();
  const run = useAction();
  const allowed = useCan('expenses');
  const items = useQuery((c) => listInventory(c));
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('');
  const [low, setLow] = useState('');

  if (!allowed) return <Screen><Empty text={t('money.not_allowed')} /></Screen>;

  const add = () => {
    const lowMilli = Math.round((Number(low.replace(',', '.')) || 0) * 1000);
    const id = run(() => addInventoryItem(ctx, { name, unit: unit.trim() || t('money.unit_default'), lowStockMilli: lowMilli }));
    if (!id) return;
    setAdding(false);
    setName('');
    setUnit('');
    setLow('');
    router.push(`/inventory/${id}`);
  };

  return (
    <Screen footer={!adding ? <Btn testID="stock-add" label={`+ ${t('money.add_item')}`} onPress={() => setAdding(true)} /> : undefined}>
      <Stack.Screen options={{ title: t('money.stock_title') }} />
      <Txt variant="small">{t('money.stock_hint')}</Txt>
      {adding ? (
        <Card>
          <Field testID="stock-name" label={t('money.item_name')} value={name} onChangeText={setName} autoFocus />
          <Field testID="stock-unit" label={t('money.unit')} placeholder={t('money.unit_default')} value={unit} onChangeText={setUnit} />
          <Field testID="stock-low" label={t('money.low_at')} keyboardType="decimal-pad" placeholder="0" value={low} onChangeText={setLow} />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Btn kind="ghost" label={t('common.cancel')} onPress={() => setAdding(false)} style={{ flex: 1 }} />
            <Btn testID="stock-save" label={t('common.save')} onPress={add} style={{ flex: 2 }} />
          </View>
        </Card>
      ) : null}
      {items.length === 0 && !adding ? <Empty text={t('money.no_stock')} /> : null}
      {items.length > 0 ? (
        <Section title={t('money.on_hand')}>
          <Card>
            {items.map((i, idx) => (
              <View key={i.id}>
                {idx > 0 ? <Divider /> : null}
                <ListItem
                  testID={`stock-item-${idx}`}
                  title={i.name}
                  subtitle={i.low ? `⚠ ${t('money.low')}` : `${t('money.stock_value')}: ${money(i.valueMinor)}`}
                  right={`${qtyText(i.qtyMilli)} ${i.unit}`}
                  tone={i.low ? 'danger' : undefined}
                  onPress={() => router.push(`/inventory/${i.id}`)}
                />
              </View>
            ))}
          </Card>
        </Section>
      ) : null}
    </Screen>
  );
}
