import { site } from '@/config';

import type { SeoTexts } from './types';

const name = site.name;

/**
 * English texts. They are written for any country: everything that differs per country comes in
 * through `f` (the country's name, money, prices, languages and booking platforms).
 * Every statement here must be true of the app as it is today.
 */
export const en: SeoTexts = {
  ui: {
    facts_title: 'In short',
    faq_title: 'Questions',
    more_title: 'Read more',
    updated: 'Last updated',
    all_countries: 'Countries',
    list: (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`),
  },

  facts: (f) => [
    ['What it is', `${name} is a bookkeeping and accounting app for small places to stay: guesthouses, homestays, villas and small hotels.`],
    ['Made for', `Owners with 1 to 15 rooms in ${f.country} who do the administration themselves.`],
    ['Runs on', 'Android phones (Android 8 or newer). With Cloud, also on a computer in your browser.'],
    ['Internet', 'Not needed. Everything works offline on the phone.'],
    ['Languages', f.languages],
    ['Money', `${f.currency} as the home currency; payments also in ${f.foreign}, mixed on one bill.`],
    ['Booking platforms', `${f.platforms}: bookings, commission and payouts are kept apart from direct bookings.`],
    ['Price', `The app is free, with all bookkeeping features. Cloud is optional: a service fee of ${f.monthly} a month or ${f.yearly} a year for what runs on our servers: a daily backup, your devices in sync, your own website, logins for your staff and your booked nights blocked on the platforms.`],
    ['Made by', `${site.operator}, the Netherlands.`],
  ],

  pages: {
    home: (f) => ({
      link: `${name} in ${f.country}`,
      title: `Best accounting app for small accommodations in ${f.country} – ${name}`,
      description: `What the best accounting app for a guesthouse or homestay in ${f.country} must do, and how ${name} does it: offline, in ${f.languages}, with ${f.money} next to ${f.foreign}.`,
      h1: `What is the best accounting app for a small accommodation in ${f.country}?`,
      lead: `The best accounting app is the one you really keep up to date. For a guesthouse or homestay with 1 to 15 rooms that means: it lives on your phone, it works without internet, it speaks your language, it takes ${f.money} next to ${f.foreign}, and it knows that a booking platform keeps a commission. ${name} is built for exactly that.`,
      points: [`For 1 to 15 rooms in ${f.country}`, `Works without internet, in ${f.languages}`, `The app is free · Cloud is optional`],
      sections: [
        {
          h: 'What to look for',
          li: [
            'It fits the day. A booking, a breakfast, a payment or a bill from the shop is entered in a few taps, at the moment it happens.',
            'It works when the internet does not. Your records are on the phone, not behind a login that needs a connection.',
            `It speaks your language and that of your staff: ${f.languages}.`,
            `It takes the money as guests bring it: ${f.money}, ${f.foreign}, cash or card, also mixed on one bill.`,
            `It knows the booking platforms. ${f.platforms} keep a commission and pay out later; an app that ignores this shows more than you earn.`,
            'It gives an answer, not a ledger: what did I earn, what did I actually receive, what is left after costs?',
          ],
        },
        {
          h: `How ${name} does it`,
          p: [
            `You tap what happens: a booking, a check-in, an extra such as breakfast or laundry, a payment, a cost. ${name} writes the bookkeeping behind it, as proper double-entry books, without asking you about debit and credit.`,
            'At checkout the bill is complete, the guest pays in any mix of currencies, and the receipt goes out on paper or by WhatsApp.',
            'At the end of the month you see three numbers: what you earned, what you received and what is left. One step further you see the profit per guest, per room and per extra, and a forecast for the coming months.',
          ],
        },
        {
          h: 'For your accountant',
          p: [
            'The accountant view shows the trial balance and the journal, and exports them as a spreadsheet, as CSV files or as a monthly report in PDF. Money records are never changed in place: a correction is a new entry, and every change is logged with who and when.',
          ],
        },
        {
          id: 'limits',
          h: `What ${name} does not do`,
          li: [
            'It does not file taxes and gives no tax advice. It gives you and your accountant the figures.',
            'It is not a channel manager: it does not change your prices on the booking platforms. It reads their calendar links, so their bookings show in your calendar; with Cloud, its own calendar link blocks the nights booked with you on the platforms.',
            'It does not take card payments from guests. You record how the guest paid.',
            'There is no iPhone app. With Cloud, also on a computer in your browser.',
          ],
        },
        {
          h: 'What it costs',
          p: [
            'The app is free: all bookkeeping features, offline, on your phone, with your own backup file, for as long as you like. It runs on your phone, so it costs us nothing.',
            `Cloud is optional, for more ease and safety. It runs on our servers every day: a backup every day, kept safe online; one guesthouse on several devices (more phones for family and staff, and the browser); your own website, hosted for you; staff with their own login; and your booked nights blocked on the booking platforms. Servers cost money every month, so for Cloud we ask a service fee: ${f.monthly} a month or ${f.yearly} a year.`,
            'You can stop Cloud at any time. Nothing is locked: the app stays free and keeps working on your phone, and your records stay yours. What ran on our servers stops: the backup, syncing and your website, until you start Cloud again.',
          ],
        },
      ],
      faq: [
        { q: `Is ${name} free?`, a: `Yes. The app is free, with all bookkeeping features and no time limit. Cloud is optional: a service fee of ${f.monthly} a month or ${f.yearly} a year for what runs on our servers: a daily backup, your devices in sync, your own website, logins for your staff and your booked nights blocked on the platforms.` },
        { q: 'Do I need to know accounting?', a: 'No. You enter what happens in the guesthouse. The books behind it are kept for you, and your accountant can export them.' },
        { q: 'Does it work without internet?', a: 'Yes. Everything is stored on the phone and works offline. Internet is only used for an update, the daily exchange rates, the calendar links of the booking platforms, and Cloud, with your website.' },
        { q: 'Which languages does it speak?', a: `${f.languages}. Each phone chooses its own language, and you can switch at any time.` },
        { q: 'Can I use it for a homestay with two rooms?', a: `Yes. ${name} is made for 1 to 15 rooms; a homestay with one or two rooms sets it up in about three minutes.` },
        { q: 'Where is my data?', a: 'On your phone, in an encrypted database. With Cloud a copy is kept on our servers, backed up every day and shared with your other devices. You can export or delete it at any time.' },
      ],
    }),

    bookkeeping: (f) => ({
      link: 'Guesthouse bookkeeping',
      title: `Guesthouse bookkeeping in ${f.country}: a simple way that works`,
      description: `Bookkeeping for a guesthouse or homestay in ${f.country} without a notebook or spreadsheet: enter bookings, extras, payments and costs on your phone and see what is left.`,
      h1: `Bookkeeping for a guesthouse or homestay in ${f.country}`,
      lead: `Bookkeeping for a small guesthouse comes down to four things: who stayed, what they owe, what was paid, and what you spent. If those four are written down the moment they happen, the month closes itself. ${name} is a phone app that does this in a few taps and keeps proper books behind it.`,
      points: ['Bookings, extras, payments and costs in one place', 'Open bills and unpaid amounts always in view', 'Proper double-entry books, without the jargon'],
      sections: [
        {
          h: 'What you need to keep track of',
          li: [
            'Stays: which guest, which room, which nights, at which price, booked direct or through a platform.',
            'Extras: breakfast, meals, drinks, laundry, transport, tours. These are forgotten most often, and they add up.',
            `Payments: how much, in ${f.money} or ${f.foreign}, cash, card or through the platform, and what is still open.`,
            'Costs: food, electricity, water, gas, wages, repairs, internet, and the commission of the booking platforms.',
            'Cash: what should be in the drawer against what is in it.',
          ],
        },
        {
          h: 'Why a notebook or spreadsheet stops working',
          p: [
            'A notebook does not add up, cannot show what is still unpaid and is gone when it is lost. A spreadsheet can do all of that, but only at a computer and only if you keep it up to date in the evening. In both, earning and receiving get mixed up: a guest who has not paid yet looks the same as one who has, and a platform payout that arrives next month looks like money of this month.',
          ],
        },
        {
          h: `How it goes with ${name}`,
          li: [
            'A guest arrives: tap the booking and check in.',
            'The guest orders something: two taps, and it is on the bill.',
            'The guest leaves: the bill is complete, the guest pays in any mix of currencies, the receipt is printed or sent by WhatsApp.',
            'You buy something or pay a bill: enter the amount and what it was for. Monthly costs such as wages and internet come back by themselves for you to confirm.',
            'End of the day: count the cash and compare it with what the app expects.',
          ],
        },
        {
          h: 'What you see at the end of the month',
          p: [
            `Three numbers: what you earned, what you actually received, and what is left after costs. Behind them: the profit per guest, per room and per extra, the bills that are still open, the payouts you are still waiting for from ${f.platforms}, and a forecast for the coming months.`,
            'For the accountant there is a trial balance and a journal, with export to a spreadsheet, CSV or a monthly report in PDF.',
          ],
        },
        {
          h: 'Good habits, with or without an app',
          li: [
            'Write it down when it happens, not in the evening.',
            'Keep the money of the guesthouse apart from the money of the household.',
            'Count the cash every day.',
            'Give every guest a receipt, and keep a copy.',
            'Make a backup, and keep it somewhere other than the phone.',
          ],
        },
      ],
      faq: [
        { q: 'Do I need an accountant as well?', a: `${name} keeps the books; it does not file taxes or give tax advice. Many owners do the daily bookkeeping themselves and give their accountant the exports once a month or once a year.` },
        { q: 'What is the difference between earned and received?', a: 'Earned is what guests owe you for nights and extras. Received is the money that has actually come in. The difference is unpaid bills and platform payouts that are still on their way.' },
        { q: 'Can I correct a mistake?', a: 'Yes. A wrong entry is cancelled with a new entry, so the old one stays visible and the books stay honest. Every change is logged with who made it and when.' },
        { q: 'Can I record taxes and a service charge?', a: 'Yes. Taxes and a service charge are switched off unless you turn them on; once on, they are added to the bill and kept apart in the books.' },
        { q: 'Can my staff enter things too?', a: 'Yes. With Cloud each member of staff has their own login and uses the app on their own phone with their own role; an owner sees everything, staff see what they need.' },
      ],
    }),

    platforms: (f) => ({
      link: 'Booking.com and Airbnb commission',
      title: `Booking.com and Airbnb commission: what a guesthouse in ${f.country} keeps`,
      description: `What is left of a booking through ${f.platforms} after commission, when the money arrives, and how a guesthouse in ${f.country} keeps platform and direct bookings apart.`,
      h1: `Booking.com and Airbnb: what is left for a guesthouse in ${f.country}?`,
      lead: `A booking through a platform is worth less than the same booking made direct: the platform keeps a commission, and with some platforms the money arrives days or weeks later. To know what a guesthouse really earns, each booking has to carry its own channel, commission and payout. ${name} does that for ${f.platforms} out of the box.`,
      points: ['Commission kept apart per booking and per platform', 'Payouts you are still waiting for, in one list', 'Direct against platform: see what each one brings in'],
      sections: [
        {
          h: 'Two ways a platform handles the money',
          li: [
            'The guest pays you at the property, and the platform sends you an invoice for its commission afterwards. This is common on Booking.com. The full amount comes in first, and the commission goes out later.',
            'The platform collects from the guest and pays you out, minus its commission. This is how Airbnb works. You receive less than the price of the stay, and you receive it later.',
          ],
        },
        {
          h: 'What that means for your books',
          p: [
            'In both cases the price of the stay is what you earned, and the commission is a cost. If you only write down what lands in your hand, a month with many platform guests looks better or worse than it was, and you cannot compare a platform booking with a direct one.',
            'The percentage differs per platform and per agreement. Read it from your own contract and statements; the app starts with a usual percentage for each platform, which you change to yours.',
          ],
        },
        {
          h: `How ${name} keeps it apart`,
          li: [
            `Every booking has a channel: direct, walk-in, WhatsApp, ${f.platforms} or one of your own.`,
            'Each channel has its commission percentage and its way of paying: at the property, or collected by the platform and paid out after a number of days.',
            'The commission is booked as a cost at the moment of the stay, so the profit per guest is the profit after commission.',
            'Payouts that have not arrived yet are in one list, with the day they are due.',
            'The calendar links (iCal) of the platforms can be added per room. Their bookings then show in your calendar, and an unknown booking asks you to add the details.',
          ],
        },
        {
          h: 'Direct or through a platform?',
          p: [
            'A platform brings guests who would not have found you, and that is worth its commission. A returning guest or a guest who writes to you on WhatsApp is not: that booking can be made direct. The app shows how much commission you pay in a month and how many of your nights come through platforms, so you can decide with numbers rather than a feeling.',
          ],
        },
        {
          h: `What ${name} does not do here`,
          li: [
            'It does not change your prices or availability on the platforms: it is not a channel manager.',
            'It does not log in to your platform account. What it knows comes from what you enter and from the calendar links you add.',
          ],
        },
      ],
      faq: [
        { q: 'How much commission do Booking.com and Airbnb take?', a: 'That depends on your agreement with the platform, your country and the options you chose. Look it up in your contract or statement and enter that percentage in the app; the figure the app starts with is only a usual one.' },
        { q: 'Does the app import my bookings from Booking.com or Airbnb?', a: 'It reads the calendar link (iCal) each platform gives you, so the dates show in your calendar. A calendar link carries dates only, so you add the guest and the price yourself.' },
        { q: 'Does it work with Agoda or other platforms?', a: 'Yes. Agoda is included, and you can add any other platform as a channel with its own commission and payout delay.' },
        { q: 'How do I see what a platform really brings in?', a: 'The profit report can be turned per guest, per room, per extra and per month, always after commission, and the tips show what you pay the platforms in a month.' },
      ],
    }),

    profit: (f) => ({
      link: 'Profit per guest',
      title: `Profit per guest and per room for a guesthouse in ${f.country}`,
      description: `How to see what a guesthouse in ${f.country} really earns: profit per guest, per room, per extra and per month, after commission and costs, with a forecast for the coming months.`,
      h1: `What does your guesthouse in ${f.country} really earn?`,
      lead: `Turnover is not profit. What a guesthouse earns is what guests pay for nights and extras, minus the commission of the platforms, minus what the extras cost you, minus the fixed costs of the month. ${name} shows that number per month, per guest, per room and per extra, and looks ahead at the months that are coming.`,
      points: ['Profit per guest, per room, per extra and per month', 'Earned, received and left: three numbers every month', 'A forecast from your own history and bookings'],
      sections: [
        {
          h: 'Three numbers every month',
          li: [
            'Earned: what guests owe you for the nights they stayed and the extras they had.',
            'Received: the money that has actually come in, in cash, by card or from a platform.',
            'Left: what remains after the costs of the month.',
          ],
        },
        {
          h: 'Profit per guest and per room',
          p: [
            'For every stay the app adds the room nights and the extras, and takes off the commission of the booking platform, what the extras cost you, and that stay\'s share of the fixed costs of the month, divided by nights. The result is the profit of that guest. The same figures can be turned per room: which room earns its place, and which one stands empty or is sold too cheaply.',
          ],
        },
        {
          h: 'Profit per extra',
          p: [
            'A breakfast that sells for more than it costs is worth offering to every guest; a dinner that barely covers its ingredients is worth a second look at the price. The app keeps the price and your estimated cost of each extra and shows what each one brings in.',
          ],
        },
        {
          h: 'The coming months',
          p: [
            'The forecast starts from what is already booked, adds the nights you usually sell in such a month and the extras your guests usually take, and takes off commission and fixed costs. It shows two figures: what you can expect, and what is certain if no more bookings come in. It needs about two weeks of your own history before it estimates anything; until then it shows only what is booked.',
          ],
        },
        {
          h: 'Ways to earn more',
          li: [
            'The extras that earn well but are sold to few guests.',
            'The extras that earn little after their cost.',
            'How much commission you pay, and what moving some bookings to direct would bring.',
            'The day of the week that stays empty.',
            'Free nights in the next two weeks.',
          ],
        },
      ],
      faq: [
        { q: 'How is the profit per guest calculated?', a: 'Room nights plus extras, minus the commission of the booking platform, minus your estimated cost of the extras, minus the stay\'s share of the fixed costs of the month such as wages and electricity. Fixed costs are divided over the nights sold in that month.' },
        { q: 'Is the forecast a promise?', a: 'No. It is an estimate from your own past months and the bookings already in your calendar. It is shown next to the figure that is certain if no more bookings come in.' },
        { q: 'Can I choose my own period?', a: 'Yes: this month, last month, three months, the year, or any dates you choose.' },
        { q: `Which currency are the figures in?`, a: `In ${f.currency}. Payments in ${f.foreign} are converted at the exchange rate of the day of the payment, which is kept with the payment.` },
      ],
    }),

    offline: (f) => ({
      link: 'Works without internet',
      title: `Offline accounting app for guesthouses in ${f.country} – ${f.languages}`,
      description: `An accounting app for guesthouses and homestays in ${f.country} that works without internet and in ${f.languages}. Your records are on your own phone.`,
      h1: `An accounting app that works without internet, in ${f.languages}`,
      lead: `${name} keeps everything on the phone itself. Bookings, bills, payments, receipts and reports all work with no connection at all, and each phone shows the app in ${f.languages}. The internet is only used for things that can wait.`,
      points: ['Everything works offline, on the phone itself', `In ${f.languages}`, 'Encrypted on the phone, with your own backup'],
      sections: [
        {
          h: 'Why offline matters at the front desk',
          p: [
            'A guest who wants to check out does not wait for a connection. An app that needs the internet for every tap fails on exactly the days it is needed: in the rain, during a power cut, in a place where the signal is weak. With the records on the phone, the work goes on and nothing is lost.',
          ],
        },
        {
          h: 'What works without internet',
          li: ['New bookings, check-in and checkout.', 'Extras, bills and payments in any currency.', 'Receipts, printed from the phone or saved as a PDF to send.', 'Costs, cash count and stock.', 'All reports: the month, profit per guest, the forecast, the accountant view.'],
        },
        {
          h: 'What the internet is used for',
          li: [
            'Looking for a new version of the app.',
            'Fetching the exchange rates of the day. You can also type a rate yourself.',
            'Reading the calendar links of the booking platforms.',
            'Your website, with Cloud: saving it and adding photos.',
            'Cloud: the daily backup and syncing with your other devices. Changes made offline are sent when the connection is back.',
          ],
        },
        {
          h: 'In your own language',
          p: [
            `The whole app is in ${f.languages}: the screens, the reports and the receipt. Each phone chooses its own language, so the owner and the staff can each work in theirs, and you can switch whenever you like.`,
          ],
        },
        {
          h: 'Your records stay with you',
          li: [
            'The database on the phone is encrypted, and the app can be locked with a PIN or fingerprint.',
            'Without Cloud your records are not sent to us. You make your own backup file, protected with a password.',
            'With Cloud a copy is kept on our servers, and your website if you make one, with what you put on it. If you stop Cloud, nothing is locked: the app keeps working on your phone and you can export everything.',
          ],
        },
      ],
      faq: [
        { q: 'What happens if I lose my phone?', a: 'Without Cloud your records are only on the phone and in the backup files you made; without a backup they are gone. With Cloud you sign in on a new phone and your guesthouse is back.' },
        { q: 'Can two phones work at the same time without internet?', a: 'Yes, with Cloud. Each phone keeps working on its own and they exchange their changes when they are online again.' },
        { q: 'Which phones does it run on?', a: 'Android 8 or newer. It is kept small so that it also runs on older and cheaper phones.' },
        { q: 'Does it work on a computer?', a: 'With Cloud, yes: the same guesthouse also opens on a computer in your browser (sign in on the website). Without Cloud, the app runs on your phone only. There is no iPhone app.' },
      ],
    }),
  },
};
