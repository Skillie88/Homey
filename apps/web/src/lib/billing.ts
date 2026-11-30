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
  /** The owner chose to stop: Cloud ends at this moment (Stripe keeps the subscription active until then). */
  cancel_at: string | null;
  updated_at?: string;
  /** Cloud is on. Computed by Postgres from plan and status (0017); read, never written. */
  grants_cloud?: boolean | null;
}

/**
 * The `subscriptions` table, one row per property (supabase-server.ts; an in-memory one in the test).
 * Writes are compare-and-swap, so two deliveries handled at the same moment cannot undo each other.
 */
export interface BillingStore {
  byProperty(propertyId: string): Promise<SubscriptionRow | null>;
  byStripeId(subscriptionId: string): Promise<SubscriptionRow | null>;
  /** Insert the row of a property that has none. False when a row appeared in the meantime. */
  insert(row: SubscriptionRow): Promise<boolean>;
  /** Replace `current` by `row`, only while the stored row is still `current` (same `updated_at`). False otherwise. */
  replace(current: SubscriptionRow, row: SubscriptionRow): Promise<boolean>;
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
  /** For the function log: what happened, never a key. Defaults to console.warn. */
  log?: (what: string, detail: Record<string, unknown>) => void;
}

const note = (deps: BillingDeps, what: string, detail: Record<string, unknown>) => (deps.log ?? ((w, d) => console.warn(w, d)))(what, detail);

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

/**
 * Where a subscription stands for the owner.
 *  - live: paid, or Stripe is still retrying a failed payment (`past_due`). Cloud is on.
 *  - fixable: not paid, but the owner can still pay or fix it in "Manage payment" (`unpaid`, the
 *    first payment still waiting, collection paused). Cloud is off; no second Checkout.
 *  - ended: `canceled`, or a first payment that never came (`incomplete_expired`). Start Cloud again.
 * A status Stripe adds later counts as fixable: never sold twice, never Cloud for free.
 */
export type Standing = 'live' | 'fixable' | 'ended';
export function standing(status: string | null | undefined): Standing | null {
  if (!status) return null;
  if (status === 'active' || status === 'trialing' || status === 'past_due') return 'live';
  if (status === 'canceled' || status === 'incomplete_expired') return 'ended';
  return 'fixable';
}
const STANDING_RANK: Record<Standing, number> = { live: 3, fixable: 2, ended: 1 };

export function planOf(sub: Stripe.Subscription, prices: Prices): 'cloud' | 'pro' | null {
  for (const item of sub.items.data) {
    const plan = planForPrice(item.price?.id, prices);
    if (plan) return plan;
  }
  return null;
}

/**
 * Which of two subscriptions of one guesthouse the row stands for: the better standing (live over
 * fixable over ended), then one with our price, then the newer one, then the id. Both are read fresh
 * from Stripe, so the answer depends on where they stand now, never on which event came last.
 */
export function outranks(a: Stripe.Subscription, b: Stripe.Subscription, prices: Prices): boolean {
  const key = (s: Stripe.Subscription) => [STANDING_RANK[standing(s.status) ?? 'fixable'], planOf(s, prices) ? 1 : 0, s.created] as const;
  const [ka, kb] = [key(a), key(b)];
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] > kb[i];
  return a.id > b.id;
}

export function rowFor(sub: Stripe.Subscription, propertyId: string, prices: Prices): SubscriptionRow {
  return {
    property_id: propertyId,
    stripe_customer_id: idOf(sub.customer),
    stripe_subscription_id: sub.id,
    // An unknown price grants nothing; a cancelled subscription keeps its row with status "canceled".
    plan: planOf(sub, prices) ?? 'free',
    status: sub.status,
    current_period_end: periodEnd(sub),
    // "Stop at the end of the period": older API versions set cancel_at_period_end only.
    cancel_at: sub.cancel_at ? new Date(sub.cancel_at * 1000).toISOString() : sub.cancel_at_period_end ? periodEnd(sub) : null,
  };
}

const sameInstant = (a: string | null | undefined, b: string | null | undefined) => (a && b ? Date.parse(a) === Date.parse(b) : !a && !b);
function sameRow(a: SubscriptionRow, b: SubscriptionRow): boolean {
  return a.stripe_customer_id === b.stripe_customer_id && a.stripe_subscription_id === b.stripe_subscription_id && a.plan === b.plan && a.status === b.status && sameInstant(a.current_period_end, b.current_period_end) && sameInstant(a.cancel_at, b.cancel_at);
}

const isMissing = (e: unknown) => (e as { code?: string })?.code === 'resource_missing' || (e as { statusCode?: number })?.statusCode === 404;

/** A subscription as Stripe has it now; null when Stripe does not know the id. */
async function fresh(deps: BillingDeps, id: string): Promise<Stripe.Subscription | null> {
  try {
    return await deps.stripe.subscriptions.retrieve(id);
  } catch (e) {
    if (isMissing(e)) return null;
    throw e;
  }
}

const propertyOf = (sub: Stripe.Subscription) => (isUuid(sub.metadata?.property_id) ? sub.metadata.property_id : null);

/**
 * synced: the row now stands for this subscription. kept: the row stands for another one that
 * outranks it (refreshed too). Never to be matched, so not worth a retry: unknown_subscription
 * (Stripe does not know the id: another account or mode, or not a subscription) and no_property
 * (the subscription names no guesthouse: not made by our Checkout, which always puts the property in
 * the subscription's metadata, so the order of the events does not matter).
 */
export type SyncResult = 'synced' | 'kept' | 'no_property' | 'unknown_subscription';

/**
 * Bring the row of the guesthouse a subscription belongs to in line with Stripe.
 *
 * The rule: the row stands for one subscription. An event about it rewrites the row from Stripe.
 * An event about another subscription of the same guesthouse replaces the row only when that one
 * outranks it (see `outranks`), both read from Stripe at that moment; otherwise the row's own
 * subscription is re-read and written. So any order, any replay and any delay of the deliveries ends
 * in the same row. The row is read before Stripe and written only if nobody wrote it in between;
 * otherwise the round starts again, so an older read of Stripe never lands over a newer one.
 */
export async function syncSubscription(deps: BillingDeps, subscriptionId: string, hintPropertyId: string | null): Promise<SyncResult> {
  let propertyId = isUuid(hintPropertyId) ? hintPropertyId : ((await deps.store.byStripeId(subscriptionId))?.property_id ?? null);
  if (!propertyId) {
    const first = await fresh(deps, subscriptionId);
    if (!first) return 'unknown_subscription';
    propertyId = propertyOf(first);
  }
  if (!isUuid(propertyId)) return 'no_property';

  for (let round = 0; round < 5; round++) {
    const current = await deps.store.byProperty(propertyId);
    const sub = await fresh(deps, subscriptionId);
    if (!sub) return 'unknown_subscription';
    let winner: Stripe.Subscription = sub;
    const otherId = current?.stripe_subscription_id;
    if (otherId && otherId !== sub.id) {
      const other = await fresh(deps, otherId);
      if (other && outranks(other, sub, deps.prices)) winner = other;
      if (other && standing(other.status) === 'live' && standing(sub.status) === 'live') {
        // The owner pays twice. The row keeps one; the other needs a refund and cancelling by hand.
        note(deps, 'two_live_subscriptions', { property: propertyId, kept: winner.id, other: winner === sub ? other.id : sub.id });
      }
    }
    const row = rowFor(winner, propertyId, deps.prices);
    const result: SyncResult = winner === sub ? 'synced' : 'kept';
    if (current && sameRow(current, row)) return result;
    if (current ? await deps.store.replace(current, row) : await deps.store.insert(row)) return result;
  }
  // Written by others five times in a row: answer 500, Stripe delivers again later.
  throw new Error('subscription_row_busy');
}

/**
 * May the owner start a Checkout for this guesthouse? Not while a subscription of it can still be
 * paid or fixed: the owner goes to "Manage payment" instead. The row may be behind Stripe (webhook
 * late or lost), so Stripe is asked too, for the customer of the row and the customers with the
 * owner's e-mail address; a subscription found there is written into the row first.
 */
export async function checkoutBlocker(deps: BillingDeps, input: { propertyId: string; row: SubscriptionRow | null; email: string | null }): Promise<'already_subscribed' | null> {
  const s = standing(input.row?.status);
  if (s === 'live' || s === 'fixable') return 'already_subscribed';
  const customers = new Set<string>();
  if (input.row?.stripe_customer_id) customers.add(input.row.stripe_customer_id);
  if (input.email) for (const c of (await deps.stripe.customers.list({ email: input.email, limit: 10 })).data) customers.add(c.id);
  for (const customer of customers) {
    const subs = await deps.stripe.subscriptions.list({ customer, status: 'all', limit: 100 });
    const open = subs.data.find((sub) => propertyOf(sub) === input.propertyId && standing(sub.status) !== 'ended');
    if (open) {
      note(deps, 'checkout_found_open_subscription', { property: input.propertyId, subscription: open.id, status: open.status });
      await syncSubscription(deps, open.id, input.propertyId);
      return 'already_subscribed';
    }
  }
  return null;
}

export const HANDLED_EVENTS = [
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.payment_failed',
  'invoice.paid',
] as const;
const HANDLED = new Set<string>(HANDLED_EVENTS);

/**
 * The subscription an invoice belongs to. Events are rendered in the API version of the webhook
 * endpoint (set when it was made in the Dashboard), not in the version this code pins for its own
 * calls, so every shape Stripe has used is read: since 2025-03-31.basil
 * `parent.subscription_details.subscription`, before that `invoice.subscription`; and the lines, in
 * both versions, for an invoice whose parent is not filled in. Null: not a subscription's invoice.
 */
type Ref = string | { id: string } | null | undefined;
type AnyInvoice = Stripe.Invoice & {
  subscription?: Ref;
  lines?: { data?: Array<{ subscription?: Ref; parent?: { subscription_item_details?: { subscription?: Ref } | null } | null }> };
};
export function subscriptionOfInvoice(invoice: Stripe.Invoice): string | null {
  const inv = invoice as AnyInvoice;
  const fromLines = (inv.lines?.data ?? []).map((line) => idOf(line.parent?.subscription_item_details?.subscription) ?? idOf(line.subscription)).find(Boolean);
  return idOf(inv.parent?.subscription_details?.subscription) ?? idOf(inv.subscription) ?? fromLines ?? null;
}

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
      case 'invoice.paid':
        subscriptionId = subscriptionOfInvoice(event.data.object);
        break;
    }
    if (!subscriptionId) return { status: 200, body: { received: true, handled: false } };
    const result = await syncSubscription(deps, subscriptionId, propertyHint);
    const handled = result === 'synced' || result === 'kept';
    // Acknowledged so Stripe stops: it can never match. Logged so a wrong key or account shows up.
    if (!handled) note(deps, 'webhook_ignored', { type: event.type, event: event.id, result });
    return { status: 200, body: { received: true, handled, result } };
  } catch (e) {
    // Stripe or the database did not answer: 500, Stripe delivers again (for up to three days).
    // No detail in the response; the function log gets the error's name only, never a key.
    const err = e as { code?: string; type?: string; statusCode?: number; message?: string };
    note(deps, 'webhook_failed', { type: event.type, event: event.id, reason: String(err.code ?? err.type ?? err.message ?? 'unknown').slice(0, 80), status: err.statusCode ?? null });
    return { status: 500, body: { error: 'processing_failed', message: 'processing_failed' } };
  }
}
