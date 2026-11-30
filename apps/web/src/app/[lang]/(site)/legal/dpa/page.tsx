import type { Metadata } from 'next';

import { LegalDoc, legalTexts } from '@/components/LegalDoc';
import { site } from '@/config';
import { dpa } from '@/legal/dpa';
import { type LangParams, pageContext } from '@/lib/page';
import { pageMeta } from '@/lib/page-meta';

export async function generateMetadata({ params }: { params: LangParams }): Promise<Metadata> {
  const { lang, d } = await pageContext(params);
  const { title, description } = legalTexts(d, 'dpa');
  return pageMeta({ lang, path: '/legal/dpa', title: `${title} – ${site.name}`, description });
}

export default async function Dpa({ params }: { params: LangParams }) {
  const { lang, d } = await pageContext(params);
  return (
    <>
      <LegalDoc doc={dpa} d={d} lang={lang} kind="dpa" template />
      <section className="legal" lang="en">
        <h2>Annex: sub-processors</h2>
        <table className="simple" data-testid="subprocessors">
          <thead>
            <tr>
              <th>Sub-processor</th>
              <th>Purpose</th>
              <th>Where</th>
            </tr>
          </thead>
          <tbody>
            {site.subProcessors.map((s) => (
              <tr key={s.name}>
                <td>{s.name}</td>
                <td>{s.purpose}</td>
                <td>{s.location}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
