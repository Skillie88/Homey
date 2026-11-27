import { addMonths } from '@homey/core';
import { Pressable, View } from 'react-native';

import { useT } from '@/lib/app';
import { periodLabel } from '@/lib/exports';
import { Txt } from '@/ui';
import { colors, space } from '@/ui/theme';

/** ‹ December 2026 › — one tap back or forward. */
export function MonthPicker({ month, onChange }: { month: string; onChange(month: string): void }) {
  const t = useT();
  const arrow = (delta: number, glyph: string, id: string) => (
    <Pressable
      testID={id}
      onPress={() => onChange(addMonths(month, delta))}
      hitSlop={8}
      style={({ pressed }) => ({ width: 52, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: pressed ? colors.primarySoft : colors.card, borderWidth: 1, borderColor: colors.border })}>
      <Txt variant="h2" color={colors.primaryDark}>
        {glyph}
      </Txt>
    </Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
      {arrow(-1, '‹', 'month-prev')}
      <Txt variant="h2" center style={{ flex: 1 }} testID="month-label">
        {periodLabel(month, t)}
      </Txt>
      {arrow(1, '›', 'month-next')}
    </View>
  );
}
