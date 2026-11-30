'use client';

import { useEffect, useState } from 'react';

import type { Dict } from '@/i18n';
import { emailProblem } from '@/lib/email';
import { nextPath } from '@/lib/next-path';
import { type PublicCloudConfig, useCloudSession } from '@/lib/supabase-browser';

interface Props {
  lang: string;
  t: Dict['account'];
  cloud: PublicCloudConfig | null;
  /** Show "Continue with Google" (the provider is switched on in Supabase). */
  google?: boolean;
}

/** The door between the public site and the signed-in area: e-mail link sign-in, no password. */
export function LoginClient({ lang, t, cloud, google }: Props) {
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
    const address = email.trim();
    // Nothing typed, or not an address: say which, not that something failed.
    const problem = emailProblem(address);
    if (problem) return setMessage({ tone: 'danger', text: t[problem] });
    if (!client) return setMessage({ tone: 'danger', text: t.error });
    setBusy(true);
    const { error } = await client.auth.signInWithOtp({ email: address, options: { emailRedirectTo: `${window.location.origin}${destination()}` } });
    setBusy(false);
    setMessage(error ? { tone: 'danger', text: t.error } : { tone: 'ok', text: t.link_sent });
  };

  const withGoogle = async () => {
    if (!client) return;
    setBusy(true);
    // Leaves this page for Google and comes back signed in, at the same destination as the e-mail link.
    const { error } = await client.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: `${window.location.origin}${destination()}` } });
    if (error) {
      setBusy(false);
      setMessage({ tone: 'danger', text: t.error });
    }
  };

  return (
    <div className="card stack">
      {google ? (
        <>
          <button type="button" className="btn ghost google" disabled={busy} onClick={() => void withGoogle()} data-testid="google-signin">
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path className="g-blue" d="M21.6 12.2c0-.7-.1-1.3-.2-1.9H12v3.7h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3Z" />
              <path className="g-green" d="M12 22c2.7 0 5-.9 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.100v2.600A10 10 0 0 0 12 22Z" />
              <path className="g-yellow" d="M6.4 14a6 6 0 0 1 0-3.9V7.500H3.100a10 10 0 0 0 0 9l3.300-2.500Z" />
              <path className="g-red" d="M12 5.900c1.5 0 2.8.5 3.8 1.5l2.900-2.800A10 10 0 0 0 3.100 7.500L6.400 10C7.200 7.700 9.400 5.900 12 5.900Z" />
            </svg>
            {t.google}
          </button>
          <p className="or">{t.or}</p>
        </>
      ) : null}
      <form
        className="stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void sendLink();
        }}
      >
        <p>{t.sign_in_text}</p>
        {message ? (
          <div className={`notice ${message.tone}`} role={message.tone === 'danger' ? 'alert' : 'status'} id="login-message">
            {message.text}
          </div>
        ) : null}
        <label className="field">
          {t.email}
          <input
            type="email"
            name="email"
            required
            autoComplete="email"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={message?.tone === 'danger' ? true : undefined}
            aria-describedby={message ? 'login-message' : undefined}
            data-testid="email"
          />
        </label>
        <button type="submit" className="btn" disabled={busy} data-testid="send-link">
          {t.send_link}
        </button>
      </form>
    </div>
  );
}
