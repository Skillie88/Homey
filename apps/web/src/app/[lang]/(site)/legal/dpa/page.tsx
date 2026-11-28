import { LegalDoc } from '@/components/LegalDoc';
import { site } from '@/config';
import { dpa } from '@/legal/dpa';
import { type LangParams, pageContext } from '@/lib/page';

export default async function Dpa({ params }: { params: LangParams }) {
  const { lang, d } = await pageContext(params);
  return (
    <>
      <LegalDoc doc={dpa} d={d} lang={lang} template />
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
