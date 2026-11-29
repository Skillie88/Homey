import type { TaxSummary } from '@homey/core';

import { useT } from '@/lib/app';
import { Card, Divider, Line, Section, money } from '@/ui';

/**
 * "Tax" for the period of the screen it is on: tax charged to guests, tax on purchases and the
 * difference. Nothing at all while no tax is switched on and the period has no tax figures.
 */
export function TaxBlock({ tax, inputTax }: { tax: TaxSummary; inputTax: boolean }) {
  const t = useT();
  if (!tax.show) return null;
  const back = tax.toPay < 0;
  return (
    <Section title={t('dash.tax')} info={t('dash.tax_hint')}>
      <Card testID="dash-tax">
        <Line label={t('dash.tax_charged')} value={money(tax.charged)} />
        {inputTax || tax.onPurchases !== 0 ? <Line label={`− ${t('dash.tax_purchases')}`} value={money(tax.onPurchases)} /> : null}
        <Divider />
        <Line bold label={back ? t('dash.tax_to_get_back') : t('dash.tax_to_pay')} value={money(Math.abs(tax.toPay))} tone={back ? 'ok' : undefined} />
      </Card>
    </Section>
  );
}
