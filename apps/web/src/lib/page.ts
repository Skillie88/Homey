import { notFound } from 'next/navigation';

import { type Lang, isLang } from '@/config';
import { type Dict, getDict } from '@/i18n';

export type LangParams = Promise<{ lang: string }>;

/** Resolve the route's language and dictionary; unknown languages are a 404. */
export async function pageContext(params: LangParams): Promise<{ lang: Lang; d: Dict }> {
  const { lang } = await params;
  if (!isLang(lang)) notFound();
  return { lang, d: getDict(lang) };
}
