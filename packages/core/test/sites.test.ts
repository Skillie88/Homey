import { randomBytes } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { MAP_LINK_MAX, RESERVED_SLUGS, guesthouseSlug, mapLink, phoneDigits, phoneDisplay, romanize, slugCandidates, slugify, stripJpegMetadata, unusedSitePhotos, whatsappNumber } from '../src';

describe('address of a guesthouse page', () => {
  const taken = (...slugs: string[]) => (slug: string) => slugs.includes(slug);

  it('is the name, in plain letters', () => {
    expect(slugify('  Palm Rest  ')).toBe('palm-rest');
    expect(slugify("Nimal's Café & Rooms")).toBe('nimal-s-cafe-and-rooms');
    expect(guesthouseSlug('Palm Rest', 'Ella', taken())).toBe('palm-rest');
  });

  it('adds the place when the name is taken, then a number', () => {
    expect(guesthouseSlug('Palm Rest', 'Ella', taken('palm-rest'))).toBe('palm-rest-ella');
    expect(guesthouseSlug('Palm Rest', 'Ella', taken('palm-rest', 'palm-rest-ella'))).toBe('palm-rest-ella-2');
    expect(guesthouseSlug('Palm Rest', null, taken('palm-rest'))).toBe('palm-rest-2');
    // The place is not added twice.
    expect(guesthouseSlug('Sunny Ella', 'Ella', taken('sunny-ella'))).toBe('sunny-ella-2');
  });

  it('never hands out an address of the site itself, and copes with other scripts', () => {
    expect(guesthouseSlug('Demo', 'Kandy', taken())).toBe('demo-kandy');
    expect(guesthouseSlug('API', null, taken())).toBe('api-2');
    // Sinhala and Tamil names get their own address in latin letters.
    expect(guesthouseSlug('නිවස', 'Galle', taken())).toBe('nivasa');
    expect(guesthouseSlug('නිවස', 'Galle', taken('nivasa'))).toBe('nivasa-galle');
    expect(guesthouseSlug('நிலா', null, taken())).toBe('nila');
    expect(guesthouseSlug('🌴🌴', 'ඇල්ල', taken())).toBe('ella');
    expect(guesthouseSlug('🌴🌴', null, taken())).toBe('guesthouse');
  });
});

describe('my website', () => {
  it('writes Sinhala and Tamil in latin letters for the address', () => {
    expect(['සන්සෙට් ගෙස්ට් හවුස්', 'ශ්‍රී ලංකා නිවාසය', 'නුවරඑළිය', 'මල් ගෙදර', 'யாழ்ப்பாணம்', 'கடற்கரை விடுதி', 'Sunset නිවස'].map((n) => slugify(romanize(n)))).toEqual([
      'sanset-gest-havus',
      'shri-lanka-nivasaya',
      'nuvaraeliya',
      'mal-gedara',
      'yazhppanam',
      'katarkarai-vituthi',
      'sunset-nivasa',
    ]);
  });

  it('always has a free address, however many guesthouses share a name', () => {
    // As the server does it (save_my_site): the first candidate that is valid, not reserved and not taken.
    const valid = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/;
    const taken = new Set<string>();
    const random = (n: number) => new Uint8Array(randomBytes(n));
    for (const name of ['ගෙස්ට් හවුස්', '🌴', 'நிலா']) {
      for (let i = 0; i < 40; i++) {
        const candidates = slugCandidates(name, null, { random });
        expect(candidates.length).toBeLessThanOrEqual(20);
        const pick = candidates.find((c) => valid.test(c) && !/--/.test(c) && !RESERVED_SLUGS.includes(c) && !taken.has(c));
        expect(pick, `${name} #${i + 1}`).toBeTruthy();
        taken.add(pick!);
      }
    }
    expect(taken.size).toBe(120);
  });

  it('offers the server addresses in the order guesthouseSlug would pick them', () => {
    expect(slugCandidates('Palm Rest', 'Ella', { count: 4 })).toEqual(['palm-rest', 'palm-rest-ella', 'palm-rest-ella-2', 'palm-rest-ella-3']);
    expect(slugCandidates('Home', null, { count: 3 })).toEqual(['home', 'home-2', 'home-3']);
  });

  it('writes a WhatsApp number the way wa.me wants it', () => {
    expect(whatsappNumber('077 123 4567')).toBe('94771234567');
    expect(whatsappNumber('+94 77-123-4567')).toBe('94771234567');
    expect(whatsappNumber('0044 20 7946 0000')).toBe('442079460000');
    expect(whatsappNumber('94771234567')).toBe('94771234567');
    // Typed without 0 and without +94: still Sri Lanka, not country code 77.
    expect(whatsappNumber('77 123 4567')).toBe('94771234567');
    expect(whatsappNumber('  ')).toBe('');
  });

  it('reads a Sri Lankan number however it is typed, keeps other countries, refuses what is no number', () => {
    for (const typed of ['77 123 4567', '771234567', '077 123 4567', '077-123-4567', '+94 77 123 4567', '+94771234567', '+94 (0)77 123 4567', '+94 077 123 4567', '0094 77 123 4567', '0094771234567', '94771234567', ' 077.123.4567 ']) {
      expect(phoneDigits(typed), typed).toBe('94771234567');
    }
    expect(phoneDigits('011 234 5678')).toBe('94112345678');
    expect(phoneDisplay('94771234567')).toBe('+94 77 123 4567');
    expect(phoneDisplay('94112345678')).toBe('+94 11 234 5678');
    // Another country, written with its code.
    expect(phoneDigits('+44 20 7946 0000')).toBe('442079460000');
    expect(phoneDigits('0049 151 1234567')).toBe('491511234567');
    expect(phoneDisplay('442079460000')).toBe('+442079460000');
    // Not a number guests can dial.
    for (const bad of ['+94 77 12', '77 12', 'call me', '0771234567890', '7712345678', '447911123456', '+0 77 123', '77+123', '+94 1234567890123', '++94771234567']) {
      expect(phoneDigits(bad), bad).toBeNull();
    }
    expect(phoneDigits('')).toBe('');
  });

  it('keeps a long Google Maps link whole, only without the part that tracks the sharing', () => {
    // The tester's link: 491 characters, a normal place link plus what Google adds when sharing.
    const place = 'https://www.google.com/maps/place/Ella+Rock+View/@6.8667,81.0466,17z/data=!3m1!4b1!4m9!3m8!1s0x3ae465955555555:0x1234567890abcdef!5m2!4m1!1i2!8m2!3d6.8667!4d81.0466!16s%2Fg%2F11abcdefgh';
    const shared = `${place}?entry=ttu&g_ep=EgoyMDI2MTEyNi4wIKXMDSoASAFQAw%3D%3D&hl=en-GB&gl=lk&utm_source=share&utm_medium=web&extra=${'x'.repeat(200)}`;
    expect(shared.length).toBe(491);
    expect(mapLink(shared)).toEqual({ ok: true, link: place });
    expect(mapLink('https://maps.app.goo.gl/AbCdEf123')).toEqual({ ok: true, link: 'https://maps.app.goo.gl/AbCdEf123' });
    expect(mapLink('https://www.google.lk/maps?q=Ella+Rock+View&entry=ttu&utm_source=x')).toEqual({ ok: true, link: 'https://www.google.lk/maps?q=Ella+Rock+View' });
    expect(mapLink('maps.google.com/?cid=1234567890#x')).toEqual({ ok: true, link: 'https://maps.google.com/?cid=1234567890' });
    expect(mapLink('')).toEqual({ ok: true, link: '' });

    // A place name in Sinhala makes a long address: the data part goes, name and position stay.
    const name = encodeURIComponent('ඇල්ල රොක් වීව් අමුත්තන්ගේ නිවස');
    const sinhala = `https://www.google.com/maps/place/${name}/@6.8667,81.0466,17z/data=!4m9!3m8!1s0x3ae465955555555:0x1234567890abcdef!${'8m2!3d6.8667!4d81.0466!'.repeat(6)}16s%2Fg%2F11abcdefgh?entry=ttu`;
    const short = mapLink(sinhala);
    expect(short).toEqual({ ok: true, link: `https://www.google.com/maps/place/${name}/@6.8667,81.0466,17z` });

    // Never cut off: too long even so, or not Google Maps at all.
    expect(mapLink(`https://www.google.com/maps/place/${'x'.repeat(MAP_LINK_MAX)}`)).toEqual({ ok: false, reason: 'too_long' });
    expect(mapLink('https://www.openstreetmap.org/#map=15/6.87/81.05')).toEqual({ ok: false, reason: 'not_google' });
    expect(mapLink('https://g.co/kgs/AbCdEf1')).toEqual({ ok: false, reason: 'not_google' });
    expect(mapLink('https://www.google.com.evil.example/maps')).toEqual({ ok: false, reason: 'not_google' });
    expect(mapLink('javascript:alert(1)')).toEqual({ ok: false, reason: 'not_google' });
  });

  it('finds the photo files nothing uses, and leaves one that is being added right now', () => {
    const p = (name: string, createdAt: string | null) => ({ path: `prop/${name}.jpg`, createdAt });
    const files = [p('on-page', '2026-11-01T00:00:00Z'), p('in-draft', '2026-11-01T00:00:00Z'), p('left-behind', '2026-11-29T09:00:00Z'), p('just-added', '2026-11-30T09:50:00Z'), p('unknown-age', null)];
    const inUse = ['prop/on-page.jpg', 'prop/in-draft.jpg'];
    expect(unusedSitePhotos(files, inUse, '2026-11-30T10:00:00Z', 3_600_000)).toEqual(['prop/left-behind.jpg']);
    // At the limit the screen asks for every unused file, whatever its age.
    expect(unusedSitePhotos(files, inUse, '2026-11-30T10:00:00Z', 0)).toEqual(['prop/left-behind.jpg', 'prop/just-added.jpg', 'prop/unknown-age.jpg']);
  });

  it('removes where a photo was taken, and keeps the picture', () => {
    const seg = (marker: number, body: number[]) => [0xff, marker, 0, body.length + 2, ...body];
    const jfif = seg(0xe0, [0x4a, 0x46, 0x49, 0x46, 0]);
    const exif = seg(0xe1, [0x45, 0x78, 0x69, 0x66, 0, 0, 1, 2, 3]);
    const comment = seg(0xfe, [0x68, 0x69]);
    const scan = [0xff, 0xda, 0, 2, 9, 9, 0xff, 0xe1, 9, 0xff, 0xd9];
    const photo = new Uint8Array([0xff, 0xd8, ...jfif, ...exif, ...comment, ...scan]);
    expect([...stripJpegMetadata(photo)]).toEqual([0xff, 0xd8, ...jfif, ...scan]);
    // Not a JPEG, or cut off: unchanged.
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    expect(stripJpegMetadata(png)).toBe(png);
    expect(stripJpegMetadata(photo.subarray(0, 12))).toEqual(photo.subarray(0, 12));
  });
});
