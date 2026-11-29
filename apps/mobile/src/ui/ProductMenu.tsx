import { type ExtraItemRow, defaultExtraName, extrasMenu, listAllExtraItems } from '@homey/core';

import { useApp, useQuery } from '@/lib/app';
import { Btn, Txt } from '@/ui';
import { ProductTiles } from '@/ui/ProductTiles';
import { icon } from '@/ui/theme';

/**
 * The products that are in use, as big tiles: a group ("Soft drinks") opens its products, "‹ All
 * products" goes back. Hidden products are never offered. The screen keeps which group is open, so
 * its Android back can close the group first. With `soldOnly`, rides (arranged from a guest's bill)
 * are left out. `counts` puts a number on a tile, and on its group the sum of its products.
 */
export function ProductMenu({
  groupId,
  onGroup,
  onPick,
  onMinus,
  onLongPress,
  counts,
  soldOnly = false,
  testPrefix,
  backTestID = `${testPrefix}-back`,
}: {
  groupId: string | null;
  onGroup(groupId: string | null): void;
  onPick(item: ExtraItemRow): void;
  onMinus?(item: ExtraItemRow): void;
  onLongPress?(item: ExtraItemRow): void;
  counts: Record<string, number>;
  soldOnly?: boolean;
  testPrefix: string;
  backTestID?: string;
}) {
  const { t, lang } = useApp();
  const items = useQuery(
    (c) => extrasMenu(c, groupId).filter((x) => !soldOnly || (x.is_group === 1 ? extrasMenu(c, x.id).some((p) => p.kind === 'simple') : x.kind === 'simple')),
    [groupId, soldOnly],
  );
  const all = useQuery((c) => listAllExtraItems(c));
  const group = groupId ? (all.find((x) => x.id === groupId) ?? null) : null;
  const badge = (item: ExtraItemRow) => (item.is_group === 1 ? all.filter((p) => p.parent_id === item.id).reduce((s, p) => s + (counts[p.id] ?? 0), 0) : (counts[item.id] ?? 0));

  return (
    <>
      {group ? (
        <>
          <Btn testID={backTestID} kind="secondary" label={`‹ ${t('booking.all_products')}`} onPress={() => onGroup(null)} />
          <Txt variant="h2">{`${icon(group.icon)} ${defaultExtraName(group.key, group.name, lang) ?? group.name}`}</Txt>
        </>
      ) : null}
      <ProductTiles items={items} testPrefix={testPrefix} onPress={(item) => (item.is_group === 1 ? onGroup(item.id) : onPick(item))} onMinus={onMinus} onLongPress={onLongPress} badge={badge} />
    </>
  );
}
