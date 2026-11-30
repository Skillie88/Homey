import type { Metadata } from 'next';

import { LegalDoc, legalTexts } from '@/components/LegalDoc';
import { deleteAccount } from '@/legal/delete-account';
import { type LangParams, pageContext } from '@/lib/page';
import { pageMeta } from '@/lib/page-meta';

export async function generateMetadata({ params }: { params: LangParams }): Promise<Metadata> {
  const { lang, d } = await pageContext(params);
  const { title, description } = legalTexts(d, 'delete');
  return pageMeta({ lang, path: '/legal/delete-account', title: title, description });
}

/** How to delete an account and its data: the address given to Google Play for this. */
export default async function DeleteAccount({ params }: { params: LangParams }) {
  const { lang, d } = await pageContext(params);
  return <LegalDoc doc={deleteAccount} d={d} lang={lang} kind="delete" />;
}
