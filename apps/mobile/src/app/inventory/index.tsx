import { addInventoryItem, listInventory, stockFigure } from '@homey/core';
import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { useAction, useApp, useCan, useCtx, useQuery } from '@/lib/app';
import { Btn, Card, Divider, Empty, Field, Info, ListItem, money, Screen, Section, Txt } from '@/ui';
import { NUMBER_RULES, valueOf } from '@/ui/numbers';
import { useNumberCheck } from '@/ui/useNumbers';
import { NoAccess } from '@/ui/NoAccess';

export default function InventoryScreen() {
  const { t } = useApp();
  const ctx = useCtx();
  const run = useAction();
  const check = useNumberCheck();
  const allowed = useCan('expenses');
  const items = useQuery((c) => listInventory(c));
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('');
  const [low, setLow] = useState('');

  if (!allowed) return <NoAccess title={t('money.stock_title')} text={t('money.not_allowed')} />;

  const add = () => {
    if (!check([low, NUMBER_RULES.quantity])) return;
    const lowMilli = valueOf(low, NUMBER_RULES.quantity, 0);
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
      <Info text={t('money.stock_hint')} />
      {adding ? (
        <Card>
          <Field testID="stock-name" label={t('money.item_name')} value={name} onChangeText={setName} autoFocus />
          <Field testID="stock-unit" label={t('money.unit')} placeholder={t('money.unit_default')} value={unit} onChangeText={setUnit} />
          <Field testID="stock-low" label={t('money.low_at')} number={NUMBER_RULES.quantity} placeholder="0" value={low} onChangeText={setLow} />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Btn kind="ghost" label={t('common.cancel')} onPress={() => setAdding(false)} style={{ flex: 1 }} />
            <Btn testID="stock-save" label={t('common.save')} onPress={add} style={{ flex: 2 }} />
          </View>
        </Card>
      ) : null}
      {items.length === 0 && !adding ? <Empty text={t('money.no_stock')} /> : null}
      {items.length > 0 ? (
        <Section title={t('money.on_hand')} info={t('money.stock_two_hint')}>
          <Card>
            {items.map((i, idx) => (
              <View key={i.id}>
                {idx > 0 ? <Divider /> : null}
                <ListItem
                  testID={`stock-item-${idx}`}
                  title={i.name}
                  subtitle={i.low ? `⚠ ${t('money.low')}` : `${t('money.stock_value')}: ${money(i.valueMinor)}`}
                  right={`${stockFigure(i)} ${i.unit}`}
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
