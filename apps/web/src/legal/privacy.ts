import { site } from '@/config';

import type { LegalDocument } from './types';

export const privacy: LegalDocument = {
  title: 'Privacy notice',
  updated: '2026-11-27',
  intro: [
    `This notice explains what personal data ${site.name} handles, for whom, and what choices you have. It covers the Android app, this website and the optional paid Cloud plan.`,
    'It is written for the guesthouse owner who uses the app. Guests of a guesthouse should contact that guesthouse first: the guesthouse decides what guest data is recorded and why.',
  ],
  sections: [
    {
      h: '1. Who is responsible',
      p: [
        'For guest and business records in the app, the guesthouse owner is the controller: the owner decides what is recorded and how long it is kept.',
        `For the Cloud plan, ${site.operator} ("we") acts as a processor on the owner's behalf, under the data processing agreement published on this site. For account, billing and website data, we are the controller.`,
        `Contact: ${site.supportEmail}.`,
      ],
    },
    {
      h: '2. Free version: data stays on the phone',
      p: [
        'In the free version all records are stored only in an encrypted database on the phone. Nothing is sent to us. We cannot see, copy or restore this data.',
        'A backup file is created only when the owner chooses to, is encrypted with a password the owner sets, and goes wherever the owner sends it.',
        'When the phone is online the app asks this website whether a newer version exists, and fetches the daily exchange rates. Those requests contain the installed version number or a date, and nothing about the guesthouse or its guests.',
      ],
    },
    {
      h: '3. Cloud plan: what we store for the owner',
      li: [
        'Business records the owner enters: rooms, bookings, bills, payments, costs, stock, receipts and the audit log.',
        'Guest details the owner enters: name, country, phone or WhatsApp number, e-mail address, notes.',
        'Passport number or passport photo only if the owner switches this on and records the guest\'s agreement. They are encrypted on the phone before upload and deleted automatically after the retention period the owner sets (default 90 days after checkout).',
        'Staff accounts: name, role, sign-in e-mail address.',
        'Forwarded booking confirmations or screenshots, if the owner uses import. Their text is sent to a language-model provider to extract the booking; the result is a draft that the owner must confirm.',
      ],
    },
    {
      h: '4. Account and billing data',
      p: [
        'To run a Cloud account we keep the owner\'s e-mail address, the subscription status and the identifiers Stripe gives us. Card details are entered on Stripe\'s pages and never reach our systems.',
      ],
    },
    {
      h: '5. This website',
      p: [
        'The website sets one cookie that remembers the language you chose. It uses no advertising or tracking cookies. Our hosting provider keeps standard server logs (IP address, time, page) for security and fault finding.',
      ],
    },
    {
      h: '6. What we do not do',
      li: ['We do not sell personal data.', 'We do not use guest data for advertising or profiling.', 'We do not read an owner\'s records except when the owner asks us for support and gives permission, or when the law requires it.'],
    },
    {
      h: '7. Where data is stored and who helps us',
      p: [
        'Cloud data is stored with the service providers listed in the data processing agreement (database hosting, website hosting, billing, and the language-model provider for import). Some of them store or process data outside Sri Lanka. Section 8 of the data processing agreement describes the safeguards for such transfers.',
      ],
    },
    {
      h: '8. How long data is kept',
      li: [
        'Cloud records: for as long as the Cloud account exists, plus up to 30 days of backup restore points.',
        'After the owner deletes their Cloud data: removed from live systems at once and from backups within 30 days.',
        'After a subscription ends: data stays readable and exportable; we delete it after 12 months without a subscription, with notice by e-mail beforehand.',
        'Passport details: deleted automatically after the owner\'s retention period.',
        'Billing records: as long as tax and accounting law requires.',
      ],
    },
    {
      h: '9. Your choices and rights',
      li: [
        'Export: download all Cloud data for a guesthouse from the account page.',
        'Delete: permanently delete all Cloud data for a guesthouse from the account page.',
        'Correct: owners correct their own records in the app.',
        'Guests: ask the guesthouse for access to, correction of or deletion of your data; we help the guesthouse respond.',
        'Complaints: you may contact us, and you may contact the Data Protection Authority of Sri Lanka.',
      ],
    },
    {
      h: '10. Security',
      li: [
        'The database on the phone is encrypted; the key is held in the Android Keystore.',
        'The app can be locked with a PIN or fingerprint.',
        'Connections to the Cloud are encrypted in transit; Cloud data is encrypted at rest by the hosting provider.',
        'Each guesthouse\'s Cloud data is separated from every other guesthouse by database access rules.',
        'Money records are never deleted or edited in place; every change is logged with who and when.',
      ],
    },
    {
      h: '11. Changes',
      p: ['When this notice changes in a way that matters, we tell Cloud account holders by e-mail and show the new date at the top.'],
    },
  ],
};
