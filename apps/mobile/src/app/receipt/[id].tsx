import { type ReceiptPayload, getReceipt, issueCreditNote, renderReceiptHtml, renderReceiptText, verifyReceipt } from '@homey/core';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { Linking, Platform, Text } from 'react-native';

import { useAction, useCan, useCtx, useQuery, useT } from '@/lib/app';
import { printHtml, shareHtmlAsPdf, shareText } from '@/platform/files';
import { Banner, Btn, Card, Row, Screen } from '@/ui';
import { notify, promptText } from '@/ui/dialogs';
import { colors } from '@/ui/theme';

export default function ReceiptScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useT();
  const ctx = useCtx();
  const act = useAction();
  const canCorrect = useCan('checkout');
  const row = useQuery((c) => getReceipt(c, id), [id]);
  const payload = JSON.parse(row.payload_json) as ReceiptPayload;
  const phone = useQuery((c) => c.db.scalar<string | null>('SELECT g.phone FROM guests g JOIN bookings b ON b.guest_id = g.id WHERE b.id = ?', [row.booking_id], null), [row.booking_id]);
  const credited = useQuery((c) => !!c.db.get('SELECT id FROM receipts WHERE original_receipt_id = ?', [id]), [id]);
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

  const correct = async () => {
    const reason = await promptText(t('booking.credit_reason'), { danger: true, confirmLabel: t('booking.credit_note') });
    if (!reason) return;
    const note = act(() => issueCreditNote(ctx, id, { reason }));
    if (note) {
      await notify(t('booking.credit_done', { number: (JSON.parse(note.payload_json) as ReceiptPayload).number }));
      router.replace(`/receipt/${note.id}`);
    }
  };

  return (
    <Screen
      footer={
        <>
          <Row>
            <Btn testID="share-pdf" label={t('booking.share_pdf')} onPress={() => void shareHtmlAsPdf(html(), `${file}.pdf`)} style={{ flex: 1 }} />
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
      <Card testID="receipt-card" style={{ backgroundColor: colors.white }}>
        <Text testID="receipt-text" style={{ fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo', default: 'monospace' }), fontSize: 13, lineHeight: 20, color: colors.text }}>
          {text}
        </Text>
      </Card>
      {/* A walk-in sale is changed on the sale itself, which also issues the credit note. */}
      {canCorrect && payload.kind === 'receipt' && payload.booking && !credited ? <Btn testID="credit-note" kind="ghost" label={t('booking.credit_note')} onPress={() => void correct()} /> : null}
    </Screen>
  );
}
