'use client';

import { useEffect, useState } from 'react';

import type { Dict } from '@/i18n';
import { nextPath } from '@/lib/next-path';
import { type PublicCloudConfig, useCloudSession } from '@/lib/supabase-browser';

interface Props {
  lang: string;
  t: Dict['account'];
  cloud: PublicCloudConfig | null;
}

/** The door between the public site and the signed-in area: e-mail link sign-in, no password. */
export function LoginClient({ lang, t, cloud }: Props) {
  const { client, session, loading } = useCloudSession(cloud);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);

  // Where to go once signed in: the dashboard, or the page of this site that sent the visitor here (?next=/…).
  const destination = () => nextPath(new URLSearchParams(window.location.search).get('next')) ?? `/${lang}/dashboard`;

  useEffect(() => {
    if (session) window.location.replace(destination());
  }, [session, lang]);

  if (!cloud) return <div className="notice">{t.not_configured}</div>;
  if (loading || session) return <p className="muted">{t.loading}</p>;

  const sendLink = async () => {
    if (!client || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setMessage({ tone: 'danger', text: t.error });
    setBusy(true);
    const { error } = await client.auth.signInWithOtp({ email, options: { emailRedirectTo: `${window.location.origin}${destination()}` } });
    setBusy(false);
    setMessage(error ? { tone: 'danger', text: t.error } : { tone: 'ok', text: t.link_sent });
  };

  return (
    <div className="card stack">
      <p>{t.sign_in_text}</p>
      {message ? <div className={`notice ${message.tone}`}>{message.text}</div> : null}
      <label className="field">
        {t.email}
        <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} data-testid="email" />
      </label>
      <button type="button" className="btn" disabled={busy} onClick={() => void sendLink()} data-testid="send-link">
        {t.send_link}
      </button>
    </div>
  );
}
