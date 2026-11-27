'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';

import type { Dict } from '@/i18n';
import { type CashCategories, type DashboardNumbers, type PropertyRef, addMonths, cloudSource, currentMonth, demoSource, formatLkr } from '@/lib/dashboard';
import { type PublicCloudConfig, useCloudSession } from '@/lib/supabase-browser';

interface Props {
  lang: string;
  t: Dict['dashboard'];
  errorText: string;
  loadingText: string;
  cloud: PublicCloudConfig | null;
  categories: CashCategories;
}

export function DashboardClient({ lang, t, errorText, loadingText, cloud, categories }: Props) {
  const { client, session, loading: sessionLoading } = useCloudSession(cloud);
  const source = useMemo(() => (client && session ? cloudSource(client, session.user.id, categories) : demoSource), [client, session, categories]);
  const [month, setMonth] = useState(() => currentMonth());
  const [properties, setProperties] = useState<PropertyRef[]>([]);
  const [propertyId, setPropertyId] = useState<string | null>(null);
  const [numbers, setNumbers] = useState<DashboardNumbers | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (sessionLoading) return;
    let active = true;
    setFailed(false);
    source
      .properties()
      .then((list) => {
        if (!active) return;
        setProperties(list);
        setPropertyId(list[0]?.id ?? null);
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [source, sessionLoading]);

  useEffect(() => {
    if (!propertyId) return setNumbers(null);
    let active = true;
    setNumbers(null);
    setFailed(false);
    source
      .month(propertyId, month)
      .then((n) => active && setNumbers(n))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [source, propertyId, month]);

  // The dashboard is part of the signed-in area. (Without any Cloud backend configured, the page shows
  // a clearly labelled example instead, so the site can be previewed.)
  const mustSignIn = !!cloud && !sessionLoading && !session;
  useEffect(() => {
    if (mustSignIn) window.location.replace(`/${lang}/login`);
  }, [mustSignIn, lang]);

  const stat = (label: string, value: string, hint?: string, tone?: 'good' | 'bad', id?: string) => (
    <div className="card stat" data-testid={id}>
      <div className="label">{label}</div>
      <div className={`value${tone ? ` ${tone}` : ''}`}>{value}</div>
      {hint ? <div className="muted small">{hint}</div> : null}
    </div>
  );

  if (mustSignIn || (!!cloud && sessionLoading)) return <p className="muted">{loadingText}</p>;

  return (
    <>
      <h1>{t.title}</h1>
      {source.kind === 'demo' ? (
        <div className="notice" data-testid="demo-notice">
          <p>{t.demo_notice}</p>
          <Link className="btn small" href={`/${lang}/login`}>
            {t.sign_in}
          </Link>
        </div>
      ) : null}

      {properties.length > 1 ? (
        <div className="actions">
          {properties.map((p) => (
            <button key={p.id} type="button" className={`btn small ${p.id === propertyId ? '' : 'ghost'}`} onClick={() => setPropertyId(p.id)}>
              {p.name}
            </button>
          ))}
        </div>
      ) : properties.length === 1 ? (
        <p className="lead">{properties[0].name}</p>
      ) : null}

      <div className="monthbar">
        <button type="button" className="btn ghost small" onClick={() => setMonth(addMonths(month, -1))} aria-label={t.previous} data-testid="month-prev">
          ‹
        </button>
        <strong data-testid="month">{month}</strong>
        <button type="button" className="btn ghost small" onClick={() => setMonth(addMonths(month, 1))} aria-label={t.next} data-testid="month-next">
          ›
        </button>
      </div>

      {failed ? <div className="notice danger">{errorText}</div> : null}
      {!failed && !numbers && propertyId ? <p className="muted">{loadingText}</p> : null}
      {numbers ? (
        <>
          <div className="grid">
            {stat(t.earned, formatLkr(numbers.earned), t.earned_hint, undefined, 'stat-earned')}
            {stat(t.received, formatLkr(numbers.received), t.received_hint, undefined, 'stat-received')}
            {stat(t.profit, formatLkr(numbers.profit), undefined, numbers.profit >= 0 ? 'good' : 'bad', 'stat-profit')}
          </div>
          <div className="grid">
            {stat(t.fixed, formatLkr(numbers.fixed))}
            {stat(t.variable, formatLkr(numbers.variable + numbers.otherCosts))}
            {stat(t.paid, formatLkr(numbers.paid))}
            {stat(t.nights, String(numbers.nights))}
            {stat(t.occupancy, `${(numbers.occupancyBps / 100).toFixed(1)} %`)}
          </div>
          {numbers.entries === 0 ? <p className="muted">{t.empty}</p> : null}
        </>
      ) : null}
      <p className="muted small">{t.phone_note}</p>
    </>
  );
}
