import { SITE_URL, site } from '@/config';

import type { LegalDocument } from './types';

const operator = site.operatorDetails ? `${site.operator} (${site.operatorDetails})` : site.operator;
const price = (n: number) => `${site.prices.currency} ${n.toLocaleString('en-LK')}`;

export const terms: LegalDocument = {
  title: 'Terms of use',
  updated: '2026-11-29',
  intro: [
    `These terms are the agreement between you and ${operator} ("we", "us") for the use of ${site.name}: the app for Android, the app in the browser, the website ${SITE_URL} and the optional Cloud service, for which a service fee is charged.`,
    `By installing the app, opening an account or using the website you accept these terms. If you use ${site.name} for a business, you accept them for that business as well. If you do not agree, please do not use ${site.name}.`,
  ],
  sections: [
    {
      h: `1. What ${site.name} is`,
      p: [
        `${site.name} is a bookkeeping tool for guesthouses, homestays and other small places to stay. It records what you enter (rooms, bookings, extras, payments, costs) and calculates from it: what you earned, what you received and what is left.`,
        `${site.name} does not file taxes, does not give tax, legal or financial advice and does not replace an accountant. It is not a booking platform and does not take payments from your guests.`,
      ],
    },
    {
      h: '2. Who may use it',
      li: [
        'You must be at least 18 years old and able to enter into an agreement.',
        'You may use the app for your own guesthouse or for one you work for with the owner\'s permission.',
        'The app needs no account. For the Cloud service you need an account. With Cloud, your guesthouse also opens on a computer in your browser: you sign in on the website.',
      ],
    },
    {
      h: '3. Your account',
      li: [
        'You sign in with a link or code sent to your e-mail address, or with your Google account. There is no password to remember.',
        'Keep access to that e-mail address or Google account safe: whoever can read it can sign in.',
        'The person who sets up a guesthouse is its owner. The owner can add staff, decides what they may see, and is responsible for what they do in the app.',
        'Tell us at once if you think someone else is using your account.',
      ],
    },
    {
      h: '4. The app without Cloud: your data, your responsibility',
      li: [
        'Your records are stored only on your own device. We hold no copy and cannot recover them.',
        'You are responsible for the device, for making and keeping backups, and for the guest data you record.',
        'If the device is lost, broken or reset, or the app or the browser\'s data is removed, and there is no backup, the records are gone.',
        'The app is free of charge, with all its bookkeeping features, and may be used for as long as we offer it.',
      ],
    },
    {
      h: '5. Cloud service',
      li: [
        `The Cloud service is a paid subscription (the service fee): ${price(site.prices.cloudMonthly)} a month or ${price(site.prices.cloudYearly)} a year at the date of these terms. The price that applies to you is the one shown on the payment page before you confirm, including any taxes shown there.`,
        'Payment is taken in advance through Stripe, and the subscription renews automatically for the same period until you cancel.',
        'You can cancel at any time from your account page. Cloud stays active until the end of the period already paid. Amounts already paid are not refunded, unless the law gives you a right to a refund or we stop the service (section 12).',
        'If we change the price, we tell you by e-mail at least 30 days before your next renewal. If you do not agree, you can cancel before it.',
        'If a payment fails or the subscription ends, your data is not locked: the app keeps working on your device and you can read and export everything. The Cloud features (synchronisation between devices, automatic backup, staff accounts, the browser version of your guesthouse, and your guesthouse website) pause until the subscription is active again: the website is not shown then, and nothing on it is deleted.',
        'The Cloud service includes a simple website for your guesthouse ("My website"). What you put on it (texts, contact details, photos, the names of your rooms and, if you show them, their prices) is public once you publish it while Cloud is active, and stays stored until you remove it in the app, delete your Cloud records or delete your account; taking the website offline hides it. Put on it only what you may publish, and keep it true.',
        'The app keeps working without internet. For the Cloud features it needs to reach us at least once every 30 days to confirm the subscription.',
        'We handle Cloud records on your behalf, under the data processing agreement published on this website, which forms part of these terms.',
      ],
    },
    {
      h: '6. Your data',
      li: [
        'What you enter remains yours. We claim no rights in it.',
        'You allow us to store and process Cloud records only as far as needed to provide the service to you.',
        'You can export all Cloud records of your guesthouse, and delete them, from your account page at any time.',
        'How we handle personal data is described in the privacy policy on this website.',
      ],
    },
    {
      h: '7. Your duties',
      li: [
        'Enter only data you are allowed to hold, and tell your guests what you record about them and why.',
        'Record passport details only when you have a reason to and the guest agrees.',
        'Keep your PIN, your backup password and the access to your account secure.',
        'Follow the laws that apply to your business, including those on tax, guest registration and personal data.',
        'Do not use the service for anything unlawful; do not try to break, overload, copy or get around the protection of the service; do not use it to store other people\'s data without a right to.',
      ],
    },
    {
      h: '8. Booking import and calendar links',
      p: [
        `Where the app offers to read bookings from forwarded confirmations or from the calendar links of booking platforms, the result is a proposal. Proposals can be incomplete or wrong. Nothing is recorded until you check and confirm it. Booking.com and Airbnb are trademarks of their owners; ${site.name} is not affiliated with them.`,
      ],
    },
    {
      h: '9. The app, updates and our rights',
      li: [
        `Install the app only from ${SITE_URL} (or from Google Play once it is offered there). Files from this website are published with their SHA-256 checksums, and the app checks the checksum before it installs an update.`,
        'We may change and improve the app. Some updates are needed to keep it safe or working; an old version may stop receiving Cloud features.',
        `The app, the website, the name ${site.name} and the logo belong to us. We give you a personal, non-transferable right to use them for your guesthouse for as long as these terms apply. You may not resell the service or present it as your own.`,
      ],
    },
    {
      h: '10. Availability and support',
      p: [
        'The app is built to work on the phone without us. We do our best to keep the website and the Cloud features available, but we do not promise that they are available without interruption; maintenance, faults at our providers or problems with the internet connection can cause interruptions.',
        `Support is given by e-mail at ${site.supportEmail}, in English.`,
      ],
    },
    {
      h: '11. Liability',
      p: [
        'We build the app with care, but the figures it shows depend on what is entered. Check important figures before you rely on them, and keep your own backups.',
        'To the extent the law allows: the app is provided as it is, without warranty; we are not liable for loss of records on a device, for decisions made on the basis of the figures, for loss of profit or for indirect loss; and our total liability for the Cloud service is limited to the amount you paid us in the twelve months before the event.',
        'Nothing in these terms limits liability that cannot be limited by law, such as liability for intent or gross negligence, or the rights you have as a consumer.',
      ],
    },
    {
      h: '12. Ending the agreement',
      li: [
        'You can stop at any time: cancel the subscription, delete your Cloud records from the account page, ask us to delete your account, and remove the app.',
        'We may suspend or end an account that seriously or repeatedly breaks these terms or is used unlawfully. Where possible we warn you first and give you time to export your records.',
        'If we stop offering the Cloud service, we tell you at least 60 days beforehand, keep your records exportable during that time and refund the part of the period you paid for but cannot use.',
      ],
    },
    {
      h: '13. Changes to these terms',
      p: [
        'We may change these terms, for example when the service or the law changes. The new version and its date appear on this page. If a change matters for you, we tell account holders by e-mail at least 30 days before it takes effect. If you keep using the service after that date, the new terms apply; if you do not agree, you can cancel.',
      ],
    },
    {
      h: '14. Law and disputes',
      p: [
        'If something goes wrong, please write to us first; most things can be solved by e-mail.',
        'These terms are governed by the law of the Netherlands. Disputes that we cannot solve together are put before the competent court in the Netherlands. Mandatory rules that protect you in the country where you live, including consumer protection rules, continue to apply, and you may bring a claim before the courts of that country where those rules allow it.',
        'If a part of these terms turns out not to be valid, the rest stays in force.',
      ],
    },
    {
      h: '15. Contact',
      p: [`${operator}. E-mail: ${site.supportEmail}. Website: ${SITE_URL}.`],
    },
  ],
};
