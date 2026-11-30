import { type RideMode, addRide, defaultExtraName, listExtraItems } from '@homey/core';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { useAction, useApp, useCtx, useQuery } from '@/lib/app';
import { amountOf, Btn, Chips, Field, Info, money, MoneyField, Screen, Txt } from '@/ui';
import { moneyRule } from '@/ui/numbers';
import { useNumberCheck } from '@/ui/useNumbers';

const FARE = { ...moneyRule(), min: 'positive', required: true } as const;

export default function RideScreen() {
  const { id, item: itemId } = useLocalSearchParams<{ id: string; item?: string }>();
  const { t, lang } = useApp();
  const ctx = useCtx();
  const act = useAction();
  const check = useNumberCheck();
  const rides = useQuery((c) => listExtraItems(c).filter((x) => x.kind === 'ride'));
  const initial = rides.find((r) => r.id === itemId) ?? rides[0];
  const [item, setItem] = useState<string | null>(initial?.id ?? null);
  const current = rides.find((r) => r.id === item);
  const [what, setWhat] = useState('');
  const [fare, setFare] = useState(initial && initial.price_minor > 0 ? String(initial.price_minor / 100) : '');
  const [commission, setCommission] = useState(initial && initial.ride_commission_minor > 0 ? String(initial.ride_commission_minor / 100) : '');
  const [mode, setMode] = useState<RideMode>(initial?.ride_mode ?? 'pass_through');
  const [via, setVia] = useState<'cash' | 'owed'>('cash');

  const fareMinor = amountOf(fare) ?? 0;
  const commissionMinor = amountOf(commission || '0') ?? 0;

  const pick = (rideId: string) => {
    const r = rides.find((x) => x.id === rideId);
    setItem(rideId);
    if (!r) return;
    setMode(r.ride_mode ?? 'pass_through');
    if (r.price_minor > 0) setFare(String(r.price_minor / 100));
    if (r.ride_commission_minor > 0) setCommission(String(r.ride_commission_minor / 100));
  };

  const save = () => {
    if (!check([fare, FARE], [commission, moneyRule()])) return;
    const ok = act(() => (addRide(ctx, { bookingId: id, extraItemId: item, description: what.trim() || undefined, fareMinor, commissionMinor, mode, commissionVia: via }), true));
    if (ok) router.back();
  };

  return (
    <Screen footer={<Btn testID="ride-save" label={t('common.save')} onPress={save} />}>
      <Stack.Screen options={{ title: t('booking.ride_title') }} />
      <Chips testID="ride-item" value={item} options={rides.map((r) => ({ value: r.id, label: defaultExtraName(r.key, r.name, lang) ?? r.name }))} onChange={pick} />
      <Field label={`${t('booking.ride_what')} (${t('common.optional')})`} value={what} onChangeText={setWhat} placeholder={current ? (defaultExtraName(current.key, current.name, lang) ?? '') : ''} />
      <MoneyField testID="ride-fare" label={t('booking.fare')} number={FARE} value={fare} onChangeText={setFare} />
      <MoneyField testID="ride-commission" label={t('booking.our_commission')} value={commission} onChangeText={setCommission} placeholder="0" />
      <Chips<RideMode>
        testID="ride-mode"
        label={t('booking.ride_mode')}
        value={mode}
        options={[
          { value: 'pass_through', label: t('booking.mode_pass_through') },
          { value: 'we_collect', label: t('booking.mode_we_collect') },
        ]}
        onChange={setMode}
      />
      {mode === 'pass_through' ? (
        <>
          <Chips<'cash' | 'owed'>
            label={t('booking.commission_how')}
            value={via}
            options={[
              { value: 'cash', label: t('booking.commission_cash') },
              { value: 'owed', label: t('booking.commission_owed') },
            ]}
            onChange={setVia}
          />
          <Info text={t('booking.ride_hint_a')} />
        </>
      ) : (
        <Info text={t('booking.ride_hint_b', { amount: money(Math.max(fareMinor - commissionMinor, 0)) })} />
      )}
    </Screen>
  );
}
