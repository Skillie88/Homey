import { Stack } from 'expo-router';

import { Empty, Screen } from '@/ui';

/** A screen this person may not open: its proper title (never the route name) and one sentence. */
export function NoAccess({ title, text }: { title: string; text: string }) {
  return (
    <Screen>
      <Stack.Screen options={{ title }} />
      <Empty text={text} />
    </Screen>
  );
}
