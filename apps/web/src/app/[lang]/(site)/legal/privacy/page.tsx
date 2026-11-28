import type { Metadata } from 'next';

import { LegalDoc } from '@/components/LegalDoc';
import { site } from '@/config';
import { shareMeta } from '@/lib/share';
import { privacy } from '@/legal/privacy';
import { type LangParams, pageContext } from '@/lib/page';

export async function generateMetadata({ params }: { params: LangParams }): Promise<Metadata> {
  const { lang } = await params;
  const title = `${privacy.title} – ${site.name}`;
  return { title, description: privacy.intro?.[0], alternates: { canonical: `/${lang}/legal/privacy` }, ...shareMeta(title, privacy.intro?.[0] ?? title) };
}

export default async function Privacy({ params }: { params: LangParams }) {
  const { lang, d } = await pageContext(params);
  return (
    <LegalDoc doc={privacy} d={d} lang={lang}>
      <div className="card">
        <h2>{d.legal.summary_title}</h2>
        <ul className="ticks">
          {d.legal.privacy_points.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
      </div>
    </LegalDoc>
  );
}
