import type Stripe from 'stripe';

import { fail, isUuid, json } from '@/lib/http';
import { idOf, periodEnd, planForPrice, stripe } from '@/lib/stripe';
import { type CloudEnv, cloudEnv, getSubscriptionByStripeId, upsertSubscription } from '@/lib/supabase-server';

/**
 * POST /api/stripe/webhook — Stripe → `subscriptions` table.
 *
 * Safety:
 *  - the signature is verified against the RAW request body before anything is parsed or trusted;
 *  - the handler never copies state out of the event. For every relevant event it re-reads the
 *    subscription from Stripe and writes that, keyed by property. Processing the same event id twice,
 *    or events out of order, therefore produces the same row: it is idempotent by construction and
 *    needs no table of processed event ids;
 *  - a failure answers 5xx so Stripe retries; an event we do not handle answers 200.
 */
export const runtime = 'nodejs';

const HANDLED = new Set([
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.payment_failed',
]);

async function syncSubscription(env: CloudEnv, client: Stripe, subscriptionId: string, hintPropertyId: string | null): Promise<'synced' | 'no_property'> {
  const sub = await client.subscriptions.retrieve(subscriptionId);
  const fromMeta = sub.metadata?.property_id;
  const propertyId = isUuid(fromMeta) ? fromMeta : isUuid(hintPropertyId) ? hintPropertyId : ((await getSubscriptionByStripeId(env, sub.id))?.property_id ?? null);
  if (!isUuid(propertyId)) return 'no_property';
  const plan = planForPrice(sub.items.data[0]?.price?.id);
  await upsertSubscription(env, {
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

export async function POST(request: Request) {
  const env = cloudEnv();
  const client = stripe();
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!env || !client || !secret) return fail(503, 'not_configured');

  const signature = request.headers.get('stripe-signature');
  if (!signature) return fail(400, 'missing_signature');
  const raw = await request.text();

  let event: Stripe.Event;
  try {
    event = await client.webhooks.constructEventAsync(raw, signature, secret);
  } catch {
    return fail(400, 'invalid_signature');
  }
  if (!HANDLED.has(event.type)) return json({ received: true, handled: false });

  try {
    let subscriptionId: string | null = null;
    let propertyHint: string | null = null;
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object;
        if (session.mode !== 'subscription') return json({ received: true, handled: false });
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
    if (!subscriptionId) return json({ received: true, handled: false });
    const result = await syncSubscription(env, client, subscriptionId, propertyHint);
    return json({ received: true, handled: result === 'synced', result });
  } catch {
    // No detail in the response; Stripe will retry and the dashboard shows the failed delivery.
    return fail(500, 'processing_failed');
  }
}
