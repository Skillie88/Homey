import { site } from '@/config';

import { siLocal } from './sri-lanka.si';
import { taLocal } from './sri-lanka.ta';
import type { Market } from './types';

export const sriLanka: Market = {
  slug: 'sri-lanka',
  code: 'LK',
  languages: ['en', 'si', 'ta'],
  currency: 'LKR',
  prices: { cloudMonthly: site.prices.cloudMonthly, cloudYearly: site.prices.cloudYearly },
  numberLocale: 'en-LK',
  platforms: ['Booking.com', 'Airbnb', 'Agoda'],
  words: {
    en: {
      country: 'Sri Lanka',
      money: 'rupees',
      foreign: 'dollars and euros',
      languages: 'English, Sinhala and Tamil',
      local: {
        title: 'Made for how guesthouses work in Sri Lanka',
        paragraphs: [
          'Guests pay in cash, by card or through a platform, and often part in rupees and part in dollars or euros. Homesty takes every mix on one bill and keeps the exchange rate of that day with the payment.',
          'The owner, the family and the staff do not always share one language. Each phone shows the app in English, Sinhala or Tamil, and the receipt for the guest is printed or sent in the language you choose.',
          'When the power or the connection drops, the work at the front desk goes on: everything is stored on the phone and nothing waits for the internet.',
        ],
      },
    },
    si: {
      country: 'ශ්‍රී ලංකාව',
      money: 'රුපියල්',
      foreign: 'ඩොලර් සහ යූරෝ',
      languages: 'ඉංග්‍රීසි, සිංහල සහ දෙමළ',
      local: siLocal,
    },
    ta: {
      country: 'இலங்கை',
      money: 'ரூபாய்',
      foreign: 'டாலர் மற்றும் யூரோ',
      languages: 'ஆங்கிலம், சிங்களம் மற்றும் தமிழ்',
      local: taLocal,
    },
  },
};
