import {
  EMPTY_FEED_MARK,
  type GoneStay,
  type IcalBlockView,
  channelName,
  LONG_STAY_NIGHTS,
  type LicenceCheck,
  blockOffer,
  bookingFromBlock,
  cancelBooking,
  diffDays,
  findOverlaps,
  isSyncEnabled,
  keepGoneStay,
  listChannels,
  listGoneStays,
  listIcalBlocks,
  listIcalFeeds,
  listRooms,
  setIcalFeed,
} from '@homey/core';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, Platform, View } from 'react-native';

import { errorMessage, useAction, useApp, useCan, useCtx, useQuery } from '@/lib/app';
import { feedErrorKey, pollIcalFeed, pollIcalFeeds } from '@/lib/cloud';
import { cloudConfigured, getSession, licenceState, roomCalendarLink, siteUrl } from '@/lib/cloudSession';
import { shareLink } from '@/platform/files';
import { Banner, Btn, Card, Chips, Divider, Field, Info, Row, Screen, Section, Txt, Empty, money } from '@/ui';
import { confirm, notify } from '@/ui/dialogs';
import { colors, space } from '@/ui/theme';

/**
 * Where the owner does each step on the platform: a stable start page (no ids in the address) and
 * the steps as the platforms' own help pages name them (see docs/07-cloud.md, "Calendar links").
 * A platform not listed here gets the general words and no button.
 */
const PLATFORMS: Record<string, string> = {
  booking_com: 'https://admin.booking.com/',
  airbnb: 'https://www.airbnb.com/hosting',
  agoda: 'https://ycs.agoda.com/',
};

type Out = { state: 'loading' } | { state: 'ready' } | { state: 'needs_cloud' } | { state: 'lapsed' };
/**
 * Nights a calendar shows and no booking explains. `free`: no other booking has any of them.
 * `plain`: a reservation of at most LONG_STAY_NIGHTS nights, the only kind "Add all" takes.
 */
type Stay = IcalBlockView & { free: boolean; plain: boolean };

/**
 * Connect a room's calendar with Booking.com, Airbnb and Agoda, both ways:
 *  1. their calendar into Homesty (the app reads it every hour: double-booking warnings, unknown bookings);
 *  2. the room's own link onto their site, so they close the nights already taken here (needs Cloud).
 */
export default function IcalScreen() {
  const { t, lang } = useApp();
  const ctx = useCtx();
  const act = useAction();
  const allowed = useCan('settings');
  // Opened from the set-up: `?channel=booking_com&room=<id>`.
  const params = useLocalSearchParams<{ channel?: string; room?: string }>();
  const channels = useQuery((c) => listChannels(c).filter((x) => x.kind === 'ota'));
  const rooms = useQuery((c) => listRooms(c));
  const feeds = useQuery((c) => listIcalFeeds(c));
  const coming = useQuery((c) => listIcalBlocks(c, { from: c.today() }));
  const unknown = useQuery((c) =>
    listIcalBlocks(c, { from: c.today(), unknownOnly: true }).map((b): Stay => ({
      ...b,
      free: findOverlaps(c, b.room_id, b.start_date, b.end_date).length === 0,
      plain: b.kind === 'stay' && diffDays(b.start_date, b.end_date) <= LONG_STAY_NIGHTS,
    })),
  );
  const gone = useQuery((c) => listGoneStays(c));
  const syncOn = useQuery((c) => isSyncEnabled(c.db));
  const [roomId, setRoomId] = useState<string | null>(rooms.find((r) => r.id === params.room)?.id ?? rooms[0]?.id ?? null);
  const [channelId, setChannelId] = useState<string | null>(channels.find((c) => c.key === params.channel)?.id ?? channels[0]?.id ?? null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // The calendar just pasted is read at once; its result shows under the link.
  const [reading, setReading] = useState<{ key: string; done: boolean } | null>(null);
  const [added, setAdded] = useState(0);
  const [out, setOut] = useState<Out>({ state: 'loading' });
  const [links, setLinks] = useState<Record<string, string>>({});

  // Block 2 is made on the server from what this guesthouse has synced: signed in, sync on, plan active.
  useEffect(() => {
    let alive = true;
    void (async () => {
      let next: Out = { state: 'needs_cloud' };
      if (cloudConfigured && syncOn && siteUrl() && (await getSession())) {
        const licence: LicenceCheck = await licenceState(ctx.propertyId);
        next = licence.cloudWritesAllowed ? { state: 'ready' } : { state: 'lapsed' };
      }
      if (alive) setOut(next);
    })();
    return () => {
      alive = false;
    };
  }, [ctx, syncOn]);

  if (!allowed) return <Empty text={t('common.none')} />;

  const room = rooms.find((r) => r.id === roomId) ?? rooms[0];
  const channel = channels.find((c) => c.id === channelId) ?? channels[0];
  if (!room || !channel) return <Empty text={t('booking.ical_no_rooms')} />;

  const where = PLATFORMS[channel.key] ? channel.key : 'other';
  const home = PLATFORMS[channel.key];
  const key = `${channel.id}|${room.id}`;
  const feed = feeds.find((f) => f.channel_id === channel.id && f.room_id === room.id);
  const value = drafts[key] ?? feed?.url ?? '';
  // Why the calendar could not be read last time, as a sentence in the owner's language (the feed keeps the text).
  const readProblem = feed?.last_error ? feedErrorKey(feed.last_error) : null;
  // The room has one link; the copy given to a platform carries that platform's id, so that the
  // nights that platform itself closed are left out of what it reads back (see the route).
  const forPlatform = (link: string) => link.replace(/\.ics$/, `-${channel.id}.ics`);
  const myLink = links[room.id] ? forPlatform(links[room.id]) : undefined;

  /** Store the link and read that calendar straight away. */
  const save = async (url = drafts[key]) => {
    if (url === undefined) return;
    const feedId = act(() => setIcalFeed(ctx, { channelId: channel.id, roomId: room.id, url }));
    if (feedId === undefined) return;
    setDrafts(({ [key]: _, ...rest }) => rest);
    const saved = listIcalFeeds(ctx).find((f) => f.id === feedId);
    if (!saved) return setReading(null);
    setReading({ key, done: false });
    // A failed read is shown on the link itself (`last_error`).
    await pollIcalFeed(ctx, saved).catch(() => undefined);
    setReading({ key, done: true });
  };

  /** Make the bookings: through the core, which re-checks every stay first, so no night is booked twice. */
  const make = (list: Stay[], deliberate: boolean) => {
    const made = new Set<string>();
    let problem: unknown = null;
    for (const b of list) {
      try {
        made.add(bookingFromBlock(ctx, b.id, { guestName: t('booking.ical_guest', { channel: b.channel_name }), deliberate }));
      } catch (e) {
        problem ??= e;
      }
    }
    setAdded((n) => n + made.size);
    if (problem) void notify(errorMessage(problem, t));
  };

  /** What a stay is, when it is not a plain reservation: closed, not said, or very long. */
  const note = (b: Stay) =>
    b.kind === 'closed' ? t('booking.ical_closed_note', { channel: b.channel_name }) : b.kind === 'unclear' ? t('booking.ical_unclear_note', { channel: b.channel_name }) : !b.plain ? t('booking.ical_long_note') : null;

  /** The nights and the amounts, per currency ("LKR 27,000 + USD 60.00"). */
  const amounts = (list: Stay[]) => {
    const sums = new Map<string, number>();
    let nights = 0;
    for (const b of list) {
      const o = blockOffer(ctx, b.id);
      nights += o.nights;
      sums.set(o.currency, (sums.get(o.currency) ?? 0) + o.totalMinor);
    }
    return `${t('common.nights_count', { n: nights })} · ${[...sums].map(([c, m]) => money(m, c)).join(' + ')}`;
  };

  /** Ask first, with the nights and the amount; a stay that left the calendar meanwhile is said so. */
  const ask = async (list: Stay[], title: string, confirmLabel: string, why: string | null) => {
    let summary: string;
    try {
      summary = amounts(list);
    } catch (e) {
      return void notify(errorMessage(e, t));
    }
    return confirm(why ? `${summary}\n${why}` : summary, { title, confirmLabel });
  };

  /** "Add as booking" on one stay: always the owner's own yes, after the nights and the amount. */
  const addOne = async (b: Stay) => {
    if (await ask([b], t('booking.ical_add_confirm'), t('booking.ical_add'), note(b))) make([b], true);
  };

  /** "Add all": only plain reservations, after one question with the nights and the amount of all of them. */
  const addAll = async (list: Stay[]) => {
    if (await ask(list, t('booking.ical_add_all_confirm', { n: list.length }), t('booking.ical_add_all', { n: list.length }), null)) make(list, false);
  };

  const stays = (list: Stay[]) => {
    const all = list.filter((b) => b.free && b.plain);
    return (
      <>
        {list.map((b, i) => (
          <View key={b.id} style={{ gap: space.sm }}>
            {i > 0 ? <Divider /> : null}
            <Txt bold>{`${b.room_name} · ${t('common.nights_count', { n: diffDays(b.start_date, b.end_date) })}`}</Txt>
            <Txt variant="small">{t('booking.ical_block', { channel: b.channel_name, from: b.start_date, to: b.end_date })}</Txt>
            {note(b) ? (
              <Txt variant="small" color={colors.warn} testID={`ical-note-${b.start_date}`}>
                {note(b)}
              </Txt>
            ) : null}
            {b.free ? null : <Txt variant="small" color={colors.warn}>{t('booking.ical_overlaps')}</Txt>}
            <Row>
              {b.free ? <Btn small kind={b.plain ? 'primary' : 'secondary'} testID={`ical-add-${b.start_date}`} label={t('booking.ical_add')} onPress={() => void addOne(b)} style={{ flex: 1 }} /> : null}
              <Btn
                small
                kind={b.free ? 'ghost' : 'secondary'}
                label={t('booking.ical_add_details')}
                onPress={() => router.push(`/booking/new?room=${b.room_id}&date=${b.start_date}&until=${b.end_date}&channel=${b.channel_id}`)}
                style={{ flex: 1 }}
              />
            </Row>
          </View>
        ))}
        {all.length > 1 ? <Btn testID="ical-add-all" label={t('booking.ical_add_all', { n: all.length })} onPress={() => void addAll(all)} /> : null}
      </>
    );
  };

  // After a paste, this calendar's stays are offered right under the link; all others at the top.
  const fresh = reading?.key === key && reading.done;
  const here = fresh ? unknown.filter((b) => b.channel_id === channel.id && b.room_id === room.id) : [];
  const elsewhere = unknown.filter((b) => !here.includes(b));
  // Nights the platform closed are kept as taken, but they are not stays.
  const found = coming.filter((b) => b.channel_id === channel.id && b.room_id === room.id && b.kind !== 'closed').length;

  const refresh = async () => {
    setBusy(true);
    try {
      const r = await pollIcalFeeds(ctx);
      const left = listGoneStays(ctx).length;
      const result = r.feeds > 0 && r.failed === r.feeds ? t('booking.ical_offline') : t('booking.ical_result', { feeds: r.feeds, added: r.added, failed: r.failed });
      await notify(left > 0 ? `${result}\n${t('booking.ical_gone_count', { n: left })}` : result);
    } finally {
      setBusy(false);
    }
  };

  /** The platform no longer shows this booking: the owner cancels it here, or keeps it. Never by itself. */
  const cancelGone = async (g: GoneStay) => {
    if (!(await confirm(`${g.guestName} · ${g.roomName} · ${g.checkIn} → ${g.checkOut}`, { title: t('booking.ical_gone_cancel_confirm'), confirmLabel: t('booking.cancel_booking'), danger: true }))) return;
    act(() => cancelBooking(ctx, g.bookingId, { reason: t('booking.ical_gone_reason', { channel: g.channelName }) }));
  };

  const copyMine = async () => {
    setBusy(true);
    try {
      const roomLink = links[room.id] ?? (await roomCalendarLink(ctx, room.id));
      setLinks((l) => ({ ...l, [room.id]: roomLink }));
      const done = await shareLink(forPlatform(roomLink));
      if (done === 'copied') await notify(t('booking.ical_copied', { channel: channel.name }));
      if (done === 'failed') await notify(t('booking.ical_copy_failed'));
    } catch (e) {
      await notify(t('booking.ical_link_error', { message: errorMessage(e, t) }));
    } finally {
      setBusy(false);
    }
  };

  const openPlatform = home ? <Btn small kind="secondary" testID={`ical-open-${where}`} label={t('booking.ical_open', { channel: channel.name })} onPress={() => void Linking.openURL(home)} /> : null;

  return (
    <Screen footer={<Btn testID="ical-refresh" label={t('booking.ical_refresh')} disabled={busy || feeds.length === 0} onPress={() => void refresh()} />}>
      <Stack.Screen options={{ title: t('booking.ical_title') }} />
      <Info text={t('booking.ical_hint')} />

      {added > 0 ? <Banner tone="ok" text={t('booking.ical_added', { n: added })} action={t('common.tab_calendar')} onPress={() => router.push('/calendar')} /> : null}

      {gone.map((g) => (
        <Card key={g.bookingId} testID={`ical-gone-${g.checkIn}`} style={{ borderColor: colors.warn, borderWidth: 2 }}>
          <Txt bold>{`${g.guestName} · ${g.roomName} · ${g.checkIn} → ${g.checkOut}`}</Txt>
          <Txt>{t('booking.ical_gone', { channel: g.channelName })}</Txt>
          <Row>
            <Btn small kind="secondary" testID="ical-gone-cancel" label={t('booking.ical_gone_cancel')} onPress={() => void cancelGone(g)} style={{ flex: 1 }} />
            <Btn small kind="ghost" testID="ical-gone-keep" label={t('booking.ical_gone_keep')} onPress={() => act(() => keepGoneStay(ctx, g.bookingId))} style={{ flex: 1 }} />
          </Row>
        </Card>
      ))}

      {elsewhere.some((b) => b.kind !== 'closed') ? (
        <Section title={t('booking.ical_unknown')}>
          <Card testID="ical-unknown">{stays(elsewhere.filter((b) => b.kind !== 'closed'))}</Card>
        </Section>
      ) : null}
      {elsewhere.some((b) => b.kind === 'closed') ? (
        <Section title={t('booking.ical_closed_title')}>
          <Card testID="ical-closed">{stays(elsewhere.filter((b) => b.kind === 'closed'))}</Card>
        </Section>
      ) : null}

      {rooms.length > 1 ? <Chips testID="ical-room" label={t('booking.ical_room')} value={room.id} options={rooms.map((r) => ({ value: r.id, label: r.name }))} onChange={setRoomId} /> : null}
      <Chips testID="ical-channel" label={t('booking.ical_platform')} value={channel.id} options={channels.map((c) => ({ value: c.id, label: channelName(c.name, lang) }))} onChange={setChannelId} />

      <Section title={t('booking.ical_in_title')}>
        <Card testID="ical-in">
          <Txt variant="small">{t(`booking.ical_in_${where}`, { channel: channel.name })}</Txt>
          {openPlatform}
          <Field
            testID={`ical-url-${room.name}`}
            label={t('booking.ical_paste')}
            value={value}
            onChangeText={(v) => {
              setDrafts({ ...drafts, [key]: v });
              // A pasted link arrives in one go: read it now, without waiting for "Save" or "Check now".
              if (v.length - value.length > 10 && /^https:\/\/\S+$/i.test(v.trim())) void save(v);
            }}
            onBlur={() => void save()}
            placeholder="https://…"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            hint={feed ? (feed.last_fetched_at ? t('booking.ical_last', { when: feed.last_fetched_at.slice(0, 16).replace('T', ' ') }) : t('booking.ical_never')) : undefined}
          />
          {feed?.last_error?.startsWith(EMPTY_FEED_MARK) ? (
            <Banner text={t('booking.ical_empty_kept', { channel: channel.name })} />
          ) : feed?.last_error ? (
            <Banner tone="danger" text={t('booking.ical_error', { message: readProblem ? t(readProblem) : feed.last_error })} />
          ) : null}
          {drafts[key] !== undefined ? <Btn small label={t('common.save')} onPress={() => void save()} /> : null}
          {reading?.key === key && !feed?.last_error ? (
            <Txt bold testID="ical-found">
              {!reading.done ? t('booking.ical_reading') : found === 0 ? t('booking.ical_found_none') : t('booking.ical_found', { found, fresh: here.filter((b) => b.kind !== 'closed').length })}
            </Txt>
          ) : null}
          {here.length > 0 ? stays(here) : null}
        </Card>
      </Section>

      <Section title={t('booking.ical_out_title')} info={t('booking.ical_out_hint')}>
        <Card testID="ical-out">
          {out.state === 'ready' ? (
            <>
              <Txt variant="small">{t(`booking.ical_out_${where}`, { channel: channel.name })}</Txt>
              <Btn testID="ical-copy" label={t(Platform.OS === 'web' ? 'booking.ical_copy' : 'booking.ical_share')} disabled={busy} onPress={() => void copyMine()} />
              {myLink ? (
                <Txt variant="small" color={colors.text} selectable testID="ical-my-link">
                  {myLink}
                </Txt>
              ) : null}
              {openPlatform}
              <Txt variant="small">{t('booking.ical_delay', { channel: channel.name })}</Txt>
            </>
          ) : out.state === 'loading' ? null : (
            <>
              <Txt>{t(out.state === 'lapsed' ? 'booking.ical_out_lapsed' : 'booking.ical_out_needs_cloud')}</Txt>
              {cloudConfigured ? <Btn small kind="secondary" testID="ical-to-cloud" label={t('booking.ical_to_cloud')} onPress={() => router.push('/cloud')} /> : null}
            </>
          )}
        </Card>
      </Section>
    </Screen>
  );
}
