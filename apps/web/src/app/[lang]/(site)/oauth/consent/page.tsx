import { ConsentClient } from '@/components/ConsentClient';
import { LogoMark } from '@/components/Logo';
import { type LangParams, pageContext } from '@/lib/page';
import { publicCloudConfig } from '@/lib/public-config';

/**
 * Consent screen of the Supabase OAuth 2.1 server (Authentication → OAuth Server → Authorization
 * path = /oauth/consent). Only used when another application lets people sign in with their Homesty
 * account; Supabase sends them here with ?authorization_id=….
 */
export default async function Consent({ params, searchParams }: { params: LangParams; searchParams: Promise<{ authorization_id?: string | string[] }> }) {
  const { lang, d } = await pageContext(params);
  const raw = (await searchParams).authorization_id;
  const authorizationId = (Array.isArray(raw) ? raw[0] : raw) ?? '';
  return (
    <div className="wrap door screen">
      <span className="door-icon">
        <LogoMark />
      </span>
      <h1>{d.consent.title}</h1>
      <ConsentClient lang={lang} authorizationId={authorizationId} t={d.consent} errorText={d.account.error} loadingText={d.account.loading} notConfigured={d.account.not_configured} cloud={publicCloudConfig()} />
    </div>
  );
}

export const metadata = { robots: { index: false, follow: false } };
