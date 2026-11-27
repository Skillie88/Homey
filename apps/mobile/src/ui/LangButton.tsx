import { LANG_SHORT } from '@homey/core';
import { Pressable } from 'react-native';

import { useApp } from '@/lib/app';
import { Txt } from '@/ui';
import { colors, space } from '@/ui/theme';

/** One tap switches language from any screen. Nothing is reloaded, so typed input stays. */
export function LangButton({ light }: { light?: boolean }) {
  const { lang, cycleLang } = useApp();
  return (
    <Pressable
      testID="lang-button"
      onPress={cycleLang}
      accessibilityLabel="Language"
      hitSlop={8}
      style={{
        minWidth: 48,
        minHeight: 36,
        paddingHorizontal: space.sm,
        marginRight: space.sm,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: light ? 'rgba(255,255,255,0.6)' : colors.border,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      <Txt bold color={light ? colors.white : colors.primaryDark} variant="small">
        🌐 {LANG_SHORT[lang]}
      </Txt>
    </Pressable>
  );
}
