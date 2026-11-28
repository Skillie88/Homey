import type { Metadata } from 'next';

import { LegalDoc } from '@/components/LegalDoc';
import { deleteAccount } from '@/legal/delete-account';
import { type LangParams, pageContext } from '@/lib/page';
import { shareMeta } from '@/lib/share';

export async function generateMetadata({ params }: { params: LangParams }): Promise<Metadata> {
  const { lang } = await params;
  const description = deleteAccount.intro?.[0] ?? deleteAccount.title;
  return { title: deleteAccount.title, description, alternates: { canonical: `/${lang}/legal/delete-account` }, ...shareMeta(deleteAccount.title, description) };
}

/** How to delete an account and its data: the address given to Google Play for this. */
export default async function DeleteAccount({ params }: { params: LangParams }) {
  const { lang, d } = await pageContext(params);
  return <LegalDoc doc={deleteAccount} d={d} lang={lang} />;
}
