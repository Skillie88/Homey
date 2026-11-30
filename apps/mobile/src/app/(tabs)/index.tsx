import { BACKUP_REMINDER_DAYS, channelName, type SaleView, type TodayBooking, backupAgeDays, defaultExtraName, listChannels, listGoneStays, listIcalFeeds, listSales, todayOverview } from '@homey/core';
import { type Href, router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Platform, View } from 'react-native';

import { useApp, useCan, useQuery, useT } from '@/lib/app';
import { hasPin } from '@/platform/security';
import { dismissSetupTodo, openTodos, takeOpenNow, todoHref } from '@/lib/setupTodo';
import { Banner, Btn, Card, Divider, Empty, ListItem, Screen, Section, Txt, money } from '@/ui';
import { UpdateCard } from '@/ui/UpdateCard';

export default function TodayScreen() {
  const t = useT();
  const { lang } = useApp();
  const canBook = useCan('bookings');
  // Staff sell to walk-ins too (docs/03 B3a): only a new booking needs owner or manager.
  const canSell = useCan('extras');
  const o = useQuery((ctx) => todayOverview(ctx));
  // Walk-in sales of the day are listed with the guests who leave today.
  const sales = useQuery((ctx) => listSales(ctx));
  const backupAge = useQuery((ctx) => backupAgeDays(ctx.db, ctx.now()));
  // Platforms are in use but no calendar is linked yet: offer it once (tapping it also puts it away).
  const { db } = useApp();
  const canSet = useCan('settings');
  const canSite = useCan('website');
  // "Finish setting up": what the owner said yes to in the set-up and has not done yet.
  const todos = useQuery((ctx) => {
    const names = Object.fromEntries(listChannels(ctx).map((c) => [c.key, c.name]));
    return openTodos(ctx)
      .filter((i) => (i === 'website' ? canSite : canSet))
      .map((i) => ({ id: i, label: i === 'website' ? t('today.finish_website') : t('setup.bookings_connect', { channel: names[i.slice('calendar:'.length)] ?? '' }) }));
  }, [t, canSite, canSet]);
  const linkCalendars = useQuery((ctx) => ctx.db.getMeta('calendar_offer_seen') !== '1' && listIcalFeeds(ctx).length === 0 && ctx.db.scalar<number>("SELECT COUNT(*) FROM channels WHERE property_id = ? AND kind = 'ota' AND archived = 0", [ctx.propertyId], 0) > 0);
  // Platform bookings that their platform's calendar no longer shows: the owner decides on Platform calendars.
  const gone = useQuery((ctx) => listGoneStays(ctx).length);
  const openCalendars = () => {
    db?.tx(() => db.setMeta('calendar_offer_seen', '1'));
    router.push('/ical');
  };
  const [pinSet, setPinSet] = useState(true);
  useFocusEffect(
    useCallback(() => {
      void hasPin().then(setPinSet);
      // The owner chose "Connect … calendar" at the end of the set-up: open that screen once. The
      // rest stays on the "Finish setting up" card.
      const next = db ? takeOpenNow(db) : null;
      if (next) router.push(todoHref(next) as Href);
    }, [db]),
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
              <ListItem testID={`booking-${b.guest_name}`} title={b.guest_name} subtitle={`${b.room_name} · ${sub(b)}`} right={due(b)} rightSub={channelName(b.channel_name, lang)} tone={b.dueBase > 0 ? 'danger' : undefined} onPress={() => open(b)} />
            </View>
          ))}
        </Card>
      </Section>
    );

  /** "10:42 · 2 × Cola, Fanta" */
  const soldText = (s: SaleView) =>
    `${s.time} · ${s.lines.map((l) => `${l.qtyMilli !== 1000 ? `${l.qtyMilli / 1000} × ` : ''}${defaultExtraName(l.key, l.name, lang) ?? l.name ?? ''}`).join(', ')}`;
  const departures =
    o.departures.length + sales.length === 0 ? null : (
      <Section title={`${sales.length > 0 ? t('today.departures_sales') : t('today.departures')} (${o.departures.length + sales.length})`}>
        <Card testID="today-departures">
          {o.departures.map((b, i) => (
            <View key={b.id}>
              {i > 0 ? <Divider /> : null}
              <ListItem testID={`booking-${b.guest_name}`} title={b.guest_name} subtitle={`${b.room_name} · ${t(b.check_out < o.date ? 'today.should_have_left' : 'today.leaves', { date: b.check_out })}`} subtitleTone={b.check_out < o.date ? 'warn' : undefined} right={due(b)} rightSub={channelName(b.channel_name, lang)} tone={b.dueBase > 0 ? 'danger' : undefined} onPress={() => open(b)} />
            </View>
          ))}
          {sales.map((s, i) => (
            <View key={s.id}>
              {i > 0 || o.departures.length > 0 ? <Divider /> : null}
              <ListItem testID={`sale-row-${i}`} left="🛒" title={soldText(s)} right={money(s.totalBase)} rightSub={s.tip > 0 ? t('today.sale_tip', { amount: money(s.tip) }) : null} onPress={() => router.push(`/sale/${s.id}`)} />
            </View>
          ))}
        </Card>
      </Section>
    );

  const attention = [
    canBook && backupAge !== null && backupAge >= BACKUP_REMINDER_DAYS ? <Banner key="b" tone="danger" text={t('today.backup_due', { days: backupAge })} action={t('common.ok')} onPress={() => router.push('/settings/backup')} /> : null,
    canBook && o.draftExpenses > 0 ? <Banner key="d" text={t('today.drafts', { n: o.draftExpenses })} action={t('common.ok')} onPress={() => router.push('/expenses')} /> : null,
    canBook && o.unpaidBills > 0 ? <Banner key="u" text={t('today.bills', { amount: money(o.unpaidBills) })} action={t('common.ok')} onPress={() => router.push('/expenses')} /> : null,
    canSet && gone > 0 ? <Banner key="g" tone="danger" text={t('booking.ical_gone_count', { n: gone })} action={t('common.ok')} onPress={() => router.push('/ical')} /> : null,
    linkCalendars && canSet && Platform.OS !== 'web' ? <Banner key="c" tone="ok" text={t('today.link_calendars')} action={t('common.ok')} onPress={openCalendars} /> : null,
    // The browser version has no PIN (it is the demo), so it does not ask for one.
    !pinSet && Platform.OS !== 'web' ? <Banner key="p" tone="ok" text={t('today.set_pin')} action={t('common.ok')} onPress={() => router.push('/settings/security')} /> : null,
    canBook && o.lowStock > 0 ? <Banner key="s" text={t('today.low_stock', { n: o.lowStock })} action={t('common.ok')} onPress={() => router.push('/inventory')} /> : null,
  ].filter(Boolean);
  const empty = o.arrivals.length + o.inHouse.length + o.departures.length + o.unpaid.length + sales.length === 0;

  return (
    <Screen
      footer={
        canBook || canSell ? (
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {canBook ? <Btn testID="new-booking" label={`+ ${t('today.new_booking')}`} onPress={() => router.push('/booking/new')} style={{ flex: 2 }} /> : null}
            {canSell ? <Btn testID="quick-sale" kind="secondary" label={t('today.quick_sale')} onPress={() => router.push('/sale')} style={{ flex: 1 }} /> : null}
          </View>
        ) : null
      }>
      <UpdateCard />
      {todos.length > 0 ? (
        <Card testID="setup-todo">
          <Txt bold>{t('today.finish_title')}</Txt>
          {todos.map((x) => (
            <Btn key={x.id} small kind="secondary" testID={`todo-${x.id.replace(':', '-')}`} label={x.label} onPress={() => router.push(todoHref(x.id) as Href)} />
          ))}
          <Btn small kind="ghost" testID="todo-hide" label={t('today.finish_hide')} onPress={() => db && dismissSetupTodo(db)} />
        </Card>
      ) : null}
      {attention.length > 0 ? <Section title={t('today.attention')}>{attention}</Section> : null}
      {list(t('today.arrivals'), o.arrivals, (b) => (b.check_in < o.date ? t('today.late_arrival', { date: b.check_in }) : t('today.stays', { from: b.check_in, to: b.check_out })))}
      {departures}
      {list(t('today.in_house'), o.inHouse, (b) => t('today.leaves', { date: b.check_out }))}
      {list(t('today.unpaid'), o.unpaid, (b) => t('today.stays', { from: b.check_in, to: b.check_out }))}
      {empty ? <Empty text={t('today.nothing')} /> : null}
    </Screen>
  );
}
