import { isLang, site } from '@/config';
import { baseUrl, fail, isUuid, json, readJson, sameOrigin } from '@/lib/http';
import { stripe } from '@/lib/stripe';
import { bearer, cloudEnv, getSubscription, memberRole, userFromToken } from '@/lib/supabase-server';

/**
 * POST /api/stripe/portal  { propertyId, lang? }   Authorization: Bearer <Supabase access token>
 * Returns { url } of the Stripe Customer Portal (change card, cancel, invoices). Owner only.
 */
export async function POST(request: Request) {
  const env = cloudEnv();
  const client = stripe();
  if (!env || !client) return fail(503, 'not_configured', 'Billing is not configured on this deployment.');
  if (!sameOrigin(request)) return fail(403, 'bad_origin');

  const body = await readJson(request);
  const propertyId = body?.propertyId;
  const lang = typeof body?.lang === 'string' && isLang(body.lang) ? body.lang : site.defaultLanguage;
  if (!isUuid(propertyId)) return fail(400, 'invalid_request');
  const token = bearer(request);
  if (!token) return fail(401, 'not_signed_in');

  try {
    const user = await userFromToken(env, token);
    if (!user) return fail(401, 'not_signed_in');
    if ((await memberRole(env, propertyId, user.id)) !== 'owner') return fail(403, 'owner_only');
    const sub = await getSubscription(env, propertyId);
    if (!sub?.stripe_customer_id) return fail(404, 'no_subscription');
    const session = await client.billingPortal.sessions.create({ customer: sub.stripe_customer_id, return_url: `${baseUrl(request)}/${lang}/account` });
    return json({ url: session.url });
  } catch {
    return fail(502, 'upstream_error', 'Could not open the billing portal. Try again.');
  }
}
