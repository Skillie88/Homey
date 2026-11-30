import { acct } from './accounts';
import type { Ctx } from './db';
import { type LineInput, cr } from './ledger';
import { allocate, bps, mulDiv } from './money';

export type ChargeKind = 'rooms' | 'extras';

interface TaxCfg {
  id: string;
  rate_bps: number;
  applies_to: 'rooms' | 'extras' | 'all';
  inclusive: number;
  on_service_charge: number;
}

export interface PricingConfig {
  serviceChargeBps: number;
  taxes: TaxCfg[];
}

export interface Priced {
  /** The listed price the owner typed (rate × nights, price × qty). */
  listed: number;
  /** Revenue: listed price less any tax already included in it. */
  net: number;
  serviceCharge: number;
  taxes: Array<{ taxId: string; amount: number }>;
  taxTotal: number;
  /** What the guest owes for this charge. */
  gross: number;
}

/** Service charge and enabled taxes. Both are off on a new property, so `gross === listed`. */
export function loadPricing(ctx: Ctx): PricingConfig {
  const sc = ctx.db.scalar<number>('SELECT service_charge_bps FROM property WHERE id = ?', [ctx.propertyId], 0);
  const taxes = ctx.db.all<TaxCfg>(
    'SELECT id, rate_bps, applies_to, inclusive, on_service_charge FROM taxes WHERE property_id = ? AND enabled = 1 ORDER BY sort',
    [ctx.propertyId],
  );
  return { serviceChargeBps: sc, taxes };
}

export function priceCharge(cfg: PricingConfig, listed: number, kind: ChargeKind): Priced {
  const sign = listed < 0 ? -1 : 1;
  const abs = Math.abs(listed);
  const applicable = cfg.taxes.filter((t) => t.applies_to === 'all' || t.applies_to === kind);
  const inclusive = applicable.filter((t) => t.inclusive);
  const exclusive = applicable.filter((t) => !t.inclusive);

  const inclRate = inclusive.reduce((s, t) => s + t.rate_bps, 0);
  const net = inclRate > 0 ? mulDiv(abs, 10_000, 10_000 + inclRate) : abs;
  const inclAmounts = allocate(
    abs - net,
    inclusive.map((t) => t.rate_bps),
  );
  const serviceCharge = bps(net, cfg.serviceChargeBps);
  const inclTaxes = inclusive.map((t, i) => ({ taxId: t.id, amount: sign * inclAmounts[i] }));
  const exclTaxes = exclusive.map((t) => ({
    taxId: t.id,
    amount: sign * bps(net + (t.on_service_charge ? serviceCharge : 0), t.rate_bps),
  }));
  const exclTotal = exclTaxes.reduce((s, t) => s + t.amount, 0);
  const taxes = [...inclTaxes, ...exclTaxes].filter((t) => t.amount !== 0);
  const taxTotal = taxes.reduce((s, t) => s + t.amount, 0);
  return {
    listed,
    net: sign * net,
    serviceCharge: sign * serviceCharge,
    taxes,
    taxTotal,
    gross: listed + sign * serviceCharge + exclTotal,
  };
}

/**
 * What a charge of this kind gets added on top of its price (tax inside the price is not added): so a line
 * of prices can say "+ service charge and tax" next to a total that includes them.
 */
export function addedOnTop(cfg: PricingConfig, kind: ChargeKind): { serviceCharge: boolean; tax: boolean } {
  const tax = cfg.taxes.some((t) => (t.applies_to === 'all' || t.applies_to === kind) && !t.inclusive && t.rate_bps > 0);
  return { serviceCharge: cfg.serviceChargeBps > 0, tax };
}

/** Credit lines for a charge: revenue (net), service charge payable, taxes payable. Amounts are positive charges. */
export function chargeCredits(
  ctx: Ctx,
  priced: Priced,
  revenueAccount: string,
  dims: Pick<LineInput, 'currency' | 'rateE6' | 'bookingId' | 'channelId' | 'extraItemId'>,
): LineInput[] {
  const signed = (account: string, amount: number, extra: Partial<LineInput> = {}): LineInput => ({
    ...cr(account, amount, { ...dims, ...extra }),
    amount: -amount,
  });
  const lines: LineInput[] = [signed(revenueAccount, priced.net)];
  if (priced.serviceCharge !== 0) lines.push(signed(acct(ctx, 'service_charge_payable'), priced.serviceCharge, { extraItemId: null }));
  for (const t of priced.taxes) lines.push(signed(acct(ctx, 'taxes_payable'), t.amount, { taxId: t.taxId, extraItemId: null }));
  return lines;
}

/** The tax inside an amount that includes it, rounded like an inclusive tax on a charge (11 800 at 18 % → 1 800). */
export function taxInside(amountMinor: number, rateBps: number): number {
  if (!(rateBps > 0) || !(amountMinor > 0)) return 0;
  return amountMinor - mulDiv(amountMinor, 10_000, 10_000 + rateBps);
}
