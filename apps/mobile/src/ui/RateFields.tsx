import { getRateInfo, rateToDecimal } from '@homey/core';

import { useApp, useQuery } from '@/lib/app';
import { Banner, Field, Row } from '@/ui';

/**
 * Today's rate for each foreign currency on a payment, with the two warnings every payment shows:
 * a rate is missing, or the rate on screen is the saved one from an earlier day (offline, or not
 * fetched yet). Used by the checkout, the walk-in sale and its change, and the deposit of a booking.
 */
export function RateFields({
  currencies,
  used = currencies,
  rates,
  onChange,
  missing,
  date,
}: {
  /** The currencies that get a field. */
  currencies: string[];
  /** The currencies this payment really uses: only these are warned about. */
  used?: string[];
  rates: Record<string, string>;
  onChange(next: Record<string, string>): void;
  /** A currency in use without a rate on screen. */
  missing?: string;
  /** The day the payment is booked on (today by default). */
  date?: string;
}) {
  const { t } = useApp();
  const stale = useQuery(
    (c) => {
      const day = date ?? c.today();
      return used
        .map((cur) => ({ cur, info: getRateInfo(c, cur, day) }))
        .filter((x) => x.info && x.info.rateDate < day && String(rateToDecimal(x.info.rateE6)) === (rates[x.cur] ?? ''));
    },
    [JSON.stringify(used), JSON.stringify(rates), date],
  );
  return (
    <>
      {currencies.length > 0 ? (
        <Row>
          {currencies.map((c) => (
            <Field key={c} testID={`rate-${c}`} style={{ flex: 1, minWidth: 130 }} label={t('common.rate_for', { currency: c })} keyboardType="decimal-pad" value={rates[c] ?? ''} onChangeText={(v) => onChange({ ...rates, [c]: v })} selectTextOnFocus />
          ))}
        </Row>
      ) : null}
      {missing ? <Banner tone="danger" text={t('errors.missing_rate', { currency: missing })} /> : null}
      {stale.map((x) => (
        <Banner key={x.cur} text={t('booking.rate_stale', { currency: x.cur, date: x.info?.rateDate ?? '' })} />
      ))}
    </>
  );
}
