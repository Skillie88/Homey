/**
 * Everything brand- or price-specific lives here and nowhere else.
 * The same display name and Android package are set in apps/mobile/app.config.ts.
 */
export const site = {
  name: 'Homey',
  androidPackage: 'lk.homey.app',
  /** Placeholder until a support address exists. */
  supportEmail: 'support@homey.example',
  /** Legal entity that operates the Cloud plan. Placeholder: fill in before launch. */
  operator: '[Operator legal name, address]',
  minAndroid: '8.0',
  languages: ['en', 'si', 'ta'] as const,
  defaultLanguage: 'en' as const,
  /**
   * EXAMPLE prices, shown as such on the site. The amount actually charged is whatever the Stripe
   * price behind STRIPE_PRICE_MONTHLY / STRIPE_PRICE_YEARLY says.
   */
  prices: {
    currency: 'LKR',
    cloudMonthly: 2900,
    cloudYearly: 29000,
    areExamples: true,
  },
  /** Sub-processors named in the privacy notice and the DPA template. */
  subProcessors: [
    { name: 'Supabase', purpose: 'Database, sign-in and file storage for the Cloud plan', location: 'Region chosen for the project (e.g. Singapore or Mumbai)' },
    { name: 'Vercel', purpose: 'Hosting of this website and its API', location: 'Global edge network; functions in the configured region' },
    { name: 'Stripe', purpose: 'Subscription billing (owner billing details only, no guest data)', location: 'USA / EU' },
    { name: 'LLM provider (only if the owner uses e-mail or screenshot import)', purpose: 'Extracting booking details from forwarded confirmations', location: 'As named in the current sub-processor list' },
  ],
} as const;

export type Lang = (typeof site.languages)[number];

export function isLang(x: string | undefined | null): x is Lang {
  return !!x && (site.languages as readonly string[]).includes(x);
}
