import { accountName, addRecurringExpense, ensureRecurringDrafts, listAccounts, listRecurringExpenses, updateRecurringExpense } from '@homey/core';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { useAction, useApp, useCan, useCtx, useQuery } from '@/lib/app';
import { amountOf, Btn, Card, Chips, Divider, Empty, Field, Info, Line, ListItem, money, MoneyField, Row, Screen, Txt } from '@/ui';
import { confirm, notify } from '@/ui/dialogs';
import { moneyRule, valueOf } from '@/ui/numbers';
import { useNumberCheck } from '@/ui/useNumbers';

const AMOUNT = { ...moneyRule('LKR', 'positive'), required: true };
/** Day of the month: 1 to 28, so it is in every month. */
const DAY = { decimals: 0, min: 'positive', max: 28 } as const;

interface Draft {
  id: string | null;
  name: string;
  accountId: string;
  amount: string;
  day: string;
}

export default function FixedCostsSettings() {
  const { t, lang } = useApp();
  const owner = useCan('settings');
  const act = useAction();
  const check = useNumberCheck();
  const ctx = useCtx();
  const rows = useQuery((c) => listRecurringExpenses(c));
  const accounts = useQuery((c) => listAccounts(c).filter((a) => a.type === 'expense' && !['exp_commission', 'exp_cogs_food', 'exp_shrinkage', 'exp_fx', 'exp_cash_short'].includes(a.key)));
  const [draft, setDraft] = useState<Draft | null>(null);
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const nameOfAccount = (id: string) => {
    const a = accounts.find((x) => x.id === id);
    return a ? accountName(a, lang) : '';
  };
  const total = rows.filter((r) => r.currency === 'LKR').reduce((s, r) => s + r.amount_minor, 0);

  const save = () => {
    if (!draft) return;
    if (!check([draft.amount, AMOUNT], [draft.day, DAY])) return;
    const amount = amountOf(draft.amount);
    const day = valueOf(draft.day, DAY, 1);
    if (!draft.accountId) return void notify(t('errors.invalid_category'));
    if (amount === null || amount <= 0) return void notify(t('errors.invalid_amount'));
    if (!Number.isInteger(day) || day < 1 || day > 28) return void notify(t('settings.fixed_day_invalid'));
    const name = draft.name.trim() || nameOfAccount(draft.accountId);
    const ok = act(() => {
      if (draft.id) updateRecurringExpense(ctx, draft.id, { name, account_id: draft.accountId, amount_minor: amount, day_of_month: day });
      else addRecurringExpense(ctx, { name, accountId: draft.accountId, amountMinor: amount, dayOfMonth: day });
      // This month's draft appears straight away so the owner sees what the setting does.
      ensureRecurringDrafts(ctx);
      return true;
    });
    if (ok) setDraft(null);
  };

  const stop = async (id: string) => {
    if (!(await confirm(t('settings.fixed_stop_confirm'), { danger: true, confirmLabel: t('settings.fixed_stop') }))) return;
    act(() => updateRecurringExpense(ctx, id, { active: 0 }));
    setDraft(null);
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('settings.fixed_title') }} />
      {!owner ? (
        <Empty text={t('settings.owner_only')} />
      ) : (
        <>
          <Info text={t('settings.fixed_hint')} />
          <Card>
            {rows.map((r, i) => (
              <View key={r.id}>
                {i > 0 ? <Divider /> : null}
                <ListItem
                  testID={`fixed-${r.name}`}
                  title={r.name}
                  subtitle={`${nameOfAccount(r.account_id)} · ${t('settings.fixed_on_day', { day: r.day_of_month })}`}
                  right={money(r.amount_minor, r.currency)}
                  onPress={() => setDraft({ id: r.id, name: r.name, accountId: r.account_id, amount: String(r.amount_minor / 100), day: String(r.day_of_month) })}
                />
              </View>
            ))}
            {rows.length === 0 ? <Txt>{t('settings.fixed_none')}</Txt> : null}
            {rows.length > 0 ? (
              <>
                <Divider />
                <Line bold label={t('settings.fixed_total')} value={money(total)} />
              </>
            ) : null}
          </Card>

          {draft ? (
            <Card testID="fixed-form">
              <Txt bold>{draft.id ? t('settings.fixed_edit') : t('settings.fixed_add')}</Txt>
              <Chips label={t('settings.fixed_category')} value={draft.accountId} options={accounts.map((a) => ({ value: a.id, label: accountName(a, lang) }))} onChange={(v) => set({ accountId: v })} />
              <Field label={`${t('settings.fixed_name')} (${t('common.optional')})`} placeholder={nameOfAccount(draft.accountId)} value={draft.name} onChangeText={(v) => set({ name: v })} />
              <MoneyField testID="fixed-amount" label={t('settings.fixed_amount')} number={AMOUNT} value={draft.amount} onChangeText={(v) => set({ amount: v })} />
              <Field label={t('settings.fixed_day')} hint={t('settings.fixed_day_hint')} number={DAY} value={draft.day} onChangeText={(v) => set({ day: v })} />
              <Row>
                <Btn kind="ghost" label={t('common.cancel')} onPress={() => setDraft(null)} style={{ flex: 1 }} />
                <Btn testID="fixed-save" label={t('common.save')} onPress={save} style={{ flex: 1 }} />
              </Row>
              {draft.id ? <Btn small kind="ghost" label={t('settings.fixed_stop')} onPress={() => void stop(draft.id!)} /> : null}
            </Card>
          ) : (
            <Btn testID="fixed-add" kind="secondary" label={`+ ${t('settings.fixed_add')}`} onPress={() => setDraft({ id: null, name: '', accountId: accounts.find((a) => a.key === 'exp_wages')?.id ?? accounts[0]?.id ?? '', amount: '', day: '1' })} />
          )}
        </>
      )}
    </Screen>
  );
}
