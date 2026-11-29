import { json } from '@/lib/http';
import { type Interval, priceFor, stripe } from '@/lib/stripe';
import { cloudEnv } from '@/lib/supabase-server';

/**
 * GET /api/stripe/health
 * Is everything in place to sell the Cloud plan? Answers without signing in and holds nothing
 * secret: whether the key is a live or a test key, and for each price whether Stripe knows it and
 * it is a monthly / yearly subscription price. The live check reads this, so a wrong price id is
 * found by us and not by an owner who tries to pay.
 */
export const dynamic = 'force-dynamic';

/** Stripe's own words for what went wrong, without anything that looks like a key or an id. */
function plain(message: unknown): string {
  return String(message ?? '')
    .replace(/\b(sk|rk|pk|whsec)_[A-Za-z0-9_]+/g, '[key]')
    .replace(/\b(price|prod|cus|sub|acct)_[A-Za-z0-9]+/g, '[$1 id]')
    .slice(0, 200);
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
  const [monthly, yearly] = await Promise.all([checkPrice('monthly'), checkPrice('yearly')]);
  const ok = mode === 'live' && monthly.ok && yearly.ok && cloudEnv() !== null;
  return json({ ok, key: mode, restricted, database: cloudEnv() !== null, webhook: Boolean(process.env.STRIPE_WEBHOOK_SECRET), monthly, yearly }, 200, { 'Cache-Control': 'public, s-maxage=60' });
}
