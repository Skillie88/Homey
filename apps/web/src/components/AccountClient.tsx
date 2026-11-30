'use client';

import { useCallback, useEffect, useState } from 'react';

import { fill, type Dict } from '@/i18n';
import { standing } from '@/lib/billing';
import { type PublicCloudConfig, useCloudSession } from '@/lib/supabase-browser';

interface Props {
  lang: string;
  t: Dict['account'];
  pricing: { start_monthly: string; start_yearly: string };
  cloud: PublicCloudConfig | null;
}

interface PropertyView {
  id: string;
  name: string;
  role: string;
  plan: string | null;
  status: string | null;
  /** Cloud is on: the row's grants_cloud, computed by the database (our price and a live status). */
  grantsCloud: boolean;
  currentPeriodEnd: string | null;
  /** The owner chose to stop: Cloud ends then. */
  cancelAt: string | null;
}

type Message = { tone: 'ok' | 'danger' | ''; text: string } | null;

export function AccountClient({ lang, t, pricing, cloud }: Props) {
  const { client, session, loading } = useCloudSession(cloud);
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);
  const [properties, setProperties] = useState<PropertyView[] | null>(null);
  const [confirmText, setConfirmText] = useState<Record<string, string>>({});
  const [highlight, setHighlight] = useState<string | null>(null);
  // Back from a paid Checkout: the guesthouse paid for, and until when to look again for its webhook.
  const [waitFor, setWaitFor] = useState<{ id: string; until: number } | null>(null);

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    if (query.get('checkout') === 'success') {
      setMessage({ tone: 'ok', text: t.checkout_success });
      const paid = query.get('property');
      if (paid) setWaitFor({ id: paid, until: Date.now() + 60_000 });
    }
    if (query.get('checkout') === 'cancelled') setMessage({ tone: '', text: t.checkout_cancelled });
    setHighlight(query.get('interval'));
  }, [t]);

  const load = useCallback(async () => {
    if (!client || !session) return setProperties(null);
    const members = await client.from('property_members').select('property_id, role').eq('user_id', session.user.id);
    if (members.error) return setMessage({ tone: 'danger', text: t.error });
    const rows = (members.data ?? []) as Array<{ property_id: string; role: string }>;
    const ids = rows.map((m) => m.property_id);
    if (ids.length === 0) return setProperties([]);
    const [props, subs] = await Promise.all([
      client.from('property').select('id, name').in('id', ids),
      client.from('subscriptions').select('property_id, plan, status, grants_cloud, current_period_end, cancel_at').in('property_id', ids),
    ]);
    if (props.error) return setMessage({ tone: 'danger', text: t.error });
    const names = new Map(((props.data ?? []) as Array<{ id: string; name: string }>).map((p) => [p.id, p.name]));
    const subById = new Map(((subs.data ?? []) as Array<{ property_id: string; plan: string | null; status: string | null; grants_cloud: boolean | null; current_period_end: string | null; cancel_at: string | null }>).map((s) => [s.property_id, s]));
    setProperties(
      rows.map((m) => ({
        id: m.property_id,
        name: names.get(m.property_id) ?? m.property_id,
        role: m.role,
        plan: subById.get(m.property_id)?.plan ?? null,
        status: subById.get(m.property_id)?.status ?? null,
        grantsCloud: subById.get(m.property_id)?.grants_cloud === true,
        currentPeriodEnd: subById.get(m.property_id)?.current_period_end ?? null,
        cancelAt: subById.get(m.property_id)?.cancel_at ?? null,
      })),
    );
  }, [client, session, t]);

  useEffect(() => {
    void load();
  }, [load]);

  // The webhook usually lands within seconds of the payment: look again every 3 s for a minute, so the
  // owner sees Cloud on without reloading (and is not offered Start Cloud a second time meanwhile).
  useEffect(() => {
    if (!waitFor || !properties) return;
    if (properties.some((p) => p.id === waitFor.id && p.grantsCloud) || Date.now() > waitFor.until) return setWaitFor(null);
    const timer = setTimeout(() => void load(), 3000);
    return () => clearTimeout(timer);
  }, [waitFor, properties, load]);

  if (!cloud) return <div className="notice">{t.not_configured}</div>;
  if (loading) return <p className="muted">{t.loading}</p>;

  const sendLink = async () => {
    if (!client || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setMessage({ tone: 'danger', text: t.error });
    setBusy(true);
    const { error } = await client.auth.signInWithOtp({ email, options: { emailRedirectTo: `${window.location.origin}/${lang}/account` } });
    setBusy(false);
    setMessage(error ? { tone: 'danger', text: t.error } : { tone: 'ok', text: t.link_sent });
  };

  /** Call one of our API routes with the visitor's access token and follow the returned URL. */
  const go = async (path: string, body: Record<string, string>) => {
    if (!session) return;
    setBusy(true);
    try {
      const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` }, body: JSON.stringify({ ...body, lang }) });
      const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string; reason?: string };
      if (res.status === 409 && data.error === 'already_subscribed') {
        // A subscription of this guesthouse can still be paid or fixed: no second Checkout.
        setBusy(false);
        setMessage({ tone: '', text: t.already_started });
        return void load();
      }
      if (!res.ok || !data.url) {
        // The name of what went wrong is shown too, so the owner can pass it on to support.
        const code = [res.status, data.error, data.reason].filter(Boolean).join(' ');
        setBusy(false);
        return setMessage({ tone: 'danger', text: `${t.error} (${code})` });
      }
      window.location.assign(data.url);
    } catch {
      setBusy(false);
      setMessage({ tone: 'danger', text: t.error });
    }
  };

  const exportData = async (p: PropertyView) => {
    if (!client) return;
    setBusy(true);
    const { data, error } = await client.rpc('export_my_data', { p_property_id: p.id });
    setBusy(false);
    if (error) return setMessage({ tone: 'danger', text: t.error });
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `homesty-cloud-export-${p.id}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const deleteData = async (p: PropertyView) => {
    if (!client || confirmText[p.id]?.trim() !== p.name) return;
    setBusy(true);
    // Through the delete-my-data function, not the database call alone: only the function also
    // removes the files (backups and the photos of the guesthouse's website).
    const { error } = await client.functions.invoke('delete-my-data', { body: { property_id: p.id } });
    setBusy(false);
    // 409: the server refuses while the payment still runs (0016_accounts.sql).
    if (error) return setMessage({ tone: 'danger', text: (error as { context?: Response }).context?.status === 409 ? t.delete_cancel_first : t.error });
    setMessage({ tone: 'ok', text: t.delete_done });
    void load();
  };

  const banner = message ? <div className={`notice ${message.tone}`}>{message.text}</div> : null;

  // The account page is part of the signed-in area: visitors without a session go to the sign-in page.
  if (!session) {
    if (typeof window !== 'undefined') window.location.replace(`/${lang}/login`);
    return <p className="muted">{t.loading}</p>;
  }

  // Cloud is on or off; the payment's state in plain words, with the payment service's own word only for one we do not know.
  const statusName = (status: string | null) =>
    status === null
      ? t.status_none
      : status === 'active' || status === 'trialing'
        ? t.status_active
        : status === 'past_due' || status === 'unpaid'
          ? t.status_past_due
          : status === 'incomplete'
            ? t.status_incomplete
            : status === 'canceled' || status === 'incomplete_expired' || status === 'paused'
              ? t.status_canceled
              : status;

  return (
    <div className="stack">
      <p>
        {fill(t.signed_in_as, { email: session.user.email ?? '' })}{' '}
        <button type="button" className="btn ghost small" onClick={() => void client?.auth.signOut()}>
          {t.sign_out}
        </button>
      </p>
      {banner}
      {properties === null ? <p className="muted">{t.loading}</p> : null}
      {properties?.length === 0 ? <div className="notice">{t.no_property}</div> : null}
      {properties?.map((p) => {
        const owner = p.role === 'owner';
        const live = p.grantsCloud;
        // Start Cloud only when nothing of this guesthouse can still be paid or fixed (billing.ts, standing).
        const canStart = (standing(p.status) === null || standing(p.status) === 'ended') && waitFor?.id !== p.id;
        // The server's rule for deleting (private.subscription_running): any payment Stripe has not ended for good.
        const running = p.status !== null && p.status !== 'canceled' && p.status !== 'incomplete_expired';
        return (
          <div className="card stack" key={p.id}>
            <h2>{p.name}</h2>
            <dl className="facts">
              <dt>{t.plan}</dt>
              <dd>{live ? t.plan_cloud : t.plan_free}</dd>
              <dt>{t.status}</dt>
              <dd>{statusName(p.status)}</dd>
              {/* Not while a payment is due or open: that period end is the end of the period that was not paid. */}
              {p.currentPeriodEnd && p.status !== 'past_due' && standing(p.status) !== 'fixable' ? (
                <>
                  <dt>{t.renews}</dt>
                  <dd>{p.currentPeriodEnd.slice(0, 10)}</dd>
                </>
              ) : null}
              <dt>{t.role}</dt>
              <dd>{p.role}</dd>
            </dl>
            {live && p.cancelAt ? <p className="small">{fill(t.stops_on, { date: p.cancelAt.slice(0, 10) })}</p> : null}
            {/* Stripe retries a failed renewal (past_due, Cloud on); after the last try it is unpaid (Cloud off) until it is fixed. */}
            {p.status === 'past_due' ? <div className="notice danger">{t.payment_failed}</div> : null}
            {p.status === 'unpaid' ? <div className="notice danger">{t.payment_failed_stopped}</div> : null}
            {!owner ? <p className="muted small">{t.owner_only}</p> : null}
            {owner && canStart ? (
              <div className="actions">
                <button type="button" className={`btn ${highlight === 'yearly' ? 'secondary' : ''}`} disabled={busy} onClick={() => void go('/api/stripe/checkout', { propertyId: p.id, interval: 'monthly' })}>
                  {pricing.start_monthly}
                </button>
                <button type="button" className={`btn ${highlight === 'yearly' ? '' : 'secondary'}`} disabled={busy} onClick={() => void go('/api/stripe/checkout', { propertyId: p.id, interval: 'yearly' })}>
                  {pricing.start_yearly}
                </button>
              </div>
            ) : null}
            {owner && p.status ? (
              <button type="button" className="btn ghost" disabled={busy} onClick={() => void go('/api/stripe/portal', { propertyId: p.id })}>
                {t.manage}
              </button>
            ) : null}

            <h3>{t.export_title}</h3>
            <p className="small">{t.export_text}</p>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => void exportData(p)}>
              {t.export_button}
            </button>

            {owner ? (
              <>
                <h3>{t.delete_title}</h3>
                <p className="small">{t.delete_text}</p>
                {running ? <p className="small muted">{t.delete_cancel_first}</p> : null}
                <label className="field">
                  {fill(t.delete_confirm_label, { name: p.name })}
                  <input type="text" value={confirmText[p.id] ?? ''} onChange={(e) => setConfirmText({ ...confirmText, [p.id]: e.target.value })} autoComplete="off" />
                </label>
                <button type="button" className="btn danger" disabled={busy || running || confirmText[p.id]?.trim() !== p.name} onClick={() => void deleteData(p)}>
                  {t.delete_button}
                </button>
              </>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
