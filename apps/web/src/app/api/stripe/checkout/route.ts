import { isLang, site } from '@/config';
import { baseUrl, fail, isUuid, json, readJson, sameOrigin } from '@/lib/http';
import { checkoutBlocker } from '@/lib/billing';
import { ourPrices, priceFor, stripe } from '@/lib/stripe';
import { bearer, cloudEnv, getSubscription, memberRole, subscriptionStore, userFromToken } from '@/lib/supabase-server';

/**
 * POST /api/stripe/checkout  { propertyId, interval: "monthly" | "yearly", lang? }
 * Authorization: Bearer <Supabase access token>. Only the owner of the property can subscribe.
 * Returns { url } of a Stripe-hosted Checkout page. Card details never touch this site.
 * 409 already_subscribed while a subscription of the guesthouse can still be paid or fixed
 * (billing.ts, checkoutBlocker): the owner uses "Manage payment" instead of paying twice.
 */
export async function POST(request: Request) {
  const env = cloudEnv();
  const client = stripe();
  if (!env || !client) return fail(503, 'not_configured', 'Billing is not configured on this deployment.');
  if (!sameOrigin(request)) return fail(403, 'bad_origin');

  const body = await readJson(request);
  const propertyId = body?.propertyId;
  const interval = body?.interval === 'yearly' ? 'yearly' : body?.interval === 'monthly' ? 'monthly' : null;
  const lang = typeof body?.lang === 'string' && isLang(body.lang) ? body.lang : site.defaultLanguage;
  if (!isUuid(propertyId) || !interval) return fail(400, 'invalid_request');
  const price = priceFor(interval);
  if (!price) return fail(503, 'not_configured', 'No price is configured for Cloud.');

  const token = bearer(request);
  if (!token) return fail(401, 'not_signed_in');

  try {
    const user = await userFromToken(env, token);
    if (!user) return fail(401, 'not_signed_in');
    if ((await memberRole(env, propertyId, user.id)) !== 'owner') return fail(403, 'owner_only');

    const existing = await getSubscription(env, propertyId);
    const blocked = await checkoutBlocker({ stripe: client, store: subscriptionStore(env), prices: ourPrices() }, { propertyId, row: existing, email: user.email });
    if (blocked) return fail(409, blocked, 'Cloud is already started for this guesthouse.');

    const back = `${baseUrl(request)}/${lang}/account`;
    const session = await client.checkout.sessions.create({
      mode: 'subscription',
      line_items: [{ price, quantity: 1 }],
      client_reference_id: propertyId,
      metadata: { property_id: propertyId },
      subscription_data: { metadata: { property_id: propertyId } },
      ...(existing?.stripe_customer_id ? { customer: existing.stripe_customer_id } : user.email ? { customer_email: user.email } : {}),
      success_url: `${back}?checkout=success&property=${propertyId}`,
      cancel_url: `${back}?checkout=cancelled`,
      allow_promotion_codes: true,
    });
    if (!session.url) return fail(502, 'upstream_error');
    return json({ url: session.url });
  } catch (e) {
    // What Stripe (or the database) refused, for the function log and for the owner's screen: the
    // error name only, never a key or an id.
    const err = e as { code?: string; type?: string; statusCode?: number; message?: string };
    const reason = String(err.code ?? err.type ?? 'unknown').replace(/[^A-Za-z0-9_]/g, '').slice(0, 60);
    console.error('checkout_failed', { reason, status: err.statusCode ?? null, message: String(err.message ?? '').replace(/\b(sk|rk|pk)_[A-Za-z0-9_]+/g, '[key]').slice(0, 300) });
    return json({ error: 'upstream_error', message: 'Could not start the checkout. Try again.', reason }, 502);
  }
}
