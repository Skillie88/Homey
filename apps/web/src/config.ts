/**
 * Everything brand- or price-specific lives here and nowhere else.
 * The same display name and Android package are set in apps/mobile/app.config.ts.
 */
export const site = {
  name: 'Homesty',
  androidPackage: 'app.homesty',
  /** Placeholder until a support address exists. */
  supportEmail: 'support@homesty.app',
  /** Legal entity that operates the Cloud plan. Placeholder: fill in before launch. */
  operator: '[Operator legal name, address]',
  minAndroid: '8.0',
  languages: ['en', 'si', 'ta'] as const,
  defaultLanguage: 'en' as const,
  /**
   * The prices shown on the home page. Keep them equal to the Stripe prices behind
   * STRIPE_PRICE_MONTHLY / STRIPE_PRICE_YEARLY: the amount actually charged is whatever Stripe says.
   */
  prices: {
    currency: 'LKR',
    cloudMonthly: 600,
    cloudYearly: 6000,
  },
  /** Sub-processors named in the privacy notice and the DPA template. */
  subProcessors: [
    { name: 'Supabase', purpose: 'Database, sign-in and file storage for the Cloud plan', location: 'Region chosen for the project (e.g. Singapore or Mumbai)' },
    { name: 'Vercel', purpose: 'Hosting of this website and its API', location: 'Global edge network; functions in the configured region' },
    { name: 'Stripe', purpose: 'Subscription billing (owner billing details only, no guest data)', location: 'USA / EU' },
    { name: 'LLM provider (only if the owner uses e-mail or screenshot import)', purpose: 'Extracting booking details from forwarded confirmations', location: 'As named in the current sub-processor list' },
  ],
} as const;

/** The site's own address, used wherever a full link is needed (search engines, link previews). */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://www.homesty.app').replace(/\/+$/, '');

export type Lang = (typeof site.languages)[number];

export function isLang(x: string | undefined | null): x is Lang {
  return !!x && (site.languages as readonly string[]).includes(x);
}

/** The browser demo: the app itself, full screen, opened in the example guesthouse. */
export function demoUrl(lang: Lang): string {
  return `/app?example=1&lang=${lang}`;
}

/** The app in the browser for a signed-in visitor: their own guesthouse, the same one as on the phone. */
export const APP_URL = '/app?account=1';
