import { HANDLED_EVENTS } from '@/lib/billing';
import { json } from '@/lib/http';
import { type Interval, priceFor, stripe } from '@/lib/stripe';
import { cloudEnv } from '@/lib/supabase-server';

/**
 * GET /api/stripe/health
 * Is everything in place to sell the Cloud plan? Answers without signing in and holds nothing
 * secret: whether the key is a live or a test key, and for each price whether Stripe knows it and
 * it is a monthly / yearly subscription price. The live check reads this, so a wrong price id is
 * found by us and not by an owner who tries to pay.
 *
 * Also, one call each: the webhook endpoint (there, enabled, sending every event billing.ts handles,
 * and the API version its events come in); the customer portal (stopping waits for the end of the
 * period, no pausing, which would keep Cloud on unpaid); and whether the key may read customers and
 * subscriptions, which Checkout needs to refuse a second payment. Not checkable: whether
 * STRIPE_WEBHOOK_SECRET is the secret of that endpoint (Stripe shows it only once); a wrong one shows
 * as failed deliveries (400) in the Dashboard.
 */
export const dynamic = 'force-dynamic';

/** Stripe's own words for what went wrong, without anything that looks like a key or an id. */
function plain(message: unknown): string {
  return String(message ?? '')
    .replace(/\b(sk|rk|pk|whsec)_[A-Za-z0-9_]+/g, '[key]')
    .replace(/\b(price|prod|cus|sub|acct)_[A-Za-z0-9]+/g, '[$1 id]')
    .slice(0, 200);
}

type Refusal = { code?: string; type?: string; statusCode?: number; message?: string };
const refused = (e: unknown) => {
  const err = e as Refusal;
  // A restricted key without this permission: unknown, not wrong.
  const problem = err.statusCode === 403 || err.type === 'StripePermissionError' ? 'not_allowed' : 'stripe_refused';
  return { ok: problem === 'not_allowed' ? null : false, problem, status: err.statusCode ?? null, message: plain(err.message) };
};

async function checkWebhook() {
  const client = stripe();
  if (!client) return { ok: false, problem: 'no_key' };
  try {
    const endpoints = (await client.webhookEndpoints.list({ limit: 100 })).data.filter((e) => /\/api\/stripe\/webhook\/?$/.test(new URL(e.url).pathname));
    const live = endpoints.filter((e) => e.status === 'enabled');
    if (live.length === 0) return { ok: false, problem: endpoints.length ? 'disabled' : 'no_endpoint' };
    const missing = HANDLED_EVENTS.filter((type) => !live.some((e) => e.enabled_events.includes('*') || e.enabled_events.includes(type)));
    // invoice.paid only repeats what customer.subscription.updated says: listed when missing, not a fault.
    const faults = missing.filter((type) => type !== 'invoice.paid');
    return { ok: faults.length === 0, problem: faults.length ? 'events_missing' : null, endpoints: live.length, missing, api_version: live.map((e) => e.api_version ?? 'account default') };
  } catch (e) {
    return refused(e);
  }
}

async function checkPortal() {
  const client = stripe();
  if (!client) return { ok: false, problem: 'no_key' };
  try {
    const config = (await client.billingPortal.configurations.list({ is_default: true, active: true, limit: 1 })).data[0];
    if (!config) return { ok: false, problem: 'no_portal' };
    const cancel = config.features.subscription_cancel;
    const pause = config.features.subscription_pause?.enabled ?? false;
    const problem = cancel.enabled && cancel.mode !== 'at_period_end' ? 'stops_at_once' : pause ? 'pause_allowed' : null;
    return { ok: !problem, problem, cancel: cancel.enabled ? cancel.mode : 'off', pause, change_plan: config.features.subscription_update.enabled };
  } catch (e) {
    return refused(e);
  }
}

async function checkAccess() {
  const client = stripe();
  if (!client) return { ok: false, problem: 'no_key' };
  try {
    await Promise.all([client.customers.list({ limit: 1 }), client.subscriptions.list({ limit: 1, status: 'all' })]);
    return { ok: true, problem: null };
  } catch (e) {
    // Here a missing permission is a fault: Checkout reads both before it creates a payment page.
    return { ...refused(e), ok: false };
  }
}

async function checkPrice(interval: Interval) {
  const raw = priceFor(interval);
  if (!raw) return { ok: false, problem: 'not_set' };
  const id = raw.trim();
  const kind = id.startsWith('price_') ? 'price' : id.startsWith('prod_') ? 'product' : 'other';
  const spaces = id !== raw;
  if (kind !== 'price') return { ok: false, problem: 'not_a_price_id', kind, spaces };
  const client = stripe();
  if (!client) return { ok: false, problem: 'no_key', kind, spaces };
  try {
    const price = await client.prices.retrieve(id);
    const wanted = interval === 'yearly' ? 'year' : 'month';
    const problem = spaces
      ? 'spaces_around_the_id'
      : !price.active
        ? 'archived'
        : price.type !== 'recurring'
          ? 'not_a_subscription_price'
          : price.recurring?.interval !== wanted || (price.recurring?.interval_count ?? 1) !== 1
            ? 'wrong_interval'
            : null;
    return { ok: !problem, problem, kind, live: price.livemode, currency: price.currency, interval: price.recurring?.interval ?? null, amount: price.unit_amount };
  } catch (e) {
    const err = e as { code?: string; type?: string; statusCode?: number; message?: string };
    return { ok: false, problem: 'stripe_refused', kind, spaces, code: err.code ?? err.type ?? null, status: err.statusCode ?? null, message: plain(err.message) };
  }
}

export async function GET() {
  const key = (process.env.STRIPE_SECRET_KEY ?? '').trim();
  const mode = !key ? 'missing' : /^(sk|rk)_live_/.test(key) ? 'live' : /^(sk|rk)_test_/.test(key) ? 'test' : 'unknown';
  const restricted = key.startsWith('rk_');
  const [monthly, yearly, endpoint, portal, access] = await Promise.all([checkPrice('monthly'), checkPrice('yearly'), checkWebhook(), checkPortal(), checkAccess()]);
  const webhook = Boolean(process.env.STRIPE_WEBHOOK_SECRET);
  // A check the key may not read (null) does not fail the whole; one that found a fault does.
  const ok = mode === 'live' && monthly.ok && yearly.ok && cloudEnv() !== null && webhook && endpoint.ok !== false && portal.ok !== false && access.ok;
  return json({ ok, key: mode, restricted, database: cloudEnv() !== null, webhook, monthly, yearly, endpoint, portal, access }, 200, { 'Cache-Control': 'public, s-maxage=60' });
}
