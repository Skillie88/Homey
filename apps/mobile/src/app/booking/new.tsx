import {
  channelName,
  BASE_CURRENCY,
  type GuestRow,
  addDays,
  addGuest,
  createBooking,
  diffDays,
  findOverlaps,
  findRepeatGuest,
  getRate,
  guestStayCount,
  isDate,
  lastBooking,
  listChannels,
  listRooms,
  nightPrices,
  rateToDecimal,
  receiveDeposit,
  searchGuests,
  stayGross,
  stayGrossOf,
  addedOnTop,
  loadPricing,
  suggestRoom,
  channelId as channelIdOf,
  type PayMethod,
  type PaymentModel,
} from '@homey/core';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';

import { useAction, useCtx, useQuery, useApp } from '@/lib/app';
import { resolveImportDraft } from '@/lib/cloud';
import { cloudConfig } from '@/lib/cloudSession';
import { Banner, Btn, Card, Chips, DateField, Field, ListItem, MoneyField, Row, Screen, Section, Txt, amountOf, money } from '@/ui';
import { confirm } from '@/ui/dialogs';
import { NUMBER_RULES, moneyRule, valueOf } from '@/ui/numbers';
import { RateFields } from '@/ui/RateFields';
import { RATE_FIELD, ratesOnScreen } from '@/ui/Tenders';
import { addedText, mixedPrices, nightPriceText } from '@/ui/nightPrices';
import { useNumberCheck } from '@/ui/useNumbers';

const ADULTS = { ...NUMBER_RULES.people, min: 'positive', required: true } as const;

const CURRENCIES = ['LKR', 'USD', 'EUR'].map((c) => ({ value: c, label: c }));

export default function NewBooking() {
  const { t, lang } = useApp();
  const ctx = useCtx();
  const act = useAction();
  const check = useNumberCheck();
  const params = useLocalSearchParams<{
    room?: string;
    date?: string;
    until?: string;
    channel?: string;
    // Prefill from an e-mail import draft (Cloud). The owner still reviews and saves.
    draft?: string;
    name?: string;
    phone?: string;
    country?: string;
    rate?: string;
    currency?: string;
    channelKey?: string;
    ref?: string;
    commission?: string;
    model?: string;
    roomHint?: string;
  }>();
  const rooms = useQuery((c) => listRooms(c));
  const channels = useQuery((c) => listChannels(c));

  const [guest, setGuest] = useState<GuestRow | null>(null);
  const [name, setName] = useState(params.name ?? '');
  const [phone, setPhone] = useState(params.phone ?? '');
  const [country, setCountry] = useState(params.country ?? '');
  const [checkIn, setCheckIn] = useState(params.date && isDate(params.date) ? params.date : ctx.today());
  const [checkOut, setCheckOut] = useState(params.until && isDate(params.until) ? params.until : addDays(params.date && isDate(params.date) ? params.date : ctx.today(), 1));
  const [roomId, setRoomId] = useState<string | null>(params.room ?? suggestRoom(params.roomHint ?? null, rooms)?.id ?? rooms[0]?.id ?? null);
  const [rate, setRate] = useState(params.rate ?? '');
  const [rateTouched, setRateTouched] = useState(!!params.rate);
  const [currency, setCurrency] = useState<string>(params.currency ?? BASE_CURRENCY);
  const [adults, setAdults] = useState('2');
  const draftChannel = params.channelKey ? channels.find((c) => c.id === channelIdOf(ctx, params.channelKey ?? ''))?.id : undefined;
  const [channelId, setChannelId] = useState<string | null>(params.channel ?? draftChannel ?? channels[0]?.id ?? null);
  const [ref, setRef] = useState(params.ref ?? '');
  const [commission, setCommission] = useState(params.commission ?? '');
  const [model, setModel] = useState<PaymentModel>(params.model === 'platform_collects' ? 'platform_collects' : 'pay_at_property');
  const keepDraftTerms = useRef(!!params.draft);
  const [deposit, setDeposit] = useState('');
  const [depositCurrency, setDepositCurrency] = useState<string>(BASE_CURRENCY);
  const [depositMethod, setDepositMethod] = useState<PayMethod>('cash');
  // Foreign money needs the day's rate; offline and never fetched there is none, so it is asked here.
  const [depositRates, setDepositRates] = useState<Record<string, string>>(() => Object.fromEntries(['USD', 'EUR'].map((c) => [c, String(rateToDecimal(getRate(ctx, c) ?? 0) || '')])));
  const [notes, setNotes] = useState('');

  const channel = channels.find((c) => c.id === channelId);
  const isOta = channel?.kind === 'ota';
  const nights = isDate(checkIn) && isDate(checkOut) ? diffDays(checkIn, checkOut) : 0;

  // Each night by its own date (a season that starts or ends during the stay prices only its nights),
  // until the owner types one price for every night.
  const calendar = useQuery((c) => (roomId && nights > 0 ? nightPrices(c, roomId, checkIn, checkOut) : null), [roomId, checkIn, checkOut, nights]);
  const calendarKey = calendar ? `${calendar.currency}:${calendar.rates.join(',')}` : '';
  const mixed = !!calendar && mixedPrices(calendar.rates);
  useEffect(() => {
    if (!calendar || rateTouched) return;
    // Nights with different prices: the field stays empty, the prices show below it.
    setRate(mixed ? '' : String(calendar.rates[0] / 100));
    setCurrency(calendar.currency);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calendarKey, rateTouched]);

  useEffect(() => {
    if (!channel) return;
    // Values read from a confirmation e-mail win over the channel defaults (once).
    if (keepDraftTerms.current) {
      keepDraftTerms.current = false;
      if (params.commission || params.model) return;
    }
    setCommission(channel.default_commission_bps ? String(channel.default_commission_bps / 100) : '');
    setModel(channel.default_payment_model);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel]);

  const matches = useQuery((c) => (name.trim().length >= 2 && !guest ? searchGuests(c, name, 4) : []), [name, guest]);
  const repeat = useQuery((c) => (!guest && (phone.replace(/\D/g, '').length >= 7 || (name.trim() && country.trim())) ? findRepeatGuest(c, { name, phone, country }) : null), [name, phone, country, guest]);
  const repeatStays = useQuery((c) => (repeat ? guestStayCount(c, repeat.id) : 0), [repeat]);
  const overlaps = useQuery((c) => (roomId && nights > 0 ? findOverlaps(c, roomId, checkIn, checkOut) : []), [roomId, checkIn, checkOut, nights]);
  const rateMinor = valueOf(rate, moneyRule(currency), 0);
  // Priced by the calendar until a price is typed (typing the calendar's own single price changes nothing).
  const byCalendar = !!calendar && (!rateTouched || (!mixed && currency === calendar.currency && rate.trim() !== '' && rateMinor === calendar.rates[0]));
  const depositForeign = depositCurrency !== BASE_CURRENCY;
  const depositRate = depositForeign ? ratesOnScreen(depositRates)[depositCurrency] : undefined;
  const depositMissingRate = depositForeign && !!deposit && !depositRate ? depositCurrency : undefined;
  // Service charge and tax are added the way check-in will post them.
  const total = useQuery((c) => (byCalendar && calendar ? stayGrossOf(c, calendar.rates) : stayGross(c, rateMinor, nights)), [byCalendar, calendarKey, rateMinor, nights]);
  const plus = useQuery((c) => addedText(t, addedOnTop(loadPricing(c), 'rooms')), [t]);

  const pickGuest = (g: GuestRow) => {
    setGuest(g);
    setName(g.name);
    setPhone(g.phone ?? '');
    setCountry(g.country ?? '');
  };

  const sameAsLast = () => {
    const last = lastBooking(ctx);
    if (!last) return;
    setRoomId(last.room_id);
    setChannelId(last.channel_id);
    setRate(String(last.rate_minor / 100));
    setCurrency(last.currency);
    setRateTouched(true);
    setAdults(String(last.adults));
    if (isDate(checkIn)) setCheckOut(addDays(checkIn, diffDays(last.check_in, last.check_out)));
  };

  const save = async () => {
    const rateRule = { ...moneyRule(currency), required: !byCalendar };
    if (!check([rate, rateRule], [adults, ADULTS], [isOta ? commission : '', NUMBER_RULES.percent], [deposit, moneyRule(depositCurrency)], [depositForeign ? depositRates[depositCurrency] : '', RATE_FIELD])) return;
    if (overlaps.length > 0 && !(await confirm(t('booking.overlap_confirm'), { danger: true }))) return;
    const id = act(() =>
      ctx.db.tx(() => {
        const guestId = guest?.id ?? addGuest(ctx, { name, phone, country: country.trim().toUpperCase() || null });
        const bookingId = createBooking(ctx, {
          guestId,
          roomId: roomId ?? '',
          channelId: channelId ?? '',
          bookingRef: ref,
          checkIn,
          checkOut,
          ...(byCalendar && calendar ? { nightRates: calendar.rates, currency: calendar.currency } : { rateMinor, currency }),
          adults: valueOf(adults, ADULTS, 1),
          commissionBps: isOta ? valueOf(commission, NUMBER_RULES.percent, 0) : 0,
          paymentModel: isOta ? model : 'pay_at_property',
          notes: notes.trim() || null,
        });
        const dep = amountOf(deposit, depositCurrency);
        if (dep && dep > 0) receiveDeposit(ctx, { bookingId, amountMinor: dep, currency: depositCurrency, method: depositCurrency === BASE_CURRENCY ? depositMethod : 'cash', rateE6: depositRate });
        return bookingId;
      }),
    );
    if (id) {
      if (params.draft) void resolveImportDraft(cloudConfig(), params.draft, 'confirmed', id).catch(() => undefined);
      router.replace(`/booking/${id}`);
    }
  };

  return (
    <Screen footer={<Btn testID="save-booking" label={t('booking.save_booking')} disabled={!name.trim() || !roomId || !channelId || nights < 1} onPress={() => void save()} />}>
      <Stack.Screen options={{ title: t('booking.new_title') }} />
      <Btn small kind="ghost" label={t('booking.same_as_last')} onPress={sameAsLast} />

      <Section title={t('booking.guest')}>
        <Field
          testID="guest-name"
          label={t('booking.guest_name')}
          value={name}
          onChangeText={(v) => {
            setName(v);
            setGuest(null);
          }}
        />
        {guest ? <Banner tone="ok" text={t('booking.returning', { n: guestStayCount(ctx, guest.id) })} /> : null}
        {matches.length > 0 ? (
          <Card>
            {matches.map((g) => (
              <ListItem key={g.id} title={g.name} subtitle={[g.country, g.phone].filter(Boolean).join(' · ')} right={t('booking.use_guest')} onPress={() => pickGuest(g)} />
            ))}
          </Card>
        ) : null}
        {repeat && !matches.some((m) => m.id === repeat.id) ? <Banner text={t('booking.repeat_guest', { name: repeat.name, n: repeatStays })} action={t('booking.use_guest')} onPress={() => pickGuest(repeat)} /> : null}
        <Row>
          <Field style={{ flex: 2, minWidth: 160 }} label={t('common.phone')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
          <Field style={{ flex: 1, minWidth: 90 }} label={t('common.country')} value={country} onChangeText={setCountry} autoCapitalize="characters" placeholder="DE" />
        </Row>
      </Section>

      <Section title={`${t('booking.arrival')} → ${t('booking.leaving')}`}>
        <Row>
          <DateField
            testID="check-in"
            label={t('booking.arrival')}
            value={checkIn}
            onChange={(v) => {
              const n = Math.max(nights, 1);
              setCheckIn(v);
              setCheckOut(addDays(v, n));
            }}
          />
          <DateField testID="check-out" label={t('booking.leaving')} value={checkOut} onChange={setCheckOut} />
        </Row>
        <Chips testID="room" label={t('common.room')} value={roomId} options={rooms.map((r) => ({ value: r.id, label: r.name }))} onChange={setRoomId} />
        {overlaps.map((o) => (
          <Banner key={o.id} tone="danger" text={t('booking.overlap', { name: o.guest_name, from: o.check_in, to: o.check_out })} />
        ))}
        <Row>
          <MoneyField
            testID="rate"
            style={{ flex: 2, minWidth: 160 }}
            label={t('booking.rate')}
            currency={currency}
            number={{ ...moneyRule(currency), required: !byCalendar }}
            value={rate}
            onChangeText={(v) => {
              setRate(v);
              // With different prices per night, emptying the field goes back to them.
              setRateTouched(!mixed || v.trim() !== '');
            }}
          />
          <Field testID="adults" style={{ flex: 1, minWidth: 80 }} label={t('booking.adults')} value={adults} onChangeText={setAdults} number={ADULTS} />
        </Row>
        <Chips value={currency} options={CURRENCIES} onChange={(v) => { setCurrency(v); setRateTouched(true); }} />
        {/* The prices the total is made of; with service charge or tax on top the line says so, so it adds up. */}
        {nights > 0 && ((byCalendar && mixed && calendar) || plus) ? (
          <Txt testID="night-prices">
            {byCalendar && calendar ? nightPriceText(calendar.rates, calendar.currency, t('common.per_night'), plus) : nightPriceText(Array.from({ length: nights }, () => rateMinor), currency, t('common.per_night'), plus)}
          </Txt>
        ) : null}
        {mixed ? <Txt variant="small">{t('booking.rate_one_price')}</Txt> : null}
        {nights > 0 ? <Txt bold testID="stay-total">{t('booking.total_stay', { n: nights, amount: money(total, byCalendar && calendar ? calendar.currency : currency) })}</Txt> : null}
      </Section>

      <Section title={t('booking.channel')}>
        <Chips testID="channel" value={channelId} options={channels.map((c) => ({ value: c.id, label: channelName(c.name, lang) }))} onChange={setChannelId} />
        {isOta ? (
          <>
            <Row>
              <Field style={{ flex: 2, minWidth: 160 }} label={t('booking.ref')} value={ref} onChangeText={setRef} />
              <Field testID="commission" style={{ flex: 1, minWidth: 100 }} label={t('booking.commission_pct')} value={commission} onChangeText={setCommission} number={NUMBER_RULES.percent} />
            </Row>
            <Chips<PaymentModel>
              testID="model"
              label={t('booking.who_collects')}
              value={model}
              options={[
                { value: 'pay_at_property', label: t('common.model_pay_at_property') },
                { value: 'platform_collects', label: t('common.model_platform_collects') },
              ]}
              onChange={setModel}
            />
          </>
        ) : null}
      </Section>

      <Section title={`${t('booking.deposit_now')} (${t('common.optional')})`}>
        <MoneyField testID="deposit" label={t('common.amount')} currency={depositCurrency} value={deposit} onChangeText={setDeposit} placeholder="0" />
        <Chips testID="deposit-currency" value={depositCurrency} options={CURRENCIES} onChange={setDepositCurrency} />
        {depositCurrency === BASE_CURRENCY ? (
          <Chips<PayMethod> value={depositMethod} options={(['cash', 'bank', 'card'] as PayMethod[]).map((m) => ({ value: m, label: t(`methods.${m}`) }))} onChange={setDepositMethod} />
        ) : (
          <RateFields currencies={[depositCurrency]} used={deposit ? [depositCurrency] : []} rates={depositRates} onChange={setDepositRates} missing={depositMissingRate} />
        )}
      </Section>
      <Field label={`${t('common.notes')} (${t('common.optional')})`} value={notes} onChangeText={setNotes} multiline />
    </Screen>
  );
}
