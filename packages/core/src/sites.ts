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
