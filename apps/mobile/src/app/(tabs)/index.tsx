import { BACKUP_REMINDER_DAYS, type TodayBooking, backupAgeDays, todayOverview } from '@homey/core';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';

import { useCan, useQuery, useT } from '@/lib/app';
import { hasPin } from '@/platform/security';
import { Banner, Btn, Card, Divider, Empty, ListItem, Screen, Section, money } from '@/ui';

export default function TodayScreen() {
  const t = useT();
  const canBook = useCan('bookings');
  const o = useQuery((ctx) => todayOverview(ctx));
  const backupAge = useQuery((ctx) => backupAgeDays(ctx.db, ctx.now()));
  const [pinSet, setPinSet] = useState(true);
  useFocusEffect(
    useCallback(() => {
      void hasPin().then(setPinSet);
    }, []),
  );
  const open = (b: TodayBooking) => router.push(`/booking/${b.id}`);
  const due = (b: TodayBooking) => (b.dueBase > 0 ? t('today.owes', { amount: money(b.dueBase) }) : null);

  const list = (title: string, rows: TodayBooking[], sub: (b: TodayBooking) => string) =>
    rows.length === 0 ? null : (
      <Section title={`${title} (${rows.length})`}>
        <Card>
          {rows.map((b, i) => (
            <View key={b.id}>
              {i > 0 ? <Divider /> : null}
              <ListItem testID={`booking-${b.guest_name}`} title={b.guest_name} subtitle={`${b.room_name} · ${sub(b)}`} right={due(b)} rightSub={b.channel_name} tone={b.dueBase > 0 ? 'danger' : undefined} onPress={() => open(b)} />
            </View>
          ))}
        </Card>
      </Section>
    );

  const attention = [
    canBook && backupAge !== null && backupAge >= BACKUP_REMINDER_DAYS ? <Banner key="b" tone="danger" text={t('today.backup_due', { days: backupAge })} action={t('common.ok')} onPress={() => router.push('/settings/backup')} /> : null,
    canBook && o.draftExpenses > 0 ? <Banner key="d" text={t('today.drafts', { n: o.draftExpenses })} action={t('common.ok')} onPress={() => router.push('/expenses')} /> : null,
    canBook && o.unpaidBills > 0 ? <Banner key="u" text={t('today.bills', { amount: money(o.unpaidBills) })} action={t('common.ok')} onPress={() => router.push('/expenses')} /> : null,
    !pinSet ? <Banner key="p" tone="ok" text={t('today.set_pin')} action={t('common.ok')} onPress={() => router.push('/settings/security')} /> : null,
    canBook && o.lowStock > 0 ? <Banner key="s" text={t('today.low_stock', { n: o.lowStock })} action={t('common.ok')} onPress={() => router.push('/inventory')} /> : null,
  ].filter(Boolean);
  const empty = o.arrivals.length + o.inHouse.length + o.departures.length + o.unpaid.length === 0;

  return (
    <Screen
      footer={
        canBook ? (
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Btn testID="new-booking" label={`+ ${t('today.new_booking')}`} onPress={() => router.push('/booking/new')} style={{ flex: 2 }} />
            <Btn testID="quick-sale" kind="secondary" label={t('today.quick_sale')} onPress={() => router.push('/sale')} style={{ flex: 1 }} />
          </View>
        ) : null
      }>
      {attention.length > 0 ? <Section title={t('today.attention')}>{attention}</Section> : null}
      {list(t('today.arrivals'), o.arrivals, (b) => (b.check_in < o.date ? t('today.late_arrival', { date: b.check_in }) : t('today.stays', { from: b.check_in, to: b.check_out })))}
      {list(t('today.departures'), o.departures, (b) => t('today.leaves', { date: b.check_out }))}
      {list(t('today.in_house'), o.inHouse, (b) => t('today.leaves', { date: b.check_out }))}
      {list(t('today.unpaid'), o.unpaid, (b) => t('today.stays', { from: b.check_in, to: b.check_out }))}
      {empty ? <Empty text={t('today.nothing')} /> : null}
    </Screen>
  );
}
