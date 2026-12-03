import type { Metadata } from 'next';
import Link from 'next/link';

import { DownloadButton, DownloadPrompt } from '@/components/Download';
import { SITE_URL, demoUrl, isLang, site } from '@/config';
import { type LangParams, pageContext } from '@/lib/page';
import { published } from '@/lib/releases';
import { approximately, visitorMarket } from '@/lib/visitor';
import { amount as money } from '@/markets';

/** The home page in each language is its own page for search engines; English is the one to fall back on. */
export async function generateMetadata({ params }: { params: LangParams }): Promise<Metadata> {
  const { lang } = await params;
  const here = isLang(lang) ? lang : site.defaultLanguage;
  return {
    alternates: {
      canonical: `/${here}`,
      languages: { ...Object.fromEntries(site.languages.map((l) => [l, `/${l}`])), 'x-default': `/${site.defaultLanguage}` },
    },
  };
}

/**
 * Told to search engines in their own format: who is behind the site and which logo belongs to it
 * (shown next to search results), the site's name, and that it is a free Android app.
 */
function searchData(description: string, faq: Array<{ q: string; a: string }>): string {
  const logo = `${SITE_URL}/brand/homesty-icon-512.png`;
  const data = {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'Organization', '@id': `${SITE_URL}/#organization`, name: site.name, url: SITE_URL, logo, image: logo, email: site.supportEmail },
      { '@type': 'WebSite', '@id': `${SITE_URL}/#website`, name: site.name, url: SITE_URL, inLanguage: [...site.languages], publisher: { '@id': `${SITE_URL}/#organization` } },
      {
        '@type': 'SoftwareApplication',
        '@id': `${SITE_URL}/#app`,
        name: site.name,
        description,
        operatingSystem: 'Android',
        applicationCategory: 'BusinessApplication',
        image: logo,
        url: SITE_URL,
        offers: { '@type': 'Offer', price: '0', priceCurrency: site.prices.currency },
        publisher: { '@id': `${SITE_URL}/#organization` },
      },
      { '@type': 'FAQPage', mainEntity: faq.map((item) => ({ '@type': 'Question', name: item.q, acceptedAnswer: { '@type': 'Answer', text: item.a } })) },
    ],
  };
  return JSON.stringify(data).replace(/</g, '\\u003c');
}


/**
 * The home page is for people who do not have the app yet. Phone first, few words:
 * hero → works with → what you get → three steps → screens → prices → questions → closing call.
 */
export default async function Home({ params }: { params: LangParams }) {
  const { lang, d } = await pageContext(params);
  // Prices in the money of the visitor's country when Homesty is offered there, otherwise of the
  // first country, with an indication in euros or dollars for a visitor from somewhere else.
  const { market, country, abroad } = await visitorMarket();
  const amount = (n: number) => money(market, n);
  const about = abroad ? await approximately(market, market.prices.cloudMonthly, country) : null;
  const h = d.home;
  const p = d.pricing;
  const available = published().length > 0;
  // The demo opens full screen, straight in the example guesthouse, in the visitor's language.
  const demoHref = demoUrl(lang);
  const download = (testId: string, hero = false) => (
    <span className="cta" data-hero-cta={hero ? '' : undefined}>
      <DownloadButton label={h.cta_download} demoLabel={h.cta_demo} demoHref={demoHref} available={available} testId={testId} />
    </span>
  );
  const promises: Array<[string, string, string]> = [
    ['earned', h.w1_title, h.w1_text],
    ['received', h.w2_title, h.w2_text],
    ['left', h.w3_title, h.w3_text],
  ];
  const steps: Array<[string, string]> = [
    [h.step1_title, h.step1_text],
    [h.step2_title, h.step2_text],
    [h.step3_title, h.step3_text],
  ];
  // The prices in the answers come from the same place as the price block.
  const faq = h.faq.map((item) => ({ q: item.q, a: item.a.replace('{{monthly}}', amount(market.prices.cloudMonthly)).replace('{{yearly}}', amount(market.prices.cloudYearly)) }));
  const shots: Array<[string, string]> = [
    ['today', h.shot_today],
    ['extras', h.shot_extras],
    ['checkout', h.shot_checkout],
    ['receipt', h.shot_receipt],
    ['profit', h.shot_profit],
    ['dashboard', h.shot_dashboard],
    ['forecast', h.shot_forecast],
  ];
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: searchData(d.meta.description, faq) }} />
      <section className="hero home-hero">
        <div className="wrap hero-in">
          <div className="hero-text">
            <h1>
              {h.hero_a} <span className="grad">{h.hero_b}</span>
            </h1>
            <ul className="checks">
              {h.hero_points.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
            <div className="hero-actions">
              {download('hero-download', true)}
              {available ? <a className="btn ghost desktop-demo" href={demoHref}>{h.cta_demo}</a> : null}
            </div>
          </div>
          <div className="phone" aria-hidden="true">
            {/* A real screen of the app in the visitor's language (apps/mobile/e2e/screens.cjs). */}
            <img src={`/screens/${lang}/profit.webp`} alt="" width={390} height={760} decoding="async" fetchPriority="high" />
          </div>
        </div>
      </section>

      <section className="band works">
        <div className="wrap">
          <p className="eyebrow" data-reveal>
            {h.works_title}
          </p>
          <div className="works-logos" data-reveal>
            {/* Names of the booking platforms whose bookings, commission and payouts the app keeps track of. */}
            <img src="/partners/booking.png" alt="Booking.com" width={418} height={77} className="booking" loading="lazy" decoding="async" />
            <img src="/partners/airbnb.png" alt="Airbnb" width={447} height={147} className="airbnb" loading="lazy" decoding="async" />
            <img src="/partners/agoda.png" alt="Agoda" width={431} height={220} className="agoda" loading="lazy" decoding="async" />
          </div>
          <p className="reassure center" data-reveal>
            {h.works_text}
          </p>
        </div>
      </section>

      <section className="band">
        <div className="wrap">
          <h2 data-reveal>{h.with_title}</h2>
          <div className="trio">
            {promises.map(([key, title, text]) => (
              <div className={`pill ${key}`} key={key} data-reveal>
                <strong>{title}</strong>
                <span>{text}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="band" id="how">
        <div className="wrap">
          <h2 data-reveal>{h.how_title}</h2>
          <ol className="timeline">
            {steps.map(([title, text], i) => (
              <li key={title} data-reveal>
                <span className="dot">{i + 1}</span>
                <strong>{title}</strong>
                <span>{text}</span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="band">
        <div className="wrap">
          <h2 id="screens-title" data-reveal>{h.screens_title}</h2>
        </div>
        <div className="shots" role="region" aria-labelledby="screens-title" tabIndex={0} data-reveal>
          {shots.map(([name, caption]) => (
            <figure className="shot" key={name}>
              <img src={`/screens/${lang}/${name}.webp`} alt={caption} width={390} height={760} loading="lazy" decoding="async" />
              <figcaption>{caption}</figcaption>
            </figure>
          ))}
        </div>
      </section>

      <section className="band" id="prices">
        <div className="wrap">
          <h2 data-reveal>{p.title}</h2>
          {/* The free app is the product; Cloud is an optional extra on top of it ("+"), paid for what our servers do. */}
          <div className="plans">
            <div className="plan app" data-reveal data-testid="plan-app">
              <h3>{p.app_name}</h3>
              <p className="price">{p.app_price}</p>
              <p className="plan-line">{p.app_line}</p>
              <ul className="checks">
                {p.app_items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
              <DownloadButton label={h.cta_short} demoLabel={h.cta_demo} demoHref={demoHref} available={available} className="btn wide" testId="plan-download" />
            </div>
            <span className="plan-plus" aria-hidden="true">
              +
            </span>
            <div className="plan extra" data-reveal data-testid="plan-cloud">
              <h3>
                {p.cloud_name} <span className="tag">{p.optional}</span>
              </h3>
              <p className="price">
                {amount(market.prices.cloudMonthly)} <small>{p.fee_month}</small>
              </p>
              <p className="price-alt">{p.fee_year.replace('{{amount}}', amount(market.prices.cloudYearly))}</p>
              {about ? (
                <p className="price-alt" data-testid="price-about">
                  {p.approx.replace('{{amount}}', about).replace('{{currency}}', market.currency)}
                </p>
              ) : null}
              <p className="plan-line">{p.cloud_line}</p>
              <ul className="checks">
                {p.cloud_items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
              <Link className="btn secondary wide" href={`/${lang}/account`} data-testid="start-cloud">
                {p.start_cloud}
              </Link>
            </div>
          </div>
          <div className="why-fee" data-reveal data-testid="why-fee">
            <h3>{p.why_title}</h3>
            <p>{p.why_text}</p>
            <p className="muted">{p.lapse}</p>
          </div>
        </div>
      </section>

      <section className="band" id="faq">
        <div className="wrap home-faq">
          <h2 data-reveal>{h.faq_title}</h2>
          <div className="faq">
            {faq.map((item) => (
              <details key={item.q} data-reveal>
                <summary>{item.q}</summary>
                <p>{item.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="band">
        <div className="wrap">
          <div className="closing" data-reveal>
            <h2>{h.end_title}</h2>
            <p>{h.end_text}</p>
            {download('end-download')}
          </div>
        </div>
      </section>

      <DownloadPrompt t={h} available={available} demoHref={demoHref} />
    </>
  );
}
