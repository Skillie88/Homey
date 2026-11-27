import Link from 'next/link';

import { type LangParams, pageContext } from '@/lib/page';

export default async function Home({ params }: { params: LangParams }) {
  const { lang, d } = await pageContext(params);
  const h = d.home;
  const features: Array<[string, string]> = [
    [h.f_offline_title, h.f_offline_text],
    [h.f_lang_title, h.f_lang_text],
    [h.f_money_title, h.f_money_text],
    [h.f_bill_title, h.f_bill_text],
    [h.f_platform_title, h.f_platform_text],
    [h.f_trust_title, h.f_trust_text],
  ];
  const shots: Array<[string, string]> = [
    ['today', h.shot_today],
    ['extras', h.shot_extras],
    ['checkout', h.shot_checkout],
    ['receipt', h.shot_receipt],
    ['dashboard', h.shot_dashboard],
  ];
  const steps: Array<[string, string]> = [
    [h.step1_title, h.step1_text],
    [h.step2_title, h.step2_text],
    [h.step3_title, h.step3_text],
  ];
  return (
    <>
      <section className="hero">
        <h1>{h.hero_title}</h1>
        <p className="lead">{h.hero_sub}</p>
        <div className="actions">
          <Link className="btn" href={`/${lang}/download`}>
            {h.cta_download}
          </Link>
          <Link className="btn ghost" href={`/${lang}/pricing`}>
            {h.cta_pricing}
          </Link>
        </div>
      </section>

      <h2>{h.question_title}</h2>
      <div className="grid">
        <div className="card accent">
          <h3>{h.earned_title}</h3>
          <p>{h.earned_text}</p>
        </div>
        <div className="card accent">
          <h3>{h.received_title}</h3>
          <p>{h.received_text}</p>
        </div>
        <div className="card accent">
          <h3>{h.left_title}</h3>
          <p>{h.left_text}</p>
        </div>
      </div>

      <h2>{h.screens_title}</h2>
      <div className="shots">
        {shots.map(([name, caption]) => (
          <figure className="shot" key={name}>
            {/* Real screens of the app (English), captured from the same code that runs on the phone. */}
            <img src={`/screens/${name}.png`} alt={caption} width={390} height={760} loading="lazy" decoding="async" />
            <figcaption>{caption}</figcaption>
          </figure>
        ))}
      </div>

      <h2>{h.how_title}</h2>
      <div className="grid">
        {steps.map(([title, text]) => (
          <div className="card" key={title}>
            <h3>{title}</h3>
            <p>{text}</p>
          </div>
        ))}
      </div>

      <h2>{h.for_title}</h2>
      <p>{h.for_text}</p>

      <h2>{h.features_title}</h2>
      <div className="grid">
        {features.map(([title, text]) => (
          <div className="card" key={title}>
            <h3>{title}</h3>
            <p>{text}</p>
          </div>
        ))}
      </div>

      <h2>{h.plans_title}</h2>
      <div className="grid">
        <div className="card">
          <h3>{h.free_title}</h3>
          <p>{h.free_text}</p>
        </div>
        <div className="card">
          <h3>{h.cloud_title}</h3>
          <p>{h.cloud_text}</p>
        </div>
      </div>

      <div className="notice">
        <h3>{h.responsibility_title}</h3>
        <p>{h.responsibility_text}</p>
      </div>
    </>
  );
}
