import { Tabs } from 'expo-router';
import { Image, Platform, Pressable, Text } from 'react-native';

import { useApp, useCan } from '@/lib/app';
import { demoHome } from '@/platform/demo';
import { LangButton } from '@/ui/LangButton';
import { colors, fontFor } from '@/ui/theme';

const tabIcon = (glyph: string) =>
  function TabIcon({ focused }: { focused: boolean }) {
    return <Text style={{ fontSize: 20, opacity: focused ? 1 : 0.55 }}>{glyph}</Text>;
  };

export default function TabsLayout() {
  const { t, lang } = useApp();
  const profit = useCan('profit');
  const bookings = useCan('bookings');
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.primary },
        headerTintColor: colors.white,
        headerTitleStyle: { fontFamily: fontFor(lang, true), fontWeight: '700' },
        headerRight: () => <LangButton light />,
        // In a browser the Homesty mark in the top left corner leads back to the website.
        headerLeft: Platform.OS === 'web'
          ? () => (
              <Pressable testID="demo-home" accessibilityRole="link" accessibilityLabel="Homesty" onPress={() => demoHome(lang)} hitSlop={8} style={{ marginLeft: 12 }}>
                <Image source={require('../../../assets/favicon.png')} style={{ width: 30, height: 30, borderRadius: 8 }} />
              </Pressable>
            )
          : undefined,
        tabBarActiveTintColor: colors.primaryDark,
        tabBarInactiveTintColor: colors.muted,
        tabBarLabelStyle: { fontFamily: fontFor(lang), fontSize: 11 },
        tabBarStyle: { minHeight: 60 },
      }}>
      <Tabs.Screen name="index" options={{ title: t('common.tab_today'), tabBarIcon: tabIcon('🏠'), tabBarButtonTestID: 'tab-today' }} />
      <Tabs.Screen name="calendar" options={{ title: t('common.tab_calendar'), tabBarIcon: tabIcon('📅'), href: bookings ? undefined : null, tabBarButtonTestID: 'tab-calendar' }} />
      <Tabs.Screen name="money" options={{ title: t('common.tab_money'), tabBarIcon: tabIcon('💰'), href: bookings ? undefined : null, tabBarButtonTestID: 'tab-money' }} />
      <Tabs.Screen name="dashboard" options={{ title: t('common.tab_dashboard'), tabBarIcon: tabIcon('📊'), href: profit ? undefined : null, tabBarButtonTestID: 'tab-dashboard' }} />
      <Tabs.Screen name="more" options={{ title: t('common.tab_more'), tabBarIcon: tabIcon('☰'), tabBarButtonTestID: 'tab-more' }} />
    </Tabs>
  );
}
