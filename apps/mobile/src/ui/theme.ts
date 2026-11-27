import type { Lang } from '@homey/core';

export const colors = {
  primary: '#0F766E',
  primaryDark: '#0B5A54',
  primarySoft: '#DDF2EF',
  bg: '#F4F6F4',
  card: '#FFFFFF',
  text: '#14201E',
  muted: '#5C6966',
  border: '#DFE4E1',
  danger: '#B42318',
  dangerSoft: '#FDECEA',
  warn: '#B54708',
  warnSoft: '#FEF4E6',
  ok: '#067647',
  okSoft: '#E3F5EC',
  white: '#FFFFFF',
};

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 };
export const radius = 12;

/** Bundled fonts so Sinhala and Tamil render the same on every phone, whatever the vendor shipped. */
export function fontFor(lang: Lang, bold = false): string | undefined {
  if (lang === 'si') return bold ? 'NotoSansSinhala_700Bold' : 'NotoSansSinhala_400Regular';
  if (lang === 'ta') return bold ? 'NotoSansTamil_700Bold' : 'NotoSansTamil_400Regular';
  return undefined;
}

export const ICONS: Record<string, string> = {
  breakfast: '🍳',
  water: '💧',
  soft_drink: '🥤',
  beer: '🍺',
  meal: '🍛',
  laundry: '👕',
  car: '🚗',
  tuk_tuk: '🚕',
  tour: '🗺',
  clock: '⏰',
  star: '⭐',
};

export const icon = (name: string | null | undefined): string => ICONS[name ?? 'star'] ?? ICONS.star;
