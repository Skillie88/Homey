/**
 * The address of a guesthouse's own page: its name, or name plus place when that name is taken.
 *   "Palm Rest"                         → palm-rest
 *   "Palm Rest" in Ella, name taken     → palm-rest-ella
 *   that one taken as well              → palm-rest-ella-2
 */

/** Addresses that belong to the site itself and can never be a guesthouse. */
export const RESERVED_SLUGS = ['www', 'app', 'api', 'admin', 'demo', 'demo-app', 'stay', 'login', 'account', 'dashboard', 'legal', 'help', 'support', 'mail', 'homesty', 'en', 'si', 'ta'];

/** Lower-case latin letters, digits and single hyphens; accents are dropped, other scripts leave nothing (see `romanize`). */
export function slugify(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}

/**
 * Sinhala and Tamil letters in latin letters, the way people write them in a web address or a text
 * message ("නිවස" → "nivasa", "ඇල්ල" → "ella", "நிலா" → "nila"): one table per script, a consonant
 * carries its "a" unless a vowel sign or the virama follows. Long vowels are written short, as is
 * usual in addresses. Other characters are left as they are. Only for addresses: not a scholarly
 * transliteration, and never shown as the guesthouse's name.
 */
const SINHALA: Record<string, string> = {
  අ: 'a', ආ: 'a', ඇ: 'e', ඈ: 'e', ඉ: 'i', ඊ: 'i', උ: 'u', ඌ: 'u', ඍ: 'ru', ඎ: 'ru', ඏ: 'lu', ඐ: 'lu', එ: 'e', ඒ: 'e', ඓ: 'ai', ඔ: 'o', ඕ: 'o', ඖ: 'au',
  'ං': 'n', 'ඃ': 'h',
};
const SINHALA_CONSONANTS: Record<string, string> = {
  ක: 'k', ඛ: 'kh', ග: 'g', ඝ: 'gh', ඞ: 'ng', ඟ: 'ng', ච: 'ch', ඡ: 'chh', ජ: 'j', ඣ: 'jh', ඤ: 'ny', ඥ: 'gn', ඦ: 'nj',
  ට: 't', ඨ: 'th', ඩ: 'd', ඪ: 'dh', ණ: 'n', ඬ: 'nd', ත: 'th', ථ: 'th', ද: 'd', ධ: 'dh', න: 'n', ඳ: 'nd',
  ප: 'p', ඵ: 'ph', බ: 'b', භ: 'bh', ම: 'm', ඹ: 'mb', ය: 'y', ර: 'r', ල: 'l', ව: 'v', ශ: 'sh', ෂ: 'sh', ස: 's', හ: 'h', ළ: 'l', ෆ: 'f',
};
const SINHALA_SIGNS: Record<string, string> = {
  'ා': 'a', 'ැ': 'e', 'ෑ': 'e', 'ි': 'i', 'ී': 'i', 'ු': 'u', 'ූ': 'u', 'ෘ': 'ru', 'ෲ': 'ru', 'ෟ': 'lu', 'ෳ': 'lu',
  'ෙ': 'e', 'ේ': 'e', 'ෛ': 'ai', 'ො': 'o', 'ෝ': 'o', 'ෞ': 'au', '්': '',
};
const TAMIL: Record<string, string> = { அ: 'a', ஆ: 'a', இ: 'i', ஈ: 'i', உ: 'u', ஊ: 'u', எ: 'e', ஏ: 'e', ஐ: 'ai', ஒ: 'o', ஓ: 'o', ஔ: 'au', 'ஃ': 'h' };
const TAMIL_CONSONANTS: Record<string, string> = {
  க: 'k', ங: 'ng', ச: 's', ஞ: 'ny', ட: 't', ண: 'n', த: 'th', ந: 'n', ப: 'p', ம: 'm', ய: 'y', ர: 'r', ல: 'l', வ: 'v', ழ: 'zh', ள: 'l', ற: 'r', ன: 'n',
  ஜ: 'j', ஷ: 'sh', ஸ: 's', ஹ: 'h', ஶ: 'sh',
};
const TAMIL_SIGNS: Record<string, string> = { 'ா': 'a', 'ி': 'i', 'ீ': 'i', 'ு': 'u', 'ூ': 'u', 'ெ': 'e', 'ே': 'e', 'ை': 'ai', 'ொ': 'o', 'ோ': 'o', 'ௌ': 'au', 'ௗ': '', '்': '' };

export function romanize(text: string): string {
  let out = '';
  let pending: string | null = null;
  const flush = () => {
    if (pending !== null) out += `${pending}a`;
    pending = null;
  };
  for (const ch of text) {
    const consonant = SINHALA_CONSONANTS[ch] ?? TAMIL_CONSONANTS[ch];
    const sign = SINHALA_SIGNS[ch] ?? TAMIL_SIGNS[ch];
    if (consonant !== undefined) {
      flush();
      pending = consonant;
    } else if (sign !== undefined) {
      if (pending !== null) out += pending + sign;
      pending = null;
    } else if (ch === '\u200d' || ch === '\u200c') {
      // Joiners only change how letters are drawn.
    } else {
      flush();
      out += SINHALA[ch] ?? TAMIL[ch] ?? ch;
    }
  }
  flush();
  return out;
}

const slug = (text: string | null | undefined) => slugify(romanize(text ?? ''));

export function guesthouseSlug(name: string, place: string | null | undefined, isTaken: (slug: string) => boolean): string {
  const free = (candidate: string) => candidate.length >= 3 && !RESERVED_SLUGS.includes(candidate) && !isTaken(candidate);
  // Sinhala and Tamil are written in latin letters first (`romanize`); a name with no letters at all leaves the place.
  const base = slug(name) || slug(place) || 'guesthouse';
  if (free(base)) return base;
  const where = slug(place);
  const withPlace = where && !base.endsWith(where) ? `${base}-${where}`.slice(0, 48).replace(/-+$/g, '') : base;
  if (free(withPlace)) return withPlace;
  for (let n = 2; ; n++) if (free(`${withPlace}-${n}`)) return `${withPlace}-${n}`;
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyz0123456789';

/**
 * The addresses to offer the server on the first publish, best first: name, name + place, then
 * with a number, and last a few with a random ending, so there is always a free one however many
 * guesthouses share the name (the server takes at most 20 and picks the first free one that is not
 * reserved, save_my_site). `random(n)` gives n random bytes; without it no random endings.
 */
export function slugCandidates(name: string, place: string | null | undefined, opts: { count?: number; random?: (n: number) => Uint8Array } = {}): string[] {
  const out: string[] = [];
  while (out.length < (opts.count ?? 12)) out.push(guesthouseSlug(name, place, (candidate) => out.includes(candidate)));
  if (opts.random) {
    const base = out[0].slice(0, 40).replace(/-+$/g, '');
    for (let i = 0; i < 4; i++) out.push(`${base}-${Array.from(opts.random(5), (b) => LETTERS[b % LETTERS.length]).join('')}`);
  }
  return out;
}

/** The three designs of a guesthouse's own website. */
export const SITE_DESIGNS = ['coast', 'garden', 'evening'] as const;
export type SiteDesign = (typeof SITE_DESIGNS)[number];

/** How phone numbers are written in a country: its calling code, the trunk prefix of local numbers and their length without it. */
export interface DialPlan {
  code: string;
  trunk: string;
  /** Digits of a national number without the trunk prefix (Sri Lanka: 77 123 4567 = 9). */
  digits: number;
  /** How the national number is grouped for reading (Sri Lanka: 77 123 4567). */
  groups: number[];
}

export const DIAL_PLANS: Record<string, DialPlan> = {
  LK: { code: '94', trunk: '0', digits: 9, groups: [2, 3, 4] },
};

/**
 * The country of the guesthouses: Sri Lanka, the only country the app is for today. The one place
 * to change once a property has a country of its own (then pass that country instead).
 */
export const HOME_COUNTRY = 'LK';

/**
 * A phone number as the owner types it, in international form, digits only (what wa.me and tel:
 * want): "077 123 4567", "77 123 4567", "+94 77 123 4567", "+94 (0)77 123 4567", "0094 77-123-4567"
 * and "94771234567" all give "94771234567". A number with another country code ("+44 20 7946 0000",
 * "0044 …") is kept as it is. '' for an empty field; null for what cannot be a phone number
 * (letters, too short or too long, a local number of the wrong length, or one without a country
 * code that is not a local number).
 */
export function phoneDigits(input: string, country = HOME_COUNTRY): string | null {
  const plan = DIAL_PLANS[country] ?? DIAL_PLANS[HOME_COUNTRY];
  const typed = input.trim();
  if (!typed) return '';
  if (/[^0-9+\s\-().\/]/.test(typed)) return null;
  // "+94 (0)77 …": the (0) is the trunk prefix, not dialled from abroad.
  const text = typed.replace(/\(\s*0\s*\)/g, ' ');
  if (text.indexOf('+') > 0 || (text.match(/\+/g) ?? []).length > 1) return null;
  const digits = text.replace(/\D/g, '');
  let intl: string;
  if (text.startsWith('+')) intl = digits;
  else if (digits.startsWith('00')) intl = digits.slice(2);
  else if (plan.trunk && digits.startsWith(plan.trunk)) intl = plan.code + digits.slice(plan.trunk.length);
  else if (digits.length === plan.digits) intl = plan.code + digits;
  else if (digits.startsWith(plan.code) && digits.length === plan.code.length + plan.digits) intl = digits;
  else return null;
  if (intl.startsWith(plan.code)) {
    let national = intl.slice(plan.code.length);
    if (plan.trunk && national.startsWith(plan.trunk) && national.length === plan.digits + plan.trunk.length) national = national.slice(plan.trunk.length);
    return national.length === plan.digits && /^[1-9]/.test(national) ? plan.code + national : null;
  }
  return /^[1-9][0-9]{7,14}$/.test(intl) ? intl : null;
}

/** The number as guests dial it: "+94 77 123 4567"; a number of another country as "+442079460000". */
export function phoneDisplay(digits: string, country = HOME_COUNTRY): string {
  const plan = DIAL_PLANS[country] ?? DIAL_PLANS[HOME_COUNTRY];
  if (!digits) return '';
  const national = digits.startsWith(plan.code) ? digits.slice(plan.code.length) : null;
  if (national === null || national.length !== plan.digits) return `+${digits}`;
  const parts: string[] = [];
  let at = 0;
  for (const n of plan.groups) {
    parts.push(national.slice(at, at + n));
    at += n;
  }
  return `+${plan.code} ${parts.join(' ')}`;
}

/** A WhatsApp number as wa.me wants it (`phoneDigits`): '' when empty, null when it is not a phone number. */
export function whatsappNumber(input: string, country = HOME_COUNTRY): string | null {
  return phoneDigits(input, country);
}

/** As long as the server takes a map link (site_content_problem, 0010_sites_free.sql). */
export const MAP_LINK_MAX = 400;
/** The address the server takes for a map link: Google Maps only (the same pattern as the server). */
const MAP_LINK = /^https:\/\/(maps\.app\.goo\.gl\/|goo\.gl\/maps\/|(www\.)?google\.[a-z.]{2,6}\/maps|maps\.google\.[a-z.]{2,6}\/)[^\s<>"']*$/;
/** Query parameters that say which place to open; the rest of a shared link only tracks how it was shared. */
const MAP_PARAMS = ['api', 'q', 'query', 'query_place_id', 'cid', 'll', 'z', 'center', 'zoom', 'daddr', 'destination', 'destination_place_id'];

/**
 * A Google Maps link as the owner pastes it, made as short as it can be while it still opens the
 * place: the tracking part of a shared link (`?entry=ttu&g_ep=…&utm_…`) is dropped, and when that is
 * not enough the `/data=…` part of a place link (the name and the map position stay). Never cut off
 * in the middle: 'too_long' when it still does not fit, 'not_google' for any other address.
 *   https://www.google.com/maps/place/Ella+Rock+View/@6.86,81.04,17z/data=!3m1…?entry=ttu&g_ep=…
 *   → https://www.google.com/maps/place/Ella+Rock+View/@6.86,81.04,17z/data=!3m1…
 */
export function mapLink(input: string): { ok: true; link: string } | { ok: false; reason: 'not_google' | 'too_long' } {
  const typed = input.trim();
  if (!typed) return { ok: true, link: '' };
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(typed) ? typed : `https://${typed}`);
  } catch {
    return { ok: false, reason: 'not_google' };
  }
  if (url.protocol === 'http:') url.protocol = 'https:';
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return { ok: false, reason: 'not_google' };
  url.hash = '';
  const keep = new URLSearchParams();
  for (const [k, v] of url.searchParams) if (MAP_PARAMS.includes(k)) keep.append(k, v);
  url.search = keep.toString();
  let link = url.href;
  if (link.length > MAP_LINK_MAX && /\/maps\/place\//.test(url.pathname)) {
    url.pathname = url.pathname.replace(/\/data=[^/]*/, '');
    link = url.href;
  }
  if (!MAP_LINK.test(link)) return { ok: false, reason: 'not_google' };
  return link.length > MAP_LINK_MAX ? { ok: false, reason: 'too_long' } : { ok: true, link };
}

/** A photo file in the guesthouse's folder of the website's photo store. */
export interface StoredPhoto {
  path: string;
  /** When it was added (from the store); null when it does not say. */
  createdAt: string | null;
}

/**
 * Photo files that nothing needs any more: not on the saved page, not on the page being edited,
 * and older than `minAgeMs`, so that a photo another phone is adding right now is left alone
 * (a file whose age is unknown counts as new). Such files are left behind when the owner adds a
 * photo and leaves without publishing; they take room from the guesthouse's 20 files
 * (private.site_photo_room, 0010_sites_free.sql).
 */
export function unusedSitePhotos(files: StoredPhoto[], inUse: Iterable<string>, now: string, minAgeMs: number): string[] {
  const keep = new Set(inUse);
  const at = Date.parse(now);
  return files
    .filter((f) => !keep.has(f.path))
    .filter((f) => {
      if (minAgeMs <= 0) return true;
      const made = f.createdAt ? Date.parse(f.createdAt) : NaN;
      return Number.isFinite(made) && at - made >= minAgeMs;
    })
    .map((f) => f.path);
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
