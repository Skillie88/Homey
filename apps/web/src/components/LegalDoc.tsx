import type { Dict } from '@/i18n';
import type { LegalDocument } from '@/legal/types';

/** Renders a legal text. The authoritative version is English; other languages get a notice and a summary. */
export function LegalDoc({ doc, d, lang, template, children }: { doc: LegalDocument; d: Dict; lang: string; template?: boolean; children?: React.ReactNode }) {
  return (
    <article className="legal wrap narrow">
      <h1 lang="en">{doc.title}</h1>
      <p className="muted small" lang="en">
        {template ? 'Draft of' : 'Last updated:'} {new Date(`${doc.updated}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}
      </p>
      {template ? (
        <div className="notice danger" data-testid="template-notice">
          {d.legal.template_notice}
        </div>
      ) : null}
      {lang !== 'en' ? <div className="notice">{d.legal.english_only}</div> : null}
      {children}
      <div lang="en">
        {doc.intro?.map((p) => (
          <p key={p}>{p}</p>
        ))}
        {doc.sections.map((s) => (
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
      </div>
    </article>
  );
}
