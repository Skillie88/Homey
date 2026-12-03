import type { Dict } from '@/i18n';
import { fill } from '@/i18n';
import type { LegalDocument } from '@/legal/types';

type Kind = 'privacy' | 'terms' | 'dpa' | 'delete';

/** The title, the description of a legal page and its short summary, in the visitor's language. */
export function legalTexts(d: Dict, kind: Kind): { title: string; description: string; points: string[] } {
  const l = d.legal;
  return {
    privacy: { title: l.title_privacy, description: l.desc_privacy, points: l.privacy_points },
    terms: { title: l.title_terms, description: l.desc_terms, points: l.terms_points },
    dpa: { title: l.title_dpa, description: l.desc_dpa, points: l.dpa_points },
    delete: { title: l.title_delete, description: l.desc_delete, points: l.delete_points },
  }[kind];
}

/**
 * Renders a legal text. The authoritative version is English; the title, the date, the notice and a
 * short summary of five points are in the visitor's language. `template`: not yet reviewed by a lawyer.
 */
export function LegalDoc({ doc, d, lang, kind, template, children }: { doc: LegalDocument; d: Dict; lang: string; kind: Kind; template?: boolean; children?: React.ReactNode }) {
  const { title, points } = legalTexts(d, kind);
  const date = new Date(`${doc.updated}T00:00:00Z`).toLocaleDateString(lang === 'en' ? 'en-GB' : `${lang}-LK`, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return (
    <article className="legal wrap narrow">
      <h1>{title}</h1>
      <p className="muted small">{fill(template ? d.legal.version_of : d.legal.last_updated, { date })}</p>
      {template ? (
        <div className="notice danger" data-testid="template-notice">
          {d.legal.template_notice}
        </div>
      ) : null}
      {lang !== 'en' ? <div className="notice">{d.legal.english_only}</div> : null}
      <aside className="card legal-summary" aria-labelledby="legal-summary-title">
        <h2 id="legal-summary-title">{d.legal.summary_title}</h2>
        <ul className="ticks">
          {points.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
      </aside>
      <div className="legal-body">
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
      </div>
    </article>
  );
}
