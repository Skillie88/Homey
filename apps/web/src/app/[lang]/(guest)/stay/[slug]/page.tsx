import { formatMoney } from '@homey/core';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { Logo } from '@/components/Logo';
import { SitePicture } from '@/components/Scene';
import { isLang } from '@/config';
import { fill, getDict } from '@/i18n';
import { getSite } from '@/sites/example';
import type { GuesthouseSite } from '@/sites/types';

type Params = Promise<{ lang: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug } = await params;
  const s = getSite(slug);
  if (!s) return {};
  // The made-up example stays out of search engines.
  return { title: `${s.name} · ${s.place}`, description: s.tagline, robots: s.example ? { index: false, follow: false } : undefined };
}

const price = (minor: number, currency: string) => formatMoney(minor, currency, { compact: true });

/** One tap opens WhatsApp with the question already typed. Without a number the guest picks the chat. */
function whatsapp(s: GuesthouseSite, text: string): string {
  return `https://wa.me/${s.whatsapp ?? ''}?text=${encodeURIComponent(text)}`;
}

/**
 * Format "coast": big picture with the name, three points, rooms with their price, extras, a few
 * facts, and one button that stays in reach: book direct on WhatsApp.
 */
export default async function Stay({ params }: { params: Params }) {
  const { lang, slug } = await params;
  const s = isLang(lang) ? getSite(slug) : null;
  if (!s || !isLang(lang)) notFound();
  const t = getDict(lang).stay;
  const cheapest = [...s.rooms].sort((a, b) => (a.currency === b.currency ? a.priceMinor - b.priceMinor : a.currency === 'LKR' ? -1 : 1))[0];

  return (
    <div className="gs">
      {s.example ? (
        <p className="gs-example" data-testid="stay-example">
          {t.example}
        </p>
      ) : null}

      <header className="gs-hero">
        <div className="gs-hero-art">
          <SitePicture picture={s.hero} />
        </div>
        <div className="gs-hero-text">
          <p className="gs-place">📍 {s.place}</p>
          <h1>{s.name}</h1>
          <p className="gs-tagline">{s.tagline}</p>
        </div>
      </header>

      <main className="gs-main">
        <ul className="checks" data-reveal>
          {s.points.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>

        <section>
          <h2 data-reveal>{t.rooms}</h2>
          <div className="gs-rooms">
            {s.rooms.map((room) => (
              <article className="gs-room" key={room.name} data-reveal>
                <div className="gs-room-art">
                  <SitePicture picture={room.picture} />
                </div>
                <div className="gs-room-body">
                  <h3>{room.name}</h3>
                  <p className="gs-meta">
                    {fill(t.sleeps, { n: room.sleeps })} · {room.points.join(' · ')}
                  </p>
                  <p className="gs-price">
                    {price(room.priceMinor, room.currency)} <small>{t.per_night}</small>
                  </p>
                  <a className="btn ghost wide" href={whatsapp(s, fill(t.ask_room, { room: room.name, name: s.name }))} rel="noopener">
                    {t.ask}
                  </a>
                </div>
              </article>
            ))}
          </div>
        </section>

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

        <section>
          <h2 data-reveal>{t.good_to_know}</h2>
          <ul className="gs-facts" data-reveal>
            {s.goodToKnow.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          <a className="btn ghost" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${s.name} ${s.place}`)}`} rel="noopener" data-reveal>
            📍 {t.map}
          </a>
        </section>
      </main>

      <footer className="gs-foot">
        <Link href={`/${lang}`} className="gs-made">
          {t.made_with} <Logo />
        </Link>
      </footer>

      <div className="gs-bar">
        <div>
          <small>{t.from}</small>
          <strong>
            {price(cheapest.priceMinor, cheapest.currency)} <small>{t.per_night}</small>
          </strong>
        </div>
        <a className="btn" href={whatsapp(s, fill(t.ask_stay, { name: s.name }))} rel="noopener" data-testid="stay-book">
          {t.book}
        </a>
      </div>
    </div>
  );
}
