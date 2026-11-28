import { NotoSansSinhala_400Regular } from '@expo-google-fonts/noto-sans-sinhala/400Regular';
import { NotoSansSinhala_700Bold } from '@expo-google-fonts/noto-sans-sinhala/700Bold';
import { NotoSansTamil_400Regular } from '@expo-google-fonts/noto-sans-tamil/400Regular';
import { NotoSansTamil_700Bold } from '@expo-google-fonts/noto-sans-tamil/700Bold';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AppProvider, useApp } from '@/lib/app';
import { demoHome } from '@/platform/demo';
import { LockScreen } from '@/screens/Lock';
import { Onboarding } from '@/screens/Onboarding';
import { Btn, Txt } from '@/ui';
import { DialogHost } from '@/ui/dialogs';
import { LangButton } from '@/ui/LangButton';
import { colors, fontFor, space } from '@/ui/theme';

function Gate() {
  const { status, error, refresh, t, lang } = useApp();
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
        <Btn label={t('common.try_again')} onPress={() => void refresh()} />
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
        headerRight: () => <LangButton light />,
        contentStyle: { backgroundColor: colors.bg },
        headerBackButtonDisplayMode: 'minimal',
      }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
    </Stack>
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
