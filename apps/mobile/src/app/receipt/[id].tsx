import { type ReceiptPayload, creditableLines, getFolio, getReceipt, issueCreditNote, previewCreditNote, receiptLineLabel, renderReceiptHtml, renderReceiptText, verifyReceipt } from '@homey/core';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, Platform, Pressable, Text, View } from 'react-native';

import { useAction, useApp, useCan, useCtx, useQuery } from '@/lib/app';
import { printHtml, shareHtmlAsPdf, shareText } from '@/platform/files';
import { Banner, Btn, Card, Divider, Field, Row, Screen, Txt, money } from '@/ui';
import { colors, space } from '@/ui/theme';

const sum = (list: Array<{ currency: string; amount: number }>, sign = 1) => list.map((x) => money(sign * x.amount, x.currency)).join(' + ');

export default function ReceiptScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, lang } = useApp();
  const ctx = useCtx();
  const act = useAction();
  const canCorrect = useCan('checkout');
  const row = useQuery((c) => getReceipt(c, id), [id]);
  const payload = JSON.parse(row.payload_json) as ReceiptPayload;
  const phone = useQuery((c) => c.db.scalar<string | null>('SELECT g.phone FROM guests g JOIN bookings b ON b.guest_id = g.id WHERE b.id = ?', [row.booking_id], null), [row.booking_id]);
  // What a credit note can still take off: the stay's newest receipt, lines not credited yet.
  const creditable = useQuery((c) => creditableLines(c, id), [id]);
  // After a credit note: the guest's credit, to give back or to keep.
  const credit = useQuery((c) => (payload.kind === 'credit_note' && row.booking_id ? getFolio(c, row.booking_id).balances.filter((b) => b.txn < 0).map((b) => ({ currency: b.currency, amount: -b.txn })) : []), [row.booking_id, payload.kind]);
  const [correcting, setCorrecting] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const preview = useQuery((c) => (correcting ? previewCreditNote(c, id, chosen) : null), [id, correcting, chosen.join()]);

  // The receipt is always shown in the language it was issued in, whatever the app language is now.
  const text = renderReceiptText(payload);
  const html = () => renderReceiptHtml(payload);
  const file = `${payload.kind === 'credit_note' ? 'credit-note' : 'receipt'}-${payload.number}`;

  const whatsapp = async () => {
    const digits = (phone ?? '').replace(/[^\d]/g, '');
    const url = `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
    try {
      await Linking.openURL(url);
    } catch {
      await shareText(text, `${file}.txt`);
    }
  };

  const whole = creditable.length > 0 && creditable.every((l) => chosen.includes(l.id));
  const toggle = (lineId: string) => setChosen(chosen.includes(lineId) ? chosen.filter((x) => x !== lineId) : [...chosen, lineId]);
  const start = () => {
    // Nothing is chosen for the owner: they say what was wrong.
    setChosen([]);
    setReason('');
    setCorrecting(true);
  };

  const confirmCredit = () => {
    const note = act(() => issueCreditNote(ctx, id, { reason, lineIds: chosen }));
    if (note) {
      setCorrecting(false);
      router.replace(`/receipt/${note.id}`);
    }
  };

  const after = preview?.balances ?? [];
  const owes = after.filter((b) => b.amount > 0);
  const back = after.filter((b) => b.amount < 0);

  return (
    <Screen
      footer={
        <>
          <Row>
            <Btn testID="share-pdf" label={t(Platform.OS === 'web' ? 'booking.open_receipt' : 'booking.share_pdf')} onPress={() => void shareHtmlAsPdf(html(), `${file}.pdf`, t('common.print_save'))} style={{ flex: 1 }} />
            <Btn testID="share-whatsapp" kind="secondary" label={t('booking.share_whatsapp')} onPress={() => void whatsapp()} style={{ flex: 1 }} />
          </Row>
          <Row>
            <Btn small kind="ghost" label={t('common.print')} onPress={() => void printHtml(html())} style={{ flex: 1 }} />
            <Btn small kind="ghost" label={t('booking.share_text')} onPress={() => void shareText(text, `${file}.txt`)} style={{ flex: 1 }} />
            {row.booking_id ? <Btn small kind="ghost" testID="back-to-bill" label={t('booking.folio_title')} onPress={() => router.dismissTo(`/booking/${row.booking_id}`)} style={{ flex: 1 }} /> : null}
            {payload.saleId ? <Btn small kind="ghost" testID="back-to-sale" label={t('booking.sale_items')} onPress={() => router.dismissTo(`/sale/${payload.saleId}`)} style={{ flex: 1 }} /> : null}
          </Row>
        </>
      }>
      <Stack.Screen options={{ title: `${t(payload.kind === 'credit_note' ? 'receipt.credit_note' : 'receipt.title')} ${payload.number}` }} />
      {!verifyReceipt(row) ? <Banner tone="danger" text="⚠ checksum" /> : null}

      {/* Right after a credit note: the money that is now the guest's, given back now or kept as credit. */}
      {canCorrect && credit.length > 0 ? (
        <Card testID="credit-left">
          <Txt bold>{t('booking.credit_left', { amount: sum(credit) })}</Txt>
          <Row>
            <Btn
              testID="credit-give-back"
              label={t('booking.refund')}
              onPress={() => router.dismissTo({ pathname: '/booking/[id]', params: { id: row.booking_id!, refund: credit[0].currency, amount: String(credit[0].amount / 100) } })}
              style={{ flex: 1 }}
            />
            <Btn testID="credit-keep" kind="secondary" label={t('booking.credit_keep')} onPress={() => router.dismissTo(`/booking/${row.booking_id}`)} style={{ flex: 1 }} />
          </Row>
        </Card>
      ) : null}

      <Card testID="receipt-card" style={{ backgroundColor: colors.white }}>
        <Text testID="receipt-text" style={{ fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo', default: 'monospace' }), fontSize: 13, lineHeight: 20, color: colors.text }}>
          {text}
        </Text>
      </Card>

      {/* A walk-in sale is changed on the sale itself, which also issues the credit note. */}
      {canCorrect && creditable.length > 0 && !correcting ? <Btn testID="credit-note" kind="ghost" label={t('booking.credit_note')} onPress={start} /> : null}

      {correcting ? (
        <Card testID="credit-form">
          <Txt variant="h2">{t('booking.credit_which')}</Txt>
          {creditable.map((l, i) => (
            <Check
              key={l.id}
              testID={`credit-line-${i}`}
              on={chosen.includes(l.id)}
              label={`${l.qtyMilli > 1000 ? `${l.qtyMilli / 1000} × ` : ''}${receiptLineLabel(l, lang)}${l.kind === 'night' ? ` · ${l.date}` : ''}`}
              value={money(l.grossMinor, l.currency)}
              onPress={() => toggle(l.id)}
            />
          ))}
          <Divider />
          <Check testID="credit-all" on={whole} label={t('booking.credit_whole')} onPress={() => setChosen(whole ? [] : creditable.map((l) => l.id))} />
          <Field testID="credit-reason" label={t('booking.credit_reason')} value={reason} onChangeText={setReason} />
          {preview && preview.lines.length > 0 ? (
            <View testID="credit-preview" style={{ gap: space.xs }}>
              {preview.credited.length > 0 ? <Txt bold>{t('booking.credit_off', { amount: sum(preview.credited) })}</Txt> : null}
              {back.length > 0 ? <Txt>{t('booking.credit_then_credit', { amount: sum(back, -1) })}</Txt> : null}
              {owes.length > 0 ? <Txt>{t('booking.credit_then_owes', { amount: sum(owes) })}</Txt> : null}
              {after.length === 0 ? <Txt>{t('booking.credit_then_even')}</Txt> : null}
            </View>
          ) : null}
          <Row>
            <Btn kind="ghost" testID="credit-cancel" label={t('common.cancel')} onPress={() => setCorrecting(false)} style={{ flex: 1 }} />
            <Btn testID="credit-confirm" label={t('booking.credit_confirm')} disabled={chosen.length === 0 || !reason.trim()} onPress={confirmCredit} style={{ flex: 1 }} />
          </Row>
        </Card>
      ) : null}
    </Screen>
  );
}

/** A tick box row: the owner ticks each line that was wrong. */
function Check({ on, label, value, onPress, testID }: { on: boolean; label: string; value?: string; onPress(): void; testID: string }) {
  return (
    <Pressable testID={testID} accessibilityRole="checkbox" accessibilityState={{ checked: on }} onPress={onPress} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 48 }}>
      <View style={{ width: 26, height: 26, borderRadius: 6, borderWidth: 2, borderColor: colors.primary, backgroundColor: on ? colors.primary : colors.white, alignItems: 'center', justifyContent: 'center' }}>
        {on ? <Txt bold color={colors.white}>✓</Txt> : null}
      </View>
      <Txt style={{ flex: 1 }}>{label}</Txt>
      {value ? <Txt bold>{value}</Txt> : null}
    </Pressable>
  );
}
