import { redirect } from 'next/navigation';

import { type LangParams, pageContext } from '@/lib/page';

/** There is no separate download page any more: the download button is on the home page. Old links land there. */
export default async function Download({ params }: { params: LangParams }) {
  const { lang } = await pageContext(params);
  redirect(`/${lang}`);
}
