import { diffDays, listChannels, listIcalBlocks, listIcalFeeds, listRooms, setIcalFeed } from '@homey/core';
import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { useAction, useCan, useCtx, useQuery, useT } from '@/lib/app';
import { pollIcalFeeds } from '@/lib/cloud';
import { Banner, Btn, Card, Chips, Divider, Empty, Field, ListItem, Screen, Section, Txt } from '@/ui';
import { notify } from '@/ui/dialogs';

/** Channel calendars: occupied dates only. They feed double-booking warnings and "unknown booking" prompts. */
export default function IcalScreen() {
  const t = useT();
  const ctx = useCtx();
  const act = useAction();
  const allowed = useCan('settings');
  const channels = useQuery((c) => listChannels(c).filter((x) => x.kind === 'ota'));
  const rooms = useQuery((c) => listRooms(c));
  const feeds = useQuery((c) => listIcalFeeds(c));
  const unknown = useQuery((c) => listIcalBlocks(c, { from: c.today(), unknownOnly: true }));
  const [channelId, setChannelId] = useState<string | null>(channels[0]?.id ?? null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const feedFor = (roomId: string) => feeds.find((f) => f.channel_id === channelId && f.room_id === roomId);
  const key = (roomId: string) => `${channelId}|${roomId}`;

  const save = (roomId: string) => {
    const url = drafts[key(roomId)];
    if (url === undefined || !channelId) return;
    if (act(() => (setIcalFeed(ctx, { channelId, roomId, url }), true))) setDrafts(({ [key(roomId)]: _, ...rest }) => rest);
  };

  const refresh = async () => {
    setBusy(true);
    try {
      const r = await pollIcalFeeds(ctx);
      await notify(r.feeds > 0 && r.failed === r.feeds ? t('booking.ical_offline') : t('booking.ical_result', { feeds: r.feeds, added: r.added, failed: r.failed }));
    } finally {
      setBusy(false);
    }
  };

  if (!allowed) return <Empty text={t('common.none')} />;

  return (
    <Screen footer={<Btn testID="ical-refresh" label={t('booking.ical_refresh')} disabled={busy || feeds.length === 0} onPress={() => void refresh()} />}>
      <Stack.Screen options={{ title: t('booking.ical_title') }} />
      <Txt variant="small">{t('booking.ical_hint')}</Txt>

      <Section title={t('booking.ical_unknown')}>
        {unknown.length === 0 ? (
          <Txt variant="small">{t('booking.ical_none')}</Txt>
        ) : (
          <Card>
            {unknown.map((b, i) => (
              <View key={b.id}>
                {i > 0 ? <Divider /> : null}
                <ListItem
                  title={`${b.room_name} · ${t('common.nights_count', { n: diffDays(b.start_date, b.end_date) })}`}
                  subtitle={t('booking.ical_block', { channel: b.channel_name, from: b.start_date, to: b.end_date })}
                  right={`${t('booking.ical_add_details')} ›`}
                  onPress={() => router.push(`/booking/new?room=${b.room_id}&date=${b.start_date}&until=${b.end_date}&channel=${b.channel_id}`)}
                />
              </View>
            ))}
          </Card>
        )}
      </Section>

      <Chips testID="ical-channel" value={channelId} options={channels.map((c) => ({ value: c.id, label: c.name }))} onChange={setChannelId} />
      {rooms.map((r) => {
        const feed = feedFor(r.id);
        const value = drafts[key(r.id)] ?? feed?.url ?? '';
        return (
          <Card key={r.id}>
            <Field
              testID={`ical-url-${r.name}`}
              label={t('booking.ical_url', { room: r.name })}
              value={value}
              onChangeText={(v) => setDrafts({ ...drafts, [key(r.id)]: v })}
              onBlur={() => save(r.id)}
              placeholder="https://…"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              hint={feed ? (feed.last_fetched_at ? t('booking.ical_last', { when: feed.last_fetched_at.slice(0, 16).replace('T', ' ') }) : t('booking.ical_never')) : undefined}
            />
            {feed?.last_error ? <Banner tone="danger" text={t('booking.ical_error', { message: feed.last_error })} /> : null}
            {drafts[key(r.id)] !== undefined ? <Btn small label={t('common.save')} onPress={() => save(r.id)} /> : null}
          </Card>
        );
      })}
    </Screen>
  );
}
