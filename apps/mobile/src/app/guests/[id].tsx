import { LANGS, LANG_LABEL, type Lang, addDays, getGuest, getProperty, listBookings, purgeSensitive, setPassport, updateGuest, channelName } from '@homey/core';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { useAction, useCan, useCtx, useQuery, useApp } from '@/lib/app';
import { decryptSensitive, encryptSensitive } from '@/platform/sensitive';
import { Btn, Card, Chips, Divider, Field, ListItem, Screen, Section, Txt } from '@/ui';
import { notify } from '@/ui/dialogs';
import { colors, space } from '@/ui/theme';

export default function GuestScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, lang } = useApp();
  const ctx = useCtx();
  const act = useAction();
  const canEdit = useCan('bookings');
  const guest = useQuery((c) => getGuest(c, id), [id]);
  const stays = useQuery((c) => listBookings(c, { guestId: id }), [id]);
  const retention = useQuery((c) => getProperty(c).passport_retention_days);

  const [name, setName] = useState(guest.name);
  const [phone, setPhone] = useState(guest.phone ?? '');
  const [email, setEmail] = useState(guest.email ?? '');
  const [country, setCountry] = useState(guest.country ?? '');
  const [notes, setNotes] = useState(guest.notes ?? '');
  const [passport, setPassportText] = useState('');
  const [consent, setConsent] = useState(false);
  const purgeDate = addDays(ctx.today(), retention);

  useEffect(() => {
    if (guest.passport_enc) void decryptSensitive(guest.passport_enc).then((v) => setPassportText(v ?? ''));
    else setPassportText('');
  }, [guest.passport_enc]);

  const save = () => {
    if (act(() => (updateGuest(ctx, id, { name, phone: phone.trim() || null, email: email.trim() || null, country: country.trim().toUpperCase() || null, notes: notes.trim() || null }), true))) {
      void notify(t('common.saved'));
    }
  };

  const savePassport = async () => {
    const encrypted = await encryptSensitive(passport.trim());
    if (act(() => (setPassport(ctx, id, { encrypted, consent }), true))) setConsent(false);
  };

  return (
    <Screen footer={canEdit ? <Btn label={t('common.save')} onPress={save} /> : null}>
      <Stack.Screen options={{ title: guest.name }} />
      <Field label={t('common.name')} value={name} onChangeText={setName} />
      <Field label={t('common.phone')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
      <Field label={t('common.email')} value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" />
      <Field label={t('common.country')} value={country} onChangeText={setCountry} autoCapitalize="characters" />
      <Field label={t('common.notes')} value={notes} onChangeText={setNotes} multiline />
      <Chips<Lang> label={t('booking.receipt_language')} value={guest.language as Lang | null} options={LANGS.map((l) => ({ value: l, label: LANG_LABEL[l] }))} onChange={(l) => act(() => updateGuest(ctx, id, { language: l }))} />

      <Section title={`${t('booking.stays')} (${stays.length})`}>
        <Card>
          {stays.map((b, i) => (
            <View key={b.id}>
              {i > 0 ? <Divider /> : null}
              <ListItem title={`${b.check_in} → ${b.check_out}`} subtitle={`${b.room_name} · ${channelName(b.channel_name, lang)}`} right={t(`common.status_${b.status}`)} onPress={() => router.push(`/booking/${b.id}`)} />
            </View>
          ))}
        </Card>
      </Section>

      {canEdit ? (
        <Section title={t('booking.passport_title')}>
          <Card>
            {guest.passport_enc ? <Txt variant="small">{t('booking.passport_saved', { date: guest.sensitive_purge_after ?? '' })}</Txt> : null}
            <Field label={t('booking.passport_number')} value={passport} onChangeText={setPassportText} autoCapitalize="characters" secureTextEntry={!!guest.passport_enc && !consent} />
            <Pressable onPress={() => setConsent(!consent)} style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' }}>
              <View style={{ width: 26, height: 26, borderRadius: 6, borderWidth: 2, borderColor: colors.primary, backgroundColor: consent ? colors.primary : colors.card, alignItems: 'center', justifyContent: 'center' }}>
                {consent ? <Txt color={colors.white} bold variant="small">✓</Txt> : null}
              </View>
              <View style={{ flex: 1 }}>
                <Txt bold>{t('booking.consent_tick')}</Txt>
                <Txt variant="small">{t('booking.passport_consent', { date: purgeDate })}</Txt>
              </View>
            </Pressable>
            <Btn small label={t('common.save')} disabled={!consent || !passport.trim()} onPress={() => void savePassport()} />
            {guest.passport_enc ? <Btn small kind="ghost" label={t('booking.passport_delete')} onPress={() => act(() => purgeSensitive(ctx, { guestId: id }))} /> : null}
          </Card>
        </Section>
      ) : null}
    </Screen>
  );
}
