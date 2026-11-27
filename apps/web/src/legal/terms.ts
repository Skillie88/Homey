import { site } from '@/config';

import type { LegalDocument } from './types';

export const terms: LegalDocument = {
  title: 'Terms of use',
  updated: '2026-11-27',
  intro: [`These terms apply to the ${site.name} app, this website and the optional Cloud plan, provided by ${site.operator}.`],
  sections: [
    {
      h: '1. What the app is',
      p: [
        'A bookkeeping tool for small accommodation businesses. It records what you enter and calculates from it. It does not file taxes, give tax or legal advice, or replace an accountant.',
      ],
    },
    {
      h: '2. Free version: your data, your responsibility',
      li: [
        'Your data is stored only on your device. We hold no copy and cannot recover it.',
        'You are responsible for the device, for making and keeping backups, and for the guest data you record.',
        'If the device is lost, broken, reset or the app is removed without a backup, the data is gone.',
      ],
    },
    {
      h: '3. Cloud plan',
      li: [
        'The Cloud plan is a paid subscription, monthly or yearly, billed through Stripe. The price is the one shown on the payment page before you confirm.',
        'You can cancel at any time in the billing portal; the plan stays active until the end of the period already paid.',
        'If a subscription ends, your data is not locked: the app keeps working on your device and you can read and export everything. Cloud features (sync, automatic backup, staff accounts, import) stop.',
        'The app keeps working without internet. It needs to reach us at least once in 30 days to confirm the subscription for Cloud features.',
        'We process Cloud data on your behalf under the data processing agreement published on this site.',
      ],
    },
    {
      h: '4. Your duties',
      li: [
        'Enter only data you are allowed to hold, and tell your guests what you record about them.',
        'Record passport details only when you have a reason to and the guest agrees.',
        'Keep your PIN, backup password and sign-in e-mail secure.',
        'Do not try to break, overload or misuse the service.',
      ],
    },
    {
      h: '5. Booking import',
      p: [
        'Import reads forwarded confirmations with a language model and proposes a draft booking. Drafts can be wrong. Nothing is recorded until you check and confirm the draft.',
      ],
    },
    {
      h: '6. Updates',
      p: [
        'New versions are published on this website with their SHA-256 checksums. The app checks the checksum before installing an update. Install the app only from this website.',
      ],
    },
    {
      h: '7. Liability',
      p: [
        'We build the app with care, but numbers depend on what is entered. Check important figures before relying on them. To the extent the law allows, we are not liable for loss of data on a device, for decisions made on the basis of the figures, or for indirect loss. Nothing here limits liability that cannot be limited by law.',
      ],
    },
    {
      h: '8. Law',
      p: ['[Governing law and venue to be completed by counsel.]'],
    },
  ],
};
