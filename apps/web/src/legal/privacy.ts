import { SITE_URL, site } from '@/config';

import type { LegalDocument } from './types';

const operator = site.operatorDetails ? `${site.operator} (${site.operatorDetails})` : site.operator;

export const privacy: LegalDocument = {
  title: 'Privacy policy',
  updated: '2026-11-29',
  intro: [
    `This privacy policy explains which personal data ${site.name} handles, why, where it is kept, who it is shared with and what choices you have. It covers the ${site.name} app for Android, the app in the browser, the website ${SITE_URL} and the optional Cloud service, for which a service fee is charged.`,
    `${site.name} is a bookkeeping app for guesthouses and homestays. It is written for the owner (and the owner's staff) who use the app. If you stayed at a guesthouse that uses ${site.name}, please contact that guesthouse first: the guesthouse decides which guest details it records and why.`,
  ],
  sections: [
    {
      h: '1. Who we are and how to reach us',
      p: [
        `${site.name} is provided by ${operator} ("we", "us"). Because we are established in the Netherlands, the General Data Protection Regulation of the European Union (GDPR) applies to how we handle personal data, next to the law of the country where you live.`,
        `Questions, requests and complaints about privacy: ${site.supportEmail}. We answer within 30 days.`,
      ],
    },
    {
      h: '2. Who is responsible for which data',
      li: [
        'Records of a guesthouse (bookings, guests, bills, payments, costs): the guesthouse owner decides what is recorded and how long it is kept, and is the controller of that data. Where we store those records for the owner (Cloud service), we do so as a processor on the owner\'s instructions, under the data processing agreement published on this website.',
        'Account, billing and website data (sections 4, 6 and 7): we are the controller.',
      ],
    },
    {
      h: '3. Using the app without an account',
      p: [
        'The app works without an account and without internet. In that case all records are stored only on your own device: in an encrypted database on the phone, or in the storage of your browser when you use the app in the browser. Nothing you enter is sent to us. We cannot see, copy or restore it.',
        'A backup file is made only when you choose to. It is encrypted with a password you set and goes wherever you send it.',
        'When the device is online, the app asks this website whether a newer version exists and fetches the daily exchange rates. Those requests contain the installed version number or a date, and nothing about you, your guesthouse or your guests.',
        'The demo on this website runs entirely in your browser with made-up example data. Nothing you type in the demo is sent to us.',
      ],
    },
    {
      h: '4. Your account: signing in by e-mail or with Google',
      p: [
        'An account is needed only for the Cloud service (which includes the website for your guesthouse) and for using your own guesthouse in the browser. The account itself is free. You can sign in in two ways.',
        'By e-mail: you type your e-mail address and we send you a sign-in link or code. We store the e-mail address and the times you signed in. There is no password.',
        'With Google: you choose "Continue with Google" and Google asks you to confirm. We then receive from Google only your basic profile: your name, your e-mail address, your profile picture and the identifier Google uses for your account. We do not ask for, and cannot reach, your Gmail, Google Drive, Calendar, contacts or any other Google data.',
      ],
    },
    {
      h: '5. How we use, store and share information received from Google',
      li: [
        'Use: only to create your account, to sign you in, to show which account is signed in, and to send messages about the service to your e-mail address (sign-in links, receipts and notices about your subscription, important changes to the service or to this policy).',
        'Storage: in our sign-in system, hosted by our database provider in Mumbai, India (see section 10), for as long as your account exists.',
        'Sharing: we do not sell this information and do not pass it to anyone else, except to the service providers in section 10 who host it for us, or when the law requires it.',
        'We do not use it for advertising, for profiling, or to develop or train artificial-intelligence models.',
        'Deleting: when you delete your account (section 12) this information is deleted too. You can also withdraw the connection at any time in your Google account under "Third-party apps and services"; you can then still sign in by e-mail.',
        `${site.name}'s use of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements.`,
      ],
    },
    {
      h: '6. Cloud and the guesthouse website: what we store for the owner',
      p: [
        'With Cloud the records of the guesthouse are copied to our servers, so that they are backed up and can be used on more than one phone and in the browser. They remain the owner\'s data. The guesthouse\'s own website is part of Cloud too. We store:',
      ],
      li: [
        'Business records the owner or staff enter: rooms, bookings, bills, payments, costs, stock, receipts, exchange rates used, and the log of who changed what.',
        'Guest details the owner or staff enter: name, country, phone or WhatsApp number, e-mail address and notes.',
        'Passport number or passport photo, only if the owner switches this on and records the guest\'s agreement. They are encrypted on the phone before upload and deleted automatically after the period the owner sets (90 days after checkout unless the owner chooses otherwise).',
        'Staff accounts: name, role and sign-in e-mail address.',
        'Technical details of each phone or browser that is connected: a name for the device and a random identifier.',
        'Booking import, where it is offered: confirmations or screenshots the owner forwards. Their text is sent to a language-model provider only to read the booking details from it. The result is a draft that the owner must check and confirm.',
        'The guesthouse\'s own website, if the owner makes one ("My website", part of Cloud): the texts, contact details and photos the owner adds, and the names of the rooms (and their prices, if the owner shows them), which the app sends each time the website is saved. Once the owner publishes it, all of this is public: anyone can see it, and search engines may list it. Photos are stored without the location data the camera added. Taking the website offline hides the page; while Cloud is not active the page is hidden too, and it shows again once Cloud is active again. Nothing is deleted when Cloud ends: we keep the texts and photos until the owner removes them in the app, deletes the Cloud records or deletes the account; until a photo is removed, anyone who has its address can still open it.',
      ],
    },
    {
      h: '7. Payments',
      p: [
        'The Cloud service fee is paid through Stripe. Card and bank details are entered on Stripe\'s pages and never reach our systems. We keep the e-mail address of the account, the kind of subscription, its status and its period, and the identifiers Stripe gives us for the customer and the subscription.',
      ],
    },
    {
      h: '8. This website and the app in the browser',
      li: [
        'One cookie remembers the language you chose (name "lang", kept for one year).',
        'When you sign in, your sign-in is kept in the storage of your browser so that you stay signed in. Signing out removes it.',
        'When you use your guesthouse in the browser, a copy of its records is kept in the storage of that browser, separately for each account. When you sign out, the app first sends what is still waiting to the Cloud. If everything is then in the Cloud, the copy in this browser is removed; otherwise (Cloud is off or has stopped, there is no connection, or changes could not be sent) it stays, because it would be the only copy, and the app tells you so before you sign out. Clearing the browser\'s data removes it too.',
        'The website looks at which country a request comes from, to show the offer and prices for that country. This is not stored and not linked to you.',
        'We use no advertising cookies, no tracking pixels and no analytics that follow you across websites.',
        'Our hosting provider keeps standard server logs (IP address, time, address of the page requested, browser type) for security and fault finding.',
      ],
    },
    {
      h: '9. Why we use personal data',
      li: [
        'To provide the service you asked for: your account, synchronisation and backup of your records, the app in the browser. This is necessary to perform our agreement with you.',
        'To take payment and keep the accounts the law requires of us.',
        'To keep the service secure and to find and fix faults. This is our legitimate interest and yours.',
        'To send messages about the service. We do not send advertising e-mails unless you have asked for them.',
        'We do not sell personal data. We do not use guest data for advertising or profiling. We do not read an owner\'s records, except when the owner asks us for help and gives permission, or when the law requires it.',
      ],
    },
    {
      h: '10. Service providers and where data is kept',
      p: ['We use the following providers. Each one handles data only on our instructions and under an agreement that requires it to protect the data.'],
      li: [
        'Supabase: database, sign-in and file storage. Data is stored in Mumbai, India (Amazon Web Services region ap-south-1).',
        'Vercel: hosting of this website and its programming interface. Functions run in Mumbai, India; pages are delivered through a worldwide network.',
        'Stripe: subscription payments. Receives the billing details of the owner only, never guest data. Stripe processes data in the United States and the European Union among other places.',
        'Resend: delivery of the sign-in and service e-mails. Receives the e-mail address and the message. Based in the United States.',
        'Google: only if you choose to sign in with Google, and only to confirm who you are.',
        'A language-model provider: only for booking import where it is offered, and only for the text the owner forwards.',
      ],
    },
    {
      h: '11. Transfers to other countries',
      p: [
        'Because of the providers above, personal data may be handled outside the country you live in and outside the European Economic Area, including in India and the United States. For those transfers we rely on the standard contractual clauses of the European Commission in our agreements with the providers, or on an adequacy decision where one exists, so that the data stays protected to the standard of this policy. The data processing agreement describes this for Cloud records.',
      ],
    },
    {
      h: '12. How long we keep data, and how to delete it',
      li: [
        'Cloud records: for as long as the guesthouse has a Cloud account, plus up to 30 days in backups.',
        'The guesthouse website: public while it is online and Cloud is active, hidden while Cloud is not active; kept until the owner removes its texts and photos in the app, deletes the Cloud records or deletes the account (section 6).',
        'Export: the owner can download all Cloud records of a guesthouse as one file from the account page on this website at any time.',
        'Delete Cloud records: the owner can permanently delete all Cloud records of a guesthouse from the account page or in the app, once the Cloud payment for it has been stopped (while it runs, deleting is refused, so that the owner can still see and stop it). They are removed from the live systems at once, and so are our own daily backup files of the guesthouse; copies inside our hosting provider\'s own backups disappear within 30 days. We keep a note that the owner deleted them, without any guest data, so that they are never uploaded again by an app or browser on its own; they go online again only when the owner chooses to upload them again in the app. Records on your own devices stay there until you remove the app or clear the browser.',
        `Delete your account: write to ${site.supportEmail} from the e-mail address of the account. We delete the account, including the name, e-mail address and profile picture received from Google, within 30 days. The steps are also on ${SITE_URL}/en/legal/delete-account.`,
        'After a subscription ends, the records stay readable and exportable. We delete them after 12 months without a subscription, and tell the owner by e-mail beforehand.',
        'Passport details: deleted automatically after the owner\'s retention period.',
        'Billing records: for as long as tax and accounting law requires.',
        'Server logs: up to 30 days.',
      ],
    },
    {
      h: '13. Your rights',
      li: [
        'You can ask us what personal data we hold about you, and ask for a copy.',
        'You can ask us to correct or delete it, or to stop or limit using it. Owners correct their own records in the app.',
        'You can withdraw an agreement you gave, for example the connection with Google, at any time.',
        'Guests of a guesthouse: ask the guesthouse. We help the guesthouse to answer.',
        `To use these rights, write to ${site.supportEmail}. It costs nothing.`,
        'You may complain to a data protection authority: the Dutch Data Protection Authority (Autoriteit Persoonsgegevens), or the authority of the country where you live; in Sri Lanka that is the Data Protection Authority established under the Personal Data Protection Act, No. 9 of 2022.',
      ],
    },
    {
      h: '14. Security',
      li: [
        'The database on the phone is encrypted; its key is kept in the Android Keystore. The app can be locked with a PIN or fingerprint.',
        'The copy in a browser is protected by the lock of your device and your browser profile, not by a separate encryption. Use the browser version only on a device you trust, and sign out on a shared computer.',
        'Connections to our servers are encrypted in transit; Cloud data is encrypted at rest by the hosting provider.',
        'Each guesthouse\'s Cloud records are separated from every other guesthouse by access rules in the database, and only members of that guesthouse can read them.',
        'Money records are never edited or deleted in place; every change is logged with who and when.',
        'If a breach affects your personal data, we tell the affected account holders and the authority as the law requires.',
      ],
    },
    {
      h: '15. Children',
      p: [`${site.name} is a tool for running a business. It is not meant for children, and we do not knowingly open accounts for anyone under 18.`],
    },
    {
      h: '16. Changes to this policy',
      p: [
        'When this policy changes, the new version and its date appear on this page. If a change matters for how we use your personal data, we tell account holders by e-mail before it takes effect.',
      ],
    },
    {
      h: '17. Contact',
      p: [`${operator}. E-mail: ${site.supportEmail}. Website: ${SITE_URL}.`],
    },
  ],
};
