import { type BookingView, addDays, findOverlaps, listBookings, listIcalBlocks, listRooms, channelName } from '@homey/core';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { useCtx, useQuery, useApp } from '@/lib/app';
import { Btn, Empty, Row, Txt } from '@/ui';
import { notify } from '@/ui/dialogs';
import { colors, space } from '@/ui/theme';

const DAYS = 14;
const CELL = 46;
const ROW_H = 52;
const NAME_W = 92;

const STATUS_COLOR: Record<string, string> = { confirmed: '#BFE3DE', checked_in: colors.primary, checked_out: '#C9CFCC' };

export default function CalendarScreen() {
  const { t, lang } = useApp();
  const ctx = useCtx();
  const [start, setStart] = useState(() => addDays(ctx.today(), -1));
  const days = useMemo(() => Array.from({ length: DAYS }, (_, i) => addDays(start, i)), [start]);
  const rooms = useQuery((c) => listRooms(c));
  const bookings = useQuery((c) => listBookings(c, { from: start, to: addDays(start, DAYS), status: ['confirmed', 'checked_in', 'checked_out'] }), [start]);
  // Nights a channel calendar says are taken but the app has no booking for.
  const blocks = useQuery((c) => listIcalBlocks(c, { from: start, to: addDays(start, DAYS), unknownOnly: true }), [start]);
  const today = ctx.today();

  const byRoom = useMemo(() => {
    const map = new Map<string, BookingView[]>();
    for (const b of bookings) map.set(b.room_id, [...(map.get(b.room_id) ?? []), b]);
    return map;
  }, [bookings]);
  const clashes = useMemo(() => new Set(bookings.filter((b) => findOverlaps(ctx, b.room_id, b.check_in, b.check_out, b.id).length > 0).map((b) => b.id)), [bookings, ctx]);

  if (rooms.length === 0) return <Empty text={t('booking.calendar_empty')} />;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Row style={{ padding: space.md, alignItems: 'center', justifyContent: 'space-between' }}>
        <Btn small kind="ghost" label="‹" onPress={() => setStart(addDays(start, -7))} />
        <Btn small kind="secondary" label={t('common.today')} onPress={() => setStart(addDays(today, -1))} />
        <Btn small kind="ghost" label="›" onPress={() => setStart(addDays(start, 7))} />
      </Row>
      <ScrollView>
        <View style={{ flexDirection: 'row' }}>
          <View style={{ width: NAME_W }}>
            <View style={{ height: 44 }} />
            {rooms.map((r) => (
              <View key={r.id} style={{ height: ROW_H, justifyContent: 'center', paddingHorizontal: space.sm, borderTopWidth: 1, borderColor: colors.border }}>
                {/* Room names run longer in Sinhala and Tamil: smaller and up to three lines, never cut off. */}
                <Txt variant="small" bold color={colors.text} numberOfLines={3} style={{ fontSize: 11, lineHeight: 14 }}>
                  {r.name}
                </Txt>
              </View>
            ))}
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator>
            <View>
              <View style={{ flexDirection: 'row', height: 44 }}>
                {days.map((d) => (
                  <View key={d} style={{ width: CELL, alignItems: 'center', justifyContent: 'center', backgroundColor: d === today ? colors.primarySoft : undefined }}>
                    <Txt variant="small" bold={d === today} color={colors.text}>
                      {d.slice(8)}
                    </Txt>
                    <Txt variant="small" style={{ fontSize: 10, lineHeight: 12 }}>
                      {d.slice(5, 7)}
                    </Txt>
                  </View>
                ))}
              </View>
              {rooms.map((r) => (
                <View key={r.id} style={{ flexDirection: 'row', height: ROW_H, borderTopWidth: 1, borderColor: colors.border }}>
                  {days.map((d) => {
                    const here = (byRoom.get(r.id) ?? []).filter((b) => b.check_in <= d && b.check_out > d);
                    const b = here[0];
                    const clash = here.length > 1 || (b && clashes.has(b.id));
                    // Everyone whose stay overlaps this one (a double booking): shown as "+1" and named when tapped.
                    const others = b && clash ? (byRoom.get(r.id) ?? []).filter((o) => o.id !== b.id && o.check_in < b.check_out && o.check_out > b.check_in) : [];
                    const first = b && (b.check_in === d || d === days[0]);
                    const block = b ? undefined : blocks.find((k) => k.room_id === r.id && k.start_date <= d && k.end_date > d);
                    return (
                      <Pressable
                        key={d}
                        testID={`cell-${r.name}-${d}`}
                        onPress={() =>
                          b
                            ? void (others.length > 0
                                ? notify([b, ...others].map((x) => x.guest_name).join(' · '), t('booking.double_booked')).then(() => router.push(`/booking/${b.id}`))
                                : router.push(`/booking/${b.id}`))
                            : block
                              ? router.push(`/booking/new?room=${r.id}&date=${block.start_date}&until=${block.end_date}&channel=${block.channel_id}`)
                              : router.push(`/booking/new?room=${r.id}&date=${d}`)
                        }
                        style={{
                          width: CELL,
                          borderLeftWidth: 1,
                          borderColor: colors.border,
                          backgroundColor: clash ? colors.danger : b ? STATUS_COLOR[b.status] : block ? colors.warnSoft : d === today ? '#EEF7F5' : colors.card,
                          borderBottomWidth: block ? 3 : 0,
                          borderBottomColor: colors.warn,
                          justifyContent: 'center',
                          paddingHorizontal: 2,
                        }}>
                        {first ? (
                          <Txt variant="small" bold numberOfLines={2} color={clash || b.status === 'checked_in' ? colors.white : colors.text} style={{ fontSize: 11, lineHeight: 14 }}>
                            {others.length > 0 ? `${b.guest_name} +${others.length}` : b.guest_name}
                          </Txt>
                        ) : block && (block.start_date === d || d === days[0]) ? (
                          <Txt variant="small" bold numberOfLines={2} color={colors.warn} style={{ fontSize: 11, lineHeight: 14 }}>
                            {block.kind === 'closed' ? '✕' : '?'} {channelName(block.channel_name, lang)}
                          </Txt>
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </View>
          </ScrollView>
        </View>
      </ScrollView>
      <View style={{ padding: space.md }}>
        <Btn label={`+ ${t('today.new_booking')}`} onPress={() => router.push('/booking/new')} />
      </View>
    </View>
  );
}
