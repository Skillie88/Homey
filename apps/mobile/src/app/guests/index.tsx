import { searchGuests } from '@homey/core';
import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { useQuery, useT } from '@/lib/app';
import { Card, Divider, Empty, Field, ListItem, Screen } from '@/ui';

export default function GuestsScreen() {
  const t = useT();
  const [q, setQ] = useState('');
  const guests = useQuery((c) => searchGuests(c, q, 100), [q]);
  return (
    <Screen>
      <Stack.Screen options={{ title: t('booking.guests_title') }} />
      <Field label={t('common.search')} value={q} onChangeText={setQ} />
      {guests.length === 0 ? (
        <Empty text={t('common.none')} />
      ) : (
        <Card>
          {guests.map((g, i) => (
            <View key={g.id}>
              {i > 0 ? <Divider /> : null}
              <ListItem title={g.name} subtitle={[g.country, g.phone].filter(Boolean).join(' · ')} right="›" onPress={() => router.push(`/guests/${g.id}`)} />
            </View>
          ))}
        </Card>
      )}
    </Screen>
  );
}
