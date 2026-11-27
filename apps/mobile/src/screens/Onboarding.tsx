import {
  DEFAULT_EXTRAS,
  LANGS,
  LANG_LABEL,
  type Lang,
  acct,
  acknowledgeNotice,
  addRecurringExpense,
  addRoom,
  createProperty,
  enableSync,
  ensureDeviceId,
  joinProperty,
  pullNew,
  importBackup,
  noticeAcknowledged,
  parseAmount,
  rateFromDecimal,
  readBackupHeader,
  seedExtras,
  setOpeningCash,
  setRate,
  type BackupHeader,
} from '@homey/core';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { errorMessage, host, useApp } from '@/lib/app';
import { createSupabaseTransport, registerDevice } from '@/lib/cloud';
import { type Membership, cloudConfig, cloudConfigured, fetchMemberships, requestCode, verifyCode } from '@/lib/cloudSession';
import { pickFileBytes } from '@/platform/files';
import { Btn, Card, Chips, Field, MoneyField, Row, Screen, Txt, money } from '@/ui';
import { notify } from '@/ui/dialogs';
import { LangButton } from '@/ui/LangButton';
import { colors, icon, space } from '@/ui/theme';

type Step = 'language' | 'notice' | 'property' | 'rooms' | 'extras' | 'cash' | 'restore' | 'join';
const WIZARD: Step[] = ['property', 'rooms', 'extras', 'cash'];
const FIXED = ['exp_wages', 'exp_rent', 'exp_internet', 'exp_licences'] as const;
const CURRENCY_CHOICES = [
  { value: 'LKR', label: 'LKR' },
  { value: 'USD', label: 'USD' },
  { value: 'EUR', label: 'EUR' },
];

interface RoomDraft {
  name: string;
  rate: string;
  currency: string;
}

export function Onboarding() {
  const { db, t, lang, setLang, refresh } = useApp();
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<Step>(db && noticeAcknowledged(db) ? 'property' : 'language');
  const [ack, setAck] = useState(false);
  const [name, setName] = useState('');
  const [owner, setOwner] = useState('');
  const [rooms, setRooms] = useState<RoomDraft[]>([
    { name: '', rate: '9000', currency: 'LKR' },
    { name: '', rate: '9000', currency: 'LKR' },
  ]);
  const [extras, setExtras] = useState(() => DEFAULT_EXTRAS.map((e) => ({ key: e.key, on: true, price: e.priceMinor > 0 ? String(e.priceMinor / 100) : '', kind: e.kind, icon: e.icon })));
  const [fixed, setFixed] = useState<Record<string, string>>({});
  const [cash, setCash] = useState<Record<string, string>>({ LKR: '', USD: '', EUR: '' });
  const [rates, setRates] = useState<Record<string, string>>({ USD: '300', EUR: '330' });
  const [busy, setBusy] = useState(false);
  const [backup, setBackup] = useState<{ name: string; bytes: Uint8Array; header: BackupHeader } | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [memberships, setMemberships] = useState<Membership[] | null>(null);

  if (!db) return null;
  const index = WIZARD.indexOf(step);
  const roomName = (r: RoomDraft, i: number) => r.name.trim() || t('setup.room_default', { n: i + 1 });

  const finish = () => {
    setBusy(true);
    try {
      db.tx(() => {
        const ctx = createProperty(db, host, { name, language: lang, ownerName: owner });
        acknowledgeNotice(db, ctx.now());
        rooms.forEach((r, i) => addRoom(ctx, { name: roomName(r, i), baseRateMinor: parseAmount(r.rate, r.currency) ?? 0, currency: r.currency }));
        const names = Object.fromEntries(DEFAULT_EXTRAS.map((e) => [e.key, t(`extras.${e.key}`)]));
        seedExtras(
          ctx,
          names,
          extras.filter((e) => e.on).map((e) => ({ key: e.key, priceMinor: parseAmount(e.price || '0', 'LKR') ?? 0 })),
        );
        for (const key of FIXED) {
          const amount = parseAmount(fixed[key] ?? '', 'LKR');
          if (amount && amount > 0) addRecurringExpense(ctx, { name: t(`accounts.${key}`), accountId: acct(ctx, key), amountMinor: amount });
        }
        for (const c of ['USD', 'EUR']) setRate(ctx, c, rateFromDecimal(rates[c] || '1'));
        setOpeningCash(
          ctx,
          ['LKR', 'USD', 'EUR'].map((c) => ({ currency: c, amountMinor: parseAmount(cash[c] || '0', c) ?? 0 })),
        );
      });
      void refresh();
    } catch (e) {
      setBusy(false);
      void notify(errorMessage(e, t));
    }
  };

  const next = () => {
    if (step === 'property' && !name.trim()) return void notify(t('errors.name_required'));
    if (step === 'rooms' && rooms.some((r) => !(Number(parseAmount(r.rate, r.currency)) > 0))) return void notify(t('errors.invalid_amount'));
    if (step === 'cash') {
      if (['USD', 'EUR'].some((c) => !(Number(rates[c]) > 0))) return void notify(t('errors.invalid_rate'));
      return finish();
    }
    setStep(WIZARD[index + 1]);
  };

  const pickBackup = async () => {
    const picked = await pickFileBytes();
    if (!picked) return;
    try {
      setBackup({ ...picked, header: readBackupHeader(picked.bytes) });
    } catch (e) {
      void notify(errorMessage(e, t));
    }
  };

  const restore = () => {
    if (!backup) return;
    setBusy(true);
    // Let the spinner paint before the (slow, deliberate) key derivation blocks the thread.
    setTimeout(() => {
      try {
        const header = importBackup(db, backup.bytes, passphrase);
        acknowledgeNotice(db, new Date().toISOString());
        void notify(t('setup.restore_done', { name: header.propertyName }));
        void refresh();
      } catch (e) {
        setBusy(false);
        void notify(errorMessage(e, t));
      }
    }, 50);
  };

  /** Network step of the join flow: show a readable message on failure and stay on the screen. */
  const online = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      void notify(errorMessage(e, t));
    } finally {
      setBusy(false);
    }
  };

  /** Second phone or staff phone: register the device, then download the guesthouse's data. */
  const join = (m: Membership) =>
    online(async () => {
      const cfg = cloudConfig();
      const deviceId = ensureDeviceId(db, host.random);
      const device = await registerDevice(cfg, { propertyId: m.property_id, deviceId, deviceName: 'Phone' });
      const ctx = joinProperty(db, host, { propertyId: m.property_id, userId: m.app_user_id ?? 'pending', series: device.series });
      enableSync(db);
      await pullNew(ctx, createSupabaseTransport(cfg));
      if (!m.app_user_id) {
        // An owner's second phone: act as the owner user that arrived with the data.
        const ownerId = db.scalar<string | null>("SELECT id FROM users WHERE role = 'owner' ORDER BY updated_at LIMIT 1", [], null);
        if (ownerId) db.tx(() => db.setMeta('user_id', ownerId));
      }
      acknowledgeNotice(db, new Date().toISOString());
      await refresh();
    });

  const header = (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingTop: insets.top + space.sm, paddingHorizontal: space.lg, paddingBottom: space.sm, backgroundColor: colors.bg }}>
      <Txt variant="small" style={{ flex: 1 }}>
        {index >= 0 ? t('setup.step', { n: index + 1, total: WIZARD.length }) : ''}
      </Txt>
      <LangButton />
    </View>
  );

  if (step === 'language') {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <View style={{ paddingTop: insets.top }} />
        <Screen footer={<Btn testID="lang-continue" label={t('common.next')} onPress={() => setStep('notice')} />}>
          <Txt style={{ fontSize: 48, textAlign: 'center', marginTop: space.xl }}>🏡</Txt>
          <Txt variant="title" center>
            {t('setup.choose_language')}
          </Txt>
          {LANGS.map((l: Lang) => (
            <Pressable
              key={l}
              testID={`lang-${l}`}
              onPress={() => setLang(l)}
              style={{ padding: space.lg, borderRadius: 12, borderWidth: 2, borderColor: l === lang ? colors.primary : colors.border, backgroundColor: l === lang ? colors.primarySoft : colors.card }}>
              <Txt variant="h2" center>
                {LANG_LABEL[l]}
              </Txt>
            </Pressable>
          ))}
          <Txt variant="small" center>
            {t('setup.language_hint')}
          </Txt>
        </Screen>
      </View>
    );
  }

  if (step === 'notice') {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        {header}
        <Screen
          footer={
            <>
              <Btn testID="notice-continue" label={t('setup.notice_continue')} disabled={!ack} onPress={() => setStep('property')} />
              <Btn kind="ghost" label={t('setup.restore_instead')} disabled={!ack} onPress={() => setStep('restore')} />
              {cloudConfigured ? <Btn kind="ghost" label={t('cloud.join_title')} disabled={!ack} onPress={() => setStep('join')} /> : null}
            </>
          }>
          <Txt variant="title">{t('setup.notice_title')}</Txt>
          <Card>
            {[1, 2, 3, 4].map((n) => (
              <View key={n} style={{ flexDirection: 'row', gap: space.sm }}>
                <Txt>•</Txt>
                <Txt style={{ flex: 1 }}>{t(`setup.notice_${n}`)}</Txt>
              </View>
            ))}
          </Card>
          <Pressable testID="notice-ack" onPress={() => setAck(!ack)} style={{ flexDirection: 'row', gap: space.md, alignItems: 'center', padding: space.sm }}>
            <View style={{ width: 28, height: 28, borderRadius: 6, borderWidth: 2, borderColor: colors.primary, backgroundColor: ack ? colors.primary : colors.card, alignItems: 'center', justifyContent: 'center' }}>
              {ack ? <Txt color={colors.white} bold>✓</Txt> : null}
            </View>
            <Txt bold style={{ flex: 1 }}>
              {t('setup.notice_ack')}
            </Txt>
          </Pressable>
        </Screen>
      </View>
    );
  }

  if (step === 'join') {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        {header}
        <Screen footer={<Btn kind="ghost" label={t('common.back')} onPress={() => setStep('notice')} />}>
          <Txt variant="title">{t('cloud.join_title')}</Txt>
          <Txt variant="small">{t('cloud.join_hint')}</Txt>
          {memberships === null ? (
            <>
              <Field label={t('cloud.email')} value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} />
              {codeSent ? (
                <>
                  <Txt variant="small">{t('cloud.code_sent', { email })}</Txt>
                  <Field label={t('cloud.code')} value={code} onChangeText={setCode} keyboardType="number-pad" />
                  <Btn label={t('cloud.sign_in')} disabled={busy || code.length < 6} onPress={() => void online(async () => (await verifyCode(email, code), setMemberships(await fetchMemberships())))} />
                </>
              ) : null}
              <Btn kind={codeSent ? 'ghost' : 'primary'} label={t('cloud.send_code')} disabled={busy || !/.+@.+\..+/.test(email)} onPress={() => void online(async () => (await requestCode(email), setCodeSent(true)))} />
            </>
          ) : memberships.length === 0 ? (
            <>
              <Card>
                <Txt>{t('cloud.join_none', { email })}</Txt>
              </Card>
              <Btn label={t('cloud.join_check')} disabled={busy} onPress={() => void online(async () => setMemberships(await fetchMemberships()))} />
            </>
          ) : (
            <>
              {busy ? <Txt>{t('cloud.join_loading')}</Txt> : null}
              {memberships.map((m) => (
                <Btn key={m.property_id} label={`${t('cloud.join_go')} (${m.role})`} disabled={busy} onPress={() => void join(m)} />
              ))}
            </>
          )}
        </Screen>
      </View>
    );
  }

  if (step === 'restore') {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        {header}
        <Screen
          footer={
            <>
              <Btn label={t('setup.restore_go')} disabled={!backup || passphrase.length < 6 || busy} onPress={restore} />
              <Btn kind="ghost" label={t('common.back')} onPress={() => setStep('notice')} />
            </>
          }>
          <Txt variant="title">{t('setup.restore_title')}</Txt>
          <Btn kind="secondary" label={t('setup.restore_pick')} onPress={() => void pickBackup()} />
          {backup ? (
            <Card>
              <Txt bold>{backup.header.propertyName}</Txt>
              <Txt variant="small">{t('setup.restore_file', { name: backup.name })}</Txt>
              <Txt variant="small">{t('setup.restore_info', { date: backup.header.createdAt.slice(0, 10), rows: backup.header.rowCount })}</Txt>
            </Card>
          ) : null}
          <Field label={t('setup.restore_passphrase')} value={passphrase} onChangeText={setPassphrase} secureTextEntry autoCapitalize="none" />
        </Screen>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {header}
      <Screen
        footer={
          <Row>
            {index > 0 ? <Btn kind="ghost" label={t('common.back')} onPress={() => setStep(WIZARD[index - 1])} style={{ flex: 1 }} /> : null}
            <Btn testID="wizard-next" label={step === 'cash' ? t('setup.finish') : t('common.next')} disabled={busy} onPress={next} style={{ flex: 2 }} />
          </Row>
        }>
        {step === 'property' ? (
          <>
            <Txt variant="title">{t('setup.property_title')}</Txt>
            <Field testID="property-name" label={t('setup.property_name')} placeholder={t('setup.property_name_ph')} value={name} onChangeText={setName} autoFocus />
            <Field label={`${t('setup.owner_name')} (${t('common.optional')})`} value={owner} onChangeText={setOwner} />
          </>
        ) : null}

        {step === 'rooms' ? (
          <>
            <Txt variant="title">{t('setup.rooms_title')}</Txt>
            <Txt variant="small">{t('setup.rooms_hint')}</Txt>
            {rooms.map((r, i) => (
              <Card key={i}>
                <Field label={t('setup.room_name')} placeholder={t('setup.room_default', { n: i + 1 })} value={r.name} onChangeText={(v) => setRooms(rooms.map((x, j) => (j === i ? { ...x, name: v } : x)))} />
                <MoneyField testID={`room-rate-${i}`} label={t('setup.rate_per_night')} currency={r.currency} value={r.rate} onChangeText={(v) => setRooms(rooms.map((x, j) => (j === i ? { ...x, rate: v } : x)))} />
                <Chips value={r.currency} options={CURRENCY_CHOICES} onChange={(v) => setRooms(rooms.map((x, j) => (j === i ? { ...x, currency: v, rate: v === 'LKR' ? '9000' : '30' } : x)))} />
                {rooms.length > 1 ? <Btn small kind="ghost" label={t('common.remove')} onPress={() => setRooms(rooms.filter((_, j) => j !== i))} /> : null}
              </Card>
            ))}
            <Btn testID="add-room" kind="secondary" label={`+ ${t('setup.add_room')}`} onPress={() => setRooms([...rooms, { ...rooms[rooms.length - 1], name: '' }])} />
          </>
        ) : null}

        {step === 'extras' ? (
          <>
            <Txt variant="title">{t('setup.extras_title')}</Txt>
            <Txt variant="small">{t('setup.extras_hint')}</Txt>
            <Card>
              {extras.map((e, i) => (
                <View key={e.key} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 52 }}>
                  <Pressable onPress={() => setExtras(extras.map((x, j) => (j === i ? { ...x, on: !x.on } : x)))} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, flex: 1 }}>
                    <View style={{ width: 26, height: 26, borderRadius: 6, borderWidth: 2, borderColor: colors.primary, backgroundColor: e.on ? colors.primary : colors.card, alignItems: 'center', justifyContent: 'center' }}>
                      {e.on ? <Txt color={colors.white} bold variant="small">✓</Txt> : null}
                    </View>
                    <Txt style={{ fontSize: 20 }}>{icon(e.icon)}</Txt>
                    <Txt style={{ flex: 1 }}>{t(`extras.${e.key}`)}</Txt>
                  </Pressable>
                  {e.on ? (
                    <View style={{ width: 110 }}>
                      <MoneyField label="" currency="" placeholder="LKR" value={e.price} onChangeText={(v) => setExtras(extras.map((x, j) => (j === i ? { ...x, price: v } : x)))} />
                    </View>
                  ) : null}
                </View>
              ))}
            </Card>
            <Txt variant="h2" style={{ marginTop: space.md }}>
              {t('setup.fixed_title')}
            </Txt>
            <Txt variant="small">{t('setup.fixed_hint')}</Txt>
            {FIXED.map((key) => (
              <MoneyField key={key} label={t(`accounts.${key}`)} value={fixed[key] ?? ''} onChangeText={(v) => setFixed({ ...fixed, [key]: v })} placeholder="0" />
            ))}
          </>
        ) : null}

        {step === 'cash' ? (
          <>
            <Txt variant="title">{t('setup.cash_title')}</Txt>
            <Txt variant="small">{t('setup.cash_hint')}</Txt>
            {['LKR', 'USD', 'EUR'].map((c) => (
              <MoneyField key={c} testID={`cash-${c}`} label={t('setup.cash_in', { currency: c })} currency={c} value={cash[c]} onChangeText={(v) => setCash({ ...cash, [c]: v })} placeholder="0" />
            ))}
            <Txt variant="h2" style={{ marginTop: space.md }}>
              {t('setup.rate_title')}
            </Txt>
            <Txt variant="small">{t('setup.rate_hint')}</Txt>
            <Row>
              {['USD', 'EUR'].map((c) => (
                <Field key={c} style={{ flex: 1, minWidth: 130 }} label={t('common.rate_for', { currency: c })} keyboardType="decimal-pad" value={rates[c]} onChangeText={(v) => setRates({ ...rates, [c]: v })} />
              ))}
            </Row>
            {rooms.length > 0 ? (
              <Txt variant="small">
                {name} · {rooms.map((r, i) => `${roomName(r, i)} ${money(parseAmount(r.rate, r.currency) ?? 0, r.currency)}`).join(' · ')}
              </Txt>
            ) : null}
          </>
        ) : null}
      </Screen>
    </View>
  );
}
