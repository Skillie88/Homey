import { describe, expect, it } from 'vitest';

import { guesthouseSlug, slugify } from '../src';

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
