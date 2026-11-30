import type { Metadata } from 'next';
import Link from 'next/link';
import { headers } from 'next/headers';

import { SiteFrame } from '@/components/SiteFrame';
import { type Lang, demoUrl, isLang, site } from '@/config';
import { getDict } from '@/i18n';

/** The language of the address, put on the request by proxy.ts (a not-found page is not given the route's parameters). */
async function languageOfRequest(): Promise<Lang> {
  const lang = (await headers()).get('x-lang') ?? '';
  return isLang(lang) ? lang : site.defaultLanguage;
}

export async function generateMetadata(): Promise<Metadata> {
  const d = getDict(await languageOfRequest());
  return { title: d.meta.not_found_title, description: d.notfound.text, robots: { index: false, follow: false } };
}

/** A page that does not exist: in the visitor's language, inside the site's header and footer, with the way back. */
export default async function NotFound() {
  const lang = await languageOfRequest();
  const d = getDict(lang);
  return (
    <SiteFrame lang={lang}>
      <div className="wrap door screen notfound" data-testid="not-found">
        <p className="notfound-code" aria-hidden="true">
          404
        </p>
        <h1>{d.notfound.title}</h1>
        <p>{d.notfound.text}</p>
        <div className="actions center">
          <Link className="btn" href={`/${lang}`}>
            {d.notfound.home}
          </Link>
          <a className="btn secondary" href={demoUrl(lang)}>
            {d.home.cta_demo}
          </a>
        </div>
      </div>
    </SiteFrame>
  );
}
