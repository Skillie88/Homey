import { accountName, addExtraItem, defaultExtraName, listAccounts, listExtraItems, updateExtraItem } from '@homey/core';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { useAction, useApp, useCan, useCtx, useQuery } from '@/lib/app';
import { Btn, Card, Chips, Divider, Empty, Field, ListItem, MoneyField, Row, Screen, Txt, amountOf, money } from '@/ui';
import { confirm, notify } from '@/ui/dialogs';
import { ICONS, colors, icon, space } from '@/ui/theme';

interface Draft {
  id: string | null;
  name: string;
  icon: string;
  price: string;
  revenueAccountId: string;
  kind: 'simple' | 'ride';
  rideMode: 'pass_through' | 'we_collect';
  commission: string;
  estCost: string;
}

const amountText = (minor: number) => (minor ? String(minor / 100) : '');

export default function ExtrasSettings() {
  const { t, lang } = useApp();
  const owner = useCan('settings');
  const act = useAction();
  const ctx = useCtx();
  const items = useQuery((c) => listExtraItems(c));
  const revenue = useQuery((c) => listAccounts(c).filter((a) => a.type === 'revenue' && !['rev_rooms', 'rev_fees', 'rev_discounts'].includes(a.key)));
  const [draft, setDraft] = useState<Draft | null>(null);
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const fallbackAccount = revenue.find((a) => a.key === 'rev_other')?.id ?? revenue[0]?.id ?? '';

  const save = () => {
    if (!draft) return;
    const price = amountOf(draft.price || '0') ?? -1;
    const commission = amountOf(draft.commission || '0') ?? -1;
    const estCost = amountOf(draft.estCost || '0') ?? -1;
    if (!draft.name.trim()) return void notify(t('errors.name_required'));
    if (price < 0 || commission < 0 || estCost < 0) return void notify(t('errors.invalid_amount'));
    const ok = act(() => {
      if (draft.id) {
        updateExtraItem(ctx, draft.id, {
          name: draft.name.trim(),
          icon: draft.icon,
          price_minor: price,
          revenue_account_id: draft.revenueAccountId,
          ride_mode: draft.kind === 'ride' ? draft.rideMode : null,
          ride_commission_minor: draft.kind === 'ride' ? commission : 0,
          est_cost_minor: estCost,
        });
      } else {
        addExtraItem(ctx, {
          name: draft.name.trim(),
          icon: draft.icon,
          priceMinor: price,
          revenueAccountId: draft.revenueAccountId,
          kind: draft.kind,
          rideMode: draft.kind === 'ride' ? draft.rideMode : null,
          rideCommissionMinor: draft.kind === 'ride' ? commission : 0,
          estCostMinor: estCost,
        });
      }
      return true;
    });
    if (ok) setDraft(null);
  };

  const archive = async (id: string) => {
    if (!(await confirm(t('settings.extra_archive_confirm'), { danger: true, confirmLabel: t('common.remove') }))) return;
    act(() => updateExtraItem(ctx, id, { archived: 1 }));
    setDraft(null);
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('settings.extras_title') }} />
      {!owner ? (
        <Empty text={t('settings.owner_only')} />
      ) : (
        <>
          <Txt variant="small">{t('settings.extras_hint')}</Txt>
          <Card>
            {items.map((x, i) => (
              <View key={x.id}>
                {i > 0 ? <Divider /> : null}
                <ListItem
                  testID={`extra-${x.key ?? x.name}`}
                  left={icon(x.icon)}
                  title={defaultExtraName(x.key, x.name, lang) ?? x.name}
                  subtitle={x.kind === 'ride' ? t(`settings.ride_${x.ride_mode ?? 'pass_through'}`) : null}
                  right={x.price_minor > 0 ? money(x.price_minor, x.currency) : null}
                  onPress={() =>
                    setDraft({
                      id: x.id,
                      name: defaultExtraName(x.key, x.name, lang) ?? x.name,
                      icon: x.icon,
                      price: amountText(x.price_minor),
                      revenueAccountId: x.revenue_account_id,
                      kind: x.kind,
                      rideMode: x.ride_mode ?? 'pass_through',
                      commission: amountText(x.ride_commission_minor),
                      estCost: amountText(x.est_cost_minor),
                    })
                  }
                />
              </View>
            ))}
            {items.length === 0 ? <Txt>{t('common.none')}</Txt> : null}
          </Card>

          {draft ? (
            <Card testID="extra-form">
              <Txt bold>{draft.id ? t('settings.extra_edit') : t('settings.extra_add')}</Txt>
              <Field testID="extra-name" label={t('common.name')} value={draft.name} onChangeText={(v) => set({ name: v })} />
              <Txt variant="label">{t('settings.extra_icon')}</Txt>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
                {Object.keys(ICONS).map((k) => (
                  <Pressable
                    key={k}
                    onPress={() => set({ icon: k })}
                    style={{ width: 48, height: 48, borderRadius: 10, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: draft.icon === k ? colors.primary : colors.border, backgroundColor: draft.icon === k ? colors.primarySoft : colors.card }}>
                    <Txt style={{ fontSize: 22 }}>{ICONS[k]}</Txt>
                  </Pressable>
                ))}
              </View>
              {!draft.id ? (
                <Chips
                  label={t('settings.extra_kind')}
                  value={draft.kind}
                  options={[
                    { value: 'simple', label: t('settings.extra_kind_simple') },
                    { value: 'ride', label: t('settings.extra_kind_ride') },
                  ]}
                  onChange={(v) => set({ kind: v, revenueAccountId: v === 'ride' ? (revenue.find((a) => a.key === 'rev_rides')?.id ?? draft.revenueAccountId) : draft.revenueAccountId })}
                />
              ) : null}
              <MoneyField testID="extra-price" label={draft.kind === 'ride' ? t('settings.extra_fare') : t('common.price')} value={draft.price} onChangeText={(v) => set({ price: v })} placeholder="0" />
              {draft.kind === 'ride' ? (
                <>
                  <Chips
                    label={t('settings.ride_mode')}
                    value={draft.rideMode}
                    options={[
                      { value: 'pass_through', label: t('settings.ride_pass_through') },
                      { value: 'we_collect', label: t('settings.ride_we_collect') },
                    ]}
                    onChange={(v) => set({ rideMode: v })}
                  />
                  <Txt variant="small">{t(`settings.ride_${draft.rideMode}_hint`)}</Txt>
                  <MoneyField label={t('settings.ride_commission')} value={draft.commission} onChangeText={(v) => set({ commission: v })} placeholder="0" />
                </>
              ) : (
                <MoneyField label={t('settings.extra_est_cost')} hint={t('settings.extra_est_cost_hint')} value={draft.estCost} onChangeText={(v) => set({ estCost: v })} placeholder="0" />
              )}
              <Chips label={t('settings.extra_category')} value={draft.revenueAccountId} options={revenue.map((a) => ({ value: a.id, label: accountName(a, lang) }))} onChange={(v) => set({ revenueAccountId: v })} />
              <Row>
                <Btn kind="ghost" label={t('common.cancel')} onPress={() => setDraft(null)} style={{ flex: 1 }} />
                <Btn testID="extra-save" label={t('common.save')} onPress={save} style={{ flex: 1 }} />
              </Row>
              {draft.id ? <Btn small kind="ghost" label={t('settings.extra_archive')} onPress={() => void archive(draft.id!)} /> : null}
            </Card>
          ) : (
            <Btn testID="extra-add" kind="secondary" label={`+ ${t('settings.extra_add')}`} onPress={() => setDraft({ id: null, name: '', icon: 'star', price: '', revenueAccountId: fallbackAccount, kind: 'simple', rideMode: 'pass_through', commission: '', estCost: '' })} />
          )}
        </>
      )}
    </Screen>
  );
}
