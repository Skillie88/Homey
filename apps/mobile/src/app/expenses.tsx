import { BASE_CURRENCY, type ExpenseView, type PayMethod, accountName, confirmDraft, discardDraft, listExpenses, payExpense, voidExpense } from '@homey/core';
import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { useAction, useApp, useCan, useCtx, useQuery } from '@/lib/app';
import { Btn, Card, Chips, Divider, Empty, ListItem, MoneyField, Row, Screen, Txt, amountOf, money } from '@/ui';
import { confirm, notify, promptText } from '@/ui/dialogs';
import { colors, space } from '@/ui/theme';

type Tab = 'drafts' | 'unpaid' | 'all';
type Paid = PayMethod | 'later';

const plain = (minor: number) => String(minor / 100);

export default function ExpensesScreen() {
  const { t, lang } = useApp();
  const ctx = useCtx();
  const run = useAction();
  const allowed = useCan('expenses');
  const all = useQuery((c) => listExpenses(c));
  const drafts = all.filter((e) => e.status === 'draft');
  const unpaid = all.filter((e) => e.status === 'posted' && e.open_minor > 0);

  const [tab, setTab] = useState<Tab | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<Paid>('cash');

  if (!allowed) return <Screen><Empty text={t('money.not_allowed')} /></Screen>;

  const current: Tab = tab ?? (drafts.length > 0 ? 'drafts' : unpaid.length > 0 ? 'unpaid' : 'all');
  const rows = current === 'drafts' ? drafts : current === 'unpaid' ? unpaid : all;

  const toggle = (e: ExpenseView) => {
    if (openId === e.id) return setOpenId(null);
    setOpenId(e.id);
    setAmount(plain(e.status === 'draft' ? e.amount_minor : e.open_minor));
    setMethod('cash');
  };

  const title = (e: ExpenseView) => e.memo || accountName({ key: e.account_key, name: e.account_name }, lang);
  const subtitle = (e: ExpenseView) =>
    [e.expense_date, e.memo ? accountName({ key: e.account_key, name: e.account_name }, lang) : null, e.supplier_name, t(`money.status_${e.status}`)].filter(Boolean).join(' · ');

  const doConfirm = (e: ExpenseView) => {
    const amountMinor = amountOf(amount, e.currency);
    if (!amountMinor || amountMinor <= 0) return void notify(t('errors.invalid_amount'));
    run(() => {
      confirmDraft(ctx, e.id, { amountMinor, paid: method === 'later' ? null : method });
      setOpenId(null);
    });
  };

  const doDiscard = async (e: ExpenseView) => {
    if (!(await confirm(t('money.discard_ask'), { danger: true, confirmLabel: t('money.discard') }))) return;
    run(() => discardDraft(ctx, e.id));
    setOpenId(null);
  };

  const doPay = (e: ExpenseView) => {
    const amountMinor = amountOf(amount, e.currency);
    if (!amountMinor || amountMinor <= 0) return void notify(t('errors.invalid_amount'));
    const ok = run(() => payExpense(ctx, e.id, { method: method === 'later' ? 'cash' : method, amountMinor }));
    if (ok) setOpenId(null);
  };

  const doVoid = async (e: ExpenseView) => {
    const reason = await promptText(t('money.void_ask'), { placeholder: t('common.reason'), danger: true, confirmLabel: t('money.void_cost') });
    if (!reason) return;
    run(() => voidExpense(ctx, e.id, reason));
    setOpenId(null);
  };

  const methodOptions = (e: ExpenseView, withLater: boolean): Array<{ value: Paid; label: string }> => [
    { value: 'cash', label: t('methods.cash') },
    ...(e.currency === BASE_CURRENCY ? ([{ value: 'bank', label: t('methods.bank') }] as Array<{ value: Paid; label: string }>) : []),
    ...(withLater ? ([{ value: 'later', label: t('common.pay_later') }] as Array<{ value: Paid; label: string }>) : []),
  ];

  return (
    <Screen footer={<Btn testID="add-cost" label={`+ ${t('money.add_cost')}`} onPress={() => router.push('/expense/new')} />}>
      <Stack.Screen options={{ title: t('money.list_title') }} />
      <Chips
        testID="costs-tab"
        value={current}
        onChange={(v) => {
          setTab(v);
          setOpenId(null);
        }}
        options={[
          { value: 'drafts', label: `${t('money.tab_drafts')} (${drafts.length})` },
          { value: 'unpaid', label: `${t('money.tab_unpaid')} (${unpaid.length})` },
          { value: 'all', label: t('money.tab_all') },
        ]}
      />
      {current === 'drafts' && drafts.length > 0 ? <Txt variant="small">{t('money.drafts_hint')}</Txt> : null}
      {rows.length === 0 ? <Empty text={t(current === 'drafts' ? 'money.no_drafts' : current === 'unpaid' ? 'money.no_unpaid' : 'money.no_costs')} /> : null}
      {rows.length > 0 ? (
        <Card>
          {rows.map((e, i) => (
            <View key={e.id}>
              {i > 0 ? <Divider /> : null}
              <ListItem
                testID={`cost-${i}`}
                title={title(e)}
                subtitle={subtitle(e)}
                right={money(e.amount_minor, e.currency)}
                rightSub={e.status === 'posted' ? (e.open_minor > 0 ? t('money.still_open', { amount: money(e.open_minor, e.currency) }) : t('common.paid')) : null}
                tone={e.status === 'void' ? 'muted' : e.status === 'posted' && e.open_minor > 0 ? 'danger' : undefined}
                onPress={() => toggle(e)}
              />
              {openId === e.id ? (
                <View style={{ gap: space.sm, paddingBottom: space.md, paddingTop: space.xs, borderLeftWidth: 3, borderLeftColor: colors.primary, paddingLeft: space.md }}>
                  {e.status === 'draft' ? (
                    <>
                      <MoneyField testID="draft-amount" label={t('common.amount')} currency={e.currency} value={amount} onChangeText={setAmount} />
                      <Chips<Paid> testID="draft-paid" label={t('money.when_paid')} value={method} onChange={setMethod} options={methodOptions(e, true)} />
                      <Row>
                        <Btn testID="draft-confirm" label={t('money.confirm_cost')} onPress={() => doConfirm(e)} style={{ flexGrow: 2 }} />
                        <Btn kind="ghost" label={t('money.discard')} onPress={() => void doDiscard(e)} style={{ flexGrow: 1 }} />
                      </Row>
                    </>
                  ) : null}
                  {e.status === 'posted' && e.open_minor > 0 ? (
                    <>
                      <MoneyField testID="pay-amount" label={t('money.pay_amount')} currency={e.currency} value={amount} onChangeText={setAmount} />
                      <Chips<Paid> testID="pay-method" label={t('common.method')} value={method} onChange={setMethod} options={methodOptions(e, false)} />
                      <Btn testID="pay-bill" label={t('money.pay')} onPress={() => doPay(e)} />
                    </>
                  ) : null}
                  {e.status === 'posted' ? <Btn testID="void-cost" small kind="ghost" label={t('money.void_cost')} onPress={() => void doVoid(e)} /> : null}
                </View>
              ) : null}
            </View>
          ))}
        </Card>
      ) : null}
    </Screen>
  );
}
