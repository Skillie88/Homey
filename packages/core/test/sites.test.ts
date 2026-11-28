import { describe, expect, it } from 'vitest';

import { guesthouseSlug, slugCandidates, slugify, stripJpegMetadata, whatsappNumber } from '../src';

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
    expect(guesthouseSlug('නිවස', 'Galle', taken())).toBe('galle');
    expect(guesthouseSlug('நிலா', null, taken())).toBe('guesthouse');
  });
});

describe('my website', () => {
  it('offers the server addresses in the order guesthouseSlug would pick them', () => {
    expect(slugCandidates('Palm Rest', 'Ella', 4)).toEqual(['palm-rest', 'palm-rest-ella', 'palm-rest-ella-2', 'palm-rest-ella-3']);
    expect(slugCandidates('Home', null, 3)).toEqual(['home', 'home-2', 'home-3']);
  });

  it('writes a WhatsApp number the way wa.me wants it', () => {
    expect(whatsappNumber('077 123 4567')).toBe('94771234567');
    expect(whatsappNumber('+94 77-123-4567')).toBe('94771234567');
    expect(whatsappNumber('0044 20 7946 0000')).toBe('442079460000');
    expect(whatsappNumber('94771234567')).toBe('94771234567');
    expect(whatsappNumber('  ')).toBe('');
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
