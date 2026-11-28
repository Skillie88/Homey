import { LegalDoc } from '@/components/LegalDoc';
import { privacy } from '@/legal/privacy';
import { type LangParams, pageContext } from '@/lib/page';

export default async function Privacy({ params }: { params: LangParams }) {
  const { lang, d } = await pageContext(params);
  return (
    <LegalDoc doc={privacy} d={d} lang={lang} template>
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
