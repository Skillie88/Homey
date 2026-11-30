import {
  type ExtraItemRow,
  accountName,
  addExtraItem,
  defaultExtraName,
  groupProducts,
  keepsStockByDefault,
  linkStock,
  listAccounts,
  listAllExtraItems,
  listInventory,
  stockFigure,
  startStock,
  updateExtraItem,
} from '@homey/core';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { useAction, useApp, useCan, useCtx, useQuery } from '@/lib/app';
import { amountOf, Btn, Card, Chips, Divider, Empty, Field, Info, ListItem, money, MoneyField, Row, Screen, Section, SwitchRow, Txt } from '@/ui';
import { confirm, notify } from '@/ui/dialogs';
import { NUMBER_RULES, moneyRule, valueOf } from '@/ui/numbers';
import { useNumberCheck } from '@/ui/useNumbers';

/** New stock is counted in pieces: a whole number. */
const PIECES = NUMBER_RULES.whole;
import { ICONS, colors, icon, space } from '@/ui/theme';
import { NoAccess } from '@/ui/NoAccess';

const amountText = (minor: number) => (minor ? String(minor / 100) : '');
const NEW = 'new';
const NONE = 'none';

interface Draft {
  name: string;
  icon: string;
  price: string;
  estCost: string;
  revenueAccountId: string;
  kind: 'simple' | 'ride';
  rideMode: 'pass_through' | 'we_collect';
  commission: string;
  parentId: string;
  /** Null = not touched yet: a new product follows `keepsStockByDefault`. */
  keepStock: boolean | null;
  stockNow: string;
  /** "new" or the id of a stock item that no product takes from yet. */
  stockChoice: string;
}

/**
 * One product or group of "Products and prices": change it, hide it, show it again. `?new=product`
 * (optionally with `&parent=<group>`) or `?new=group` adds one.
 */
export default function ProductScreen() {
  const params = useLocalSearchParams<{ id?: string; new?: 'product' | 'group'; parent?: string }>();
  const { t, lang } = useApp();
  const owner = useCan('settings');
  const act = useAction();
  const check = useNumberCheck();
  const ctx = useCtx();
  const all = useQuery((c) => listAllExtraItems(c));
  const stock = useQuery((c) => listInventory(c));
  const revenue = useQuery((c) => listAccounts(c).filter((a) => a.type === 'revenue' && !['rev_rooms', 'rev_fees', 'rev_discounts'].includes(a.key)));
  const item = params.id ? (all.find((x) => x.id === params.id) ?? null) : null;
  const isGroup = item ? item.is_group === 1 : params.new === 'group';
  const groups = all.filter((x) => x.is_group === 1 && !x.archived && x.id !== item?.id);
  const fallbackAccount = revenue.find((a) => a.key === 'rev_other')?.id ?? revenue[0]?.id ?? '';
  const nameOf = (x: ExtraItemRow) => defaultExtraName(x.key, x.name, lang) ?? x.name;

  const [draft, setDraft] = useState<Draft>(() =>
    item
      ? {
          name: nameOf(item),
          icon: item.icon,
          price: amountText(item.price_minor),
          estCost: amountText(item.est_cost_minor),
          revenueAccountId: item.revenue_account_id,
          kind: item.kind,
          rideMode: item.ride_mode ?? 'pass_through',
          commission: amountText(item.ride_commission_minor),
          parentId: item.parent_id && all.some((g) => g.id === item.parent_id && g.is_group === 1) ? item.parent_id : NONE,
          keepStock: item.inventory_item_id != null,
          stockNow: '',
          stockChoice: NEW,
        }
      : {
          name: '',
          // A new product in a group starts with the group's icon.
          icon: isGroup ? 'soft_drink' : (all.find((g) => g.id === params.parent && g.is_group === 1)?.icon ?? 'star'),
          price: '',
          estCost: '',
          revenueAccountId: fallbackAccount,
          kind: 'simple',
          rideMode: 'pass_through',
          commission: '',
          parentId: params.parent && all.some((g) => g.id === params.parent && g.is_group === 1) ? params.parent : NONE,
          keepStock: null,
          stockNow: '',
          stockChoice: NEW,
        },
  );
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  if (!owner) return <NoAccess title={t('settings.extras_title')} text={t('settings.owner_only')} />;
  if (params.id && !item) return <Screen><Empty text={t('common.none')} /></Screen>;

  const keepStock = draft.kind === 'simple' && (draft.keepStock ?? keepsStockByDefault({ kind: draft.kind, icon: draft.icon, name: draft.name }));
  const linked = item?.inventory_item_id ? (stock.find((s) => s.id === item.inventory_item_id) ?? null) : null;
  const taken = new Set(all.map((x) => x.inventory_item_id).filter(Boolean));
  const freeStock = stock.filter((s) => !taken.has(s.id));
  const title = isGroup ? (item ? t('settings.group_edit') : t('settings.group_add')) : item ? t('settings.extra_edit') : t('settings.extra_add');

  const save = () => {
    if (!draft.name.trim()) return void notify(t('errors.name_required'));
    const wantsStock = !isGroup && keepStock && !linked && draft.stockChoice === NEW;
    if (!isGroup && !check([draft.price, moneyRule()], [draft.kind === 'ride' ? draft.commission : '', moneyRule()], [draft.kind === 'ride' ? '' : draft.estCost, moneyRule()], [wantsStock ? draft.stockNow : '', PIECES])) return;
    const price = amountOf(draft.price || '0') ?? -1;
    const commission = amountOf(draft.commission || '0') ?? -1;
    const estCost = amountOf(draft.estCost || '0') ?? -1;
    const stockNow = valueOf(draft.stockNow, PIECES, 0) * 1000;
    if (price < 0 || commission < 0 || estCost < 0) return void notify(t('errors.invalid_amount'));
    const wantsNewStock = keepStock && !linked && draft.stockChoice === NEW;
    if (wantsNewStock && !(stockNow >= 0)) return void notify(t('errors.invalid_quantity'));
    const parentId = isGroup || draft.parentId === NONE ? null : draft.parentId;
    const made = act(() =>
      ctx.db.tx(() => {
        if (isGroup) {
          if (item) {
            updateExtraItem(ctx, item.id, { name: draft.name.trim(), icon: draft.icon });
            return item.id;
          }
          return addExtraItem(ctx, { name: draft.name.trim(), icon: draft.icon, priceMinor: 0, isGroup: true });
        }
        const ride = draft.kind === 'ride';
        let id = item?.id;
        if (id) {
          updateExtraItem(ctx, id, {
            name: draft.name.trim(),
            icon: draft.icon,
            price_minor: price,
            revenue_account_id: draft.revenueAccountId,
            ride_mode: ride ? draft.rideMode : null,
            ride_commission_minor: ride ? commission : 0,
            est_cost_minor: estCost,
            parent_id: parentId,
          });
        } else {
          id = addExtraItem(ctx, {
            name: draft.name.trim(),
            icon: draft.icon,
            priceMinor: price,
            revenueAccountId: draft.revenueAccountId,
            kind: draft.kind,
            rideMode: ride ? draft.rideMode : null,
            rideCommissionMinor: ride ? commission : 0,
            estCostMinor: estCost,
            parentId,
          });
        }
        if (!ride) {
          if (keepStock && !linked) {
            if (draft.stockChoice === NEW) startStock(ctx, id, stockNow, { unit: t('money.unit_default') });
            else linkStock(ctx, id, draft.stockChoice);
          } else if (!keepStock && linked) {
            linkStock(ctx, id, null);
          }
        }
        return id;
      }),
    );
    if (!made) return;
    // A new group opens at once, so its products can be added to it.
    if (isGroup && !item) router.replace(`/settings/product?id=${made}`);
    else router.back();
  };

  const hide = async () => {
    if (!item) return;
    if (!(await confirm(isGroup ? t('settings.group_hide_confirm') : t('settings.extra_archive_confirm'), { confirmLabel: t('settings.hide') }))) return;
    if (act(() => (updateExtraItem(ctx, item.id, { archived: 1 }), true))) router.back();
  };
  const showAgain = () => {
    if (item && act(() => (updateExtraItem(ctx, item.id, { archived: 0 }), true))) router.back();
  };

  const products = item && isGroup ? groupProducts(ctx, item.id) : [];

  return (
    <Screen footer={<Btn testID="extra-save" label={t('common.save')} onPress={save} />}>
      <Stack.Screen options={{ title }} />
      {isGroup && !item ? <Info text={t('settings.group_hint')} /> : null}
      {item?.archived ? <Btn testID="extra-show" kind="secondary" label={t('settings.show_again')} onPress={showAgain} /> : null}
      <Card testID="extra-form">
        <Field testID="extra-name" label={isGroup ? t('settings.group_name') : t('common.name')} value={draft.name} onChangeText={(v) => set({ name: v })} placeholder={isGroup ? t('settings.group_example') : undefined} />
        <Txt variant="label">{t('settings.extra_icon')}</Txt>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          {Object.keys(ICONS).map((k) => (
            <Pressable
              key={k}
              testID={`extra-icon-${k}`}
              onPress={() => set({ icon: k })}
              style={{ width: 48, height: 48, borderRadius: 10, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: draft.icon === k ? colors.primary : colors.border, backgroundColor: draft.icon === k ? colors.primarySoft : colors.card }}>
              <Txt style={{ fontSize: 22 }}>{ICONS[k]}</Txt>
            </Pressable>
          ))}
        </View>
        {!isGroup ? (
          <>
            {!item ? (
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
              <MoneyField testID="extra-cost" label={t('settings.extra_est_cost')} hint={t('settings.extra_est_cost_hint')} value={draft.estCost} onChangeText={(v) => set({ estCost: v })} placeholder="0" />
            )}
            {groups.length > 0 ? (
              <Chips
                testID="extra-group"
                label={t('settings.group_label')}
                value={draft.parentId}
                options={[{ value: NONE, label: t('settings.group_none') }, ...groups.map((g) => ({ value: g.id, label: `${icon(g.icon)} ${nameOf(g)}` }))]}
                onChange={(v) => set({ parentId: v })}
              />
            ) : null}
            <Chips label={t('settings.extra_category')} value={draft.revenueAccountId} options={revenue.map((a) => ({ value: a.id, label: accountName(a, lang) }))} onChange={(v) => set({ revenueAccountId: v })} />
          </>
        ) : null}
      </Card>

      {!isGroup && draft.kind === 'simple' ? (
        <Card testID="extra-stock">
          <SwitchRow testID="keep-stock" label={t('settings.keep_stock')} value={keepStock} onChange={(v) => set({ keepStock: v })} />
          <Info text={t('settings.keep_stock_hint')} />
          {keepStock && linked ? (
            <>
              <ListItem
                testID="takes-from"
                left="📦"
                title={t('settings.takes_from', { name: linked.name })}
                subtitle={t('settings.stock_left', { qty: `${stockFigure(linked)} ${linked.unit}` })}
                onPress={() => router.push(`/inventory/${linked.id}`)}
              />
            </>
          ) : null}
          {keepStock && !linked ? (
            <>
              {freeStock.length > 0 ? (
                <Chips
                  testID="stock-choice"
                  label={t('settings.stock_which')}
                  value={draft.stockChoice}
                  options={[{ value: NEW, label: t('settings.stock_new') }, ...freeStock.map((s) => ({ value: s.id, label: t('settings.takes_from', { name: s.name }) }))]}
                  onChange={(v) => set({ stockChoice: v })}
                />
              ) : null}
              {draft.stockChoice === NEW ? (
                <Field testID="stock-now" label={t('settings.stock_now')} number={PIECES} value={draft.stockNow} onChangeText={(v) => set({ stockNow: v })} placeholder="0" />
              ) : null}
            </>
          ) : null}
        </Card>
      ) : null}

      {isGroup && item ? (
        <Section title={t('settings.group_products')}>
          <Card testID="group-products">
            {products.map((p, i) => (
              <View key={p.id}>
                {i > 0 ? <Divider /> : null}
                <ListItem
                  testID={`group-product-${p.name}`}
                  left={icon(p.icon)}
                  title={nameOf(p)}
                  subtitle={p.archived ? t('settings.hidden_title') : null}
                  tone={p.archived ? 'muted' : undefined}
                  right={p.price_minor > 0 ? money(p.price_minor, p.currency) : null}
                  onPress={() => router.push(`/settings/product?id=${p.id}`)}
                />
              </View>
            ))}
            {products.length === 0 ? <Txt variant="small">{t('settings.group_empty')}</Txt> : null}
          </Card>
          <Btn testID="group-add-product" kind="secondary" label={`+ ${t('settings.group_add_product')}`} onPress={() => router.push(`/settings/product?new=product&parent=${item.id}`)} />
        </Section>
      ) : null}

      {item && !item.archived ? (
        <Row>
          <Btn testID="extra-hide" small kind="ghost" label={isGroup ? t('settings.group_hide') : t('settings.extra_archive')} onPress={() => void hide()} />
        </Row>
      ) : null}
    </Screen>
  );
}
