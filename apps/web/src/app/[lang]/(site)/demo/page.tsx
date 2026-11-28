import { redirect } from 'next/navigation';

import { demoUrl } from '@/config';
import { type LangParams, pageContext } from '@/lib/page';

/** The demo is the app itself, full screen. This address only sends visitors there. */
export default async function Demo({ params }: { params: LangParams }) {
  const { lang } = await pageContext(params);
  redirect(demoUrl(lang));
}
