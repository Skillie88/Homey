import { money } from '@/ui';

/**
 * How the nights of a stay are priced, in one line: "LKR 9,000 per night" when every night costs the
 * same, else the nights in order, grouped by price: "2 × LKR 9,000 + 2 × LKR 15,000".
 */
export function nightPriceText(rates: number[], currency: string, perNight: string): string {
  if (rates.length === 0) return '';
  if (rates.every((r) => r === rates[0])) return `${money(rates[0], currency)} ${perNight}`;
  const groups: Array<{ rate: number; n: number }> = [];
  for (const r of rates) {
    const last = groups[groups.length - 1];
    if (last && last.rate === r) last.n++;
    else groups.push({ rate: r, n: 1 });
  }
  return groups.map((g) => `${g.n} × ${money(g.rate, currency)}`).join(' + ');
}

/** True when the nights do not all cost the same. */
export const mixedPrices = (rates: number[]): boolean => rates.some((r) => r !== rates[0]);
