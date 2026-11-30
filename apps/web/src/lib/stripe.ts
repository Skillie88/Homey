import 'server-only';
import Stripe from 'stripe';

import type { Prices } from '@/lib/billing';

let client: Stripe | null = null;

/**
 * The API version of our own calls, written out so that a Stripe package update that changes it
 * fails the typecheck here instead of changing the shapes the code reads without notice. Webhook
 * events do not follow it: Stripe renders them in the webhook endpoint's version (see
 * /api/stripe/health), which billing.ts reads in every shape.
 */
export const STRIPE_API_VERSION = '2026-11-18.endive';

/** Null when STRIPE_SECRET_KEY is not configured, so routes can answer 503 instead of crashing. */
export function stripe(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  client ??= new Stripe(key, { apiVersion: STRIPE_API_VERSION, maxNetworkRetries: 2, appInfo: { name: 'homey-web' } });
  return client;
}

export type Interval = 'monthly' | 'yearly';

export function priceFor(interval: Interval): string | null {
  return (interval === 'yearly' ? process.env.STRIPE_PRICE_YEARLY : process.env.STRIPE_PRICE_MONTHLY) ?? null;
}

/** Our price ids per plan, from the environment. */
export function ourPrices(): Prices {
  return {
    cloud: [process.env.STRIPE_PRICE_MONTHLY, process.env.STRIPE_PRICE_YEARLY],
    pro: [process.env.STRIPE_PRICE_PRO_MONTHLY, process.env.STRIPE_PRICE_PRO_YEARLY],
  };
}
