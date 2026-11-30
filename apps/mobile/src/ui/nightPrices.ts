import { money } from '@/ui';

/**
 * How the nights of a stay are priced, in one line: "LKR 9,000 per night" when every night costs the
 * same, else the nights in order, grouped by price: "2 × LKR 9,000 + 2 × LKR 15,000"; `plus` after it
 * ("+ tax", `addedText`) when the total next to it has more on top.
 */
export function nightPriceText(rates: number[], currency: string, perNight: string, plus = ''): string {
  if (rates.length === 0) return '';
  const tail = plus ? ` ${plus}` : '';
  if (rates.every((r) => r === rates[0])) return `${money(rates[0], currency)} ${perNight}${tail}`;
  const groups: Array<{ rate: number; n: number }> = [];
  for (const r of rates) {
    const last = groups[groups.length - 1];
    if (last && last.rate === r) last.n++;
    else groups.push({ rate: r, n: 1 });
  }
  return groups.map((g) => `${g.n} × ${money(g.rate, currency)}`).join(' + ') + tail;
}

/**
 * The words after a line of night prices when the total shown next to it has service charge and tax added
 * on top ("+ service charge and tax"), so the line adds up; empty when nothing is added.
 */
export function addedText(t: (key: string) => string, added: { serviceCharge: boolean; tax: boolean }): string {
  if (added.serviceCharge && added.tax) return t('booking.plus_sc_tax');
  if (added.serviceCharge) return t('booking.plus_sc');
  if (added.tax) return t('booking.plus_tax');
  return '';
}

/** True when the nights do not all cost the same. */
export const mixedPrices = (rates: number[]): boolean => rates.some((r) => r !== rates[0]);
