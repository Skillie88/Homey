import en from './en.json';
import si from './si.json';
import ta from './ta.json';

export type Lang = 'en' | 'si' | 'ta';
export const LANGS: Lang[] = ['en', 'si', 'ta'];
export const LANG_LABEL: Record<Lang, string> = { en: 'English', si: 'සිංහල', ta: 'தமிழ்' };
export const LANG_SHORT: Record<Lang, string> = { en: 'EN', si: 'සිං', ta: 'த' };

type Dict = { [key: string]: string | Dict };
export const DICTS: Record<Lang, Dict> = { en, si, ta };

function lookup(dict: Dict, key: string): string | undefined {
  let node: string | Dict | undefined = dict;
  for (const part of key.split('.')) {
    if (node === undefined || typeof node === 'string') return undefined;
    node = node[part];
  }
  return typeof node === 'string' ? node : undefined;
}

/** Translate `key` ("section.name") into `lang`, falling back to English, then to the key itself. */
export function t(lang: Lang, key: string, vars?: Record<string, string | number>): string {
  const raw = lookup(DICTS[lang] ?? DICTS.en, key) ?? lookup(DICTS.en, key) ?? key;
  if (!vars) return raw;
  return raw.replace(/\{\{(\w+)\}\}/g, (_, name: string) => (vars[name] === undefined ? `{{${name}}}` : String(vars[name])));
}

export function hasKey(lang: Lang, key: string): boolean {
  return lookup(DICTS[lang], key) !== undefined;
}

/**
 * Default extras are stored under the name of the language used at setup. On a receipt in another
 * language they are translated, unless the owner gave the item a name of their own.
 */
export function defaultExtraName(itemKey: string | null, storedName: string | null, lang: Lang): string | null {
  if (!itemKey) return storedName;
  const key = `extras.${itemKey}`;
  const isDefaultName = storedName == null || LANGS.some((l) => lookup(DICTS[l], key) === storedName);
  return isDefaultName ? t(lang, key) : storedName;
}

/**
 * Default channels are stored under the name of the language used at setup. Shown in another language
 * they are translated, unless the owner renamed the channel. Names of real platforms stay as they are.
 */
export function channelName(storedName: string, lang: Lang): string {
  for (const key of ['direct', 'walk_in', 'other']) {
    if (LANGS.some((l) => lookup(DICTS[l], `channels.${key}`) === storedName)) return t(lang, `channels.${key}`);
  }
  return storedName;
}

/** Display name of an account: the owner's own name, else the translated default. */
export function accountName(a: { key: string; name: string | null }, lang: Lang): string {
  if (a.key.startsWith('platform_receivable:')) return t(lang, 'accounts.platform_receivable', { channel: channelName(a.name ?? '', lang) });
  if (a.name) return a.name;
  return t(lang, `accounts.${a.key}`);
}

/** Flat list of every key in a dictionary (used by the completeness test). */
export function allKeys(lang: Lang): string[] {
  const out: string[] = [];
  const walk = (node: Dict, prefix: string) => {
    for (const [k, v] of Object.entries(node)) {
      if (typeof v === 'string') out.push(prefix + k);
      else walk(v, `${prefix}${k}.`);
    }
  };
  walk(DICTS[lang], '');
  return out.sort();
}
