import 'server-only';
import Stripe from 'stripe';

let client: Stripe | null = null;

/** Null when STRIPE_SECRET_KEY is not configured, so routes can answer 503 instead of crashing. */
export function stripe(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  client ??= new Stripe(key, { maxNetworkRetries: 2, appInfo: { name: 'homey-web' } });
  return client;
}

export type Interval = 'monthly' | 'yearly';

export function priceFor(interval: Interval): string | null {
  return (interval === 'yearly' ? process.env.STRIPE_PRICE_YEARLY : process.env.STRIPE_PRICE_MONTHLY) ?? null;
}

/** Which plan a Stripe price stands for. Unknown prices grant nothing. */
export function planForPrice(priceId: string | null | undefined): 'cloud' | 'pro' | null {
  if (!priceId) return null;
  if (priceId === process.env.STRIPE_PRICE_MONTHLY || priceId === process.env.STRIPE_PRICE_YEARLY) return 'cloud';
  if (priceId === process.env.STRIPE_PRICE_PRO_MONTHLY || priceId === process.env.STRIPE_PRICE_PRO_YEARLY) return 'pro';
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

export function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === 'string' ? value : value.id;
}
