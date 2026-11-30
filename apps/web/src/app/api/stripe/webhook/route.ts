import { fail, json } from '@/lib/http';
import { handleWebhook } from '@/lib/billing';
import { ourPrices, stripe } from '@/lib/stripe';
import { cloudEnv, subscriptionStore } from '@/lib/supabase-server';

/**
 * POST /api/stripe/webhook — Stripe → `subscriptions` table. The rules are in src/lib/billing.ts
 * (handleWebhook), where the node test drives them with signed events.
 */
export const runtime = 'nodejs';

export async function POST(request: Request) {
  const env = cloudEnv();
  const client = stripe();
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!env || !client || !secret) return fail(503, 'not_configured');

  const signature = request.headers.get('stripe-signature');
  if (!signature) return fail(400, 'missing_signature');
  const raw = await request.text();

  const answer = await handleWebhook({ stripe: client, store: subscriptionStore(env), prices: ourPrices(), secret }, raw, signature);
  return json(answer.body, answer.status);
}
