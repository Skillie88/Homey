/**
 * Everything brand- or price-specific lives here and nowhere else.
 * The same display name and Android package are set in apps/mobile/app.config.ts.
 */
export const site = {
  name: 'Homesty',
  androidPackage: 'app.homesty',
  /** Placeholder until a support address exists. */
  supportEmail: 'support@homesty.app',
  /** The name the legal pages use for whoever provides the service. */
  operator: 'Appje B.V.',
  /** Legal name, registration and address of the operator, shown on the legal pages once filled in. */
  operatorDetails: 'a company established in the Netherlands',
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
  /** Sub-processors named in the privacy notice and the DPA. */
  subProcessors: [
    { name: 'Supabase', purpose: 'Database, sign-in and file storage for Cloud', location: 'Mumbai, India (AWS ap-south-1)' },
    { name: 'Vercel', purpose: 'Hosting of this website and its API', location: 'Functions in Mumbai, India; pages through a global network' },
    { name: 'Stripe', purpose: 'Subscription billing (owner billing details only, no guest data)', location: 'USA / EU' },
    { name: 'Resend', purpose: 'Delivery of sign-in and service e-mails (e-mail address of the account only)', location: 'USA' },
    { name: 'Google (only if the user signs in with Google)', purpose: 'Confirming who signs in', location: 'USA / global' },
    { name: 'Language-model provider (none today)', purpose: 'Would extract booking details from forwarded confirmations', location: 'Booking import is not offered yet and no such provider is used today. A provider will be added to this list, with its location, before one is used.' },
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

/**
 * The app in the browser for a signed-in visitor: their own guesthouse, the same one as on the
 * phone. It opens in the language the visitor was reading the website in.
 */
export function appUrl(lang: Lang): string {
  return `/app?account=1&lang=${lang}`;
}
