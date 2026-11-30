import type Stripe from 'stripe';

/**
 * The payment chain Stripe → `subscriptions` row, without Next.js, environment variables or the
 * database client, so that a plain node test (apps/web/test/billing.test.mjs) can drive it with
 * signed events against a fake Stripe and an in-memory table. The routes pass in the real parts.
 */

export interface SubscriptionRow {
  property_id: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  plan: string | null;
  status: string | null;
  current_period_end: string | null;
  updated_at?: string;
}

/** The `subscriptions` table, one row per property (supabase-server.ts; an in-memory one in the test). */
export interface BillingStore {
  byStripeId(subscriptionId: string): Promise<SubscriptionRow | null>;
  /** Insert or replace the row of a property. */
  upsert(row: SubscriptionRow): Promise<void>;
}

/** Our Stripe price ids per plan. */
export interface Prices {
  cloud: Array<string | null | undefined>;
  pro: Array<string | null | undefined>;
}

export interface BillingDeps {
  stripe: Stripe;
  store: BillingStore;
  prices: Prices;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isUuid = (x: unknown): x is string => typeof x === 'string' && UUID.test(x);

export function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === 'string' ? value : value.id;
}

/** Which plan a Stripe price stands for. Unknown prices grant nothing. */
export function planForPrice(priceId: string | null | undefined, prices: Prices): 'cloud' | 'pro' | null {
  if (!priceId) return null;
  if (prices.cloud.includes(priceId)) return 'cloud';
  if (prices.pro.includes(priceId)) return 'pro';
  return null;
}

/**
 * End of the paid period. Since the 2025 API versions this lives on the subscription items,
 * not on the subscription; with several items the earliest end is the safe one.
 */
export function periodEnd(subscription: Stripe.Subscription): string | null {
  const ends = subscription.items.data.map((item) => item.current_period_end).filter((n) => typeof n === 'number' && n > 0);
  return ends.length > 0 ? new Date(Math.min(...ends) * 1000).toISOString() : null;
}

export type SyncResult = 'synced' | 'no_property';

export async function syncSubscription(deps: BillingDeps, subscriptionId: string, hintPropertyId: string | null): Promise<SyncResult> {
  const sub = await deps.stripe.subscriptions.retrieve(subscriptionId);
  const fromMeta = sub.metadata?.property_id;
  const propertyId = isUuid(fromMeta) ? fromMeta : isUuid(hintPropertyId) ? hintPropertyId : ((await deps.store.byStripeId(sub.id))?.property_id ?? null);
  if (!isUuid(propertyId)) return 'no_property';
  const plan = planForPrice(sub.items.data[0]?.price?.id, deps.prices);
  await deps.store.upsert({
    property_id: propertyId,
    stripe_customer_id: idOf(sub.customer),
    stripe_subscription_id: sub.id,
    // An unknown price grants nothing; a cancelled subscription keeps its row with status "canceled".
    plan: plan ?? 'free',
    status: sub.status,
    current_period_end: periodEnd(sub),
  });
  return 'synced';
}

export const HANDLED_EVENTS = [
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.payment_failed',
] as const;
const HANDLED = new Set<string>(HANDLED_EVENTS);

export interface WebhookAnswer {
  status: number;
  body: Record<string, unknown>;
}

/**
 * POST /api/stripe/webhook without the HTTP shell.
 *  - the signature is verified against the RAW request body before anything is parsed or trusted;
 *  - the handler never copies state out of the event. For every relevant event it re-reads the
 *    subscription from Stripe and writes that, keyed by property;
 *  - a failure answers 5xx so Stripe retries; an event we do not handle answers 200.
 */
export async function handleWebhook(deps: BillingDeps & { secret: string }, raw: string, signature: string): Promise<WebhookAnswer> {
  let event: Stripe.Event;
  try {
    event = await deps.stripe.webhooks.constructEventAsync(raw, signature, deps.secret);
  } catch {
    return { status: 400, body: { error: 'invalid_signature', message: 'invalid_signature' } };
  }
  if (!HANDLED.has(event.type)) return { status: 200, body: { received: true, handled: false } };

  try {
    let subscriptionId: string | null = null;
    let propertyHint: string | null = null;
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object;
        if (session.mode !== 'subscription') return { status: 200, body: { received: true, handled: false } };
        subscriptionId = idOf(session.subscription);
        propertyHint = session.client_reference_id ?? session.metadata?.property_id ?? null;
        break;
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
        subscriptionId = event.data.object.id;
        break;
      case 'invoice.payment_failed':
        subscriptionId = idOf(event.data.object.parent?.subscription_details?.subscription);
        break;
    }
    if (!subscriptionId) return { status: 200, body: { received: true, handled: false } };
    const result = await syncSubscription(deps, subscriptionId, propertyHint);
    return { status: 200, body: { received: true, handled: result === 'synced', result } };
  } catch {
    // No detail in the response; Stripe will retry and the dashboard shows the failed delivery.
    return { status: 500, body: { error: 'processing_failed', message: 'processing_failed' } };
  }
}
