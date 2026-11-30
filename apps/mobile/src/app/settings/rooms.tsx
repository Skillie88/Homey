import { addRoom, addSeasonalRate, archiveSeasonalRate, getPreferredCurrency, listRooms, listSeasonalRates, updateRoom } from '@homey/core';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { useAction, useCan, useQuery, useT } from '@/lib/app';
import { amountOf, Btn, Card, Chips, DateField, Divider, Empty, Field, Info, ListItem, money, MoneyField, Row, Screen, Section, Txt } from '@/ui';
import { confirm, notify } from '@/ui/dialogs';
import { moneyRule } from '@/ui/numbers';
import { useNumberCheck } from '@/ui/useNumbers';

/** A room's price for one night is more than zero. */
const NIGHT = (currency: string) => ({ ...moneyRule(currency, 'positive'), required: true });

const CURRENCIES = ['LKR', 'USD', 'EUR'].map((c) => ({ value: c, label: c }));
interface RoomDraft {
  id: string | null;
  name: string;
  rate: string;
  currency: string;
}
interface SeasonDraft {
  name: string;
  roomId: string;
  start: string;
  end: string;
  rate: string;
  currency: string;
}

export default function RoomsSettings() {
  const t = useT();
  const owner = useCan('settings');
  const act = useAction();
  const check = useNumberCheck();
  const ctx = useQuery((c) => c);
  const rooms = useQuery((c) => listRooms(c));
  const preferred = useQuery((c) => getPreferredCurrency(c.db));
  const seasons = useQuery((c) => listSeasonalRates(c));
  const today = useQuery((c) => c.today());
  const [room, setRoom] = useState<RoomDraft | null>(null);
  const [season, setSeason] = useState<SeasonDraft | null>(null);

  const saveRoom = () => {
    if (!room) return;
    const rate = amountOf(room.rate, room.currency);
    if (!room.name.trim()) return void notify(t('errors.name_required'));
    if (!check([room.rate, NIGHT(room.currency)])) return;
    if (rate === null || rate <= 0) return void notify(t('errors.invalid_amount'));
    const ok = act(() => {
      if (room.id) updateRoom(ctx, room.id, { name: room.name.trim(), base_rate_minor: rate, currency: room.currency });
      else addRoom(ctx, { name: room.name.trim(), baseRateMinor: rate, currency: room.currency });
      return true;
    });
    if (ok) setRoom(null);
  };

  const archiveRoom = async (id: string) => {
    if (!(await confirm(t('settings.room_archive_confirm'), { danger: true, confirmLabel: t('common.remove') }))) return;
    act(() => updateRoom(ctx, id, { archived: 1 }));
    setRoom(null);
  };

  const saveSeason = () => {
    if (!season) return;
    const rate = amountOf(season.rate, season.currency);
    if (!season.name.trim()) return void notify(t('errors.name_required'));
    if (!check([season.rate, NIGHT(season.currency)])) return;
    if (rate === null || rate <= 0) return void notify(t('errors.invalid_amount'));
    const ok = act(() => {
      addSeasonalRate(ctx, { name: season.name.trim(), roomId: season.roomId === 'all' ? null : season.roomId, startDate: season.start, endDate: season.end, rateMinor: rate, currency: season.currency });
      return true;
    });
    if (ok) setSeason(null);
  };

  const roomName = (id: string | null) => (id ? (rooms.find((r) => r.id === id)?.name ?? '—') : t('settings.season_all_rooms'));

  return (
    <Screen>
      <Stack.Screen options={{ title: t('settings.rooms_title') }} />
      {!owner ? (
        <Empty text={t('settings.owner_only')} />
      ) : (
        <>
          <Section title={t('settings.rooms_title')}>
            <Card>
              {rooms.map((r, i) => (
                <View key={r.id}>
                  {i > 0 ? <Divider /> : null}
                  <ListItem testID={`room-${r.name}`} title={r.name} right={money(r.base_rate_minor, r.currency)} rightSub={t('common.per_night')} onPress={() => setRoom({ id: r.id, name: r.name, rate: String(r.base_rate_minor / 100), currency: r.currency })} />
                </View>
              ))}
              {rooms.length === 0 ? <Txt>{t('common.none')}</Txt> : null}
            </Card>
            {room ? (
              <Card testID="room-form">
                <Txt bold>{room.id ? t('settings.room_edit') : t('settings.room_add')}</Txt>
                <Field testID="room-name" label={t('settings.room_name')} value={room.name} onChangeText={(v) => setRoom({ ...room, name: v })} autoFocus />
                <MoneyField testID="room-rate" label={t('settings.room_rate')} currency={room.currency} number={NIGHT(room.currency)} value={room.rate} onChangeText={(v) => setRoom({ ...room, rate: v })} />
                <Chips value={room.currency} options={CURRENCIES} onChange={(v) => setRoom({ ...room, currency: v })} />
                <Row>
                  <Btn kind="ghost" label={t('common.cancel')} onPress={() => setRoom(null)} style={{ flex: 1 }} />
                  <Btn testID="room-save" label={t('common.save')} onPress={saveRoom} style={{ flex: 1 }} />
                </Row>
                {room.id && rooms.length > 1 ? <Btn small kind="ghost" label={t('settings.room_archive')} onPress={() => void archiveRoom(room.id!)} /> : null}
              </Card>
            ) : (
              <Btn testID="room-add" kind="secondary" label={`+ ${t('settings.room_add')}`} onPress={() => setRoom({ id: null, name: '', rate: '', currency: preferred })} />
            )}
          </Section>

          <Section title={t('settings.seasons_title')}>
            <Info text={t('settings.seasons_hint')} />
            <Card>
              {seasons.map((s, i) => (
                <View key={s.id}>
                  {i > 0 ? <Divider /> : null}
                  <ListItem
                    title={s.name}
                    subtitle={`${s.start_date} → ${s.end_date} · ${roomName(s.room_id)}`}
                    right={money(s.rate_minor, s.currency)}
                    rightSub={t('common.remove')}
                    onPress={async () => {
                      if (await confirm(t('settings.season_remove_confirm', { name: s.name }), { danger: true, confirmLabel: t('common.remove') })) act(() => archiveSeasonalRate(ctx, s.id));
                    }}
                  />
                </View>
              ))}
              {seasons.length === 0 ? <Txt>{t('settings.seasons_none')}</Txt> : null}
            </Card>
            {season ? (
              <Card testID="season-form">
                <Field testID="season-name" label={t('settings.season_name')} placeholder={t('settings.season_name_ph')} value={season.name} onChangeText={(v) => setSeason({ ...season, name: v })} />
                <Row>
                  <DateField label={t('settings.season_from')} value={season.start} onChange={(v) => setSeason({ ...season, start: v })} />
                  <DateField label={t('settings.season_to')} value={season.end} onChange={(v) => setSeason({ ...season, end: v })} />
                </Row>
                <Chips label={t('common.room')} value={season.roomId} options={[{ value: 'all', label: t('settings.season_all_rooms') }, ...rooms.map((r) => ({ value: r.id, label: r.name }))]} onChange={(v) => setSeason({ ...season, roomId: v })} />
                <MoneyField testID="season-rate" label={t('settings.room_rate')} currency={season.currency} number={NIGHT(season.currency)} value={season.rate} onChangeText={(v) => setSeason({ ...season, rate: v })} />
                <Chips value={season.currency} options={CURRENCIES} onChange={(v) => setSeason({ ...season, currency: v })} />
                <Row>
                  <Btn kind="ghost" label={t('common.cancel')} onPress={() => setSeason(null)} style={{ flex: 1 }} />
                  <Btn testID="season-save" label={t('common.save')} onPress={saveSeason} style={{ flex: 1 }} />
                </Row>
              </Card>
            ) : (
              <Btn testID="season-add" kind="secondary" label={`+ ${t('settings.season_add')}`} onPress={() => setSeason({ name: '', roomId: 'all', start: today, end: today, rate: '', currency: preferred })} />
            )}
          </Section>
        </>
      )}
    </Screen>
  );
}
