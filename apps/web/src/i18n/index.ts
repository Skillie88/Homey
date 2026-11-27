import type { Lang } from '@/config';

import en from './en.json';
import si from './si.json';
import ta from './ta.json';

export type Dict = typeof en;

const dictionaries: Record<Lang, Dict> = { en, si: si as Dict, ta: ta as Dict };

export const LANG_LABEL: Record<Lang, string> = { en: 'English', si: 'සිංහල', ta: 'தமிழ்' };

export function getDict(lang: Lang): Dict {
  return dictionaries[lang] ?? dictionaries.en;
}

/** Replace {{name}} placeholders. */
export function fill(text: string, vars: Record<string, string | number>): string {
  return text.replace(/\{\{(\w+)\}\}/g, (_, key: string) => (vars[key] === undefined ? `{{${key}}}` : String(vars[key])));
}
