import { BASE_CURRENCY, type CheckoutDraft, type PayMethod, type Tender, fromBase, toBase } from '@homey/core';

import { useApp } from '@/lib/app';
import { Btn, Card, Chips, Info, MoneyField, Row, Txt, amountOf, money } from '@/ui';

export type TenderDraft = CheckoutDraft['tenders'][number];
export const FOREIGN = ['USD', 'EUR'];
const CURRENCIES = ['LKR', 'USD', 'EUR'].map((c) => ({ value: c, label: c }));
const METHODS: PayMethod[] = ['cash', 'card', 'bank'];

export const emptyTender = (): TenderDraft => ({ amount: '', currency: BASE_CURRENCY, method: 'cash' });

/** LKR value of one typed amount at the rates on screen (0 while its rate is missing). */
export function tenderValue(minor: number, currency: string, ratesE6: Record<string, number>): number {
  if (currency === BASE_CURRENCY) return minor;
  return ratesE6[currency] ? toBase(minor, currency, ratesE6[currency]) : 0;
}

/** LKR value of everything typed. */
export function paidOf(tenders: TenderDraft[], ratesE6: Record<string, number>): number {
  return tenders.reduce((s, x) => s + tenderValue(amountOf(x.amount || '0', x.currency) ?? 0, x.currency, ratesE6), 0);
}

/** The typed amounts as tenders for the core (empty rows left out). */
export function realTenders(tenders: TenderDraft[]): Tender[] {
  return tenders.map((x) => ({ amountMinor: amountOf(x.amount || '0', x.currency) ?? 0, currency: x.currency, method: x.method })).filter((x) => x.amountMinor > 0);
}

/** A foreign currency typed without a rate on screen, if any. */
export function missingRateOf(tenders: TenderDraft[], ratesE6: Record<string, number>): string | undefined {
  return tenders.filter((x) => x.amount).map((x) => x.currency).find((c) => c !== BASE_CURRENCY && !ratesE6[c]);
}

/** Text in an amount field for `minor` units of `currency`. */
export const amountText = (minor: number) => String(minor / 100);

/**
 * What the buyer hands over: one card per currency × method, "Fill the rest in …" while something is
 * still to pay, and "+ Another payment". Card and bank are in rupees only.
 */
export function Tenders({ tenders, onChange, ratesE6, remaining }: { tenders: TenderDraft[]; onChange(next: TenderDraft[]): void; ratesE6: Record<string, number>; remaining: number }) {
  const { t } = useApp();
  const setTender = (i: number, patch: Partial<TenderDraft>) =>
    onChange(tenders.map((x, j) => (j === i ? { ...x, ...patch, method: (patch.currency ?? x.currency) === BASE_CURRENCY ? (patch.method ?? x.method) : 'cash' } : x)));

  const fillRest = (currency: string) => {
    if (remaining <= 0 || (currency !== BASE_CURRENCY && !ratesE6[currency])) return;
    const minor = currency === BASE_CURRENCY ? remaining : fromBase(remaining, currency, ratesE6[currency]);
    const empty = tenders.findIndex((x) => !x.amount);
    const row: TenderDraft = { amount: amountText(minor), currency, method: 'cash' };
    onChange(empty >= 0 ? tenders.map((x, j) => (j === empty ? row : x)) : [...tenders, row]);
  };

  return (
    <>
      {tenders.map((x, i) => (
        <Card key={i}>
          <MoneyField testID={`tender-amount-${i}`} label={t('common.amount')} currency={x.currency} value={x.amount} onChangeText={(v) => setTender(i, { amount: v })} placeholder="0" selectTextOnFocus />
          <Chips testID={`tender-currency-${i}`} value={x.currency} options={CURRENCIES} onChange={(v) => setTender(i, { currency: v })} />
          {x.currency === BASE_CURRENCY ? (
            <Chips<PayMethod> testID={`tender-method-${i}`} value={x.method} options={METHODS.map((m) => ({ value: m, label: t(`methods.${m}`) }))} onChange={(v) => setTender(i, { method: v })} />
          ) : null}
          {tenders.length > 1 ? <Btn small kind="ghost" label={t('common.remove')} onPress={() => onChange(tenders.filter((_, j) => j !== i))} /> : null}
        </Card>
      ))}
      <Row>
        {remaining > 0
          ? CURRENCIES.filter((c) => c.value === BASE_CURRENCY || ratesE6[c.value]).map((c) => (
              <Btn key={c.value} small kind="secondary" testID={`rest-${c.value}`} label={t('booking.fill_rest', { currency: c.value })} onPress={() => fillRest(c.value)} />
            ))
          : null}
        <Btn small kind="ghost" testID="add-tender" label={`+ ${t('booking.add_tender')}`} onPress={() => onChange([...tenders, emptyTender()])} />
      </Row>
    </>
  );
}

/**
 * Paid above the bill: everything above it is saved as a tip. One line stays in view, because a
 * guest who hands a 5,000 note for a 3,450 bill and gets change back gave no tip of 1,550.
 */
export function TipCard({ tip }: { tip: number }) {
  const { t } = useApp();
  if (tip <= 0) return null;
  return (
    <Card testID="tip-card">
      <Txt bold variant="h2" testID="tip-line">
        {t('booking.tip_is', { amount: money(tip) })}
      </Txt>
      <Txt testID="tip-change-hint">{t('booking.tip_change_hint')}</Txt>
      <Info text={t('booking.tip_is_hint')} />
    </Card>
  );
}
