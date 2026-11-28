'use client';

import { useEffect, useState } from 'react';

import { type Dict, fill } from '@/i18n';
import { nextPath } from '@/lib/next-path';
import { type PublicCloudConfig, useCloudSession } from '@/lib/supabase-browser';

interface Props {
  lang: string;
  authorizationId: string;
  t: Dict['consent'];
  errorText: string;
  loadingText: string;
  notConfigured: string;
  cloud: PublicCloudConfig | null;
}

interface Details {
  app: string;
  site: string;
  email: string;
  scopes: string[];
}

/** Host of the address the visitor is sent back to: what they should recognise before allowing. */
function host(uri: string): string {
  try {
    return new URL(uri).host;
  } catch {
    return uri;
  }
}

/**
 * Shows which application asks for access and lets the signed-in visitor allow or deny it.
 * Visitors without a session sign in first and come back here.
 */
export function ConsentClient({ lang, authorizationId, t, errorText, loadingText, notConfigured, cloud }: Props) {
  const { client, session, loading } = useCloudSession(cloud);
  const [details, setDetails] = useState<Details | null>(null);
  const [failed, setFailed] = useState<'invalid' | 'error' | null>(authorizationId ? null : 'invalid');
  const [busy, setBusy] = useState(false);

  const mustSignIn = !!cloud && !!authorizationId && !loading && !session;
  useEffect(() => {
    if (!mustSignIn) return;
    const back = nextPath(`/${lang}/oauth/consent?authorization_id=${encodeURIComponent(authorizationId)}`);
    window.location.replace(`/${lang}/login${back ? `?next=${encodeURIComponent(back)}` : ''}`);
  }, [mustSignIn, lang, authorizationId]);

  useEffect(() => {
    if (!client || !session || !authorizationId) return;
    let active = true;
    void client.auth.oauth.getAuthorizationDetails(authorizationId).then(({ data, error }) => {
      if (!active) return;
      if (error || !data) return setFailed('invalid');
      // Consent was given earlier for the same access: go straight back to the application.
      if (!('authorization_id' in data)) return window.location.assign(data.redirect_url);
      setDetails({ app: data.client.name || host(data.redirect_uri), site: host(data.redirect_uri), email: data.user.email, scopes: data.scope.split(/\s+/).filter(Boolean) });
    });
    return () => {
      active = false;
    };
  }, [client, session, authorizationId]);

  if (!cloud) return <div className="notice">{notConfigured}</div>;
  if (failed) return <div className="notice danger" data-testid="consent-failed">{failed === 'invalid' ? t.invalid : errorText}</div>;
  if (!details) return <p className="muted">{loadingText}</p>;

  const decide = async (allow: boolean) => {
    if (!client) return;
    setBusy(true);
    // Both calls send the browser back to the application themselves when they succeed.
    const { error } = allow ? await client.auth.oauth.approveAuthorization(authorizationId) : await client.auth.oauth.denyAuthorization(authorizationId);
    if (error) {
      setBusy(false);
      setFailed('error');
    }
  };

  const known: Record<string, string> = { openid: t.scope_openid, email: t.scope_email, profile: t.scope_profile, phone: t.scope_phone };
  return (
    <div className="card stack" data-testid="consent">
      <p>
        <strong>{fill(t.wants, { app: details.app })}</strong>
      </p>
      <p className="muted small">{fill(t.as, { email: details.email })}</p>
      <p className="small">{t.scopes_title}</p>
      <ul className="ticks">
        {details.scopes.map((s) => (
          <li key={s}>{known[s] ?? s}</li>
        ))}
        {/* Whatever the scopes say, a token issued to the application acts as this person on their data. */}
        <li>{t.scope_data}</li>
      </ul>
      <p className="muted small">{fill(t.back, { site: details.site })}</p>
      <button type="button" className="btn" disabled={busy} onClick={() => void decide(true)} data-testid="consent-allow">
        {t.allow}
      </button>
      <button type="button" className="btn ghost" disabled={busy} onClick={() => void decide(false)} data-testid="consent-deny">
        {t.deny}
      </button>
    </div>
  );
}
