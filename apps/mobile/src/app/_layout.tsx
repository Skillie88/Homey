import { NotoSansSinhala_400Regular } from '@expo-google-fonts/noto-sans-sinhala/400Regular';
import { NotoSansSinhala_700Bold } from '@expo-google-fonts/noto-sans-sinhala/700Bold';
import { NotoSansTamil_400Regular } from '@expo-google-fonts/noto-sans-tamil/400Regular';
import { NotoSansTamil_700Bold } from '@expo-google-fonts/noto-sans-tamil/700Bold';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { ActivityIndicator, Linking, Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AppProvider, useApp } from '@/lib/app';
import { getNewestAndRestart } from '@/lib/updates';
import { demoHome } from '@/platform/demo';
import { otaEnabled, reloadApp, siteUrl } from '@/platform/update';
import { LockScreen } from '@/screens/Lock';
import { Onboarding } from '@/screens/Onboarding';
import { Banner, Btn, Txt } from '@/ui';
import { DialogHost } from '@/ui/dialogs';
import { LangButton } from '@/ui/LangButton';
import { colors, fontFor, space } from '@/ui/theme';

/**
 * The records were saved by a newer version of the app than the one running: on a phone that takes
 * updates over the air, get that version and restart into it (one tap; the records are not touched).
 * Without internet the owner is told so; with nothing newer for this phone, the download page.
 * In the browser the newer version comes with the page itself: there the button reloads it.
 */
function NewerVersionNeeded() {
  const { t } = useApp();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<'offline' | 'none' | null>(null);
  const get = async () => {
    setBusy(true);
    // Returns only when it did not restart.
    setResult(await getNewestAndRestart());
    setBusy(false);
  };
  return (
    <>
      {otaEnabled ? <Btn testID="get-newest" label={t('common.get_newest')} disabled={busy} onPress={() => void get()} /> : null}
      {busy ? <ActivityIndicator color={colors.primary} /> : null}
      {result === 'offline' ? <Banner text={t('common.newest_offline')} /> : null}
      {result === 'none' || !otaEnabled ? (
        <>
          {result === 'none' ? <Banner text={t('common.newest_none')} /> : null}
          {siteUrl ? <Btn kind="secondary" label={t('settings.update_site')} onPress={() => void Linking.openURL(siteUrl)} /> : null}
        </>
      ) : null}
    </>
  );
}

function Gate() {
  const { status, error, errorCode, refresh, t, lang } = useApp();
  if (status === 'loading') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg }}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }
  if (status === 'error') {
    return (
      <View style={{ flex: 1, justifyContent: 'center', padding: space.xl, gap: space.md, backgroundColor: colors.bg }}>
        <Txt variant="title">{t('common.error_title')}</Txt>
        <Txt>{error}</Txt>
        {errorCode === 'database_newer_than_app' && Platform.OS !== 'web' ? <NewerVersionNeeded /> : null}
        {errorCode === 'database_newer_than_app' && Platform.OS === 'web' ? (
          // The browser has the newer version as soon as it loads the page again: opening the records once more would not.
          <Btn testID="newer-refresh" label={t('today.update_refresh')} onPress={() => void reloadApp()} />
        ) : (
          <Btn kind={errorCode === 'database_newer_than_app' && otaEnabled ? 'ghost' : 'primary'} label={t('common.try_again')} onPress={() => void refresh()} />
        )}
        {Platform.OS === 'web' ? <Btn kind="ghost" label={t('common.back_to_site')} testID="back-to-site" onPress={() => demoHome(lang)} /> : null}
      </View>
    );
  }
  if (status === 'onboarding') return <Onboarding />;
  if (status === 'locked') return <LockScreen />;
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.primary },
        headerTintColor: colors.white,
        headerTitleStyle: { fontFamily: fontFor(lang, true), fontWeight: '700' },
        // A long title (Tamil and Sinhala run longer) gets smaller and wraps onto a second line instead of
        // running into the language button.
        headerTitle: ({ children }) => <HeaderTitle text={String(children ?? '')} />,
        headerRight: () => <LangButton light />,
        contentStyle: { backgroundColor: colors.bg },
        headerBackButtonDisplayMode: 'minimal',
      }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
    </Stack>
  );
}

function HeaderTitle({ text }: { text: string }) {
  const long = text.length > 22;
  return (
    <Txt bold color={colors.white} numberOfLines={2} style={{ fontSize: long ? 15 : 17, lineHeight: long ? 20 : 24, flexShrink: 1 }}>
      {text}
    </Txt>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({ NotoSansSinhala_400Regular, NotoSansSinhala_700Bold, NotoSansTamil_400Regular, NotoSansTamil_700Bold });
  if (!fontsLoaded && !fontError) return null;
  return (
    <SafeAreaProvider>
      {/* In a browser the app keeps the width of a phone, centred, instead of stretching across the screen. */}
      <View style={Platform.OS === 'web' ? { flex: 1, alignItems: 'center', backgroundColor: '#DCE5E2' } : { flex: 1 }}>
        <View style={Platform.OS === 'web' ? { flex: 1, width: '100%', maxWidth: 520, backgroundColor: colors.bg } : { flex: 1 }}>
          <AppProvider>
            <StatusBar style="light" />
            <Gate />
            <DialogHost />
          </AppProvider>
        </View>
      </View>
    </SafeAreaProvider>
  );
}
