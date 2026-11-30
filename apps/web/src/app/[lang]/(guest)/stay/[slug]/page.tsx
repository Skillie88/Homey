import { SITE_DESIGNS, type SiteDesign, formatMoney } from '@homey/core';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { Logo } from '@/components/Logo';
import { SitePicture } from '@/components/Scene';
import { type Lang, isLang, site } from '@/config';
import { type Dict, fill, getDict } from '@/i18n';
import { getExample } from '@/sites/example';
import { publishedSite } from '@/sites/published';
import type { GuesthouseSite } from '@/sites/types';

type Params = Promise<{ lang: string; slug: string }>;
type Search = Promise<{ design?: string | string[] }>;

/**
 * The made-up example, or the guesthouse that published this address. The example can be shown
 * in each design (?design=garden); a guesthouse is always shown in the design its owner picked.
 */
async function load(lang: Lang, slug: string, search: Awaited<Search>): Promise<GuesthouseSite | null> {
  const example = getExample(slug);
  if (example) {
    const design = typeof search.design === 'string' && (SITE_DESIGNS as readonly string[]).includes(search.design) ? (search.design as SiteDesign) : example.format;
    return { ...example, format: design };
  }
  return publishedSite(slug, lang);
}

export async function generateMetadata({ params, searchParams }: { params: Params; searchParams: Search }): Promise<Metadata> {
  const { lang, slug } = await params;
  if (!isLang(lang)) return {};
  const s = await load(lang, slug, await searchParams);
  if (!s) return {};
  const description = (s.tagline || s.about || '').replace(/\s+/g, ' ').slice(0, 160) || undefined;
  return {
    title: { absolute: s.place ? `${s.name} · ${s.place}` : s.name },
    description,
    alternates: {
      canonical: `/${lang}/stay/${slug}`,
      languages: { ...Object.fromEntries(site.languages.map((l) => [l, `/${l}/stay/${slug}`])), 'x-default': `/${site.defaultLanguage}/stay/${slug}` },
    },
    // The made-up example stays out of search engines; a guesthouse's own page is meant to be found.
    robots: s.example ? { index: false, follow: false } : { index: true, follow: true },
  };
}

const price = (minor: number, currency: string) => formatMoney(minor, currency, { compact: true });
const telHref = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, '')}`;

/** How a guest gets in touch, for a question with the given text: WhatsApp first, then a call, then an e-mail. */
function contactFor(s: GuesthouseSite, t: Dict['stay'], message: string): { href: string; label: string; kind: 'whatsapp' | 'call' | 'email' } | null {
  // The example has no number: its button lets the guest pick a chat.
  if (s.whatsapp || s.example) return { href: `https://wa.me/${s.whatsapp ?? ''}?text=${encodeURIComponent(message)}`, label: t.book, kind: 'whatsapp' };
  if (s.phone) return { href: telHref(s.phone), label: t.book_call, kind: 'call' };
  if (s.email) return { href: `mailto:${s.email}?subject=${encodeURIComponent(fill(t.email_subject, { name: s.name }))}&body=${encodeURIComponent(message)}`, label: t.book_email, kind: 'email' };
  return null;
}

/**
 * A guesthouse's own page in one of three designs, all with the same parts: the big picture with
 * the name, a few lines about the place, photos, rooms (with their price when the owner shows it),
 * how to get in touch, and one button that stays in reach on a phone.
 *   coast    photo across the whole top with the name on it; teal, plain letters
 *   garden   name first in a serif face on cream, the photo below it with rounded corners; terracotta
 *   evening  dark, a framed photo with the place on it and the name in bold capitals below; gold
 */
export default async function Stay({ params, searchParams }: { params: Params; searchParams: Search }) {
  const { lang, slug } = await params;
  if (!isLang(lang)) notFound();
  const s = await load(lang, slug, await searchParams);
  if (!s) notFound();
  const t = getDict(lang).stay;
  const priced = s.rooms.filter((r): r is typeof r & { priceMinor: number; currency: string } => typeof r.priceMinor === 'number' && !!r.currency);
  const cheapest = [...priced].sort((a, b) => (a.currency === b.currency ? a.priceMinor - b.priceMinor : a.currency === 'LKR' ? -1 : 1))[0];
  const book = contactFor(s, t, fill(t.ask_stay, { name: s.name }));
  const map = s.map ?? (s.place ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${s.name} ${s.place}`)}` : null);
  const ways = [
    s.whatsapp ? { kind: 'whatsapp', href: `https://wa.me/${s.whatsapp}?text=${encodeURIComponent(fill(t.ask_stay, { name: s.name }))}`, label: `${t.whatsapp}`, sub: `+${s.whatsapp}` } : null,
    s.phone ? { kind: 'call', href: telHref(s.phone), label: t.call, sub: s.phone } : null,
    s.email ? { kind: 'email', href: `mailto:${s.email}?subject=${encodeURIComponent(fill(t.email_subject, { name: s.name }))}`, label: t.email, sub: s.email } : null,
  ].filter((w) => w !== null);

  return (
    <div className={`gs gs--${s.format}`} data-testid="stay" data-design={s.format}>
      {s.example ? (
        <p className="gs-example" data-testid="stay-example">
          {t.example}
        </p>
      ) : null}

      <header className={`gs-hero${s.hero ? '' : ' gs-hero--plain'}`}>
        {s.hero ? (
          <div className="gs-hero-art">
            <SitePicture picture={s.hero} eager />
          </div>
        ) : null}
        <div className="gs-hero-text">
          {s.place ? <p className="gs-place">📍 {s.place}</p> : null}
          <h1>{s.name}</h1>
          {s.tagline ? <p className="gs-tagline">{s.tagline}</p> : null}
        </div>
      </header>

      <main className="gs-main">
        {s.points.length > 0 ? (
          <ul className="checks" data-reveal>
            {s.points.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        ) : null}

        {s.about ? (
          <section data-testid="stay-about">
            <h2 data-reveal>{t.about}</h2>
            <div className="gs-about" data-reveal>
              {s.about.split(/\n+/).map((line, i) => (
                <p key={i}>{line}</p>
              ))}
            </div>
          </section>
        ) : null}

        {s.photos.length > 0 ? (
          <section>
            <h2 data-reveal>{t.photos}</h2>
            <div className="gs-gallery" data-testid="stay-photos">
              {s.photos.map((p, i) => (
                <figure key={i}>
                  <SitePicture picture={p} />
                </figure>
              ))}
            </div>
          </section>
        ) : null}

        {s.rooms.length > 0 ? (
          <section>
            <h2 data-reveal>{t.rooms}</h2>
            <div className="gs-rooms">
              {s.rooms.map((room) => {
                const ask = contactFor(s, t, fill(t.ask_room, { room: room.name, name: s.name }));
                return (
                  <article className={`gs-room${room.picture ? '' : ' gs-room--plain'}`} key={room.name} data-reveal data-testid="stay-room">
                    {room.picture ? (
                      <div className="gs-room-art">
                        <SitePicture picture={room.picture} />
                      </div>
                    ) : null}
                    <div className="gs-room-body">
                      <h3>{room.name}</h3>
                      {room.sleeps || room.points?.length ? (
                        <p className="gs-meta">{[room.sleeps ? fill(t.sleeps, { n: room.sleeps }) : null, ...(room.points ?? [])].filter(Boolean).join(' · ')}</p>
                      ) : null}
                      {typeof room.priceMinor === 'number' && room.currency ? (
                        <p className="gs-price">
                          {price(room.priceMinor, room.currency)} <small>{t.per_night}</small>
                        </p>
                      ) : null}
                      {ask ? (
                        <a className="btn ghost wide" href={ask.href} rel="noopener">
                          {t.ask}
                        </a>
                      ) : null}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        ) : null}

        {s.extras.length > 0 ? (
          <section>
            <h2 data-reveal>{t.extras}</h2>
            <ul className="gs-extras" data-reveal>
              {s.extras.map((e) => (
                <li key={e.name}>
                  <span aria-hidden="true">{e.icon}</span>
                  <span>{e.name}</span>
                  <strong>{price(e.priceMinor, e.currency)}</strong>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {s.goodToKnow.length > 0 ? (
          <section>
            <h2 data-reveal>{t.good_to_know}</h2>
            <ul className="gs-facts" data-reveal>
              {s.goodToKnow.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </section>
        ) : null}

        {ways.length > 0 || map ? (
          <section data-testid="stay-contact">
            <h2 data-reveal>{t.contact}</h2>
            <div className="gs-contact" data-reveal>
              {ways.map((w) => (
                <a key={w.kind} className={`gs-way gs-way--${w.kind}`} href={w.href} rel="noopener" data-testid={`stay-${w.kind}`}>
                  <span aria-hidden="true">{w.kind === 'whatsapp' ? '💬' : w.kind === 'call' ? '📞' : '✉️'}</span>
                  <span>
                    <strong>{w.label}</strong>
                    <small>{w.sub}</small>
                  </span>
                </a>
              ))}
              {map ? (
                <a className="btn ghost" href={map} rel="noopener" data-testid="stay-map">
                  📍 {t.map}
                </a>
              ) : null}
            </div>
          </section>
        ) : null}
      </main>

      <footer className="gs-foot">
        <Link href={`/${lang}`} className="gs-made">
          {t.made_with} <Logo />
        </Link>
      </footer>

      {book ? (
        <div className="gs-bar">
          <div>
            {cheapest ? (
              <>
                <small>{t.from}</small>
                <strong>
                  {price(cheapest.priceMinor, cheapest.currency)} <small>{t.per_night}</small>
                </strong>
              </>
            ) : (
              <strong className="gs-bar-name">{s.name}</strong>
            )}
          </div>
          <a className={`btn gs-book gs-book--${book.kind}`} href={book.href} rel="noopener" data-testid="stay-book">
            {book.label}
          </a>
        </div>
      ) : null}
    </div>
  );
}
