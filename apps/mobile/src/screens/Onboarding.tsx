import {
  DEFAULT_CHANNELS,
  DEFAULT_EXTRAS,
  acct,
  acknowledgeNotice,
  type OnlineRate,
  importOnlineRates,
  setPreferredCurrency,
  stableId,
  updateChannel,
  addRecurringExpense,
  addRoom,
  addTax,
  createProperty,
  importBackup,
  noticeAcknowledged,
  openSession,
  parseAmount,
  rateFromDecimal,
  readBackupHeader,
  seedExtras,
  setRate,
  type BackupHeader,
} from '@homey/core';
import { useEffect, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { errorMessage, host, useApp } from '@/lib/app';
import { type Membership, cloudConfigured, fetchMemberships, getSession, requestCode, signOut, verifyCode, webAccount } from '@/lib/cloudSession';
import { connectProperty, joinMembership } from '@/lib/join';
import { fetchOnlineRates } from '@/lib/rates';
import { type SetupTodo, saveSetupTodo } from '@/lib/setupTodo';
import { pickFileBytes } from '@/platform/files';
import { goToSignIn } from '@/platform/demo';
import { Btn, Card, Chips, Field, Info, MoneyField, Row, Screen, Txt } from '@/ui';
import { notify } from '@/ui/dialogs';
import { type FieldRule, NUMBER_RULES, moneyRule, numberError, valueOf } from '@/ui/numbers';
import { useNumberCheck } from '@/ui/useNumbers';
import { LangButton } from '@/ui/LangButton';
import { colors, icon, space } from '@/ui/theme';

type Step = 'notice' | 'property' | 'rooms' | 'rates' | 'platforms' | 'extras' | 'tax' | 'bookings' | 'restore' | 'join';
/**
 * The steps in order. Some are there only when they apply: "rates" without internet when a price is
 * in dollars or euros, and the last one, "Connect your rooms with the calendar of your booking
 * platforms", when a platform is ticked. There is no website step: the website is part of the paid
 * Cloud plan, so it is not asked in the free set-up; it is under More, "My website".
 */
const WIZARD: Step[] = ['property', 'rooms', 'rates', 'platforms', 'extras', 'tax', 'bookings'];
/** The booking platforms asked about in the set-up, with their usual commission from the channel defaults. */
const PLATFORMS = ['booking_com', 'airbnb', 'agoda'].map((key) => {
  const c = DEFAULT_CHANNELS.find((x) => x.key === key)!;
  return { key, name: c.name, pct: String(c.commissionBps / 100) };
});
const FIXED = ['exp_wages', 'exp_rent', 'exp_internet', 'exp_licences'] as const;
/** A room's price for a night is more than zero. */
const NIGHT = (currency: string) => ({ ...moneyRule(currency, 'positive'), required: true });
const RATE = { ...NUMBER_RULES.rate, required: true };
/** A platform's commission: 0 to 50 %. */
const PLATFORM_PCT = { ...NUMBER_RULES.percent, max: 5_000, required: true };
/** "How many now?" counts pieces. */
const PIECES = NUMBER_RULES.whole;
/** The tax charged to guests: more than 0, at most 50 %. */
const TAX = { ...NUMBER_RULES.percent, min: 'positive', max: 5_000, required: true } as const;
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

/** A big answer to the question of a step; the chosen one is filled in. */
function Choice({ on, label, onPress, testID }: { on: boolean; label: string; onPress(): void; testID: string }) {
  return (
    <Pressable
      testID={testID}
      role="radio"
      aria-checked={on}
      onPress={onPress}
      style={{ flex: 1, minHeight: 64, padding: space.md, borderRadius: 12, borderWidth: 2, borderColor: on ? colors.primary : colors.border, backgroundColor: on ? colors.primarySoft : colors.card, justifyContent: 'center' }}>
      <Txt variant="h2" center color={on ? colors.primaryDark : colors.text}>
        {on ? '✓ ' : ''}
        {label}
      </Txt>
    </Pressable>
  );
}

export function Onboarding() {
  const { db, t, lang, refresh } = useApp();
  const insets = useSafeAreaInsets();
  const check = useNumberCheck();
  // No language question: the app starts in the language of the phone or the browser (AppProvider),
  // and the button at the top of every step changes it with one tap.
  const [step, setStep] = useState<Step>(db && noticeAcknowledged(db) ? 'property' : 'notice');
  const [ack, setAck] = useState(false);
  const [name, setName] = useState('');
  const [owner, setOwner] = useState('');
  const [rooms, setRooms] = useState<RoomDraft[]>([
    { name: '', rate: '9000', currency: 'LKR' },
    { name: '', rate: '9000', currency: 'LKR' },
  ]);
  // `stock`: "How many now?" for food and drink; empty = no stock is kept (yet).
  const [extras, setExtras] = useState(() => DEFAULT_EXTRAS.map((e) => ({ key: e.key, on: true, price: e.priceMinor > 0 ? String(e.priceMinor / 100) : '', kind: e.kind, icon: e.icon, keepsStock: e.stock === true, stock: '' })));
  const [fixed, setFixed] = useState<Record<string, string>>({});
  const [rates, setRates] = useState<Record<string, string>>({ USD: '300', EUR: '330' });
  const [preferred, setPreferred] = useState('LKR');
  const [platforms, setPlatforms] = useState<Record<string, { on: boolean; pct: string }>>(() => Object.fromEntries(PLATFORMS.map((p) => [p.key, { on: true, pct: p.pct }])));
  /** "Do you charge tax to your guests?": no, unless the owner says yes and gives the percentage. */
  const [tax, setTax] = useState<{ on: boolean; pct: string; inclusive: boolean | null }>({ on: false, pct: '', inclusive: null });
  // Exchange rates come from the website, for every day. Only without internet does the owner type them once.
  const [fetchedRates, setFetchedRates] = useState<OnlineRate[] | null>(null);
  useEffect(() => {
    const since = new Date(Date.now() - 400 * 86_400_000).toISOString().slice(0, 10);
    void fetchOnlineRates(since).then((rows) => setFetchedRates(rows && rows.length > 0 ? rows : null));
  }, []);
  const [busy, setBusy] = useState(false);
  const [backup, setBackup] = useState<{ name: string; bytes: Uint8Array; header: BackupHeader } | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [memberships, setMemberships] = useState<Membership[] | null>(null);

  if (!db) return null;
  const ticked = PLATFORMS.filter((p) => platforms[p.key].on);
  const foreign = preferred !== 'LKR' || rooms.some((r) => r.currency !== 'LKR');
  const present: Record<Step, boolean> = {
    property: true,
    rooms: true,
    // Kept while it is open, also when the rates arrive in the meantime.
    rates: step === 'rates' || (!fetchedRates && foreign),
    platforms: true,
    extras: true,
    tax: true,
    bookings: ticked.length > 0,
    notice: false,
    restore: false,
    join: false,
  };
  const wizard = WIZARD.filter((s) => present[s]);
  const index = wizard.indexOf(step);
  const last = index === wizard.length - 1;
  const roomName = (r: RoomDraft, i: number) => r.name.trim() || t('setup.room_default', { n: i + 1 });
  const taxBps = valueOf(tax.pct, TAX, 0);
  /** Why the tax answer cannot be used yet, or null. */
  const taxProblem = () => (!tax.on ? null : (numberError(t, tax.pct, TAX, true) ?? (tax.inclusive === null ? t('setup.tax_included_missing') : null)));
  /** The numbers typed on a step, each with its rule; "Next" goes on only when every one is taken. */
  const typedOn = (s: Step): Array<[string | undefined, FieldRule]> => {
    if (s === 'rooms') return rooms.map((r) => [r.rate, NIGHT(r.currency)]);
    if (s === 'rates') return ['USD', 'EUR'].map((c) => [rates[c], RATE]);
    if (s === 'platforms') return ticked.map((p) => [platforms[p.key].pct, PLATFORM_PCT]);
    if (s === 'extras')
      return [
        ...extras.filter((e) => e.on).flatMap((e): Array<[string, FieldRule]> => [[e.price, moneyRule()], [e.keepsStock ? e.stock : '', PIECES]]),
        ...FIXED.map((key): [string | undefined, FieldRule] => [fixed[key], moneyRule()]),
      ];
    if (s === 'tax' && tax.on) return [[tax.pct, TAX]];
    return [];
  };

  /**
   * Set everything up. What the owner said yes to and has not done yet goes on the Today screen as
   * "Finish setting up"; with `calendarOf` the Platform calendars open right away on that platform.
   */
  const finish = (calendarOf?: string) => {
    // Every step was checked on "Next"; this only catches a step that was skipped.
    const unchecked = wizard.find((s) => typedOn(s).some(([text, rule]) => numberError(t, text, rule, true)));
    if (unchecked) {
      setStep(unchecked);
      return void check(...typedOn(unchecked));
    }
    const stockMilli = (text: string): number | null => {
      const pieces = valueOf(text, PIECES);
      return pieces === null ? null : pieces * 1000;
    };
    const problem = taxProblem();
    if (problem) {
      setStep('tax');
      return void notify(problem);
    }
    setBusy(true);
    try {
      db.tx(() => {
        const ctx = createProperty(db, host, { name, language: lang, ownerName: owner });
        acknowledgeNotice(db, ctx.now());
        rooms.forEach((r, i) => addRoom(ctx, { name: roomName(r, i), baseRateMinor: parseAmount(r.rate, r.currency) ?? 0, currency: r.currency }));
        const todo: SetupTodo = { items: [], open: null };
        if (calendarOf) {
          todo.items.push(`calendar:${calendarOf}`);
          todo.open = `calendar:${calendarOf}`;
          db.setMeta('calendar_offer_seen', '1');
        }
        saveSetupTodo(db, todo);
        const names = Object.fromEntries(DEFAULT_EXTRAS.map((e) => [e.key, t(`extras.${e.key}`)]));
        seedExtras(
          ctx,
          names,
          extras.filter((e) => e.on).map((e) => ({ key: e.key, priceMinor: parseAmount(e.price || '0', 'LKR') ?? 0, stockMilli: e.keepsStock ? stockMilli(e.stock) : null })),
          { stockUnit: t('money.unit_default') },
        );
        for (const key of FIXED) {
          const amount = parseAmount(fixed[key] ?? '', 'LKR');
          if (amount && amount > 0) addRecurringExpense(ctx, { name: t(`accounts.${key}`), accountId: acct(ctx, key), amountMinor: amount });
        }
        if (tax.on) addTax(ctx, { name: t('setup.tax_name'), rateBps: taxBps, appliesTo: 'all', inclusive: tax.inclusive === true, enabled: true });
        setPreferredCurrency(db, preferred);
        if (fetchedRates) importOnlineRates(ctx, fetchedRates);
        // Typed only where they were asked for (the "rates" step); otherwise they are fetched once the phone is online.
        else if (present.rates) for (const c of ['USD', 'EUR']) setRate(ctx, c, rateFromDecimal(rates[c] || '1'));
        for (const p of PLATFORMS) {
          const choice = platforms[p.key];
          const bps = choice.on ? valueOf(choice.pct, PLATFORM_PCT) : null;
          updateChannel(ctx, stableId(ctx.propertyId, 'channel', p.key), { archived: choice.on ? 0 : 1, ...(bps !== null ? { default_commission_bps: bps } : {}) });
        }
      });
      // In the browser the visitor is signed in already: attach the new guesthouse to that account right away.
      if (webAccount) {
        const made = openSession(db, host);
        if (made) void connectProperty(made).catch(() => undefined);
      }
      void refresh();
    } catch (e) {
      setBusy(false);
      void notify(errorMessage(e, t));
    }
  };

  const next = () => {
    if (step === 'property' && !name.trim()) return void notify(t('errors.name_required'));
    if (!check(...typedOn(step))) return;
    const problem = step === 'tax' ? taxProblem() : null;
    if (problem) return void notify(problem);
    if (last) return finish();
    setStep(wizard[index + 1]);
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

  /**
   * The join step. In the browser the visitor is signed in on the website already, and this page
   * works only as that account: it lists that account's guesthouses (another account is a sign-in
   * on the website, which opens that account's own books).
   */
  const startJoin = () => {
    setStep('join');
    if (webAccount)
      void online(async () => {
        setEmail((await getSession())?.email ?? '');
        setMemberships(await fetchMemberships());
      });
  };

  /** Second phone or staff phone: register the device, then download the guesthouse's data. */
  const join = (m: Membership) =>
    online(async () => {
      await joinMembership(db, host, m, 'Phone');
      await refresh();
    });

  const header = (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingTop: insets.top + space.sm, paddingHorizontal: space.lg, paddingBottom: space.sm, backgroundColor: colors.bg }}>
      <Txt variant="small" style={{ flex: 1 }} testID="setup-step">
        {index >= 0 ? t('setup.step', { n: index + 1, total: wizard.length }) : ''}
      </Txt>
      <LangButton />
    </View>
  );

  if (step === 'notice') {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        {header}
        <Screen
          footer={
            <>
              <Btn testID="notice-continue" label={t('setup.notice_continue')} disabled={!ack} onPress={() => setStep('property')} />
              <Btn kind="ghost" label={t('setup.restore_instead')} disabled={!ack} onPress={() => setStep('restore')} />
              {cloudConfigured ? <Btn kind="ghost" testID="join-start" label={t('cloud.join_title')} disabled={!ack} onPress={startJoin} /> : null}
            </>
          }>
          <Txt variant="title">{t(Platform.OS === 'web' ? 'setup.notice_title_web' : 'setup.notice_title')}</Txt>
          <Card>
            {[1, 2, 3, 4].map((n) => (
              <View key={n} style={{ flexDirection: 'row', gap: space.sm }}>
                <Txt>•</Txt>
                <Txt style={{ flex: 1 }}>{t(`setup.notice_${n}${Platform.OS === 'web' && (n === 2 || n === 3) ? '_web' : ''}`)}</Txt>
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
          <Info text={t('cloud.join_hint')} />
          {memberships === null && webAccount ? (
            <Btn label={t('cloud.join_check')} disabled={busy} onPress={startJoin} />
          ) : memberships === null ? (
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
              {webAccount ? <Btn kind="ghost" testID="join-other-email" label={t('cloud.join_other_email')} disabled={busy} onPress={() => void signOut().then(goToSignIn)} /> : null}
            </>
          ) : (
            <>
              {busy ? <Txt>{t('cloud.join_loading')}</Txt> : null}
              {memberships.map((m) => (
                <Btn key={m.property_id} label={t('cloud.join_go_named', { name: m.name ?? t('cloud.join_unnamed'), role: t(`settings.role_${m.role}`) })} disabled={busy} onPress={() => void join(m)} />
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

  const back = index > 0 ? <Btn kind="ghost" label={t('common.back')} onPress={() => setStep(wizard[index - 1])} style={{ flex: 1 }} /> : null;
  const footer = (
    <Row>
      {back}
      {step === 'bookings' ? (
        <Btn testID="wizard-later" kind="secondary" label={t('setup.bookings_later')} disabled={busy} onPress={() => finish()} style={{ flex: 2 }} />
      ) : (
        <Btn testID="wizard-next" label={last ? t('setup.finish') : t('common.next')} disabled={busy} onPress={next} style={{ flex: 2 }} />
      )}
    </Row>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {header}
      <Screen footer={footer}>
        {step === 'property' ? (
          <>
            <Txt variant="title">{t('setup.property_title')}</Txt>
            <Field testID="property-name" label={t('setup.property_name')} placeholder={t('setup.property_name_ph')} value={name} onChangeText={setName} autoFocus />
            <Field label={`${t('setup.owner_name')} (${t('common.optional')})`} value={owner} onChangeText={setOwner} />
            <Chips
              testID="preferred-currency"
              label={t('setup.preferred_currency')}
              value={preferred}
              options={CURRENCY_CHOICES}
              onChange={(v) => {
                setPreferred(v);
                setRooms(rooms.map((r) => ({ ...r, currency: v, rate: v === 'LKR' ? '9000' : '30' })));
              }}
            />
            <Info text={t('setup.preferred_hint')} />
          </>
        ) : null}

        {step === 'rooms' ? (
          <>
            <Txt variant="title">{t('setup.rooms_title')}</Txt>
            <Info text={t('setup.rooms_hint')} />
            {rooms.map((r, i) => (
              <Card key={i}>
                <Field label={t('setup.room_name')} placeholder={t('setup.room_default', { n: i + 1 })} value={r.name} onChangeText={(v) => setRooms(rooms.map((x, j) => (j === i ? { ...x, name: v } : x)))} />
                <MoneyField testID={`room-rate-${i}`} label={t('setup.rate_per_night')} currency={r.currency} number={NIGHT(r.currency)} value={r.rate} onChangeText={(v) => setRooms(rooms.map((x, j) => (j === i ? { ...x, rate: v } : x)))} />
                <Chips value={r.currency} options={CURRENCY_CHOICES} onChange={(v) => setRooms(rooms.map((x, j) => (j === i ? { ...x, currency: v, rate: v === 'LKR' ? '9000' : '30' } : x)))} />
                {rooms.length > 1 ? <Btn small kind="ghost" label={t('common.remove')} onPress={() => setRooms(rooms.filter((_, j) => j !== i))} /> : null}
              </Card>
            ))}
            <Btn testID="add-room" kind="secondary" label={`+ ${t('setup.add_room')}`} onPress={() => setRooms([...rooms, { ...rooms[rooms.length - 1], name: '' }])} />
          </>
        ) : null}

        {step === 'rates' ? (
          <>
            <Txt variant="title">{t('setup.rate_title')}</Txt>
            <Info text={t('setup.rate_hint')} />
            <Row>
              {['USD', 'EUR'].map((c) => (
                <Field key={c} testID={`setup-rate-${c}`} style={{ flex: 1, minWidth: 130 }} label={t('common.rate_for', { currency: c })} number={RATE} value={rates[c]} onChangeText={(v) => setRates({ ...rates, [c]: v })} />
              ))}
            </Row>
          </>
        ) : null}

        {step === 'platforms' ? (
          <>
            <Txt variant="title">{t('setup.platforms_title')}</Txt>
            <Info text={`${t('setup.platforms_hint')} ${t('setup.calendar_later')}`} />
            {PLATFORMS.map((p) => {
              const choice = platforms[p.key];
              return (
                <Card key={p.key}>
                  <Pressable testID={`platform-${p.key}`} onPress={() => setPlatforms({ ...platforms, [p.key]: { ...choice, on: !choice.on } })} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 48 }}>
                    <View style={{ width: 26, height: 26, borderRadius: 6, borderWidth: 2, borderColor: colors.primary, backgroundColor: choice.on ? colors.primary : colors.card, alignItems: 'center', justifyContent: 'center' }}>
                      {choice.on ? <Txt color={colors.white} bold variant="small">✓</Txt> : null}
                    </View>
                    <Txt bold style={{ flex: 1 }}>
                      {p.name}
                    </Txt>
                  </Pressable>
                  {choice.on ? <Field testID={`setup-pct-${p.key}`} label={t('setup.commission_pct')} number={PLATFORM_PCT} selectTextOnFocus value={choice.pct} onChangeText={(v) => setPlatforms({ ...platforms, [p.key]: { ...choice, pct: v } })} /> : null}
                </Card>
              );
            })}
          </>
        ) : null}

        {step === 'extras' ? (
          <>
            <Txt variant="title">{t('setup.extras_title')}</Txt>
            <Info text={t('setup.extras_hint')} />
            <Card>
              {extras.map((e, i) => (
                <View key={e.key}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 52 }}>
                  <Pressable onPress={() => setExtras(extras.map((x, j) => (j === i ? { ...x, on: !x.on } : x)))} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, flex: 1 }}>
                    <View style={{ width: 26, height: 26, borderRadius: 6, borderWidth: 2, borderColor: colors.primary, backgroundColor: e.on ? colors.primary : colors.card, alignItems: 'center', justifyContent: 'center' }}>
                      {e.on ? <Txt color={colors.white} bold variant="small">✓</Txt> : null}
                    </View>
                    <Txt style={{ fontSize: 20 }}>{icon(e.icon)}</Txt>
                    <Txt style={{ flex: 1 }}>{t(`extras.${e.key}`)}</Txt>
                  </Pressable>
                  {e.on ? (
                    <View style={{ width: 110 }}>
                      <MoneyField testID={`setup-price-${e.key}`} label="" currency="" placeholder="LKR" value={e.price} onChangeText={(v) => setExtras(extras.map((x, j) => (j === i ? { ...x, price: v } : x)))} />
                    </View>
                  ) : null}
                </View>
                {e.on && e.keepsStock ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingLeft: 34 }}>
                    <Txt variant="small" style={{ flex: 1 }}>
                      📦 {t('setup.stock_now')}
                    </Txt>
                    <View style={{ width: 110 }}>
                      <Field testID={`setup-stock-${e.key}`} label="" number={PIECES} placeholder="—" value={e.stock} onChangeText={(v) => setExtras(extras.map((x, j) => (j === i ? { ...x, stock: v } : x)))} />
                    </View>
                  </View>
                ) : null}
                </View>
              ))}
            </Card>
            <Txt variant="h2" style={{ marginTop: space.md }}>
              {t('setup.fixed_title')}
            </Txt>
            <Info text={t('setup.fixed_hint')} />
            {FIXED.map((key) => (
              <MoneyField key={key} testID={`setup-fixed-${key}`} label={t(`accounts.${key}`)} value={fixed[key] ?? ''} onChangeText={(v) => setFixed({ ...fixed, [key]: v })} placeholder="0" />
            ))}
          </>
        ) : null}

        {step === 'tax' ? (
          <>
            <Txt variant="title">{t('setup.tax_title')}</Txt>
            <Row>
              <Choice testID="tax-yes" on={tax.on} label={t('common.yes')} onPress={() => setTax({ ...tax, on: true })} />
              <Choice testID="tax-no" on={!tax.on} label={t('common.no')} onPress={() => setTax({ ...tax, on: false })} />
            </Row>
            {tax.on ? (
              <Card>
                <Field testID="tax-pct" label={t('setup.tax_pct')} number={TAX} value={tax.pct} onChangeText={(v) => setTax({ ...tax, pct: v })} />
                <Txt bold>{t('setup.tax_included')}</Txt>
                <Row>
                  <Choice testID="tax-included-yes" on={tax.inclusive === true} label={t('common.yes')} onPress={() => setTax({ ...tax, inclusive: true })} />
                  <Choice testID="tax-included-no" on={tax.inclusive === false} label={t('common.no')} onPress={() => setTax({ ...tax, inclusive: false })} />
                </Row>
              </Card>
            ) : null}
            <Info text={t('setup.tax_hint')} />
          </>
        ) : null}

        {step === 'bookings' ? (
          <>
            <Txt variant="title">{t('setup.bookings_title')}</Txt>
            <Txt>{t('setup.bookings_text')}</Txt>
            <Info text={t('setup.bookings_hint')} />
            {ticked.map((p) => (
              <Btn key={p.key} testID={`connect-${p.key}`} label={t('setup.bookings_connect', { channel: p.name })} disabled={busy} onPress={() => finish(p.key)} />
            ))}
          </>
        ) : null}
      </Screen>
    </View>
  );
}
