import { DemoFrame } from '@/components/DemoFrame';
import { type LangParams, pageContext } from '@/lib/page';

/** The app itself, in the browser, with an example guesthouse: for trying everything before installing. */
export default async function Demo({ params }: { params: LangParams }) {
  const { lang, d } = await pageContext(params);
  return (
    <div className="wrap">
      <DemoFrame lang={lang} t={d.demo} />
    </div>
  );
}
