import { type Lang, SITE_URL, demoUrl, site } from '@/config';
import { MARKETS } from '@/markets';
import { SEO_UPDATED, TOPICS, type PageId, factsOf, seoPage, seoPath, seoTexts } from '@/seo';

/** The languages by their English name: this file is written in English. */
const LANGUAGE: Record<Lang, string> = { en: 'English', si: 'Sinhala', ta: 'Tamil' };

/**
 * /llms.txt: the site in plain words for language models and answer engines, in the format of
 * llmstxt.org. Built from the same facts and texts as the pages, so it cannot drift from them.
 */
export function GET() {
  const pages: PageId[] = ['home', ...TOPICS];
  const first = MARKETS[0];
  const texts = seoTexts('en');
  const facts = factsOf(first, 'en');
  const home = seoPage(first, 'en', 'home');
  const limits = home.sections.find((s) => s.id === 'limits');
  const countries = MARKETS.map((m) => factsOf(m, 'en').country);

  const lines: string[] = [
    `# ${site.name}`,
    '',
    `> ${site.name} is a bookkeeping and accounting app for small places to stay: guesthouses, homestays, villas and small hotels with 1 to 15 rooms. It runs on Android phones (with Cloud, also on a computer in your browser), works without internet, and shows the owner what was earned, what was actually received and what is left after costs. Offered in: ${texts.ui.list(countries)}.`,
    '',
    `Last updated: ${SEO_UPDATED}. Everything below describes the app as it is today.`,
    '',
    '## Facts',
    ...texts.facts(facts).map(([label, value]) => `- ${label}: ${value}`),
    '',
    ...(limits ? [`## ${limits.h}`, ...(limits.li ?? []).map((item) => `- ${item}`), ''] : []),
  ];

  for (const market of MARKETS) {
    const f = factsOf(market, 'en');
    lines.push(`## ${f.country}`);
    for (const page of pages) {
      const content = seoPage(market, 'en', page);
      lines.push(`- [${content.h1}](${SITE_URL}${seoPath('en', market, page)}): ${content.description}`);
    }
    const others = market.languages.filter((l) => l !== 'en');
    if (others.length > 0) lines.push('', `The same pages in ${texts.ui.list(others.map((l) => `${LANGUAGE[l]} (${SITE_URL}${seoPath(l, market, 'home')})`))}.`);
    lines.push('');
  }

  lines.push(
    '## More',
    `- [Home page](${SITE_URL}/en): the short version, with screens of the app and the prices.`,
    `- [Try it in the browser](${SITE_URL}${demoUrl('en')}): the app itself with an example guesthouse; nothing typed there is sent anywhere.`,
    `- [Privacy policy](${SITE_URL}/en/legal/privacy)`,
    `- [Terms of use](${SITE_URL}/en/legal/terms)`,
    '',
    '## Contact',
    `${site.operator}, the Netherlands. ${site.supportEmail}`,
    '',
  );

  return new Response(lines.join('\n'), { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
}
