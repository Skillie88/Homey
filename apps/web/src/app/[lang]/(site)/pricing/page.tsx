import { redirect } from 'next/navigation';

import { type LangParams, pageContext } from '@/lib/page';

/** Prices are a part of the home page. Old links land on that part. */
export default async function Pricing({ params }: { params: LangParams }) {
  const { lang } = await pageContext(params);
  redirect(`/${lang}#prices`);
}
