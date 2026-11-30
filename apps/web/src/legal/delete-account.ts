import { site } from '@/config';

import type { LegalDocument } from './types';

/** The page app stores ask for: how someone deletes their account and data, and what happens then. */
export const deleteAccount: LegalDocument = {
  title: `Delete your ${site.name} account and data`,
  updated: '2026-11-29',
  intro: [
    `This page explains how to delete what ${site.name} (provided by ${site.operator}) keeps about you. You can do it yourself or ask us; it costs nothing.`,
    `If you use ${site.name} without an account, we hold nothing about you: all records are on your own phone. Removing the app removes them.`,
  ],
  sections: [
    {
      h: '1. Delete the Cloud records of your guesthouse',
      li: [
        `On the website: sign in at ${site.name}, open "Account" and choose "Delete my Cloud data" for the guesthouse.`,
        'In the app: More → Cloud → Delete my Cloud data.',
        'Only the owner of a guesthouse can do this. The records on your own devices stay there until you remove the app or clear the browser.',
      ],
    },
    {
      h: '2. Delete your account',
      p: [
        `Write to ${site.supportEmail} from the e-mail address of the account and ask us to delete it. We confirm by e-mail and delete the account within 30 days.`,
        'If Cloud is active, stop it first on your account page (Manage payment), or tell us in the same e-mail and we cancel it for you.',
      ],
    },
    {
      h: '3. What is deleted',
      li: [
        'Your sign-in: e-mail address and, if you signed in with Google, the name, profile picture and identifier received from Google.',
        'The Cloud records of every guesthouse you own: bookings, guests, bills, payments, costs, receipts, staff accounts and connected devices.',
        'The website of every guesthouse you own, with its texts and photos.',
        'Your membership of guesthouses owned by someone else. Their records stay with their owner.',
      ],
    },
    {
      h: '4. What is kept, and for how long',
      li: [
        'Backups: our own daily backup files of the guesthouse are deleted at once. Copies inside our hosting provider\'s own backups disappear within 30 days.',
        'Invoices and payment records of the Cloud service fee: kept for as long as tax and accounting law requires (seven years in the Netherlands), by us and by our payment provider.',
        'Server logs: up to 30 days.',
      ],
    },
    {
      h: '5. Questions',
      p: [`${site.supportEmail}. The privacy policy on this website explains what we keep and why.`],
    },
  ],
};
