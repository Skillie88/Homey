// A fake Stripe API behind the real Stripe SDK, and the `subscriptions` table in memory, for the
// payment-chain tests. Nothing here talks to the network.
import Stripe from 'stripe';

export const P = '11111111-1111-4111-8111-111111111111';
export const P2 = '22222222-2222-4222-8222-222222222222';
export const SECRET = 'whsec_test_only';
export const PRICES = { cloud: ['price_month', 'price_year'], pro: [] };
const DAY = 86_400;
export const NOW = Math.floor(Date.parse('2026-12-01T00:00:00Z') / 1000);

/** A subscription as the API (2026-11-18.endive) returns it, with the fields the chain reads. */
export function subscription(id, status, { price = 'price_month', property = P, customer = 'cus_1', created = NOW, end = NOW + 30 * DAY, cancelAt = null, cancelAtPeriodEnd = false } = {}) {
  return {
    id,
    object: 'subscription',
    status,
    customer,
    created,
    cancel_at: cancelAt,
    cancel_at_period_end: cancelAtPeriodEnd,
    metadata: property ? { property_id: property } : {},
    items: { object: 'list', data: [{ id: `si_${id}`, object: 'subscription_item', price: { id: price, object: 'price' }, current_period_end: end, current_period_start: end - 30 * DAY }] },
  };
}

/** Stripe's API for the routes the chain calls. `subs` and `customers` are changed by the tests. */
export function fakeStripe() {
  const api = { subs: new Map(), customers: [], calls: [], failNext: 0 };
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'request-id': 'req_test' } });
  const fetchFn = async (url, init = {}) => {
    const u = new URL(url);
    api.calls.push(`${init.method ?? 'GET'} ${u.pathname}${u.search}`);
    if (api.failNext > 0) return (api.failNext--, reply(500, { error: { type: 'api_error', message: 'boom' } }));
    const sub = /^\/v1\/subscriptions\/([^/]+)$/.exec(u.pathname);
    if (sub) {
      const s = api.subs.get(sub[1]);
      return s ? reply(200, structuredClone(s)) : reply(404, { error: { type: 'invalid_request_error', code: 'resource_missing', message: `No such subscription: '${sub[1]}'` } });
    }
    if (u.pathname === '/v1/subscriptions') {
      const customer = u.searchParams.get('customer');
      const data = [...api.subs.values()].filter((s) => s.customer === customer).map((s) => structuredClone(s));
      return reply(200, { object: 'list', data, has_more: false, url: '/v1/subscriptions' });
    }
    if (u.pathname === '/v1/customers') {
      const email = u.searchParams.get('email');
      return reply(200, { object: 'list', data: api.customers.filter((c) => c.email === email), has_more: false, url: '/v1/customers' });
    }
    return reply(404, { error: { type: 'invalid_request_error', message: `fake: ${u.pathname}` } });
  };
  const stripe = new Stripe('sk_test_fake', { httpClient: Stripe.createFetchHttpClient(fetchFn), maxNetworkRetries: 0 });
  return { stripe, api };
}

/**
 * The `subscriptions` table: one row per property, `updated_at` changes on every write (as the
 * PostgREST store sets it), and a replace only lands while the row is still the one that was read.
 * `beforeWrite` lets a test run another delivery between a handler's read and its write.
 */
export function memoryStore() {
  const rows = new Map();
  let clock = 0;
  const store = {
    rows,
    beforeWrite: null,
    failNext: 0,
    writes: 0,
    async guard() {
      if (store.failNext > 0) {
        store.failNext--;
        throw new Error('Supabase REST 503');
      }
      const hook = store.beforeWrite;
      store.beforeWrite = null;
      if (hook) await hook();
    },
    stamp: () => new Date(Date.UTC(2026, 11, 1) + ++clock).toISOString(),
    async byProperty(id) {
      const r = rows.get(id);
      return r ? { ...r } : null;
    },
    async byStripeId(id) {
      const r = [...rows.values()].find((x) => x.stripe_subscription_id === id);
      return r ? { ...r } : null;
    },
    async upsert(row) {
      await store.guard();
      store.writes++;
      rows.set(row.property_id, { ...rows.get(row.property_id), ...row, updated_at: store.stamp() });
    },
    async insert(row) {
      await store.guard();
      if (rows.has(row.property_id)) return false;
      store.writes++;
      rows.set(row.property_id, { ...row, updated_at: store.stamp() });
      return true;
    },
    async replace(current, row) {
      await store.guard();
      const now = rows.get(current.property_id);
      if (!now || now.updated_at !== current.updated_at) return false;
      store.writes++;
      rows.set(current.property_id, { ...now, ...row, updated_at: store.stamp() });
      return true;
    },
  };
  return store;
}

let seq = 0;
/** A signed delivery of one event, as Stripe sends it. */
export async function signed(stripe, type, object, { apiVersion = '2026-11-18.endive', secret = SECRET } = {}) {
  const payload = JSON.stringify({ id: `evt_${++seq}`, object: 'event', type, api_version: apiVersion, created: NOW + seq, livemode: false, data: { object } });
  const header = await stripe.webhooks.generateTestHeaderStringAsync({ payload, secret });
  return { payload, header };
}

/** Every order of a list. */
export function orders(list) {
  if (list.length <= 1) return [list];
  return list.flatMap((x, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [x, ...rest]));
}

/** Stripe, the table and the webhook handler wired together. */
export async function chain() {
  const billing = await import('../src/lib/billing.ts');
  const { stripe, api } = fakeStripe();
  const store = memoryStore();
  const deps = { stripe, store, prices: PRICES, secret: SECRET, log: () => {} };
  const send = async (type, object, opts) => {
    const { payload, header } = await signed(stripe, type, object, opts);
    return billing.handleWebhook(deps, payload, header);
  };
  const row = (property = P) => store.rows.get(property) ?? null;
  return { billing, stripe, api, store, deps, send, row };
}

/** The events Stripe sends for one subscription, as the handler reads them (it uses the ids only). */
export const events = {
  created: (id) => ['customer.subscription.created', { id, object: 'subscription' }],
  updated: (id) => ['customer.subscription.updated', { id, object: 'subscription' }],
  deleted: (id) => ['customer.subscription.deleted', { id, object: 'subscription' }],
  completed: (id, property = P) => ['checkout.session.completed', { id: `cs_${id}`, object: 'checkout.session', mode: 'subscription', subscription: id, client_reference_id: property, metadata: { property_id: property } }],
  failed: (id) => ['invoice.payment_failed', { id: `in_${id}`, object: 'invoice', parent: { type: 'subscription_details', subscription_details: { subscription: id, metadata: {} } } }],
};
