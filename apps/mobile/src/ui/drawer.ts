import { type Ctx, type PayMethod, drawerShortfall, moneyAccount } from '@homey/core';

import { money } from '@/ui';
import { confirm } from '@/ui/dialogs';

type T = (key: string, vars?: Record<string, string | number>) => string;

/**
 * Before money leaves a cash drawer: when the drawer holds less than that, say what it holds and ask
 * once ("The EUR cash drawer has only EUR 0. Go ahead anyway?"). True when it may go ahead. The bank
 * and card are never asked about. `from`: a money account id, or how and in which currency it is paid.
 */
export async function drawerAllows(ctx: Ctx, t: T, from: string | { method: PayMethod; currency: string }, amountMinor: number): Promise<boolean> {
  const accountId = typeof from === 'string' ? from : moneyAccount(ctx, from.method, from.currency);
  const short = drawerShortfall(ctx, accountId, amountMinor);
  if (!short) return true;
  return confirm(t('money.drawer_short', { currency: short.currency, amount: money(short.balanceMinor, short.currency) }));
}
