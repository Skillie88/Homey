import Link from 'next/link';

import { site } from '@/config';
import { type LangParams, pageContext } from '@/lib/page';

const amount = (n: number) => `${site.prices.currency} ${n.toLocaleString('en-LK')}`;

export default async function Pricing({ params }: { params: LangParams }) {
  const { lang, d } = await pageContext(params);
  const t = d.pricing;
  const exampleTag = site.prices.areExamples ? <span className="tag">{t.example_tag}</span> : null;
  return (
    <>
      <h1>{t.title}</h1>
      {site.prices.areExamples ? (
        <div className="notice" data-testid="example-note">
          {t.example_note}
        </div>
      ) : null}

      <div className="grid">
        <div className="card">
          <h2>{t.free_name}</h2>
          <p className="price">{t.free_price}</p>
          <ul className="ticks">
            {t.free_items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <Link className="btn ghost" href={`/${lang}/download`}>
            {t.start_free}
          </Link>
        </div>

        <div className="card accent">
          <h2>{t.cloud_name}</h2>
          <p className="price">
            {amount(site.prices.cloudMonthly)} <small>{t.per_month}</small>
            {exampleTag}
          </p>
          <p className="price">
            {amount(site.prices.cloudYearly)} <small>{t.per_year}</small>
            {exampleTag}
          </p>
          <ul className="ticks">
            {t.cloud_items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <div className="actions">
            <Link className="btn" href={`/${lang}/account?interval=monthly`} data-testid="subscribe-monthly">
              {t.subscribe_monthly}
            </Link>
            <Link className="btn secondary" href={`/${lang}/account?interval=yearly`} data-testid="subscribe-yearly">
              {t.subscribe_yearly}
            </Link>
          </div>
          <p className="small muted">{t.where_note}</p>
        </div>

        <div className="card">
          <h2>{t.pro_name}</h2>
          <p className="price">{t.pro_price}</p>
          <ul className="ticks">
            {t.pro_items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      </div>

      <div className="notice ok">
        <h3>{t.lapse_title}</h3>
        <p>{t.lapse_text}</p>
      </div>
    </>
  );
}
