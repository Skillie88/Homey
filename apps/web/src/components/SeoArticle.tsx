import Link from 'next/link';

import { DownloadButton } from '@/components/Download';
import { type Lang, SITE_URL, demoUrl, site } from '@/config';
import type { Dict } from '@/i18n';
import { type Market, amount, hreflang } from '@/markets';
import { PAGE_SHOT, type PageId, SEO_UPDATED, TOPICS, factsOf, seoPage, seoPath, seoTexts } from '@/seo';

const safe = (data: unknown) => JSON.stringify(data).replace(/</g, '\\u003c');

/**
 * One page for people who searched for something specific, and for answer engines that quote a
 * page: the answer first, then the plain facts, the explanation, questions and where to go next.
 * The country page and the topic pages share this shape.
 */
export function SeoArticle({ market, lang, page, d, available }: { market: Market; lang: Lang; page: PageId; d: Dict; available: boolean }) {
  const texts = seoTexts(lang);
  const facts = factsOf(market, lang);
  const content = seoPage(market, lang, page);
  const home = seoPage(market, lang, 'home');
  const path = seoPath(lang, market, page);
  const url = `${SITE_URL}${path}`;
  const others: PageId[] = (['home', ...TOPICS] as PageId[]).filter((p) => p !== page);
  const crumbs: Array<[string, string]> = [
    [site.name, `/${lang}`],
    [facts.country, seoPath(lang, market, 'home')],
    ...(page === 'home' ? [] : ([[content.link, path]] as Array<[string, string]>)),
  ];
  const updated = new Date(`${SEO_UPDATED}T00:00:00Z`).toLocaleDateString(lang === 'en' ? 'en-GB' : `${lang}-${market.code}`, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

  // The same content once more in the format search and answer engines read.
  const graph: unknown[] = [
    {
      '@type': 'WebPage',
      '@id': `${url}#page`,
      url,
      name: content.title,
      description: content.description,
      inLanguage: hreflang(market, lang),
      dateModified: SEO_UPDATED,
      isPartOf: { '@id': `${SITE_URL}/#website` },
      about: { '@id': `${SITE_URL}/#app` },
    },
    { '@type': 'BreadcrumbList', itemListElement: crumbs.map(([label, href], i) => ({ '@type': 'ListItem', position: i + 1, name: label, item: `${SITE_URL}${href}` })) },
    { '@type': 'FAQPage', mainEntity: content.faq.map((item) => ({ '@type': 'Question', name: item.q, acceptedAnswer: { '@type': 'Answer', text: item.a } })) },
    {
      '@type': 'SoftwareApplication',
      '@id': `${SITE_URL}/#app`,
      name: site.name,
      description: home.description,
      operatingSystem: 'Android 8+',
      applicationCategory: 'BusinessApplication',
      applicationSubCategory: 'Accounting',
      url: `${SITE_URL}${seoPath(lang, market, 'home')}`,
      image: `${SITE_URL}/brand/homesty-icon-512.png`,
      inLanguage: market.languages.map((l) => hreflang(market, l)),
      areaServed: { '@type': 'Country', name: facts.country, identifier: market.code },
      offers: [
        // Names and descriptions in the language of the page, from the same texts as the price block of the home page.
        { '@type': 'Offer', name: d.pricing.app_name, price: '0', priceCurrency: market.currency, description: d.pricing.app_line },
        {
          '@type': 'Offer',
          name: `${d.pricing.cloud_name} (${d.pricing.optional})`,
          price: String(market.prices.cloudMonthly),
          priceCurrency: market.currency,
          description: `${d.pricing.cloud_line} ${amount(market, market.prices.cloudMonthly)} ${d.pricing.fee_month}, ${d.pricing.fee_year.replace('{{amount}}', amount(market, market.prices.cloudYearly))}`,
        },
      ],
      publisher: { '@type': 'Organization', '@id': `${SITE_URL}/#organization`, name: site.name, url: SITE_URL },
    },
  ];

  const cta = (testId: string) => (
    <span className="cta">
      <DownloadButton label={d.home.cta_download} demoLabel={d.home.cta_demo} demoHref={demoUrl(lang)} available={available} testId={testId} />
    </span>
  );

  return (
    <article className="seo" data-testid="seo-page">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safe({ '@context': 'https://schema.org', '@graph': graph }) }} />

      <section className="hero seo-hero">
        <div className="wrap hero-in">
          <div className="hero-text">
            <nav className="crumbs" aria-label="Breadcrumb">
              {crumbs.map(([label, href], i) =>
                i === crumbs.length - 1 ? (
                  <span key={href} aria-current="page">
                    {label}
                  </span>
                ) : (
                  <Link key={href} href={href}>
                    {label}
                  </Link>
                ),
              )}
            </nav>
            <h1>{content.h1}</h1>
            <p className="seo-lead">{content.lead}</p>
            <ul className="checks">
              {content.points.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
            {cta('seo-cta')}
          </div>
          <div className="phone" aria-hidden="true">
            <img src={`/screens/${lang}/${PAGE_SHOT[page]}.webp`} alt="" width={390} height={760} decoding="async" fetchPriority="high" />
          </div>
        </div>
      </section>

      <section className="band">
        <div className="wrap narrow">
          <h2>{texts.ui.facts_title}</h2>
          <dl className="seo-facts" data-testid="seo-facts">
            {texts.facts(facts).map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="band">
        <div className="wrap narrow prose">
          {content.sections.map((s) => (
            <section key={s.h}>
              <h2>{s.h}</h2>
              {s.p?.map((p) => (
                <p key={p}>{p}</p>
              ))}
              {s.li ? (
                <ul>
                  {s.li.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              ) : null}
            </section>
          ))}
          {page === 'home' && facts.local ? (
            <section>
              <h2>{facts.local.title}</h2>
              {facts.local.paragraphs.map((p) => (
                <p key={p}>{p}</p>
              ))}
            </section>
          ) : null}
        </div>
      </section>

      <section className="band" id="faq">
        <div className="wrap narrow">
          <h2>{texts.ui.faq_title}</h2>
          <div className="faq">
            {content.faq.map((item) => (
              <details key={item.q}>
                <summary>{item.q}</summary>
                <p>{item.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="band">
        <div className="wrap narrow">
          <h2>{texts.ui.more_title}</h2>
          <ul className="seo-more">
            {others.map((p) => (
              <li key={p}>
                <Link href={seoPath(lang, market, p)}>{seoPage(market, lang, p).link}</Link>
              </li>
            ))}
          </ul>
          <p className="muted small">
            {texts.ui.updated}: <time dateTime={SEO_UPDATED}>{updated}</time>
          </p>
        </div>
      </section>

      <section className="band">
        <div className="wrap">
          <div className="closing">
            <h2>{d.home.end_title}</h2>
            <p>{d.home.end_text}</p>
            {cta('seo-end-cta')}
          </div>
        </div>
      </section>
    </article>
  );
}
