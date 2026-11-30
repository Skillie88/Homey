import {
  type TrialBalanceRow,
  accountName,
  accountantFigures,
  balanceSheet,
  dashboard,
  formatAmount,
  generalLedger,
  getProperty,
  journal,
  listAccounts,
  monthOf,
  profitAndLoss,
  reportPeriod,
  toXlsx,
  trialBalance,
  verifyLedger,
} from '@homey/core';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { Platform, View } from 'react-native';

import { errorMessage, useApp, useCan, useQuery } from '@/lib/app';
import { accountantSheets, journalCsv, monthlyReportHtml, periodLabel, trialBalanceCsv } from '@/lib/exports';
import { shareBytes, shareHtmlAsPdf, shareText } from '@/platform/files';
import { Banner, Btn, Card, Chips, Divider, Empty, Info, Line, ListItem, money, Screen, Section, Txt } from '@/ui';
import { notify } from '@/ui/dialogs';
import { MonthPicker } from '@/ui/MonthPicker';
import { colors, space } from '@/ui/theme';

type Tab = 'journal' | 'trial' | 'pnl' | 'balance' | 'ledger' | 'health';
const TABS: Tab[] = ['trial', 'pnl', 'balance', 'journal', 'ledger', 'health'];
const PAGE = 40;
/** LKR amount without the currency code, for the debit / credit columns. */
const num = (minor: number) => formatAmount(minor, 'LKR');

export default function AccountantScreen() {
  const { t, lang } = useApp();
  const allowed = useCan('profit');
  const today = useQuery((ctx) => ctx.today());
  const [tab, setTab] = useState<Tab>('trial');
  const [month, setMonth] = useState(monthOf(today));
  const [limit, setLimit] = useState(PAGE);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  // One rule with the dashboard and every file below (`reportPeriod`): the running month through today,
  // so nights booked ahead count from their own day on; balances are taken on the same day.
  const { from, to } = useQuery((ctx) => reportPeriod(ctx, month), [month, today]);
  const asOf = to;

  const nameOf = (a: { key: string; name: string | null }) => accountName(a, lang);
  const eventLabel = (type: string) => {
    const reversal = type.endsWith('_reversal');
    const base = reversal ? type.slice(0, -'_reversal'.length) : type;
    const key = `dash.ev_${base}`;
    const label = t(key) === key ? base : t(key);
    return reversal ? t('dash.ev_reversal', { event: label }) : label;
  };

  const tb = useQuery((ctx) => trialBalance(ctx, asOf), [asOf]);
  const pnl = useQuery((ctx) => profitAndLoss(ctx, from, to), [from, to]);
  const bs = useQuery((ctx) => balanceSheet(ctx, asOf), [asOf]);
  const entries = useQuery((ctx) => (tab === 'journal' ? journal(ctx, { from, to, limit: limit + 1 }) : []), [tab, from, to, limit]);
  const accounts = useQuery((ctx) => listAccounts(ctx, { includeArchived: true }));
  const ledger = useQuery((ctx) => (tab === 'ledger' && accountId ? generalLedger(ctx, accountId, from, to) : null), [tab, accountId, from, to]);
  const health = useQuery((ctx) => (tab === 'health' ? verifyLedger(ctx) : null), [tab]);
  const ctxExport = useQuery((ctx) => ctx);

  const run = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      void notify(errorMessage(e, t));
    }
  };
  const exportJournal = () => run(() => shareText(journalCsv(accountantFigures(ctxExport, month, { entries: true }).entries, nameOf, eventLabel), `homesty-journal-${month}.csv`, 'text/csv'));
  const exportTrial = () => run(() => shareText(trialBalanceCsv(accountantFigures(ctxExport, month).trial, nameOf), `homesty-trial-balance-${asOf}.csv`, 'text/csv'));
  const exportXlsx = () =>
    run(() =>
      shareBytes(
        toXlsx(accountantSheets({ nameOf, eventLabel, ...accountantFigures(ctxExport, month, { entries: true }) })),
        `homesty-accounts-${month}.xlsx`,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ),
    );
  const exportReport = () =>
    run(() => {
      const d = dashboard(ctxExport, month);
      const figures = accountantFigures(ctxExport, month);
      const html = monthlyReportHtml({
        propertyName: getProperty(ctxExport).name,
        periodLabel: periodLabel(month, t),
        generatedAt: today,
        lang,
        pnl: figures.pnl,
        cash: figures.cash,
        trialBalance: figures.trial,
        outstanding: { guests: d.outstandingGuests, platforms: d.outstandingPlatforms, unpaidBills: d.unpaidBills, heldForOthers: d.heldForOthers },
        tax: figures.tax,
        nameOf,
        t,
      });
      return shareHtmlAsPdf(html, `homesty-report-${month}.pdf`, t('common.print_save'));
    });

  const balanceRows = (rows: TrialBalanceRow[], sign: 1 | -1) =>
    rows.map((r) => <Line key={r.accountId} label={`${r.code} ${nameOf(r)}`} value={money(sign * r.balance)} />);
  const chosen = accounts.find((a) => a.id === accountId);

  if (!allowed) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('dash.accountant_view') }} />
        <Empty text={t('dash.owner_only')} />
      </Screen>
    );
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: t('dash.accountant_view') }} />
      <Txt variant="small">{t('dash.acc_readonly')}</Txt>
      <MonthPicker
        month={month}
        onChange={(m) => {
          setMonth(m);
          setLimit(PAGE);
        }}
      />
      <Chips<Tab> testID="acc-tab" value={tab} options={TABS.map((v) => ({ value: v, label: t(`dash.acc_${v}`) }))} onChange={setTab} />

      {tab === 'trial' ? (
        <>
          <Card testID="acc-trial">
            <Txt variant="small">{t('dash.as_of', { date: asOf })}</Txt>
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Txt variant="label" style={{ flex: 1 }}>
                {t('dash.col_account')}
              </Txt>
              <Txt variant="label" style={{ width: 96, textAlign: 'right' }}>
                {t('dash.col_debit')}
              </Txt>
              <Txt variant="label" style={{ width: 96, textAlign: 'right' }}>
                {t('dash.col_credit')}
              </Txt>
            </View>
            {tb.rows.map((r) => (
              <View key={r.accountId} style={{ flexDirection: 'row', gap: space.sm, paddingVertical: 3 }}>
                <Txt variant="small" color={colors.text} style={{ flex: 1 }}>
                  {r.code} {nameOf(r)}
                </Txt>
                <Txt variant="small" color={colors.text} style={{ width: 96, textAlign: 'right' }}>
                  {r.debit ? num(r.debit) : ''}
                </Txt>
                <Txt variant="small" color={colors.text} style={{ width: 96, textAlign: 'right' }}>
                  {r.credit ? num(r.credit) : ''}
                </Txt>
              </View>
            ))}
            {tb.rows.length === 0 ? <Txt color={colors.muted}>{t('common.none')}</Txt> : null}
            <Divider />
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Txt bold style={{ flex: 1 }}>
                {t('common.total')}
              </Txt>
              <Txt bold variant="small" color={colors.text} style={{ width: 96, textAlign: 'right' }} testID="tb-debit">
                {num(tb.totalDebit)}
              </Txt>
              <Txt bold variant="small" color={colors.text} style={{ width: 96, textAlign: 'right' }} testID="tb-credit">
                {num(tb.totalCredit)}
              </Txt>
            </View>
          </Card>
          <Banner tone={tb.difference === 0 ? 'ok' : 'danger'} text={t('dash.tb_difference', { amount: money(tb.difference) })} />
          <Btn testID="export-trial" kind="secondary" label={t('dash.export_trial')} onPress={() => void exportTrial()} />
        </>
      ) : null}

      {tab === 'pnl' ? (
        <>
          <Card testID="acc-pnl">
            <Txt variant="small">
              {pnl.from} – {pnl.to}
            </Txt>
            <Txt variant="label">{t('dash.earned')}</Txt>
            {pnl.revenue.map((r) => (
              <Line key={r.accountId} label={`${r.code} ${nameOf(r)}`} value={money(r.amount)} />
            ))}
            <Line bold label={t('dash.total_earned')} value={money(pnl.totalRevenue)} />
            <Divider />
            <Txt variant="label">{t('dash.costs_total')}</Txt>
            {pnl.expenses.map((r) => (
              <Line key={r.accountId} label={`${r.code} ${nameOf(r)}${r.behavior ? ` · ${t(`common.${r.behavior}`)}` : ''}`} value={money(r.amount)} />
            ))}
            <Line label={t('dash.costs_fixed')} value={money(pnl.fixedCosts)} />
            <Line label={t('dash.costs_variable')} value={money(pnl.variableCosts)} />
            <Line bold label={t('dash.costs_total')} value={money(pnl.totalExpenses)} />
            <Divider />
            <Line bold label={t('dash.net_profit')} value={money(pnl.net)} tone={pnl.net < 0 ? 'danger' : 'ok'} />
          </Card>
          <Btn testID="export-report" kind="secondary" label={t(Platform.OS === 'web' ? 'dash.export_report_web' : 'dash.export_report')} onPress={() => void exportReport()} />
        </>
      ) : null}

      {tab === 'balance' ? (
        <Card testID="acc-balance">
          <Txt variant="small">{t('dash.as_of', { date: asOf })}</Txt>
          <Txt variant="label">{t('dash.bs_assets')}</Txt>
          {balanceRows(bs.assets, 1)}
          <Line bold label={t('dash.bs_total_assets')} value={money(bs.totalAssets)} />
          <Divider />
          <Txt variant="label">{t('dash.bs_liabilities')}</Txt>
          {balanceRows(bs.liabilities, -1)}
          <Line bold label={t('dash.bs_total_liabilities')} value={money(bs.totalLiabilities)} />
          <Divider />
          <Txt variant="label">{t('dash.bs_equity')}</Txt>
          {balanceRows(bs.equity, -1)}
          <Line label={t('dash.bs_retained')} value={money(bs.retainedEarnings)} />
          <Line bold label={t('dash.bs_total_equity')} value={money(bs.totalEquity)} />
          <Divider />
          <Line bold label={t('dash.bs_check')} value={money(bs.totalAssets - bs.totalLiabilities - bs.totalEquity)} tone={bs.totalAssets === bs.totalLiabilities + bs.totalEquity ? 'ok' : 'danger'} />
        </Card>
      ) : null}

      {tab === 'journal' ? (
        <>
          <Btn testID="export-journal" kind="secondary" label={t('dash.export_journal')} onPress={() => void exportJournal()} />
          <Btn testID="export-xlsx" kind="secondary" label={t('dash.export_xlsx')} onPress={() => void exportXlsx()} />
          {entries.length === 0 ? <Empty text={t('common.none')} /> : null}
          {entries.slice(0, limit).map((e) => (
            <Card key={e.id}>
              <Txt bold>
                {e.date} · {eventLabel(e.eventType)}
              </Txt>
              {e.memo ? <Txt variant="small">{e.memo}</Txt> : null}
              {e.lines.map((l) => (
                <View key={l.lineNo} style={{ flexDirection: 'row', gap: space.sm }}>
                  <Txt variant="small" color={colors.text} style={{ flex: 1, paddingLeft: l.base < 0 ? space.lg : 0 }}>
                    {l.code} {nameOf(l)}
                    {l.currency !== 'LKR' ? ` (${money(Math.abs(l.txn), l.currency)} @ ${(l.rateE6 / 1_000_000).toFixed(2)})` : ''}
                  </Txt>
                  <Txt variant="small" color={colors.text} style={{ textAlign: 'right' }}>
                    {l.base >= 0 ? t('dash.dr') : t('dash.cr')} {num(Math.abs(l.base))}
                  </Txt>
                </View>
              ))}
            </Card>
          ))}
          {entries.length > limit ? <Btn kind="ghost" label={t('dash.show_more')} onPress={() => setLimit(limit + PAGE)} /> : null}
        </>
      ) : null}

      {tab === 'ledger' ? (
        <>
          <Card onPress={() => setChoosing(!choosing)} testID="ledger-account">
            <Txt variant="label">{t('dash.col_account')}</Txt>
            <Txt bold>{chosen ? `${chosen.code} ${nameOf(chosen)}` : t('dash.choose_account')}</Txt>
          </Card>
          {choosing || !chosen ? (
            <Card>
              {accounts.map((a, i) => (
                <View key={a.id}>
                  {i > 0 ? <Divider /> : null}
                  <ListItem
                    title={`${a.code} ${nameOf(a)}`}
                    onPress={() => {
                      setAccountId(a.id);
                      setChoosing(false);
                    }}
                  />
                </View>
              ))}
            </Card>
          ) : null}
          {ledger && chosen && !choosing ? (
            <Card testID="acc-ledger">
              <Line label={t('dash.gl_opening', { date: from })} value={money(ledger.opening)} />
              <Divider />
              {ledger.lines.map((l, i) => (
                <View key={`${l.entryId}-${i}`} style={{ paddingVertical: 2 }}>
                  <Line label={`${l.date} · ${eventLabel(l.eventType)}`} value={`${l.base >= 0 ? t('dash.dr') : t('dash.cr')} ${num(Math.abs(l.base))}`} />
                  <Txt variant="small">
                    {l.memo ? `${l.memo} · ` : ''}
                    {t('dash.gl_running', { amount: money(l.running) })}
                  </Txt>
                </View>
              ))}
              {ledger.lines.length === 0 ? <Txt color={colors.muted}>{t('common.none')}</Txt> : null}
              <Divider />
              <Line bold label={t('dash.gl_closing', { date: to })} value={money(ledger.closing)} />
            </Card>
          ) : null}
        </>
      ) : null}

      {tab === 'health' && health ? (
        <Section title={t('dash.acc_health')}>
          <Banner tone={health.ok ? 'ok' : 'danger'} text={health.ok ? t('dash.health_ok') : t('dash.health_bad')} />
          <Card testID="acc-health">
            <Line label={t('dash.health_total')} value={money(health.total)} tone={health.total === 0 ? 'ok' : 'danger'} />
            <Line label={t('dash.health_unbalanced')} value={String(health.unbalancedEntries.length)} tone={health.unbalancedEntries.length === 0 ? 'ok' : 'danger'} />
            <Line label={t('dash.health_lkr')} value={String(health.lkrMismatches)} tone={health.lkrMismatches === 0 ? 'ok' : 'danger'} />
            <Info text={t('dash.health_explain')} />
          </Card>
        </Section>
      ) : null}
    </Screen>
  );
}
