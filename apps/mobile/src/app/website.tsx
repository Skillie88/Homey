import { CURRENCIES, SITE_DESIGNS, type SiteDesign, getProperty, listRooms, mapLink, phoneDigits, phoneDisplay, slugCandidates, unusedSitePhotos } from '@homey/core';
import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState, Image, Linking, Platform, Pressable, Switch, View } from 'react-native';

import { errorMessage, useApp, useCan, useCtx, useQuery, useT } from '@/lib/app';
import {
  CloudError,
  type MySite,
  type SiteContent,
  type SitePhoto,
  type SiteRoom,
  claimProperty,
  deleteSitePhotos,
  fetchSubscription,
  getMySite,
  listSitePhotos,
  planActive,
  saveMySite,
  siteNeedsCloud,
  sitePhotoUrl,
  uploadSitePhoto,
} from '@/lib/cloud';
import { cloudConfig, cloudConfigured, getSession, playBuild, requestCode, siteUrl, verifyCode } from '@/lib/cloudSession';
import { signOutHere } from '@/lib/leave';
import { markWebsitePublished } from '@/lib/setupTodo';
import { random } from '@/platform/database';
import { isDemo } from '@/platform/demo';
import { shareLink } from '@/platform/files';
import { pickSitePhoto } from '@/platform/photo';
import { Banner, Btn, Card, Empty, Field, Info, Row, Screen, Section, Txt } from '@/ui';
import { confirm, notify } from '@/ui/dialogs';
import { colors, radius, space } from '@/ui/theme';

/** Small pictures of the three designs (240 x 300, the top of a phone screen), made from the example guesthouse (palm-rest) on the website. */
const PREVIEW: Record<SiteDesign, number> = {
  coast: require('../../assets/site-coast.jpg'),
  garden: require('../../assets/site-garden.jpg'),
  evening: require('../../assets/site-evening.jpg'),
};
const MAX_PHOTOS = 8;
/** A photo file nothing uses is removed once it is this old: one being added on another phone right now stays. */
const UNUSED_PHOTO_AGE_MS = 60 * 60 * 1000;
/** As many rooms as the server takes (save_my_site, 0010_sites_free.sql). */
const MAX_ROOMS = 30;

/**
 * What the screen shows. Without an active Cloud plan it only explains, with one way forward:
 * 'sign_in' first (the plan belongs to the guesthouse of an account), then 'needs_cloud' with the
 * button to get Cloud, or 'plan_ended' when the page was online and is now hidden until Cloud is
 * active again. Only 'ready' has the form.
 */
type Out = 'loading' | 'ready' | 'sign_in' | 'needs_cloud' | 'plan_ended' | 'other_account' | 'no_connection' | 'unavailable' | 'demo';
type Form = Omit<SiteContent, 'photos' | 'show_prices' | 'rooms'>;

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
/** A typed phone number as guests will dial it ("+94 77 123 4567"), '' when empty, null when it is no number. */
const dialled = (v: string) => {
  const digits = phoneDigits(v);
  return digits === null ? null : phoneDisplay(digits);
};

/** The store takes no more photos for this guesthouse or account, and none of them can go by itself. */
class PhotoLimit extends Error {}

/**
 * Remove the photo files of this guesthouse that nothing uses (`unusedSitePhotos`): not in `inUse`
 * and at least `minAgeMs` old. Null when the store could not be asked; a failure only leaves a file.
 */
async function tidyPhotos(cfg: ReturnType<typeof cloudConfig>, propertyId: string, inUse: string[], minAgeMs: number): Promise<{ removed: number; left: number } | null> {
  try {
    const files = await listSitePhotos(cfg, propertyId);
    const unused = unusedSitePhotos(files, inUse, new Date().toISOString(), minAgeMs);
    if (unused.length > 0) await deleteSitePhotos(cfg, unused);
    return { removed: unused.length, left: files.length - unused.length };
  } catch {
    return null;
  }
}

/**
 * The rooms as the website shows them, from the rooms in the app: the names, and the price per
 * night only while prices are shown (and only a price the server takes: a whole positive amount).
 */
function siteRooms(rooms: Array<{ name: string; base_rate_minor: number; currency: string }>, prices: boolean): SiteRoom[] {
  return rooms.slice(0, MAX_ROOMS).map((r) => {
    const name = r.name.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 80) || '–';
    const priced = prices && Number.isSafeInteger(r.base_rate_minor) && r.base_rate_minor > 0 && r.base_rate_minor < 1e10 && (CURRENCIES as readonly string[]).includes(r.currency);
    return priced ? { name, rate_minor: r.base_rate_minor, currency: r.currency } : { name };
  });
}

/**
 * "My website": the guesthouse's own simple website, part of the Cloud plan. Pick one of three
 * designs, fill in a few lines and how guests reach you, add photos, publish. The website shows only
 * this, the photos and the rooms the app sends with it (names, and prices when switched on).
 * Without a signed-in account the e-mail code sign-in is right on this screen, and the guesthouse is
 * linked to the account without asking. Without an active plan the screen explains what the website
 * is and has one button to get Cloud (none in the Google Play build, which may not lead to a
 * payment page); the server refuses publishing and photos then too (0014_sites_premium.sql).
 */
export default function WebsiteScreen() {
  const t = useT();
  const { lang } = useApp();
  const ctx = useCtx();
  const allowed = useCan('website');
  const property = useQuery((c) => getProperty(c));
  const rooms = useQuery((c) => listRooms(c));
  const [out, setOut] = useState<Out>('loading');
  /** Bumped to look again: after signing in, signing out, or "Try again". */
  const [attempt, setAttempt] = useState(0);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);
  const [account, setAccount] = useState<string | null>(null);
  const [site, setSite] = useState<MySite | null>(null);
  const [design, setDesign] = useState<SiteDesign>('coast');
  const [form, setForm] = useState<Form>({ name: property.name, place: '', tagline: '', about: '', whatsapp: '', phone: '', email: '', map: '' });
  const [prices, setPrices] = useState(true);
  const [photos, setPhotos] = useState<SitePhoto[]>([]);
  /** Photos taken off the website; deleted from storage once the website no longer shows them. */
  const [dropped, setDropped] = useState<string[]>([]);
  const [busy, setBusy] = useState<'publish' | 'photo' | null>(null);
  const [done, setDone] = useState<string | null>(null);
  /** Width of a design picture: its card's inner width. */
  const [card, setCard] = useState(0);

  // Same rule as the server: a signed-in owner or manager of this guesthouse, with an active Cloud plan.
  useEffect(() => {
    let alive = true;
    void (async () => {
      let next: Out = 'ready';
      let mine: MySite | null = null;
      const session = cloudConfigured && siteUrl() && !isDemo ? await getSession() : null;
      if (!cloudConfigured || !siteUrl()) next = 'unavailable';
      // The demo's made-up guesthouse never goes online, and is never linked to an account.
      else if (isDemo) next = 'demo';
      else if (!session) next = 'sign_in';
      else {
        try {
          // Not linked to this account yet: link it now (works without a plan). Already linked: nothing changes.
          await claimProperty(cloudConfig(), ctx.propertyId);
          mine = await getMySite(cloudConfig(), ctx.propertyId);
          // The server's own answer when a website was saved; otherwise the guesthouse's subscription.
          const plan = mine ? mine.plan_active : planActive(await fetchSubscription(cloudConfig(), ctx.propertyId));
          if (!plan) next = mine?.published ? 'plan_ended' : 'needs_cloud';
        } catch (e) {
          const code = e instanceof CloudError ? e.code : '';
          // The guesthouse is another account's; the sign-in ran out (a refused refresh); or no connection.
          if (code === 'property_already_claimed' || code === 'not_a_member') next = 'other_account';
          // The owner deleted the Cloud data: it goes online again only from the Cloud screen.
          else if (code === 'property_deleted') {
            next = 'needs_cloud';
            void notify(t('cloud.err_deleted'));
          }
          else if (code === 'not_signed_in' || code === 'not_authenticated' || (e instanceof CloudError && e.status >= 400 && e.status < 500 && /token|session|jwt/i.test(code))) next = 'sign_in';
          else next = 'no_connection';
        }
      }
      if (!alive) return;
      setAccount(session?.email ?? null);
      setOut(next);
      if (mine?.published) markWebsitePublished(ctx.db);
      // Photos added earlier and never published (the owner left the screen) take room from the 20: remove them.
      if (next === 'ready') void tidyPhotos(cloudConfig(), ctx.propertyId, (mine?.content.photos ?? []).map((p) => p.path), UNUSED_PHOTO_AGE_MS);
      if (mine) {
        const c = mine.content;
        setSite(mine);
        setDesign(mine.design);
        setForm({ name: c.name ?? property.name, place: c.place ?? '', tagline: c.tagline ?? '', about: c.about ?? '', whatsapp: c.whatsapp ? phoneDisplay(c.whatsapp) : '', phone: c.phone ?? '', email: c.email ?? '', map: c.map ?? '' });
        setPrices(c.show_prices ?? true);
        setPhotos(c.photos ?? []);
      }
    })();
    return () => {
      alive = false;
    };
  }, [ctx, attempt]);

  // Waiting for Cloud: look again when the owner comes back to the app (from paying on the website).
  useEffect(() => {
    if (out !== 'needs_cloud' && out !== 'plan_ended') return;
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') setAttempt((n) => n + 1);
    });
    return () => sub.remove();
  }, [out]);

  if (!allowed) return <Empty text={t('common.none')} />;

  const header = <Stack.Screen options={{ title: t('cloud.site_title') }} />;

  /** Sign-in, step by step: the e-mail address, then the code from the e-mail. */
  const signIn = async (fn: () => Promise<void>) => {
    setBusy('publish');
    setSignInError(null);
    try {
      await fn();
    } catch (e) {
      setSignInError(e instanceof CloudError && (e.code === 'network' || e.code === 'timeout') ? t('cloud.site_no_connection') : t('cloud.site_sign_in_failed'));
    } finally {
      setBusy(null);
    }
  };

  /** The three designs side by side: to choose one in the form, or only to look at (no `onChange`). */
  const designs = (onChange?: (d: SiteDesign) => void) => (
    // Measured, so each picture gets its exact size (aspectRatio is not applied to an Image in the browser build).
    <Row style={{ alignItems: 'flex-start' }}>
      {SITE_DESIGNS.map((d) => {
        const on = !!onChange && d === design;
        return (
          <Pressable
            key={d}
            testID={`site-design-${d}`}
            disabled={!onChange}
            accessibilityRole={onChange ? 'radio' : 'image'}
            accessibilityState={onChange ? { checked: on } : undefined}
            onPress={() => onChange?.(d)}
            onLayout={(e) => setCard(Math.floor(e.nativeEvent.layout.width) - 14)}
            style={{ flex: 1, gap: space.xs, padding: 4, borderRadius: radius, borderWidth: 3, borderColor: on ? colors.primary : 'transparent', backgroundColor: colors.card }}>
            {card > 0 ? (
              <Image source={PREVIEW[d]} style={{ width: card, height: Math.round((card * 300) / 240), borderRadius: radius - 4, backgroundColor: colors.border }} resizeMode="cover" accessibilityIgnoresInvertColors />
            ) : null}
            <Txt center bold={on} variant="small" color={on ? colors.primaryDark : colors.text}>
              {on ? '✓ ' : ''}
              {t(`cloud.site_design_${d}`)}
            </Txt>
          </Pressable>
        );
      })}
    </Row>
  );

  /** One button straight to getting Cloud: the account page of the website, where the owner subscribes. Never in the Google Play build. */
  const getCloud = playBuild ? (
    <Txt variant="small">{t('cloud.site_after_cloud')}</Txt>
  ) : (
    <Btn testID="site-get-cloud" label={t('cloud.start')} onPress={() => void Linking.openURL(`${siteUrl()}/${lang}/${isDemo ? 'pricing' : 'account'}`)} />
  );

  if (out !== 'ready') {
    return (
      <Screen>
        {header}
        <Txt variant="title">{t('cloud.site_heading')}</Txt>
        {/* Open, not behind the "i": without the plan, what the website is, is the whole screen. */}
        <Txt testID="site-intro">{t('cloud.site_intro')}</Txt>
        {out === 'unavailable' || out === 'loading' ? null : designs()}
        {out === 'needs_cloud' || out === 'plan_ended' ? (
          <Card testID="site-needs-cloud">
            <Txt bold>{t(out === 'plan_ended' ? 'cloud.site_plan_ended' : 'cloud.site_part_of_cloud')}</Txt>
            {getCloud}
          </Card>
        ) : out === 'demo' ? (
          <Card testID="site-demo">
            <Txt bold>{t('cloud.site_part_of_cloud')}</Txt>
            <Txt>{t('cloud.site_demo')}</Txt>
            {getCloud}
          </Card>
        ) : out === 'sign_in' ? (
          <Card testID="site-sign-in">
            <Txt bold>{t('cloud.site_part_of_cloud')}</Txt>
            <Txt>{t('cloud.site_sign_in')}</Txt>
            <Field testID="site-sign-in-email" label={t('cloud.email')} value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} />
            {codeSent ? (
              <>
                <Txt variant="small">{t('cloud.code_sent', { email })}</Txt>
                <Field testID="site-sign-in-code" label={t('cloud.code')} value={code} onChangeText={setCode} keyboardType="number-pad" />
                <Btn testID="site-sign-in-go" label={t('cloud.sign_in')} disabled={busy !== null || code.trim().length < 6} onPress={() => void signIn(async () => (await verifyCode(email, code), setAttempt((n) => n + 1)))} />
              </>
            ) : null}
            <Btn
              testID="site-send-code"
              kind={codeSent ? 'ghost' : 'primary'}
              label={t('cloud.send_code')}
              disabled={busy !== null || !/.+@.+\..+/.test(email)}
              onPress={() => void signIn(async () => (await requestCode(email), setCodeSent(true)))}
            />
            {signInError ? <Txt color={colors.danger}>{signInError}</Txt> : null}
          </Card>
        ) : out === 'other_account' ? (
          <Card testID="site-other-account">
            <Txt>{t('cloud.site_other_account', { email: account ?? '' })}</Txt>
            <Btn small kind="secondary" label={t('cloud.sign_out')} onPress={() => void signOutHere(ctx, t, lang).then((out) => out && setAttempt((n) => n + 1))} />
          </Card>
        ) : out === 'no_connection' ? (
          <Card testID="site-no-connection">
            <Txt>{t('cloud.site_no_connection')}</Txt>
            <Btn small kind="secondary" label={t('common.try_again')} onPress={() => setAttempt((n) => n + 1)} />
          </Card>
        ) : out === 'unavailable' ? (
          <Card testID="site-unavailable">
            <Txt>{t('cloud.site_unavailable')}</Txt>
          </Card>
        ) : null}
      </Screen>
    );
  }

  const cfg = cloudConfig();
  const address = site?.slug ? `${siteUrl()}/stay/${site.slug}` : null;
  const online = !!site?.published && site.plan_active;
  const set = (key: keyof Form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  const whatsapp = phoneDigits(form.whatsapp);
  const phone = dialled(form.phone);
  const map = mapLink(form.map);
  const content = (): SiteContent => ({
    name: form.name.trim(),
    place: form.place.trim(),
    tagline: form.tagline.trim(),
    about: form.about.trim(),
    whatsapp: whatsapp ?? '',
    phone: phone ?? '',
    email: form.email.trim(),
    show_prices: prices,
    photos,
    map: map.ok ? map.link : '',
    // Sent on every save, so the website shows the rooms as they are in the app now.
    rooms: siteRooms(rooms, prices),
  });

  const problem = (e: unknown): string => {
    const code = e instanceof CloudError ? e.code : '';
    const known = ['name', 'place', 'tagline', 'about', 'whatsapp', 'phone', 'email', 'map', 'photos', 'rooms'].find((k) => code === `invalid_${k}`);
    if (known) return t(`cloud.site_err_${known}`);
    if (code === 'needs_contact' || code === 'no_free_address') return t(`cloud.site_err_${code}`);
    return t('cloud.site_error', { message: errorMessage(e, t) });
  };

  const save = async (publish: boolean) => {
    const c = content();
    if (!c.name) return void notify(t('cloud.site_err_name'));
    // Never published as something else than what was typed: a number that cannot be dialled is refused here.
    if (whatsapp === null) return void notify(t('cloud.site_err_whatsapp'));
    if (phone === null) return void notify(t('cloud.site_err_phone'));
    // Never cut off: a link that does not fit even without its tracking part is refused, not shortened by force.
    if (!map.ok) return void notify(t(map.reason === 'too_long' ? 'cloud.site_err_map_long' : 'cloud.site_err_map'));
    setBusy('publish');
    setDone(null);
    try {
      const saved = await saveMySite(cfg, { propertyId: ctx.propertyId, design, content: c, publish, slugCandidates: slugCandidates(c.name, c.place, { random }) });
      setSite(saved);
      // What is stored: the map link without its tracking part.
      setForm((f) => ({ ...f, map: c.map }));
      if (saved.published) markWebsitePublished(ctx.db);
      setDone(t(publish ? 'cloud.site_published' : 'cloud.site_offline_done'));
      // The website no longer shows these: remove the files. A failure only leaves an unused file behind.
      const gone = dropped.filter((p) => !c.photos.some((x) => x.path === p));
      if (gone.length > 0) void deleteSitePhotos(cfg, gone).then(() => setDropped((d) => d.filter((p) => !gone.includes(p))), () => undefined);
    } catch (e) {
      // The plan ended since the screen opened: show why, with the button to get Cloud.
      if (siteNeedsCloud(e)) setOut(site?.published ? 'plan_ended' : 'needs_cloud');
      else await notify(problem(e));
    } finally {
      setBusy(null);
    }
  };

  const takeOffline = async () => {
    if (await confirm(t('cloud.site_offline_confirm'), { confirmLabel: t('cloud.site_take_offline'), danger: true })) await save(false);
  };

  const addPhoto = async () => {
    setBusy('photo');
    try {
      const picked = await pickSitePhoto();
      if (picked === null) return;
      if (picked === 'too_big') return void (await notify(t('cloud.site_photo_too_big')));
      if (picked === 'not_a_photo') return void (await notify(t('cloud.site_photo_not_jpeg')));
      const path = `${ctx.propertyId}/${hex(random(12))}.jpg`;
      try {
        await uploadSitePhoto(cfg, path, picked.jpeg);
      } catch (e) {
        // Refused by the store's rule (folder, plan, or the limit of 20 files per guesthouse and 60
        // per account): make room from files nothing uses and try once more.
        if (!(e instanceof CloudError) || e.status < 400 || e.status >= 500) throw e;
        const inUse = [...(site?.content.photos ?? []), ...photos].map((p) => p.path);
        const tidied = await tidyPhotos(cfg, ctx.propertyId, inUse, 0);
        let added = false;
        if (tidied && tidied.removed > 0) added = await uploadSitePhoto(cfg, path, picked.jpeg).then(() => true, () => false);
        if (!added) {
          // With an active plan the only refusal left is the limit; without one, the screen shows why.
          const plan = await fetchSubscription(cfg, ctx.propertyId).then(planActive, () => null);
          if (plan === false) return setOut(site?.published ? 'plan_ended' : 'needs_cloud');
          throw plan === true ? new PhotoLimit() : e;
        }
      }
      setPhotos((list) => [...list, { path, w: picked.width, h: picked.height }].slice(0, MAX_PHOTOS));
    } catch (e) {
      await notify(e instanceof PhotoLimit ? t('cloud.site_photo_limit') : t('cloud.site_photo_failed', { message: errorMessage(e, t) }));
    } finally {
      setBusy(null);
    }
  };

  const first = (path: string) => setPhotos((list) => [...list.filter((p) => p.path === path), ...list.filter((p) => p.path !== path)]);
  const remove = (path: string) => {
    setPhotos((list) => list.filter((p) => p.path !== path));
    // Never saved: nothing shows it, so the file goes at once (each guesthouse has room for 20 files).
    if (!site?.content.photos?.some((p) => p.path === path)) void deleteSitePhotos(cfg, [path]).catch(() => undefined);
    else setDropped((d) => [...d, path]);
  };

  const share = async () => {
    if (!address) return;
    const how = await shareLink(address);
    if (how === 'copied') await notify(t('cloud.site_copied'));
    if (how === 'failed') await notify(t('cloud.site_copy_failed'));
  };

  return (
    <Screen
      footer={
        <Btn
          testID="site-publish"
          label={busy === 'publish' ? '…' : t(online ? 'cloud.site_publish_changes' : 'cloud.site_publish')}
          disabled={busy !== null}
          onPress={() => void save(true)}
        />
      }>
      {header}
      <Info testID="site-intro" text={t('cloud.site_intro')} />
      {done ? <Banner tone="ok" text={done} /> : null}

      {address && online ? (
        <Card testID="site-online">
          <Txt bold>{t('cloud.site_online')}</Txt>
          <Txt color={colors.primaryDark} selectable testID="site-address" onPress={() => void Linking.openURL(address)}>
            {address}
          </Txt>
          <Row>
            <Btn small kind="secondary" testID="site-open" label={t('cloud.site_open')} onPress={() => void Linking.openURL(address)} style={{ flex: 1 }} />
            <Btn small kind="secondary" testID="site-share" label={t(Platform.OS === 'web' ? 'cloud.site_copy' : 'cloud.site_share')} onPress={() => void share()} style={{ flex: 1 }} />
          </Row>
          <Btn small kind="ghost" testID="site-offline" label={t('cloud.site_take_offline')} disabled={busy !== null} onPress={() => void takeOffline()} />
        </Card>
      ) : address ? (
        <Txt variant="small" testID="site-offline-note">
          {t('cloud.site_offline_note')}
        </Txt>
      ) : null}

      <Section title={t('cloud.site_design')}>{designs(setDesign)}</Section>

      <Section title={t('cloud.site_about_title')}>
        <Card>
          <Field testID="site-name" label={t('cloud.site_name')} value={form.name} onChangeText={set('name')} maxLength={80} />
          <Field testID="site-place" label={t('cloud.site_place')} value={form.place} onChangeText={set('place')} maxLength={60} placeholder="Ella" />
          <Field testID="site-tagline" label={t('cloud.site_tagline')} value={form.tagline} onChangeText={set('tagline')} maxLength={140} />
          <Field testID="site-about" label={t('cloud.site_about')} value={form.about} onChangeText={set('about')} maxLength={1500} multiline />
        </Card>
      </Section>

      <Section title={t('cloud.site_contact_title')}>
        <Card>
          <Field testID="site-whatsapp" label={t('cloud.site_whatsapp')} hint={t('cloud.site_whatsapp_hint')} value={form.whatsapp} onChangeText={set('whatsapp')} keyboardType="phone-pad" maxLength={24} placeholder="077 123 4567" />
          {/* The number exactly as guests will reach it, so a wrong country code shows before publishing. */}
          {whatsapp ? (
            <Txt variant="small" testID="site-whatsapp-as">
              {t('cloud.site_whatsapp_as', { number: phoneDisplay(whatsapp) })}
            </Txt>
          ) : null}
          <Field testID="site-phone" label={t('cloud.site_phone')} value={form.phone} onChangeText={set('phone')} keyboardType="phone-pad" maxLength={24} />
          {phone ? (
            <Txt variant="small" testID="site-phone-as">
              {t('cloud.site_phone_as', { number: phone })}
            </Txt>
          ) : null}
          <Field testID="site-email" label={t('cloud.site_email')} value={form.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} maxLength={120} />
          <Field
            testID="site-map"
            label={`${t('cloud.site_map')} (${t('common.optional')})`}
            hint={t('cloud.site_map_hint')}
            value={form.map}
            onChangeText={set('map')}
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="https://maps.app.goo.gl/…"
          />
          <Row style={{ alignItems: 'center', justifyContent: 'space-between' }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Txt>{t('cloud.site_prices')}</Txt>
              <Txt variant="small">{t('cloud.site_prices_hint', { publish: t('cloud.site_publish_changes') })}</Txt>
            </View>
            <Switch testID="site-prices" value={prices} onValueChange={setPrices} trackColor={{ true: colors.primary, false: colors.border }} thumbColor={colors.white} />
          </Row>
        </Card>
      </Section>

      <Section title={t('cloud.site_photos')} right={<Txt variant="small">{t('cloud.site_photos_count', { n: photos.length })}</Txt>}>
        {photos.length > 0 ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }} testID="site-photos">
            {photos.map((p, i) => (
              <View key={p.path} style={{ width: '48%', gap: space.xs }}>
                <Image source={{ uri: sitePhotoUrl(cfg, p.path) }} style={{ width: '100%', aspectRatio: 4 / 3, borderRadius: radius, backgroundColor: colors.border, borderWidth: i === 0 ? 3 : 0, borderColor: colors.primary }} resizeMode="cover" />
                {i === 0 ? (
                  <Txt variant="small" bold color={colors.primaryDark}>
                    {t('cloud.site_first')}
                  </Txt>
                ) : (
                  <Btn small kind="secondary" testID={`site-photo-first-${i}`} label={t('cloud.site_make_first')} onPress={() => first(p.path)} />
                )}
                <Btn small kind="ghost" testID={`site-photo-remove-${i}`} label={t('cloud.site_remove')} onPress={() => remove(p.path)} />
              </View>
            ))}
          </View>
        ) : null}
        {photos.length < MAX_PHOTOS ? (
          <Btn kind="secondary" testID="site-add-photo" label={busy === 'photo' ? t('cloud.site_uploading') : `＋ ${t('cloud.site_add_photo')}`} disabled={busy !== null} onPress={() => void addPhoto()} />
        ) : null}
      </Section>
    </Screen>
  );
}
