import { type Lang, t as coreT } from '@homey/core';

import bookingEn from './booking.en.json';
import bookingSi from './booking.si.json';
import bookingTa from './booking.ta.json';
import cloudEn from './cloud.en.json';
import cloudSi from './cloud.si.json';
import cloudTa from './cloud.ta.json';
import commonEn from './common.en.json';
import commonSi from './common.si.json';
import commonTa from './common.ta.json';
import dashEn from './dash.en.json';
import dashSi from './dash.si.json';
import dashTa from './dash.ta.json';
import errorsEn from './errors.en.json';
import errorsSi from './errors.si.json';
import errorsTa from './errors.ta.json';
import moneyEn from './money.en.json';
import moneySi from './money.si.json';
import moneyTa from './money.ta.json';
import settingsEn from './settings.en.json';
import settingsSi from './settings.si.json';
import settingsTa from './settings.ta.json';
import setupEn from './setup.en.json';
import setupSi from './setup.si.json';
import setupTa from './setup.ta.json';
import todayEn from './today.en.json';
import todaySi from './today.si.json';
import todayTa from './today.ta.json';

type Flat = Record<string, string>;

/** UI strings, one file per namespace and language: `<namespace>.<lang>.json`, flat keys. */
const APP: Record<string, Record<Lang, Flat>> = {
  common: { en: commonEn, si: commonSi, ta: commonTa },
  setup: { en: setupEn, si: setupSi, ta: setupTa },
  today: { en: todayEn, si: todaySi, ta: todayTa },
  booking: { en: bookingEn, si: bookingSi, ta: bookingTa },
  money: { en: moneyEn, si: moneySi, ta: moneyTa },
  dash: { en: dashEn, si: dashSi, ta: dashTa },
  settings: { en: settingsEn, si: settingsSi, ta: settingsTa },
  errors: { en: errorsEn, si: errorsSi, ta: errorsTa },
  cloud: { en: cloudEn, si: cloudSi, ta: cloudTa },
};

export type Vars = Record<string, string | number>;

/**
 * Translate "namespace.key". App namespaces are looked up first (requested language, then English);
 * anything else falls through to the core dictionary (accounts, extras, receipt, methods).
 */
export function tr(lang: Lang, key: string, vars?: Vars): string {
  const dot = key.indexOf('.');
  const ns = APP[key.slice(0, dot)];
  if (!ns) return coreT(lang, key, vars);
  const name = key.slice(dot + 1);
  // A number of exactly one uses "<key>_one" when the namespace has it ("1 night", not "1 nights").
  const one = vars?.n === 1 ? (ns[lang]?.[`${name}_one`] ?? ns.en[`${name}_one`]) : undefined;
  const raw = one ?? ns[lang]?.[name] ?? ns.en[name];
  if (raw === undefined) return key;
  return vars ? raw.replace(/\{\{(\w+)\}\}/g, (_, v: string) => (vars[v] === undefined ? `{{${v}}}` : String(vars[v]))) : raw;
}
