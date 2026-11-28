/**
 * The address of a guesthouse's own page: its name, or name plus place when that name is taken.
 *   "Palm Rest"                         → palm-rest
 *   "Palm Rest" in Ella, name taken     → palm-rest-ella
 *   that one taken as well              → palm-rest-ella-2
 */

/** Addresses that belong to the site itself and can never be a guesthouse. */
export const RESERVED_SLUGS = ['www', 'app', 'api', 'admin', 'demo', 'demo-app', 'stay', 'login', 'account', 'dashboard', 'legal', 'help', 'support', 'mail', 'homesty', 'en', 'si', 'ta'];

/** Lower-case latin letters, digits and single hyphens; accents are dropped, other scripts leave nothing. */
export function slugify(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}

export function guesthouseSlug(name: string, place: string | null | undefined, isTaken: (slug: string) => boolean): string {
  const free = (slug: string) => slug.length >= 3 && !RESERVED_SLUGS.includes(slug) && !isTaken(slug);
  // A name in Sinhala or Tamil script has no latin form of its own: the place then carries the address.
  const base = slugify(name) || slugify(place ?? '') || 'guesthouse';
  if (free(base)) return base;
  const where = slugify(place ?? '');
  const withPlace = where && !base.endsWith(where) ? `${base}-${where}`.slice(0, 48).replace(/-+$/g, '') : base;
  if (free(withPlace)) return withPlace;
  for (let n = 2; ; n++) if (free(`${withPlace}-${n}`)) return `${withPlace}-${n}`;
}

/**
 * The addresses to offer the server on the first publish, best first: name, name + place, then
 * with a number. The server takes the first one that is free and not reserved (save_my_site).
 */
export function slugCandidates(name: string, place: string | null | undefined, count = 12): string[] {
  const out: string[] = [];
  while (out.length < count) out.push(guesthouseSlug(name, place, (slug) => out.includes(slug)));
  return out;
}

/** The three designs of a guesthouse's own website. */
export const SITE_DESIGNS = ['coast', 'garden', 'evening'] as const;
export type SiteDesign = (typeof SITE_DESIGNS)[number];

/**
 * A WhatsApp number as wa.me wants it: country code and number, digits only. A local number
 * (starting with 0) gets the country code of Sri Lanka unless another is given.
 *   "077 123 4567" → "94771234567"   "+94 77 123 4567" → "94771234567"   "0044 20 7946 0000" → "442079460000"
 */
export function whatsappNumber(input: string, countryCode = '94'): string {
  const digits = input.replace(/[^0-9+]/g, '');
  if (!digits) return '';
  if (digits.startsWith('+')) return digits.slice(1).replace(/\D/g, '');
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.startsWith('0')) return countryCode + digits.slice(1);
  return digits;
}

/**
 * A JPEG without its metadata: drops the Exif and XMP blocks (APP1, which can hold the place a
 * photo was taken), IPTC (APP13) and comments. Pixels, colour profile and JFIF header stay.
 * Anything that is not a well-formed JPEG comes back unchanged.
 */
export function stripJpegMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
  const keep: Array<[number, number]> = [[0, 2]];
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) return bytes;
    const marker = bytes[i + 1];
    // Start of scan: the image data follows, to the end of the file.
    if (marker === 0xda) {
      keep.push([i, bytes.length]);
      break;
    }
    const length = (bytes[i + 2] << 8) | bytes[i + 3];
    if (length < 2 || i + 2 + length > bytes.length) return bytes;
    const drop = marker === 0xe1 || marker === 0xed || marker === 0xfe;
    if (!drop) keep.push([i, i + 2 + length]);
    i += 2 + length;
  }
  if (keep.length < 2 || keep[keep.length - 1][1] !== bytes.length) return bytes;
  const out = new Uint8Array(keep.reduce((n, [a, b]) => n + b - a, 0));
  let at = 0;
  for (const [a, b] of keep) {
    out.set(bytes.subarray(a, b), at);
    at += b - a;
  }
  return out;
}
