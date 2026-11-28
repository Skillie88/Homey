import { type LicenceCheck, SITE_DESIGNS, type SiteDesign, getProperty, isSyncEnabled, slugCandidates, whatsappNumber } from '@homey/core';
import { Stack, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, Linking, Platform, Pressable, Switch, View } from 'react-native';

import { useCan, useCtx, useQuery, useT } from '@/lib/app';
import { CloudError, type MySite, type SiteContent, type SitePhoto, SubscriptionLapsedError, deleteSitePhotos, getMySite, saveMySite, sitePhotoUrl, uploadSitePhoto } from '@/lib/cloud';
import { cloudConfig, cloudConfigured, getSession, licenceState, siteUrl } from '@/lib/cloudSession';
import { random } from '@/platform/database';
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

type Out = { state: 'loading' } | { state: 'ready' } | { state: 'needs_cloud' } | { state: 'lapsed' };
type Form = Omit<SiteContent, 'photos' | 'show_prices'>;

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
/** Phone numbers as people type them ("077-123 4567") in the one shape the server accepts. */
const tidyPhone = (v: string) => v.replace(/[-().\/]/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * "My website": the guesthouse's own simple website. Pick one of three designs, fill in a few lines
 * and how guests reach you, add photos, publish. The website shows only this, the photos and the
 * room names (and prices when switched on), read from the server: so it needs Cloud with sync on.
 */
export default function WebsiteScreen() {
  const t = useT();
  const ctx = useCtx();
  const allowed = useCan('website');
  const property = useQuery((c) => getProperty(c));
  const syncOn = useQuery((c) => isSyncEnabled(c.db));
  const [out, setOut] = useState<Out>({ state: 'loading' });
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

  // Same rule as the server: signed in, sync on, plan active. The rooms on the website come from what has been synced.
  useEffect(() => {
    let alive = true;
    void (async () => {
      let next: Out = { state: 'needs_cloud' };
      let mine: MySite | null = null;
      if (cloudConfigured && syncOn && siteUrl() && (await getSession())) {
        const licence: LicenceCheck = await licenceState(ctx.propertyId);
        next = licence.cloudWritesAllowed ? { state: 'ready' } : { state: 'lapsed' };
        if (next.state === 'ready') {
          try {
            mine = await getMySite(cloudConfig(), ctx.propertyId);
          } catch (e) {
            // Offline or not linked yet: the form starts empty; publishing will say what is wrong.
            if (e instanceof CloudError && e.code === 'not_a_member') next = { state: 'needs_cloud' };
          }
        }
      }
      if (!alive) return;
      setOut(next);
      if (mine) {
        const c = mine.content;
        setSite(mine);
        setDesign(mine.design);
        setForm({ name: c.name ?? property.name, place: c.place ?? '', tagline: c.tagline ?? '', about: c.about ?? '', whatsapp: c.whatsapp ? `+${c.whatsapp}` : '', phone: c.phone ?? '', email: c.email ?? '', map: c.map ?? '' });
        setPrices(c.show_prices ?? true);
        setPhotos(c.photos ?? []);
      }
    })();
    return () => {
      alive = false;
    };
  }, [ctx, syncOn]);

  if (!allowed) return <Empty text={t('common.none')} />;

  const header = <Stack.Screen options={{ title: t('cloud.site_title') }} />;
  if (out.state !== 'ready') {
    return (
      <Screen>
        {header}
        <Info text={t('cloud.site_intro')} />
        {out.state === 'loading' ? null : (
          <Card testID="site-needs-cloud">
            <Txt>{t(out.state === 'lapsed' ? 'cloud.site_lapsed' : 'cloud.site_needs_cloud')}</Txt>
            {/* The Cloud screen itself decides whether this build may show a way to pay (never in the Google Play build). */}
            {cloudConfigured ? <Btn small kind="secondary" testID="site-to-cloud" label={t('cloud.site_to_cloud')} onPress={() => router.push('/cloud')} /> : null}
          </Card>
        )}
      </Screen>
    );
  }

  const cfg = cloudConfig();
  const address = site?.slug ? `${siteUrl()}/stay/${site.slug}` : null;
  const online = !!site?.published && site.plan_active;
  const set = (key: keyof Form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  const content = (): SiteContent => ({
    name: form.name.trim(),
    place: form.place.trim(),
    tagline: form.tagline.trim(),
    about: form.about.trim(),
    whatsapp: whatsappNumber(form.whatsapp),
    phone: tidyPhone(form.phone),
    email: form.email.trim(),
    show_prices: prices,
    photos,
    map: form.map.trim(),
  });

  const problem = (e: unknown): string => {
    if (e instanceof SubscriptionLapsedError) return t('cloud.site_err_lapsed');
    const code = e instanceof CloudError ? e.code : '';
    const known = ['name', 'place', 'tagline', 'about', 'whatsapp', 'phone', 'email', 'map', 'photos'].find((k) => code === `invalid_${k}`);
    if (known) return t(`cloud.site_err_${known}`);
    if (code === 'needs_contact' || code === 'no_free_address') return t(`cloud.site_err_${code}`);
    return t('cloud.site_error', { message: e instanceof Error ? e.message : String(e) });
  };

  const save = async (publish: boolean) => {
    const c = content();
    if (!c.name) return void notify(t('cloud.site_err_name'));
    setBusy('publish');
    setDone(null);
    try {
      const saved = await saveMySite(cfg, { propertyId: ctx.propertyId, design, content: c, publish, slugCandidates: slugCandidates(c.name, c.place) });
      setSite(saved);
      setDone(t(publish ? 'cloud.site_published' : 'cloud.site_offline_done'));
      // The website no longer shows these: remove the files. A failure only leaves an unused file behind.
      const gone = dropped.filter((p) => !c.photos.some((x) => x.path === p));
      if (gone.length > 0) void deleteSitePhotos(cfg, gone).then(() => setDropped((d) => d.filter((p) => !gone.includes(p))), () => undefined);
    } catch (e) {
      await notify(problem(e));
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
      await uploadSitePhoto(cfg, path, picked.jpeg);
      setPhotos((list) => [...list, { path, w: picked.width, h: picked.height }].slice(0, MAX_PHOTOS));
    } catch (e) {
      await notify(t('cloud.site_photo_failed', { message: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(null);
    }
  };

  const first = (path: string) => setPhotos((list) => [...list.filter((p) => p.path === path), ...list.filter((p) => p.path !== path)]);
  const remove = (path: string) => {
    setPhotos((list) => list.filter((p) => p.path !== path));
    setDropped((d) => [...d, path]);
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
      <Info text={t('cloud.site_intro')} />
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

      <Section title={t('cloud.site_design')}>
        {/* Measured, so each picture gets its exact size (aspectRatio is not applied to an Image in the browser build). */}
        <Row style={{ alignItems: 'flex-start' }}>
          {SITE_DESIGNS.map((d) => {
            const on = d === design;
            return (
              <Pressable
                key={d}
                testID={`site-design-${d}`}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                onPress={() => setDesign(d)}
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
      </Section>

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
          <Field testID="site-whatsapp" label={t('cloud.site_whatsapp')} hint={t('cloud.site_whatsapp_hint')} value={form.whatsapp} onChangeText={set('whatsapp')} keyboardType="phone-pad" maxLength={24} placeholder="+94 77 123 4567" />
          <Field testID="site-phone" label={t('cloud.site_phone')} value={form.phone} onChangeText={set('phone')} keyboardType="phone-pad" maxLength={24} />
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
            maxLength={400}
            placeholder="https://maps.app.goo.gl/…"
          />
          <Row style={{ alignItems: 'center', justifyContent: 'space-between' }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Txt>{t('cloud.site_prices')}</Txt>
              <Txt variant="small">{t('cloud.site_prices_hint')}</Txt>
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
