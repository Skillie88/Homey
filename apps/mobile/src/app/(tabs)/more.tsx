import { getProperty, isSyncEnabled, pendingCount } from '@homey/core';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';

import { useApp, useBackupDue, useCan, useQuery, useUser } from '@/lib/app';
import { signOut, webAccount } from '@/lib/cloudSession';
import { wipeDatabase } from '@/platform/database';
import { demoRestart, isDemo } from '@/platform/demo';
import { hasPin } from '@/platform/security';
import { versionName } from '@/platform/update';
import { Btn, Card, Divider, ListItem, Screen, Section, Txt } from '@/ui';

interface Item {
  id: string;
  glyph: string;
  label: string;
  sub?: string;
  href: string;
  tone?: 'danger';
}

export default function MoreScreen() {
  const { t, lock, lang } = useApp();
  const owner = useCan('settings');
  const profit = useCan('profit');
  const manage = useCan('bookings');
  const website = useCan('website');
  const user = useUser();
  const property = useQuery((ctx) => getProperty(ctx));
  const backupDue = useBackupDue();
  const [pin, setPin] = useState(false);

  useFocusEffect(
    useCallback(() => {
      void hasPin().then(setPin);
    }, []),
  );

  const daily: Item[] = manage
    ? [
        { id: 'guests', glyph: '🧳', label: t('settings.menu_guests'), href: '/guests' },
        { id: 'expenses', glyph: '🧾', label: t('settings.menu_costs'), href: '/expenses' },
        { id: 'inventory', glyph: '📦', label: t('settings.menu_stock'), href: '/inventory' },
        { id: 'rates', glyph: '💱', label: t('settings.menu_rates'), href: '/rates' },
        ...(profit ? [{ id: 'forecast', glyph: '🔮', label: t('dash.forecast_title'), href: '/forecast' }] : []),
        ...(profit ? [{ id: 'accountant', glyph: '📒', label: t('dash.accountant_view'), href: '/accountant' }] : []),
        ...(website ? [{ id: 'website', glyph: '🌐', label: t('cloud.site_title'), href: '/website' }] : []),
      ]
    : [];
  const setup: Item[] = [
    { id: 'property', glyph: '🏡', label: t('settings.property_title'), href: '/settings/property' },
    { id: 'rooms', glyph: '🛏', label: t('settings.rooms_title'), href: '/settings/rooms' },
    { id: 'extras', glyph: '🍳', label: t('settings.extras_title'), href: '/settings/extras' },
    { id: 'channels', glyph: '🌍', label: t('settings.channels_title'), href: '/settings/channels' },
    { id: 'ical', glyph: '🗓', label: t('booking.ical_title'), href: '/ical' },
    { id: 'fixed-costs', glyph: '📅', label: t('settings.fixed_title'), href: '/settings/fixed-costs' },
    { id: 'utilities', glyph: '⚡', label: t('settings.util_title'), href: '/settings/utilities' },
    { id: 'taxes', glyph: '％', label: t('settings.taxes_title'), sub: t('settings.taxes_menu_hint'), href: '/settings/taxes' },
    { id: 'accounts', glyph: '🗂', label: t('settings.accounts_title'), href: '/settings/accounts' },
  ];
  const safety: Item[] = [
    { id: 'backup', glyph: '💾', label: t('settings.backup_title'), sub: backupDue ? t('settings.backup_overdue') : undefined, href: '/settings/backup', tone: backupDue ? 'danger' : undefined },
    { id: 'security', glyph: '🔒', label: t('settings.security_title'), href: '/settings/security' },
    { id: 'audit', glyph: '🕵', label: t('settings.audit_title'), href: '/settings/audit' },
    { id: 'cloud', glyph: '☁', label: t('settings.cloud_title'), href: '/cloud' },
  ];
  const about: Item = { id: 'about', glyph: 'ℹ', label: t('settings.about_title'), sub: t('settings.version', { version: versionName }), href: '/settings/about' };

  // Browser: signing out also removes this browser's copy, but only when the account holds everything
  // already. Changes that have not reached the account stay here until they have.
  const safeToRemove = useQuery((ctx) => isSyncEnabled(ctx.db) && pendingCount(ctx.db) === 0);
  const leave = async () => {
    if (safeToRemove) await wipeDatabase();
    await signOut();
    globalThis.location?.assign(`/${lang}`);
  };

  const group = (title: string, items: Item[]) =>
    items.length === 0 ? null : (
      <Section title={title}>
        <Card>
          {items.map((item, i) => (
            <View key={item.id}>
              {i > 0 ? <Divider /> : null}
              <ListItem testID={`more-${item.id}`} left={item.glyph} title={item.label} subtitle={item.sub} right="›" tone={item.tone} onPress={() => router.push(item.href as never)} />
            </View>
          ))}
        </Card>
      </Section>
    );

  return (
    <Screen>
      <Card>
        <Txt variant="h2">{property.name}</Txt>
        <Txt variant="small">
          {user.name} · {t(`settings.role_${user.role}`)}
        </Txt>
      </Card>
      {group(t('settings.group_daily'), daily)}
      {owner ? group(t('settings.group_setup'), setup) : null}
      {owner ? group(t('settings.group_safety'), safety) : null}
      {group(t('settings.group_app'), [about])}
      {isDemo ? (
        <Section title={t('settings.demo_title')}>
          <Btn testID="demo-restart" kind="secondary" label={t('settings.demo_restart')} onPress={() => demoRestart(true, lang)} />
          <Btn testID="demo-empty" kind="ghost" label={t('settings.demo_empty')} onPress={() => demoRestart(false, lang)} />
        </Section>
      ) : null}
      {webAccount ? <Btn testID="web-sign-out" kind="ghost" label={t('cloud.sign_out')} onPress={() => void leave()} /> : null}
      {pin ? <Btn testID="lock-now" kind="ghost" label={`🔒 ${t('settings.lock_now')}`} onPress={lock} /> : null}
    </Screen>
  );
}
