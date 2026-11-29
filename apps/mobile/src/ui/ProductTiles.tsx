import { type ExtraItemRow, defaultExtraName } from '@homey/core';
import { Pressable, Text, View } from 'react-native';

import { useApp } from '@/lib/app';
import { Txt, money } from '@/ui';
import { colors, icon, space } from '@/ui/theme';

/**
 * Big tiles for selling: one tap on a product puts it on the bill. A group ("Soft drinks") is one
 * tile with "›"; tapping it opens its products. Used by the bill screen and the walk-in sale screen.
 * With `onMinus`, a product that has a count shows "−" to take one back.
 */
export function ProductTiles({
  items,
  testPrefix,
  onPress,
  onLongPress,
  badge,
  onMinus,
}: {
  items: ExtraItemRow[];
  testPrefix: string;
  onPress(item: ExtraItemRow): void;
  onLongPress?(item: ExtraItemRow): void;
  /** Number shown in the corner (how many were added on this screen), 0 = none. */
  badge?(item: ExtraItemRow): number;
  onMinus?(item: ExtraItemRow): void;
}) {
  const { lang } = useApp();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
      {items.map((item) => {
        const group = item.is_group === 1;
        const count = badge?.(item) ?? 0;
        return (
          <Pressable
            key={item.id}
            testID={`${testPrefix}-${item.key ?? item.id}`}
            accessibilityRole="button"
            onPress={() => onPress(item)}
            onLongPress={onLongPress && !group ? () => onLongPress(item) : undefined}
            style={({ pressed }) => ({
              flexBasis: '30%',
              flexGrow: 1,
              minHeight: 112,
              padding: space.sm,
              borderRadius: 14,
              borderWidth: group ? 2 : 1,
              borderColor: count ? colors.primary : group ? colors.primarySoft : colors.border,
              backgroundColor: pressed ? colors.primarySoft : colors.card,
              alignItems: 'center',
              justifyContent: 'center',
              gap: 2,
            })}>
            <Text style={{ fontSize: 34 }}>{icon(item.icon)}</Text>
            <Txt variant="small" bold center color={colors.text}>
              {defaultExtraName(item.key, item.name, lang) ?? item.name}
              {group ? ' ›' : ''}
            </Txt>
            {!group && item.kind === 'simple' ? <Txt variant="small" center>{money(item.price_minor, item.currency)}</Txt> : null}
            {count ? (
              <View style={{ position: 'absolute', top: 6, right: 6, backgroundColor: colors.primary, borderRadius: 12, minWidth: 24, height: 24, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 }}>
                <Txt variant="small" bold color={colors.white}>
                  {count}
                </Txt>
              </View>
            ) : null}
            {count && onMinus && !group ? (
              <Pressable
                testID={`${testPrefix}-minus-${item.key ?? item.id}`}
                accessibilityRole="button"
                accessibilityLabel="−"
                hitSlop={8}
                onPress={() => onMinus(item)}
                style={{ position: 'absolute', top: 4, left: 4, width: 36, height: 36, borderRadius: 18, borderWidth: 2, borderColor: colors.primary, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' }}>
                <Txt bold color={colors.primary}>
                  −
                </Txt>
              </Pressable>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}
